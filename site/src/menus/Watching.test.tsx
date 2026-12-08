import { scenes, type GrantedScene } from "@discord-tv/shared/fixtures";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Watching, WATCHING_MENU_ID, type WatchingProps } from "./Watching";

/** The menu as `PlayerScreen` draws it for a scene, with actions that note. */
function menu(scene: GrantedScene, changes: Partial<WatchingProps> = {}) {
  const props: WatchingProps = {
    open: true,
    channels: scene.channels,
    viewers: scene.viewers,
    current: scene.picture?.channel ?? null,
    actions: { tune: vi.fn(), close: vi.fn() },
    ...changes,
  };
  return { props, ...render(<Watching {...props} />) };
}

const dialog = () => screen.getByRole("dialog", { name: "Who is watching" });
/** Each row as it is read out: number, title, then the count. */
const rows = () =>
  within(dialog())
    .getAllByRole("button")
    .map((row) => row.textContent.replace(/\s+/g, " "));

it("lists each channel with viewers, the viewer's own first", () => {
  menu(scenes.watching);

  expect(
    screen.getByRole("heading", { name: "5 watching right now" }),
  ).toBeVisible();
  expect(rows()).toEqual([
    "7.1 Friday Night Football 3, with you",
    "5.1 City Desk Tonight 1, join",
    "11.1 Lake Country 1, join",
  ]);
  expect(screen.getByRole("button", { current: true })).toHaveTextContent(
    "7.1",
  );
  // The heading and the rows are all there is: no names, no tuner count.
  expect(dialog().children).toHaveLength(4);
  expect(dialog()).toHaveAttribute("id", WATCHING_MENU_ID);
});

it("shows just the viewer's own row when nobody else is watching", () => {
  menu(scenes.watchingAlone);

  expect(
    screen.getByRole("heading", { name: "1 watching right now" }),
  ).toBeVisible();
  expect(rows()).toEqual(["7.1 Friday Night Football 1, just you"]);
});

it("follows the counts as they change", () => {
  const { props, rerender } = menu(scenes.watching);

  // A friend joins the viewer, 5.1 loses its only viewer and 20.1 gets two.
  rerender(
    <Watching {...props} viewers={{ "7.1": 4, "11.1": 1, "20.1": 2 }} />,
  );
  expect(
    screen.getByRole("heading", { name: "7 watching right now" }),
  ).toBeVisible();
  expect(rows()).toEqual([
    "7.1 Friday Night Football 4, with you",
    "11.1 Lake Country 1, join",
    "20.1 The Long Road 2, join",
  ]);
});

it("asks to tune the channel of another row, and to put the menu away", async () => {
  const { props } = menu(scenes.watching);

  await userEvent.click(screen.getByRole("button", { name: /^5\.1 / }));
  expect(props.actions.tune).toHaveBeenCalledExactlyOnceWith("5.1");
  expect(props.actions.close).toHaveBeenCalledExactlyOnceWith();
});

it("only puts the menu away from the viewer's own row", async () => {
  const { props } = menu(scenes.watching);

  await userEvent.click(screen.getByRole("button", { name: /^7\.1 / }));
  expect(props.actions.close).toHaveBeenCalledExactlyOnceWith();
  expect(props.actions.tune).not.toHaveBeenCalled();
});

it("offers every row to join while there is no picture yet", () => {
  menu(scenes.watching, { current: null });

  // With no row of the viewer's own, the rows keep the order of the list.
  expect(rows()).toEqual([
    "5.1 City Desk Tonight 1, join",
    "7.1 Friday Night Football 3, join",
    "11.1 Lake Country 1, join",
  ]);
  expect(screen.queryByRole("button", { current: true })).toBeNull();
});

it("has a heading and no rows when nobody is watching", () => {
  menu(scenes.watching, { viewers: {}, current: null });

  expect(
    screen.getByRole("heading", { name: "0 watching right now" }),
  ).toBeVisible();
  expect(within(dialog()).queryByRole("button")).toBeNull();
});

it("names the station when the guide has nothing for a channel", () => {
  // In the full lineup 55.12 has no guide data.
  menu(scenes.fullLineupDrawer, { viewers: { "55.12": 2, "5.1": 1 } });

  expect(rows()).toEqual([
    expect.stringMatching(/^5\.1 .+ 1, just you$/),
    "55.12 EMLW 2, join",
  ]);
});

it("keeps a channel that has left the list, last and with no title", () => {
  menu(scenes.watching, { viewers: { "99.9": 2, "5.1": 1, "7.1": 3 } });

  expect(
    screen.getByRole("heading", { name: "6 watching right now" }),
  ).toBeVisible();
  expect(rows()).toEqual([
    "7.1 Friday Night Football 3, with you",
    "5.1 City Desk Tonight 1, join",
    "99.9 2, join",
  ]);
});

it("closes on Esc", async () => {
  const { props } = menu(scenes.watching);

  await userEvent.keyboard("{Escape}");
  expect(props.actions.close).toHaveBeenCalledOnce();
});

it("closes on a press outside", () => {
  const { props } = menu(scenes.watching);

  fireEvent.pointerDown(document.body);
  expect(props.actions.close).toHaveBeenCalledOnce();
});

it("draws nothing while it is closed", () => {
  const { container } = menu(scenes.watching, { open: false });

  expect(container).toBeEmptyDOMElement();
});
