import { scenes } from "@discord-tv/shared/fixtures";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chooseLayout } from "../App";
import { frames } from "./frames";
import { SceneGallery } from "./SceneGallery";
import { ScenePage } from "./ScenePage";
import { sceneNames } from "./sceneList";
import { SceneView } from "./SceneView";

describe.each(frames)("the $name frame", ({ width, height, touch }) => {
  const layout = chooseLayout(width, height, touch);

  // These draw the real screen components, so they also check every screen
  // that tickets 19 to 26 fill in against every fixture.
  it.each(sceneNames)("draws the scene %s", (name) => {
    const { container } = render(
      <SceneView scene={scenes[name]} layout={layout} touch={touch} />,
    );
    expect(container.firstElementChild).toHaveAttribute("data-layout", layout);
  });
});

describe("logos", () => {
  it("draws a stand-in for each logo, a dark one dark, and the call letters for a channel with none", () => {
    const { container } = render(
      <SceneView scene={scenes.drawerAll} layout="desktop" touch={false} />,
    );
    const drawer = within(screen.getByRole("dialog", { name: "Channels" }));
    const logo = drawer.getByRole("img", { name: "WDTV" });
    expect(logo.getAttribute("src")).toMatch(/^data:image\/svg\+xml,/);
    expect(drawer.getByRole("img", { name: "Retro" })).toHaveAttribute(
      "data-dark",
      "true",
    );
    const row = drawer.getByRole("button", { name: /^11\.1 / });
    expect(row.querySelector("[data-logo]")).toHaveTextContent("WPBT");
    // The stand-ins are made up; no address of a real logo is used.
    for (const image of container.querySelectorAll("img")) {
      expect(image.getAttribute("src")).toMatch(/^data:/);
    }
  });
});

it("has a frame for each layout, and two small windows that stay desktop", () => {
  expect(
    frames.map(({ width, height, touch }) =>
      chooseLayout(width, height, touch),
    ),
  ).toEqual([
    "desktop",
    "phonePortrait",
    "phoneLandscape",
    "desktop",
    "desktop",
  ]);
});

