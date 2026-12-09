import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { frames } from "../site/src/dev/frames";
import { useDevServer } from "./helpers/devServer";
import { contrastOfText, tooFaint } from "./helpers/contrast";
import { channelAt, useHarness } from "./helpers/harness";
import {
  channelDrawer,
  escaped,
  expectWatching,
  unmutePill,
} from "./helpers/page";
import {
  GALLERY,
  sceneAddress,
  sceneAddresses,
  sceneOf,
  showScene,
} from "./helpers/scenes";
import { evaluateWithSeen, seen, type Seen } from "./helpers/seen";
import { tooSmall, touchTargets } from "./helpers/targets";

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

const sizes = frames.filter(({ name }) =>
  ["Desktop", "Phone", "Phone, turned sideways"].includes(name),
);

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
      for (const address of await sceneAddresses(page, devServer.origin, {
        touch,
      })) {
        await showScene(page, address);
        const scene = sceneOf(address);
        const found = {
          motion: await page.evaluate(moving),
          size: tooSmall(await page.evaluate(touchTargets)),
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
    await page.goto(sceneAddress(devServer.origin, "tuning"));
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

/** Whether the control with focus can be seen. */
const seenFocus = (page: Page) =>
  evaluateWithSeen(page, (seen) => {
    const focused = document.activeElement;
    return focused !== null && focused !== document.body && seen(focused);
  });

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
  return tooFaint(measured);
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
    const step = await evaluateWithSeen(page, focusStep);
    if (step === "again") break;
    if (step) problems.push(step);
  }
  problems.push(...(await evaluateWithSeen(page, notReached)));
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
function focusStep(seen: Seen): string | null {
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
  if (!seen(focused)) {
    return `"${name}" has focus and cannot be seen`;
  }
  const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(focused);
  const ringed =
    (outlineStyle !== "none" && parseFloat(outlineWidth) > 0) ||
    boxShadow !== "none";
  return ringed ? null : `"${name}" has focus and shows no outline`;
}

/** Runs in the page. Every control the viewer can see and press that Tab never reached. */
function notReached(seen: Seen): string[] {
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
        seen(control),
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
