import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { frames } from "../site/src/dev/frames";
import { useDevServer } from "./helpers/devServer";
import { channelAt, useHarness } from "./helpers/harness";
import {
  channelDrawer,
  escaped,
  expectWatching,
  unmutePill,
} from "./helpers/page";

// What a viewer who sees poorly, uses a screen reader or only a keyboard,
// or asks for less motion needs, checked where a real browser lays the page
// out.
//
// Every fixture scene, so every screen, menu, prompt and state, at the
// desktop artboard's size and at a phone's held both ways: axe passes; no
// button, link, tab or slider is under 44 by 44 pixels; all text holds 4.5:1
// with a white picture behind it, the worst there is for white text; Tab
// reaches every control there is to see, shows where focus is, and stays in
// a prompt; and with less motion asked for nothing moves. The small windows
// keep the desktop layout, and smallWindows.spec.ts checks they fit. The
// scenes are development pages, so this starts the site's dev server.
//
// Then the live page, for what only happens there: the controls coming back
// for the keyboard, every menu and prompt taking focus and handing it back,
// changing channel by keyboard, and the tuning handoff with less motion.

const GALLERY = "/src/dev/gallery.html";

const sizes = frames.filter(({ name }) =>
  ["Desktop", "Phone", "Phone, turned sideways"].includes(name),
);

/** The address of every scene, as the gallery lists them. */
async function sceneAddresses(
  page: Page,
  origin: string,
  touch: boolean,
): Promise<string[]> {
  await page.goto(origin + GALLERY);
  const links = page
    .getByRole("navigation", { name: "Scenes" })
    .getByRole("link");
  const queries = await links.evaluateAll((all) =>
    all.map((link) => (link as HTMLAnchorElement).search),
  );
  expect(queries.length).toBeGreaterThan(25);
  return queries.map(
    (query) => `${origin}/src/dev/scene.html${query}${touch ? "&touch" : ""}`,
  );
}

/**
 * Draws a scene and waits for the fonts and for whatever is still arriving.
 * The dev server reloads the page if it finds a dependency it has not
 * bundled yet, which ends the wait part way, so then it is tried again.
 */
async function show(page: Page, address: string) {
  for (let tries = 1; ; tries++) {
    try {
      await page.goto(address);
      await page.evaluate(async () => {
        await document.fonts.ready;
        // The tuning sweep never ends and is not waited for.
        const ending = document
          .getAnimations()
          .filter(
            ({ effect }) => effect?.getComputedTiming().endTime !== Infinity,
          );
        await Promise.allSettled(ending.map((animation) => animation.finished));
      });
      return;
    } catch (error) {
      const reloaded = String(error).includes("context was destroyed");
      if (!reloaded || tries === 2) throw error;
    }
  }
}

/** The scene's name, from its address. */
const sceneOf = (address: string) =>
  new URL(address).searchParams.get("scene") ?? address;

// Overlays arrive at once, so nothing is measured half way in.
test.use({ reducedMotion: "reduce" });

test.describe("Every scene", () => {
  const devServer = useDevServer(GALLERY);

  for (const { name, width, height, touch } of sizes) {
    // One pass over the scenes for every check: drawing each scene again
    // for each one would take most of the time.
    test(`${name}, ${width} by ${height}`, async ({ page }) => {
      test.setTimeout(300_000);
      await page.setViewportSize({ width, height });
      const problems: string[] = [];
      for (const address of await sceneAddresses(
        page,
        devServer.origin,
        touch,
      )) {
        await show(page, address);
        const scene = sceneOf(address);
        const found = {
          motion: await page.evaluate(moving),
          size: await page.evaluate(smallTargets),
          axe: await axe(page),
          // These two change the page, so they come last: the contrast
          // marks text and makes the picture white, and Tab moves focus and
          // scrolls.
          contrast: await contrastOverWhite(page),
          keyboard: await tabThrough(page, scene),
        };
        for (const [check, list] of Object.entries(found)) {
          problems.push(
            ...list.map((problem) => `${scene}, ${check}: ${problem}`),
          );
        }
      }
      expect(problems).toEqual([]);
    });
  }

  test("moves when less motion is not asked for", async ({ page }) => {
    // Without this the check above could pass by looking at nothing.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(`${devServer.origin}/src/dev/scene.html?scene=tuning`);
    expect(await page.evaluate(moving)).not.toEqual([]);
  });
});

