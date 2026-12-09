import { expect, it } from "vitest";

// The Cloudflare plugin redirects `gallery.html` to `gallery`, and Vite then
// answers `gallery` with a file of that name and any of the extensions it
// tries, or with a folder of that name holding an index. A Mac's disk does
// not tell `Gallery.tsx` from `gallery.tsx`, so a component named like its
// page is served in the page's place there. This checks every development
// page under site/src; the site's own page, site/index.html, is not here.
const files = Object.keys(import.meta.glob("./**/*"));
const pages = files.filter((file) => file.endsWith(".html"));

/** The address Vite answers with a script, in lower case; none for others. */
function addressOf(file: string) {
  const script = /^(.+?)(\/index)?\.(mjs|js|mts|ts|jsx|tsx|json)$/.exec(file);
  return script?.[1]?.toLowerCase();
}

it.each(pages)("leaves the address of %s to the page", (page) => {
  const address = page.slice(0, -".html".length).toLowerCase();
  expect(files.filter((file) => addressOf(file) === address)).toEqual([]);
});

it("finds the pages", () => {
  expect(pages).toEqual(
    expect.arrayContaining([
      "./dev/gallery.html",
      "./dev/scene.html",
      "./ui/showcase.html",
      "./video/dev/player.html",
    ]),
  );
});
