import { scenes } from "@discord-tv/shared/fixtures";
import { render, screen } from "@testing-library/react";
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axeViolations } from "../prompts/testing";
import { findLogos, Logos } from "../ui";
import { HANDOFF } from "./motion";
import { stubAnimate, stubReducedMotion } from "./testing";
import { Tuning, type TuningProps } from "./Tuning";

// What PlayerScreen gives it for the tuning scene: 9.1 is WCGO, with
// Trivia Night Live on.
const station = scenes.tuning.channels.find(({ number }) => number === "9.1");
const tuning = {
  number: "9.1",
  name: station?.name ?? null,
  title: station?.now?.title ?? null,
};

/** Draws it, with the logos of the tuning scene's channels. */
function draw(props: TuningProps) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Logos value={findLogos(scenes.tuning.channels, ({ id }) => `/${id}.png`)}>
      {children}
    </Logos>
  );
  const { rerender, container } = render(<Tuning {...props} />, { wrapper });
  return {
    container,
    change: (next: TuningProps) => rerender(<Tuning {...next} />),
  };
}

const status = () => screen.queryByRole("status");

let animate: ReturnType<typeof stubAnimate>;
beforeEach(() => {
  animate = stubAnimate();
});
afterEach(() => {
  animate.restore();
  vi.unstubAllGlobals();
});

describe("Tuning", () => {
  it("is not in the page while no channel is being tuned", () => {
    draw({ tuning: null });
    expect(status()).not.toBeInTheDocument();
  });

  it("shows the channel number, what is on and that it might take a while", () => {
    draw({ tuning });
    expect(screen.getByText("9.1")).toBeVisible();
    expect(screen.getByText("Tuning WCGO, Trivia Night Live")).toBeVisible();
    expect(screen.getByRole("progressbar", { name: "Tuning" })).toBeVisible();
    expect(screen.getByText("This might take a few seconds.")).toBeVisible();
    expect(screen.getByText("Discord TV")).toBeVisible();
  });

  it("shows the channel's logo above its number, saying nothing the line does not", () => {
    const { container } = draw({ tuning });
    const logo = container.querySelector("[data-logo]");
    expect(logo?.querySelector("img")).toHaveAttribute("src", "/wcgo.png");
    expect(logo?.querySelector("img")).toHaveAttribute("alt", "");
    expect(logo).toHaveAttribute("data-logo", "xl");
    expect(logo?.nextElementSibling).toHaveTextContent(/^9\.1$/);
  });

  it("shows nothing in a logo's place for a channel with none", () => {
    const { container } = draw({
      tuning: { number: "11.1", name: "WPBT", title: null },
    });
    expect(container.querySelector("[data-logo]")).toBeNull();
    expect(screen.getAllByText("WPBT", { exact: false })).toHaveLength(1);
  });

  it("is announced without the wordmark, which the top bar already shows", () => {
    draw({ tuning });
    expect(screen.getByText("Discord TV")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("names only the station when the guide has nothing for the channel", () => {
    draw({ tuning: { ...tuning, title: null } });
    expect(screen.getByText("Tuning WCGO")).toBeVisible();
  });

  it("says only that it is tuning for a channel the list does not have", () => {
    draw({ tuning: { number: "44.1", name: null, title: null } });
    expect(screen.getByText("44.1")).toBeVisible();
    expect(screen.getByText("Tuning")).toBeVisible();
  });

  it("follows the channel when another is tuned before the first is ready", () => {
    const { change } = draw({ tuning });
    change({ tuning: { number: "11.1", name: "KLKE", title: null } });
    expect(screen.getByText("11.1")).toBeVisible();
    expect(screen.getByText("Tuning KLKE")).toBeVisible();
  });

  it("fades out with the handoff when the wait ends, then leaves", () => {
    const { change } = draw({ tuning });
    const screenBefore = status();
    change({ tuning: null });

    // Still there, showing what it showed, and out of the viewer's way.
    expect(status()).toBe(screenBefore);
    expect(status()).toHaveTextContent("Tuning WCGO, Trivia Night Live");
    expect(status()).toHaveAttribute("inert");
    expect(animate.played).toEqual([
      expect.objectContaining({
        element: screenBefore,
        keyframes: HANDOFF.text.keyframes,
        options: {
          duration: HANDOFF.text.duration,
          easing: HANDOFF.easing,
          fill: "forwards",
        },
      }),
    ]);

    act(() => animate.played[0]?.finish());
    expect(status()).not.toBeInTheDocument();
  });

  it("comes straight back if a channel is tuned while it fades", () => {
    const { change } = draw({ tuning });
    change({ tuning: null });
    change({ tuning: { number: "11.1", name: "KLKE", title: null } });

    expect(animate.played[0]?.cancel).toHaveBeenCalled();
    expect(status()).not.toHaveAttribute("inert");
    expect(screen.getByText("Tuning KLKE")).toBeVisible();
  });

  it("fades out again when that channel is ready", () => {
    const { change } = draw({ tuning });
    change({ tuning: null });
    change({ tuning: { number: "11.1", name: "KLKE", title: null } });
    change({ tuning: null });

    expect(status()).toHaveTextContent("Tuning KLKE");
    expect(animate.played).toHaveLength(2);
    act(() => animate.played[1]?.finish());
    expect(status()).not.toBeInTheDocument();
  });

  it("with reduced motion, leaves at once", () => {
    stubReducedMotion(true);
    const { change } = draw({ tuning });
    change({ tuning: null });
    expect(animate.played).toEqual([]);
    expect(status()).not.toBeInTheDocument();
  });

  it("keeps the keyboard off the controls it covers, and gives it back", () => {
    const page = (tuned: TuningProps["tuning"]) => (
      <>
        <button>Under</button>
        <Tuning tuning={tuned} />
        <button>Over</button>
      </>
    );
    const { rerender } = render(page(null));
    act(() => screen.getByRole("button", { name: "Under" }).focus());

    rerender(page(tuning));
    expect(status()).toHaveFocus();
    act(() => screen.getByRole("button", { name: "Under" }).focus());
    expect(status()).toHaveFocus();
    // A prompt raised over it is in front, so it may take the keyboard.
    act(() => screen.getByRole("button", { name: "Over" }).focus());
    expect(screen.getByRole("button", { name: "Over" })).toHaveFocus();

    act(() => status()?.focus());
    rerender(page(null));
    expect(screen.getByRole("button", { name: "Under" })).toHaveFocus();
  });

  it("with nothing focused before it, has the next Tab start from the top of the page", () => {
    const { change } = draw({ tuning });
    expect(status()).toHaveFocus();
    const reached: EventTarget[] = [];
    const onFocus = (event: FocusEvent) => reached.push(event.target!);
    document.addEventListener("focusin", onFocus);
    try {
      change({ tuning: null });
    } finally {
      document.removeEventListener("focusin", onFocus);
    }
    // Focused and let go, so the browser starts Tab from there.
    expect(reached).toContain(document.body);
    expect(document.body).toHaveFocus();
    expect(document.body).not.toHaveAttribute("tabindex");
  });

  it("leaves even if the fade never reports its end, by twice its length", () => {
    vi.useFakeTimers();
    try {
      const { change } = draw({ tuning });
      change({ tuning: null });
      act(() => {
        vi.advanceTimersByTime(HANDOFF.text.duration * 2 - 1);
      });
      expect(status()).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(status()).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("has nothing axe can find wrong", async () => {
    const { container } = draw({ tuning });
    expect(await axeViolations(container)).toEqual([]);
  });
});
