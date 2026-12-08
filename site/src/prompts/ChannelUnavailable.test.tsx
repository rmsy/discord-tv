import { joinableWhenBusy, scenes } from "@discord-tv/shared/fixtures";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  ChannelUnavailable,
  type ChannelUnavailableProps,
} from "./ChannelUnavailable";
import { axeViolations, button, expectFocusKept } from "./testing";

// The viewer is on 7.1, asked for 9.1, and four channels are on.
const { channels, viewers } = scenes.channelUnavailable;
const failure = { channel: "9.1", joinable: joinableWhenBusy };

const prompt = (props: Partial<ChannelUnavailableProps> = {}) => (
  <ChannelUnavailable
    failure={failure}
    channels={channels}
    viewers={viewers}
    current="7.1"
    actions={{ tune: vi.fn(), stay: vi.fn(), open: vi.fn() }}
    {...props}
  />
);

function draw(props: Partial<ChannelUnavailableProps> = {}) {
  const actions = { tune: vi.fn(), stay: vi.fn(), open: vi.fn() };
  const { container } = render(prompt({ actions, ...props }));
  return { actions, container };
}

/** Every button as it reads, with one space between its parts. */
const names = () =>
  screen
    .getAllByRole("button")
    .map((button) => button.textContent.replace(/\s+/g, " ").trim());

describe("Channel unavailable", () => {
  it("is not in the page until a channel cannot be watched", () => {
    draw({ failure: null });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("names the channel and says what the viewer can do", () => {
    draw();
    const name = "9.1 isn't available right now";
    expect(screen.getByRole("dialog", { name })).toBeVisible();
    expect(screen.getByRole("heading", { name })).toBeVisible();
    expect(
      screen.getByText("You can join a channel that is already on."),
    ).toBeVisible();
    expect(screen.getByText("Discord TV")).toBeVisible();
  });

  it("lists the channels that are on, the viewer's own first", () => {
    draw();
    expect(names()).toEqual([
      "7.1 Friday Night Football 3 watching, you are here",
      "5.1 City Desk Tonight 1 watching",
      "11.1 Lake Country 1 watching",
      "20.1 The Long Road 2 watching",
      "Stay on 7.1",
      "Try 9.1 again",
    ]);
  });

  it("asks to tune a listed channel", () => {
    const { actions } = draw();
    fireEvent.click(button(/^11\.1 /));
    expect(actions.tune).toHaveBeenCalledExactlyOnceWith("11.1");
    expect(actions.stay).not.toHaveBeenCalled();
  });

  it("stays when the viewer picks the channel they are on", () => {
    const { actions } = draw();
    fireEvent.click(button(/^7\.1 /));
    expect(actions.stay).toHaveBeenCalledExactlyOnceWith();
    expect(actions.tune).not.toHaveBeenCalled();
  });

  it("names the channels on its two buttons", () => {
    const { actions } = draw();

    fireEvent.click(button("Stay on 7.1"));
    expect(actions.stay).toHaveBeenCalledExactlyOnceWith();

    fireEvent.click(button("Try 9.1 again"));
    expect(actions.tune).toHaveBeenCalledExactlyOnceWith("9.1");
  });

  it("stays on Esc", async () => {
    const { actions } = draw();
    await userEvent.keyboard("{Escape}");
    expect(actions.stay).toHaveBeenCalledExactlyOnceWith();
  });

  it("offers the channels or another try when there is no channel to stay on", async () => {
    const { actions } = draw({ current: null });

    expect(names()).toEqual([
      "5.1 City Desk Tonight 1 watching",
      "7.1 Friday Night Football 3 watching",
      "11.1 Lake Country 1 watching",
      "20.1 The Long Road 2 watching",
      "Channels",
      "Try again",
    ]);
    expect(button("Channels")).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(actions.stay).not.toHaveBeenCalled();
  });

  it("puts itself away and opens the channels", async () => {
    const { actions } = draw({ current: null });
    await userEvent.click(button("Channels"));
    expect(actions.stay).toHaveBeenCalledExactlyOnceWith();
    expect(actions.open).toHaveBeenCalledExactlyOnceWith("drawer");
    expect(actions.tune).not.toHaveBeenCalled();
  });

  it("tries the same channel again when there is no channel to stay on", async () => {
    const { actions } = draw({ current: null });
    await userEvent.click(button("Try again"));
    expect(actions.tune).toHaveBeenCalledExactlyOnceWith("9.1");
    expect(actions.stay).not.toHaveBeenCalled();
    expect(actions.open).not.toHaveBeenCalled();
  });

  it.each([
    ["no channel", []],
    ["only the viewer's own channel", ["7.1"]],
  ])("has no list when %s can be joined", (_name, joinable) => {
    draw({ failure: { channel: "9.1", joinable } });
    expect(names()).toEqual(["Stay on 7.1", "Try 9.1 again"]);
    expect(screen.queryByText(/You can join/)).not.toBeInTheDocument();
  });

  it("falls back to the station when the guide has no title", () => {
    draw({
      channels: channels.map((channel) => ({
        ...channel,
        now: null,
        next: null,
      })),
      viewers: { "7.1": 1 },
    });
    const station = (number: string) =>
      channels.find((channel) => channel.number === number)?.name;
    expect(names().slice(0, 2)).toEqual([
      `7.1 ${station("7.1")} 1 watching, you are here`,
      // On, with nobody counted on it yet.
      `5.1 ${station("5.1")}`,
    ]);
  });

  it("counts the viewer on their own channel before the count does", () => {
    draw({ viewers: {} });
    expect(names()[0]).toBe(
      "7.1 Friday Night Football 1 watching, you are here",
    );
  });

  it("never mentions tuners or says why", () => {
    const { container } = draw();
    expect(container).not.toHaveTextContent(/tuner|busy|because/i);
  });

  it("keeps focus while it is open and gives it back after", async () => {
    await expectFocusKept((open) => prompt(open ? {} : { failure: null }), {
      startsOn: "Stay on 7.1",
      first: "7.1 Friday Night Football 3 watching, you are here",
      last: "Try 9.1 again",
    });
  });

  it("passes axe", async () => {
    const { container } = draw();
    expect(await axeViolations(container)).toEqual([]);
  });
});