test.describe("The live page", () => {
  const harness = useHarness();
  // Each test tunes two or three channels.
  test.describe.configure({ timeout: 120_000 });

  test("works by keyboard alone, and each menu takes focus and hands it back", async ({
    page,
  }) => {
    const [first, second] = [channelAt(harness, 0), channelAt(harness, 1)];
    await page.goto(harness.link);
    await expectWatching(page, first);

    // The controls fade with nothing touched, and focus brings them back.
    await expect
      .poll(() => seen(unmutePill(page)), { timeout: 15_000, intervals: [250] })
      .toBe(false);
    await page.keyboard.press("Tab");

    await expect.poll(() => seenFocus(page)).toBe(true);

    const openers = [
      ["Channels", "Channels"],
      ["Guide", "Guide"],
      [/^\d+ watching$/, "Who is watching"],
      ["Captions", "Captions and audio"],
    ] as const;
    for (const [control, menu] of openers) {
      const opener = page.getByRole("button", { name: control, exact: true });
      await opener.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: menu });
      await expect(dialog).toBeVisible();
      await expectFocusIn(dialog);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(opener, `focus back from ${menu}`).toBeFocused();
    }

    // The shortcut sheet keeps Tab to itself, and hands focus back.
    const captions = page.getByRole("button", {
      name: "Captions",
      exact: true,
    });
    await captions.focus();
    await page.keyboard.press("?");
    const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(sheet).toBeVisible();
    await expectTabStaysIn(page, sheet);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(captions).toBeFocused();

    // A channel changed from the drawer with the arrow keys.
    await page.getByRole("button", { name: "Channels", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expectFocusIn(channelDrawer(page));
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expectWatching(page, second);
    // Focus is not lost with the drawer.
    await expect.poll(() => seenFocus(page)).toBe(true);

    // And by its number.
    await page.keyboard.type(first.number);
    await expectWatching(page, first);
    await expect.poll(() => seenFocus(page)).toBe(true);
  });

  test("a channel that cannot be had keeps focus in its prompt, and hands it back", async ({
    page,
  }) => {
    const [first, second] = [channelAt(harness, 0), channelAt(harness, 1)];
    await harness.device.control("setReception", second.number, "tune-failed");
    await page.goto(harness.link);
    await expectWatching(page, first);

    const channels = page.getByRole("button", {
      name: "Channels",
      exact: true,
    });
    await channels.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    const prompt = page.getByRole("dialog", {
      name: `${second.number} isn't available right now`,
    });
    await expect(prompt).toBeVisible({ timeout: 30_000 });
    await expectFocusIn(prompt);
    await expectTabStaysIn(page, prompt);
    await prompt
      .getByRole("button", { name: `Stay on ${first.number}` })
      .focus();
    await page.keyboard.press("Enter");
    await expect(prompt).toBeHidden();
    await expect.poll(() => seenFocus(page)).toBe(true);
    await expectWatching(page, first);
  });

  test("the tuning handoff moves nothing when less motion is asked for, and plays otherwise", async ({
    browser,
  }) => {
    const first = channelAt(harness, 0);
    for (const reducedMotion of ["reduce", "no-preference"] as const) {
      const context = await browser.newContext({ reducedMotion });
      harness.follow(context);
      try {
        const page = await context.newPage();
        await page.addInitScript(recordMotion);
        await page.goto(harness.link);
        await expectWatching(page, first);
        const moved = await page.evaluate(() => window.moved ?? []);
        if (reducedMotion === "reduce") expect(moved).toEqual([]);
        else expect(moved).not.toEqual([]);
      } finally {
        await context.close();
      }
    }
  });
});

