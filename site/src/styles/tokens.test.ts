import fontFaces from "@fontsource-variable/hanken-grotesk/wght.css?raw";
import { describe, expect, it } from "vitest";
import base from "./base.css?raw";
import fonts from "./fonts.css?raw";
import tokens from "./tokens.css?raw";

// The text of every stylesheet, by its path from this folder. The list is
// made when this file loads, so a watching run needs a restart to see a new one.
const stylesheets = import.meta.glob<string>(["./*.css", "../ui/*.css"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// A stylesheet the test runner left out arrives empty and would pass unchecked.
it.each(Object.entries(stylesheets))("%s is read as text", (_file, css) => {
  expect(css).not.toBe("");
});

/** The value of a token as written in the first `:root` block. */
function token(name: string): string {
  const match = new RegExp(`${name}:\\s*([^;]+);`).exec(tokens);
  if (!match?.[1]) throw new Error(`tokens.css has no ${name}`);
  return match[1].replace(/\s+/g, " ").trim();
}

interface Colour {
  rgb: [number, number, number];
  alpha: number;
}

function colour(value: string): Colour {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex) {
    const full = hex.length === 3 ? hex.replace(/./g, "$&$&") : hex;
    const channel = (at: number) => parseInt(full.slice(at, at + 2), 16);
    return { rgb: [channel(0), channel(2), channel(4)], alpha: 1 };
  }
  const parts = /^rgba?\(([^)]+)\)$/.exec(value)?.[1]?.split(",").map(Number);
  const [r, g, b, alpha = 1] = parts ?? [];
  if (r === undefined || g === undefined || b === undefined) {
    throw new Error(`Not a colour: ${value}`);
  }
  return { rgb: [r, g, b], alpha };
}

/** One colour laid over another that is opaque. */
function over(top: Colour, under: Colour): Colour {
  const mix = (i: 0 | 1 | 2) =>
    top.rgb[i] * top.alpha + under.rgb[i] * (1 - top.alpha);
  return { rgb: [mix(0), mix(1), mix(2)], alpha: 1 };
}

