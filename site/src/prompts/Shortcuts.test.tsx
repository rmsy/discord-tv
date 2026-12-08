import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Shortcuts } from "./Shortcuts";
import { axeViolations, button, expectFocusKept } from "./testing";

/** The approved shortcut sheet, copied from ticket 24. */
const sheet = [
  ["M", "Mute or unmute"],
  ["Up / Down", "Volume"],
  ["Left / Right", "Previous or next channel"],
  ["0 to 9", "Type a channel number"],
  ["G", "Guide"],
  ["S", "Favorite this channel"],
  ["C", "Captions"],
  ["A", "Audio track"],
  ["P", "Picture in picture"],
  ["F", "Full screen"],
  ["?", "This list"],
  ["Esc", "Close"],
];

function draw(open = true, canSetVolume?: boolean) {
  const actions = { close: vi.fn() };
  const { container } = render(
    <Shortcuts open={open} actions={actions} canSetVolume={canSetVolume} />,
  );
  return { actions, container };
}

describe("Keyboard shortcuts", () => {
  it("is not in the page until it is opened", () => {
    draw(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("has a heading and a way to close it", () => {
    draw();
    const name = "Keyboard shortcuts";
    expect(screen.getByRole("dialog", { name })).toBeVisible();
    expect(screen.getByRole("heading", { name })).toBeVisible();
    expect(button("Close")).toBeVisible();
  });

  it("lists exactly the keys on the approved sheet, in its order", () => {
    draw();
    const keys = screen.getAllByRole("term");
    const does = screen.getAllByRole("definition");
    expect(
      keys.map((key, index) => [key.textContent, does[index]?.textContent]),
    ).toEqual(sheet);
    // Each key is drawn as a key.
    for (const key of keys) {
      expect(within(key).getByText(key.textContent).tagName).toBe("KBD");
    }
  });

  it("leaves the volume line out where the page cannot set the volume", () => {
    draw(true, false);
    expect(screen.getAllByRole("term").map((key) => key.textContent)).toEqual(
      sheet.map(([keys]) => keys).filter((keys) => keys !== "Up / Down"),
    );
    expect(screen.queryByText("Volume")).toBeNull();
  });

  it("closes from its button", () => {
    const { actions } = draw();
    fireEvent.click(button("Close"));
    expect(actions.close).toHaveBeenCalledExactlyOnceWith();
  });

  it("closes on Esc", async () => {
    const { actions } = draw();
    await userEvent.keyboard("{Escape}");
    expect(actions.close).toHaveBeenCalledExactlyOnceWith();
  });

  it("keeps focus while it is open and gives it back after", async () => {
    await expectFocusKept(
      (open) => <Shortcuts open={open} actions={{ close: vi.fn() }} />,
      { startsOn: "Close", first: "Close", last: "Close" },
    );
  });

  it("passes axe", async () => {
    const { container } = draw();
    expect(await axeViolations(container)).toEqual([]);
  });
});