test.describe("The live page, asking whether anyone is still watching", () => {
  const harness = useHarness({
    homeServer: { IDLE_TIMEOUT_MS: "5000", IDLE_GRACE_MS: "12000" },
  });

  test("Still watching? keeps focus to itself until it is answered", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const first = channelAt(harness, 0);
    await page.goto(harness.link);
    await expect(
      page.getByText(new RegExp(`^Live\\s*${escaped(first.number)} `)),
    ).toBeVisible({ timeout: 60_000 });

    const asked = page.getByRole("dialog", { name: "Still watching?" });
    await expect(asked).toBeVisible({ timeout: 20_000 });
    await expectFocusIn(asked);
    await expectTabStaysIn(page, asked);
    await asked.getByRole("button", { name: "Keep watching" }).focus();
    await page.keyboard.press("Enter");
    await expect(asked).toBeHidden();
    // Nothing had focus before it, so the next Tab starts from the top.
    await page.keyboard.press("Tab");
    await expect.poll(() => seenFocus(page)).toBe(true);
  });
});

declare global {
  interface Window {
    /** What has moved on the page, as `recordMotion` saw it. */
    moved?: string[];
  }
}

/**
 * Runs in the page before its own scripts. Notes every animation started
 * from script, and every animation or transition the browser is playing,
 * looked at every 50 ms.
 */
function recordMotion() {
  const moved: string[] = (window.moved = []);
  const { animate } = Element.prototype as {
    animate: (
      this: Element,
      ...args: Parameters<Element["animate"]>
    ) => Animation;
  };
  Element.prototype.animate = function (...args) {
    moved.push(`animate on ${this.tagName}`);
    return animate.apply(this, args);
  };
  setInterval(() => {
    for (const animation of document.getAnimations()) {
      moved.push(animation.constructor.name);
    }
  }, 50);
}

/** Whether the viewer can see it: drawn, and not faded out. */
const seen = (control: Locator) =>
  control.evaluate((element) =>
    element.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
    }),
  );

/** Whether the control with focus can be seen. */
const seenFocus = (page: Page) =>
  page.evaluate(
    () =>
      document.activeElement !== document.body &&
      (document.activeElement?.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      }) ??
        false),
  );

/** Tab, pressed a few times, keeps focus inside it. */
async function expectTabStaysIn(page: Page, element: Locator) {
  for (let presses = 0; presses < 4; presses++) {
    await page.keyboard.press("Tab");
    await expectFocusIn(element);
  }
}

/** Focus is on the element or inside it. */
async function expectFocusIn(element: Locator) {
  await expect
    .poll(() => element.evaluate((box) => box.contains(document.activeElement)))
    .toBe(true);
}

/**
 * What axe finds wrong. Its contrast rule is left out: it cannot tell what
 * is behind text on a shade or a picture, which `contrastOverWhite` measures.
 */
async function axe(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page })
    .disableRules(["color-contrast"])
    // In the page itself, rather than finishing in a page of its own each
    // time, which takes several times as long. The scenes have no frames.
    .setLegacyMode()
    .analyze();
  return violations.flatMap(({ id, nodes }) =>
    nodes.map(({ target }) => `${id} at ${target.join(" ")}`),
  );
}

/**
 * Text that holds less than 4.5:1 against what is behind it, with the
 * picture made white: the worst picture for white text. Dark text is only
 * ever on a solid pill.
 */
async function contrastOverWhite(page: Page): Promise<string[]> {
  await page.addStyleTag({
    content: "[data-still][data-on] { background: #fff !important; }",
  });
  // Text with something painted over it is not measured, and not reported
  // either: here that is always on purpose, as under the tuning screen, the
  // number being typed, or the guide's names as its rows scroll under them.
  const { measured } = await contrastOfText(page);
  if (measured.length === 0) return ["no text was measured"];
  return (
    measured
      .filter(({ ratio }) => ratio < 4.5)
      // Rounded down, so one just short of 4.5 does not read as 4.5.
      .map(
        ({ text, ratio }) => `"${text}" is ${Math.floor(ratio * 100) / 100}:1`,
      )
  );
}

/**
 * Runs in the page. Every button, link and tab drawn smaller than 44 by 44
 * pixels, the least a finger can be asked to hit.
 */
function smallTargets(): string[] {
  return Array.from(
    document.querySelectorAll(
      'button, a[href], input, [role="button"], [role="link"], [role="tab"], [role="slider"]',
    ),
  )
    .filter(
      (target) =>
        !target.closest("[inert]") &&
        target.checkVisibility({ visibilityProperty: true }),
    )
    .flatMap((target) => {
      const { width, height } = target.getBoundingClientRect();
      if (width >= 44 && height >= 44) return [];
      const name = (target.getAttribute("aria-label") ?? target.textContent)
        ?.trim()
        .slice(0, 30);
      return [`"${name}" is ${Math.round(width)} by ${Math.round(height)}`];
    });
}

