import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { button } from "../prompts/testing";
import { NoSignal, type NoSignalProps } from "./NoSignal";
import { TuneFailed } from "./TuneFailed";

// Both read the same (D11), so both are checked the same way. How the
// prompt itself behaves is checked in prompts/ChannelUnavailable.test.tsx.
describe.each([
  ["No signal", NoSignal],
  ["A failed tune", TuneFailed],
])("%s", (_name, State) => {
  function draw(props: Partial<NoSignalProps> = {}) {
    const actions = { tune: vi.fn(), stay: vi.fn(), open: vi.fn() };
    const { container } = render(
      <State channel="9.1" stayOn="7.1" actions={actions} {...props} />,
    );
    return { actions, container };
  }

  /** Every button as it reads. */
  const buttons = () =>
    screen.getAllByRole("button").map((button) => button.textContent.trim());

  it("is not in the page while it is not showing", () => {
    draw({ channel: null });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("follows the channel unavailable prompt, with no channels to join", () => {
    draw();
    const name = "9.1 isn't available right now";
    expect(screen.getByRole("dialog", { name })).toBeVisible();
    expect(screen.getByRole("heading", { name })).toBeVisible();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(
      screen.queryByText("You can join a channel that is already on."),
    ).not.toBeInTheDocument();
    expect(buttons()).toEqual(["Stay on 7.1", "Try 9.1 again"]);
  });

  it("stays on the channel that is on", async () => {
    const { actions } = draw();
    await userEvent.click(button("Stay on 7.1"));
    expect(actions.stay).toHaveBeenCalledOnce();
    expect(actions.tune).not.toHaveBeenCalled();
  });

  it("tries the channel again", async () => {
    const { actions } = draw();
    await userEvent.click(button("Try 9.1 again"));
    expect(actions.tune).toHaveBeenCalledExactlyOnceWith("9.1");
  });

  it("offers the channels or another try with no channel to stay on", () => {
    draw({ channel: "5.1", stayOn: null });
    expect(buttons()).toEqual(["Channels", "Try again"]);
    expect(button("Channels")).toHaveFocus();
  });
});
