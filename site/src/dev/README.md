# The scene gallery

Every fixture scene from `shared/fixtures/`, drawn by `PlayerScreen`. Screen tickets are built and reviewed against it. It is for development only: the built site has one page, `index.html`, and never includes these.

## Opening it

Run `pnpm dev`, then open:

- `/src/dev/gallery.html` for the list of scenes. The scene that is picked shows in five frames: desktop at 1280 by 800, a phone at 390 by 844, the phone turned sideways at 844 by 390, a small desktop window at 854 by 480 and a narrow one at 480 by 800. The two windows keep the desktop layout (D31). `?scene=noSignal` opens on a scene.
- `/src/dev/scene.html?scene=noSignal` for one scene filling the window. This is the page inside each frame, and the one to open at a real window size or to take a screenshot of. Add `&touch` for the phone layouts: a window on a computer is worked with a mouse, so it gets the desktop layout however small it is. Add `&picture=fullScreen`, `&picture=pictureInPicture` or `&picture=neither` for what the browser is doing with the picture, or `&picture=paused` for a picture that is stopped and waits for the viewer, none of which the fixtures can say; the gallery's "The picture" menu does the same for every frame, and keeps it in the gallery's own address.

The name of a scene is its key in `shared/fixtures/scenes.ts`.

Either address works with or without `.html`: the Cloudflare plugin redirects `gallery.html` to `gallery`. So no script beside a development page may share its name in any case, nor may a folder holding an index (`Gallery.tsx` did, and a Mac's case-insensitive disk served it in the page's place). `site/src/pageNames.test.ts` checks every page under `site/src/`.

## What it shows

- Each frame is a page of its own, so viewport units, media queries and safe areas behave as they do in a window of that size. The layout comes from the rule in `App.tsx`, as it does on the live pages.
- A still stands in for the video, with the scene's caption line when it has one.
- Made-up pictures (`logos.ts`) stand in for the channels' logos, a dark one drawn dark so that turning it white shows. A channel with no logo in its fixture shows its name in the logo's place.
- A scene stays as its fixture has it. An action a screen asks for is written to the console and nothing else happens.
- A dashed label is a stub: a screen component that its ticket has not filled yet. The label names the ticket.

## For a screen ticket

- Fill your own stub file and keep its props. They are what `PlayerScreen` passes. If something is missing, stop and raise it instead of editing `PlayerScreen.tsx`.
- `gallery.test.tsx` draws every scene in every frame with the real screen components, so it runs your component against every fixture.
- `e2e/smallWindows.spec.ts` draws every scene in the two small windows in a real browser, and fails if the page scrolls sideways, a control is cut off or cannot be pressed, or two pieces of text lie over each other.
- `PlayerScreen.test.tsx` replaces the screen components with stand-ins. It checks what each one is given and does not depend on what a ticket puts in its file.