/**
 * Runs in the page. Whatever is moving, or would move when it changes: an
 * animation playing, from CSS or from script, or a transition set on an
 * element.
 */
function moving(): string[] {
  const named = (element: Element) =>
    `${element.tagName.toLowerCase()}.${element.classList[0] ?? ""}`;
  const problems = document.getAnimations().map((animation) => {
    const target = (animation.effect as KeyframeEffect | null)?.target;
    return `${target ? named(target) : "something"} is animated`;
  });
  for (const element of document.querySelectorAll("*")) {
    for (const pseudo of [null, "::before", "::after"]) {
      const { transitionDuration } = getComputedStyle(element, pseudo);
      const lasts = transitionDuration
        .split(",")
        .some((duration) => parseFloat(duration) > 0);
      if (lasts)
        problems.push(`${named(element)}${pseudo ?? ""} has a transition`);
    }
  }
  return [...new Set(problems)];
}

/**
 * Presses Tab until focus comes round again, and says what is wrong:
 *
 * - focus lands on a control the viewer cannot see, or shows no outline;
 * - focus leaves the prompt that is open;
 * - a control the viewer can see and press is never reached. A control in a
 *   list, grid or row of tabs that the arrow keys move along is reached when
 *   another in the same group is;
 *
 * A prompt or the tuning screen holds focus on itself, and needs no outline:
 * it is not a control. Nothing under something that fills the window and
 * takes presses is looked for.
 */
async function tabThrough(page: Page, scene: string): Promise<string[]> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.reachedByTab = new Set();
  });
  const problems: string[] = [];
  for (let presses = 0; presses < 150; presses++) {
    await page.keyboard.press("Tab");
    const step = await page.evaluate(focusStep);
    if (step === "again") break;
    if (step) problems.push(step);
  }
  problems.push(...(await page.evaluate(notReached)));
  // The controls are away in that scene, and the page brings them back as
  // soon as anything is focused (useIdle). The live page is checked for it.
  return scene === "idleCaptions"
    ? problems.filter((problem) => !problem.includes("cannot be seen"))
    : problems;
}

declare global {
  interface Window {
    /** What Tab has reached in this scene so far. */
    reachedByTab: Set<Element>;
  }
}

/** Runs in the page. What is wrong where Tab has just put focus, or "again" once it comes round. */
function focusStep(): string | null {
  const reached = window.reachedByTab;
  const focused = document.activeElement;
  if (!focused || focused === document.body) return null;
  if (reached.has(focused)) return "again";
  reached.add(focused);

  const name = (focused.getAttribute("aria-label") ?? focused.textContent ?? "")
    .trim()
    .slice(0, 30);
  const modal = [...document.querySelectorAll('[aria-modal="true"]')].at(-1);
  if (modal && !modal.contains(focused)) {
    return `Tab left the prompt for "${name}"`;
  }
  // A prompt or the tuning screen holding focus is not a control.
  const holder =
    focused.getAttribute("tabindex") === "-1" &&
    ["dialog", "status"].includes(focused.getAttribute("role") ?? "");
  if (holder) return null;
  if (
    !focused.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
    })
  ) {
    return `"${name}" has focus and cannot be seen`;
  }
  const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(focused);
  const ringed =
    (outlineStyle !== "none" && parseFloat(outlineWidth) > 0) ||
    boxShadow !== "none";
  return ringed ? null : `"${name}" has focus and shows no outline`;
}