describe("the gallery", () => {
  const sources = () =>
    screen.getAllByTitle(/: /).map((frame) => frame.getAttribute("src"));

  it("lists every fixture scene", () => {
    render(<SceneGallery />);
    const list = within(screen.getByRole("navigation", { name: "Scenes" }));
    expect(sceneNames.length).toBeGreaterThan(25);
    expect(list.getAllByRole("link")).toHaveLength(sceneNames.length);
    for (const name of sceneNames) {
      expect(
        list.getByRole("link", { name: scenes[name].title }),
      ).toHaveAttribute("href", `?scene=${name}`);
    }
  });

  it("shows the scene in a desktop frame, two phone frames and two small windows", () => {
    render(<SceneGallery initial="noSignal" />);
    expect(screen.getByRole("heading", { name: "No signal" })).toBeVisible();

    const sizes = screen
      .getAllByTitle(/^No signal: /)
      .map((frame) => [
        frame.getAttribute("width"),
        frame.getAttribute("height"),
      ]);
    expect(sizes).toEqual([
      ["1280", "800"],
      ["390", "844"],
      ["844", "390"],
      ["854", "480"],
      ["480", "800"],
    ]);
    // The phone frames are windows on a desktop, so they ask to be touched.
    expect(sources()).toEqual([
      "scene.html?scene=noSignal",
      "scene.html?scene=noSignal&touch",
      "scene.html?scene=noSignal&touch",
      // The small windows are worked with a mouse, so they stay desktop (D31).
      "scene.html?scene=noSignal",
      "scene.html?scene=noSignal",
    ]);
  });

  it("says which screens in design/ draw the scene", () => {
    render(<SceneGallery initial="muted" />);
    expect(
      screen.getByText(/Muted-A\.dc\.html, Phone-player\.dc\.html/),
    ).toBeVisible();
  });

  it("says when design/ does not draw the scene", () => {
    render(<SceneGallery initial="tuneFailed" />);
    expect(screen.getByText(/Not drawn in design/)).toBeVisible();
  });

  it("shows the picture as the browser would have it", async () => {
    render(<SceneGallery initial="playing" />);
    const picture = screen.getByRole("combobox", { name: "The picture" });
    expect(picture).toHaveDisplayValue("In the page");

    await userEvent.selectOptions(picture, "In full screen");
    expect(sources()).toEqual([
      "scene.html?scene=playing&picture=fullScreen",
      "scene.html?scene=playing&touch&picture=fullScreen",
      "scene.html?scene=playing&touch&picture=fullScreen",
      "scene.html?scene=playing&picture=fullScreen",
      "scene.html?scene=playing&picture=fullScreen",
    ]);
    expect(
      screen.getByRole("link", { name: "Open it by itself" }),
    ).toHaveAttribute("href", "scene.html?scene=playing&picture=fullScreen");

    // The address keeps the choice, and changing scene keeps it too.
    expect(location.search).toBe("?scene=playing&picture=fullScreen");
    await userEvent.click(screen.getByRole("link", { name: "No signal" }));
    expect(location.search).toBe("?scene=noSignal&picture=fullScreen");
    expect(sources()[0]).toBe("scene.html?scene=noSignal&picture=fullScreen");

    await userEvent.selectOptions(picture, "In the page");
    expect(sources()[0]).toBe("scene.html?scene=noSignal");
    expect(location.search).toBe("?scene=noSignal");
  });

  it("opens on the picture the address names", () => {
    render(<SceneGallery initial="playing" initialPicture="neither" />);
    expect(
      screen.getByRole("combobox", { name: "The picture" }),
    ).toHaveDisplayValue("In a browser with neither");
    expect(sources()[0]).toBe("scene.html?scene=playing&picture=neither");
  });

  it("changes scene from the list and keeps the address in step", async () => {
    render(<SceneGallery />);
    await userEvent.click(screen.getByRole("link", { name: "Server offline" }));

    expect(sources()[0]).toBe("scene.html?scene=offline");
    expect(
      screen.getByRole("link", { name: "Server offline" }),
    ).toHaveAttribute("aria-current", "page");
    expect(location.search).toBe("?scene=offline");
  });
});

describe("a scene by itself", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** A window the size of a phone, on a computer worked with a mouse. */
  function openPhoneSizedWindow() {
    const page = document.documentElement;
    vi.spyOn(page, "clientWidth", "get").mockReturnValue(390);
    vi.spyOn(page, "clientHeight", "get").mockReturnValue(844);
    // jsdom has no `matchMedia`.
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  }

  it("draws the scene the address names", () => {
    openPhoneSizedWindow();
    const { container } = render(<ScenePage name="playing" />);
    expect(container.firstElementChild).toHaveAttribute(
      "data-layout",
      "desktop",
    );
  });

  it("takes the window for a touch screen when the address asks", () => {
    openPhoneSizedWindow();
    const { container } = render(<ScenePage name="playing" touch />);
    expect(container.firstElementChild).toHaveAttribute(
      "data-layout",
      "phonePortrait",
    );
  });

  it("draws the picture as the address asks", () => {
    openPhoneSizedWindow();
    render(<ScenePage name="playing" picture="fullScreen" />);
    expect(
      screen.getByRole("button", { name: "Exit full screen" }),
    ).toBeVisible();
  });

  it("draws the picture stopped when the address asks", () => {
    openPhoneSizedWindow();
    render(<ScenePage name="playing" picture="paused" />);
    expect(screen.getByRole("button", { name: "Play" })).toBeVisible();
    expect(screen.getByText("Paused")).toBeVisible();
  });

  it("points back to the gallery when there is no such scene", () => {
    openPhoneSizedWindow();
    render(<ScenePage name="nope" />);
    expect(screen.getByText(/no scene called nope/)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "See every scene" }),
    ).toHaveAttribute("href", "gallery.html");
  });
});