function luminance({ rgb }: Colour): number {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG contrast ratio of text on an opaque background. */
function contrast(text: Colour, background: Colour): number {
  const [light, dark] = [luminance(text), luminance(background)].sort(
    (a, b) => b - a,
  ) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/**
 * How black a `linear-gradient` of blacks is at a point along it, from 0 at
 * its start to 1 at its end.
 */
function shadeAt(gradient: string, position: number): Colour {
  const stops = [...gradient.matchAll(/(rgba\([^)]+\))(?: (\d+)%)?/g)].map(
    (stop) => ({
      alpha: colour(stop[1] ?? "").alpha,
      at: stop[2] === undefined ? undefined : Number(stop[2]) / 100,
    }),
  );
  const first = stops[0];
  const last = stops.at(-1);
  if (!first || !last) throw new Error(`Not a gradient: ${gradient}`);
  first.at ??= 0;
  last.at ??= 1;

  let alpha = last.alpha;
  for (const [i, stop] of stops.entries()) {
    const next = stops[i + 1];
    if (stop.at === undefined || next?.at === undefined) continue;
    if (position >= stop.at && position <= next.at) {
      const along = (position - stop.at) / (next.at - stop.at || 1);
      alpha = stop.alpha + (next.alpha - stop.alpha) * along;
      break;
    }
  }
  return { rgb: [0, 0, 0], alpha };
}

const px = (name: string) => parseFloat(token(name));
const white: Colour = { rgb: [255, 255, 255], alpha: 1 };

describe("contrast over a picture", () => {
  const text = colour(token("--color-text"));
  const muted = colour(token("--color-text-muted"));
  const dim = colour(token("--color-text-dim"));

  // Where the last text sits on each shade, as a fraction of the shade.
  const topBarEnd =
    (px("--inset-top") + px("--target")) / px("--shade-top-height");
  const drawerEdge =
    (px("--inset-x") + px("--drawer-width")) / px("--shade-side-width");

  const surfaces: [string, Colour][] = [
    ["--scrim", colour(token("--scrim"))],
    ["--scrim-strong", colour(token("--scrim-strong"))],
    ["--surface-popover", colour(token("--surface-popover"))],
    ["--surface-sheet", colour(token("--surface-sheet"))],
    ["--surface-caption", colour(token("--surface-caption"))],
    ["--shade-bottom, settled", shadeAt(token("--shade-bottom"), 1)],
    ["--shade-sheet, settled", shadeAt(token("--shade-sheet"), 1)],
    ["--shade-side, drawer edge", shadeAt(token("--shade-side"), drawerEdge)],
  ];

  it.each(surfaces)(
    "white and muted text hold 4.5:1 on %s over a white picture",
    (_name, surface) => {
      const behind = over(surface, white);
      expect(contrast(text, behind)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(muted, behind)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("white text holds 4.5:1 across the top bar over a white picture", () => {
    for (const position of [0, topBarEnd / 2, topBarEnd]) {
      const behind = over(shadeAt(token("--shade-top"), position), white);
      expect(contrast(text, behind)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("dim text holds 4.5:1 in the drawer and on a sheet", () => {
    const places = [
      shadeAt(token("--shade-side"), drawerEdge),
      shadeAt(token("--shade-sheet"), 1),
      colour(token("--surface-sheet")),
    ];
    for (const place of places) {
      expect(contrast(dim, over(place, white))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("a programme that is on now keeps its contrast under the tint", () => {
    const behind = over(
      colour(token("--tint")),
      over(shadeAt(token("--shade-sheet"), 1), white),
    );
    expect(contrast(text, behind)).toBeGreaterThanOrEqual(4.5);
  });

  it("the solid pill is black on white", () => {
    expect(
      contrast(
        colour(token("--color-on-solid")),
        colour(token("--color-solid")),
      ),
    ).toBeGreaterThanOrEqual(4.5);
  });
});

describe("touch targets", () => {
  it.each([
    "--target",
    "--target-lg",
    "--row-option",
    "--row-sm",
    "--row-md",
    "--row-lg",
    "--row-xl",
  ])("%s is at least 44px", (name) => {
    expect(px(name)).toBeGreaterThanOrEqual(44);
  });
});

describe("the font", () => {
  it("is Hanken Grotesk from the installed package", () => {
    expect(fonts).toContain(
      '@import "@fontsource-variable/hanken-grotesk/wght.css"',
    );
    expect(fontFaces).toContain("font-family: 'Hanken Grotesk Variable'");
    expect(token("--font-family")).toMatch(/^"Hanken Grotesk Variable"/);
  });

  it("comes from files beside its stylesheet", () => {
    const sources = [...fontFaces.matchAll(/url\(([^)]+)\)/g)].map(
      (match) => match[1],
    );
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) expect(source).toMatch(/^\.\/files\//);
  });

  it("no stylesheet loads anything from another site", () => {
    expect(Object.keys(stylesheets).length).toBeGreaterThan(10);
    for (const [file, css] of Object.entries(stylesheets)) {
      expect(css, file).not.toMatch(/(https?:)?\/\//);
    }
  });
});

describe("the primitives", () => {
  it("take every colour from a token", () => {
    // The page showing every primitive may use colours of its own.
    const showcase = "../ui/PrimitivesShowcase.module.css";
    expect(stylesheets).toHaveProperty([showcase]);
    const primitives = Object.entries(stylesheets).filter(
      ([file]) => file.startsWith("../ui/") && file !== showcase,
    );
    expect(primitives.length).toBeGreaterThan(10);
    for (const [file, css] of primitives) {
      expect(css, file).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    }
  });
});

describe("reduced motion", () => {
  it("stops every animation and transition on the page", () => {
    const reduced = base.slice(base.indexOf("prefers-reduced-motion"));
    expect(reduced).toContain("animation: none !important");
    expect(reduced).toContain("transition: none !important");
  });

  it("every primitive times its motion with a token", () => {
    for (const [file, css] of Object.entries(stylesheets)) {
      const moving = css.match(/^\s*(animation|transition):[^;]+;/gm) ?? [];
      for (const declaration of moving) {
        if (/:\s*none/.test(declaration)) continue;
        expect(declaration, file).toContain("var(--duration-");
      }
    }
  });
});