/** Runs in the page. Every control the viewer can see and press that Tab never reached. */
function notReached(): string[] {
  const reached = window.reachedByTab;
  const modal = [...document.querySelectorAll('[aria-modal="true"]')].at(-1);
  /** Whether something filling the window and taking presses lies over it. */
  const covered = (element: Element) => {
    const box = element.getBoundingClientRect();
    const x = (box.left + box.right) / 2;
    const y = (box.top + box.bottom) / 2;
    for (
      let at = document.elementFromPoint(x, y);
      at && at !== document.body;
      at = at.parentElement
    ) {
      const { left, top, right, bottom } = at.getBoundingClientRect();
      const fills =
        left <= 0 && top <= 0 && right >= innerWidth && bottom >= innerHeight;
      if (fills && getComputedStyle(at).pointerEvents !== "none") {
        return !at.contains(element);
      }
    }
    return false;
  };
  const controls = document.querySelectorAll(
    'button:not([disabled]), a[href], input:not([disabled]), [role="slider"], [role="tab"]',
  );
  return [...controls]
    .filter(
      (control) =>
        !control.closest("[inert]") &&
        (!modal || modal.contains(control)) &&
        control.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        }),
    )
    .filter((control) => {
      if (reached.has(control)) return false;
      const group = control.closest(
        '[role="list"], [role="grid"], [role="tablist"]',
      );
      if (group && [...reached].some((other) => group.contains(other))) {
        return false;
      }
      control.scrollIntoView({ block: "nearest", inline: "nearest" });
      return !covered(control);
    })
    .map(
      (control) =>
        `Tab never reaches "${(control.getAttribute("aria-label") ?? control.textContent ?? "").trim().slice(0, 30)}"`,
    );
}

interface Piece {
  text: string;
  /** Whether it is in what was just opened, or on the page when nothing is. */
  front: boolean;
  /** How many of the elements around its own also hold measured text. */
  depth: number;
  /** Where it is drawn, in whole pixels: left, top, right, bottom. */
  boxes: [number, number, number, number][];
}

/**
 * The lowest contrast of each piece of text the viewer can see, measured
 * from pictures of the page. In the first the text is left out, which shows
 * what is behind it. In the next each element that holds text is filled with
 * its text colour, which shows that colour as it comes out through every
 * opacity and blur on the way. Each pixel under the text is then compared
 * between the two, and the worst one counts.
 *
 * An element inside another that is filled would show its colour over that
 * fill, not over what is really behind it. So there is a filled picture for
 * each depth of nesting.
 */
async function contrastOfText(page: Page) {
  const { pieces, covered } = await page.evaluate(findText);

  const picture = async () => {
    const png = await page.screenshot({ animations: "disabled", scale: "css" });
    return png.toString("base64");
  };
  // Only the glyphs go, and only the ones being measured: icons and lines in
  // the text colour stay, and so does text showing through from underneath.
  const style = await page.addStyleTag({
    content:
      "[data-contrast-text] { -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; }",
  });
  const behind = await picture();

  const filled: string[] = [];
  const depths = 1 + Math.max(-1, ...pieces.map(({ depth }) => depth));
  for (let depth = 0; depth < depths; depth++) {
    await style.evaluate((tag, depth) => {
      // A shade an element draws behind its own text would lie over the
      // fill, so it goes too.
      tag.textContent = `[data-contrast-text="${depth}"] { background: currentColor !important; text-shadow: none !important; } [data-contrast-text="${depth}"]::before, [data-contrast-text="${depth}"]::after { visibility: hidden !important; }`;
    }, depth);
    filled.push(await picture());
  }

  const measured = await page.evaluate(comparePictures, {
    pieces,
    behind,
    filled,
  });
  return { measured, covered };
}

/**
 * Runs in the page. Lists the text that is drawn with nothing painted over
 * it, one letter at a time, and marks each element holding some with
 * `data-contrast-text`. `covered` is the text in front that has something
 * painted over it all the same.
 */
