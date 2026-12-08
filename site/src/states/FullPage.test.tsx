import { NOW, scenes } from "@discord-tv/shared/fixtures";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axeViolations } from "../prompts/testing";
import { Offline } from "./Offline";
import { Private } from "./Private";

// The design writes "Last checked 8:52 PM": a clock in Chicago, in English.
vi.mock("../ui/clock", () => ({
  clock: new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    hour: "numeric",
    minute: "2-digit",
  }),
}));

/** Every piece of text on the page, in order. */
const texts = (container: Element) =>
  [...container.querySelectorAll("h1, p, button, span")].map((element) =>
    element.textContent.trim(),
  );

describe("Private (A3)", () => {
  it("says only that the site is private", () => {
    const { container } = render(<Private />);
    expect(
      screen.getByRole("heading", { name: "Sorry, Discord TV is private." }),
    ).toBeVisible();
    expect(texts(container)).toEqual([
      "Discord TV",
      "Sorry, Discord TV is private.",
    ]);
  });

  it("has nowhere to type a passcode", () => {
    const { container } = render(<Private />);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(container.querySelector("input, textarea, form")).toBeNull();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("has nothing axe can find wrong", async () => {
    const { container } = render(<Private />);
    expect(await axeViolations(container)).toEqual([]);
  });
});

describe("Offline (A4, D12)", () => {
  const { offline } = scenes;
  if (offline.access !== "offline") throw new Error("Not the offline scene");

  function draw() {
    const actions = { checkNow: vi.fn() };
    const { container } = render(
      <Offline
        contactName={offline.config.contactName}
        lastCheckedAt={offline.lastCheckedAt}
        actions={actions}
      />,
    );
    return { actions, container };
  }

  it("is built as drawn, naming who to reach out to", () => {
    expect(offline.config.contactName).toBe("Isaac");
    expect(offline.lastCheckedAt).toBe(NOW);
    const { container } = draw();
    expect(
      screen.getByRole("heading", { name: "The TV is off right now" }),
    ).toBeVisible();
    expect(texts(container)).toEqual([
      "Discord TV",
      "The TV is off right now",
      "It should be back soon. Feel free to reach out to Isaac.",
      "Check now",
      "Last checked 8:52 PM",
    ]);
  });

  it("takes the name it is given", () => {
    render(
      <Offline
        contactName="Sam"
        lastCheckedAt={NOW}
        actions={{ checkNow: vi.fn() }}
      />,
    );
    expect(
      screen.getByText(
        "It should be back soon. Feel free to reach out to Sam.",
      ),
    ).toBeVisible();
  });

  it("checks again when asked", async () => {
    const { actions } = draw();
    await userEvent.click(screen.getByRole("button", { name: "Check now" }));
    expect(actions.checkNow).toHaveBeenCalledOnce();
  });

  it("has nowhere to type a passcode", () => {
    const { container } = draw();
    expect(container.querySelector("input, textarea, form")).toBeNull();
  });

  it("has nothing axe can find wrong", async () => {
    const { container } = draw();
    expect(await axeViolations(container)).toEqual([]);
  });
});