function findText() {
  // A shade takes no presses, and it still covers what is under it.
  const style = document.createElement("style");
  style.textContent = "* { pointer-events: auto !important; }";
  document.head.append(style);

  /** Whether it paints anything, itself or with a shade drawn before or after it. */
  function paints(element: Element) {
    // A shade faded right out is there, and paints nothing.
    if (!element.checkVisibility({ opacityProperty: true })) return false;
    return [null, "::before", "::after"].some((pseudo) => {
      const { backgroundColor, backgroundImage, content } = getComputedStyle(
        element,
        pseudo,
      );
      if (pseudo && content === "none") return false;
      return (
        backgroundImage !== "none" ||
        !/^transparent$|^rgba\(.*,\s*0\)$/.test(backgroundColor)
      );
    });
  }
  /** Whether an element shows at a point. It is absent where a scroller cuts it off. */
  function seen(element: Element, x: number, y: number) {
    const stack = document.elementsFromPoint(x, y);
    const at = stack.findIndex((hit) => element.contains(hit));
    if (at < 0) return "absent";
    return stack.slice(0, at).some(paints) ? "covered" : "shown";
  }

  const front = document.querySelector('[role="dialog"]') ?? document.body;
  const found: { piece: Piece; holder: Element }[] = [];
  const covered: string[] = [];
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const letter = document.createRange();
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const holder = node.parentElement;
    const text = node.nodeValue ?? "";
    const drawn = holder?.checkVisibility({
      visibilityProperty: true,
      opacityProperty: true,
    });
    if (!holder || !drawn || text.trim() === "") continue;

    // The filled picture fills the holder, so only pixels inside it count.
    // Its outermost pixels may be shared with what is beside it.
    const edge = holder.getBoundingClientRect();
    const boxes: Piece["boxes"] = [];
    let hidden = false;
    for (let at = 0; at < text.length; at++) {
      if (text.charAt(at).trim() === "") continue;
      letter.setStart(node, at);
      letter.setEnd(node, at + 1);
      const glyph = letter.getBoundingClientRect();
      const left = Math.ceil(Math.max(glyph.left, edge.left + 1));
      const top = Math.ceil(Math.max(glyph.top, edge.top + 1));
      const right = Math.floor(Math.min(glyph.right, edge.right - 1));
      const bottom = Math.floor(Math.min(glyph.bottom, edge.bottom - 1));
      if (right <= left || bottom <= top) continue;

      const corners = [
        seen(holder, left + 0.5, top + 0.5),
        seen(holder, right - 0.5, top + 0.5),
        seen(holder, left + 0.5, bottom - 0.5),
        seen(holder, right - 0.5, bottom - 0.5),
      ];
      if (corners.every((corner) => corner === "shown")) {
        boxes.push([left, top, right, bottom]);
      } else if (corners.includes("covered")) {
        hidden = true;
      }
    }

    const inFront = front.contains(holder);
    if (hidden && inFront) covered.push(text.trim());
    if (boxes.length > 0) {
      holder.setAttribute("data-contrast-text", "");
      const piece = { text: text.trim(), front: inFront, depth: 0, boxes };
      found.push({ piece, holder });
    }
  }
  style.remove();

  for (const { piece, holder } of found) {
    const marked = "[data-contrast-text]";
    let around = holder.parentElement?.closest(marked);
    for (; around; around = around.parentElement?.closest(marked))
      piece.depth++;
    holder.setAttribute("data-contrast-text", String(piece.depth));
  }
  return { pieces: found.map(({ piece }) => piece), covered };
}

/**
 * Runs in the page, which is where a PNG can be read without a library.
 * Gives the lowest WCAG contrast ratio found under each piece of text.
 */
async function comparePictures({
  pieces,
  behind,
  filled,
}: {
  pieces: Piece[];
  behind: string;
  filled: string[];
}) {
  async function pixels(png: string) {
    const bytes = Uint8Array.from(atob(png), (byte) => byte.charCodeAt(0));
    const image = await createImageBitmap(
      new Blob([bytes], { type: "image/png" }),
    );
    if (image.width !== innerWidth || image.height !== innerHeight) {
      throw new Error("The picture is not one pixel to one CSS pixel");
    }
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser gave no canvas to read with");
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height).data;
  }
  const under = await pixels(behind);
  const over = await Promise.all(filled.map(pixels));

  /** The relative luminance of the pixel that starts at an index. */
  function luminance(data: Uint8ClampedArray, index: number) {
    const linear = (offset: number) => {
      const channel = (data[index + offset] ?? 0) / 255;
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * linear(0) + 0.7152 * linear(1) + 0.0722 * linear(2);
  }

  return pieces.map(({ text, front, depth, boxes }) => {
    const colour = over[depth];
    if (!colour) throw new Error(`No filled picture for depth ${depth}`);
    let ratio = Infinity;
    for (const [left, top, right, bottom] of boxes) {
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const index = 4 * (y * innerWidth + x);
          const a = luminance(under, index);
          const b = luminance(colour, index);
          ratio = Math.min(
            ratio,
            (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
          );
        }
      }
    }
    return { text, front, ratio };
  });
}
