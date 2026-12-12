import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import iconButtonCss from "./IconButton.module.css?raw";
import { iconNames } from "./iconPaths";
import { ListRow } from "./ListRow";
import { LiveBadge } from "./LiveBadge";
import { PlayButton } from "./PlayButton";
import { PillButton } from "./PillButton";
import { ProgressBar } from "./ProgressBar";
import { TabPanel, Tabs } from "./Tabs";
import { ViewerBadge } from "./ViewerBadge";
import badgeStyles from "./ViewerBadge.module.css";

describe("Icon", () => {
  it.each(iconNames)("draws %s as decoration", (name) => {
    const { container } = render(<Icon name={name} />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg?.childElementCount).toBeGreaterThan(0);
  });

  it("fills the shape when asked", () => {
    const { container } = render(<Icon name="star" filled />);
    expect(container.querySelector("svg")).toHaveAttribute(
      "fill",
      "currentColor",
    );
  });
});

describe.each(["solid", "outline"] as const)("PillButton, %s", (variant) => {
  it("is a button named by its label", () => {
    render(
      <PillButton variant={variant} icon="guide">
        Guide
      </PillButton>,
    );
    const button = screen.getByRole("button", { name: "Guide" });
    expect(button).toHaveAttribute("type", "button");
  });

  it("answers a click, Enter and Space", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <PillButton variant={variant} onClick={onClick}>
        Keep watching
      </PillButton>,
    );

    await user.tab();
    expect(screen.getByRole("button")).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    await user.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(3);
  });
});

describe("IconButton", () => {
  it("takes its name from the label", () => {
    render(<IconButton icon="volume" label="Mute" />);
    expect(screen.getByRole("button", { name: "Mute" })).toBeInTheDocument();
  });

  it("answers the keyboard", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<IconButton icon="captions" label="Captions" onClick={onClick} />);

    await user.tab();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("says when its menu is open and when it is pressed", () => {
    render(
      <>
        <IconButton icon="captions" label="Captions" aria-expanded />
        <IconButton icon="star" label="Favorite" aria-pressed filled />
      </>,
    );
    expect(screen.getByRole("button", { name: "Captions" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("button", { name: "Favorite" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("is underlined while its menu is open", () => {
    const { rerender } = render(
      <IconButton icon="captions" label="Captions" aria-expanded={false} />,
    );
    const button = screen.getByRole("button", { name: "Captions" });
    expect(button).not.toHaveAttribute("data-marked");

    rerender(<IconButton icon="captions" label="Captions" aria-expanded />);
    expect(button).toHaveAttribute("data-marked");
  });

  it("can say its menu is open without the underline", () => {
    render(
      <IconButton
        icon="audio"
        label="Audio track"
        aria-expanded
        mark={false}
      />,
    );
    const button = screen.getByRole("button", { name: "Audio track" });
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button).not.toHaveAttribute("data-marked");
  });

  it("draws the underline only where it says so", () => {
    expect(iconButtonCss).toMatch(
      /\.button\[data-marked\]\s*\{[^}]*box-shadow:/,
    );
    // A rule on `aria-expanded` would underline a button that asked not to be.
    expect(iconButtonCss).not.toContain("[aria-expanded");
  });
});

describe("Tabs", () => {
  const tabs = [
    { id: "all", label: "All channels" },
    { id: "favorites", label: "Favorites" },
    { id: "recent", label: "Recent" },
  ] as const;

  function Example({ onPageKey }: { onPageKey?: () => void }) {
    const [selected, setSelected] =
      useState<(typeof tabs)[number]["id"]>("all");
    return (
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions
      <div onKeyDown={onPageKey}>
        <Tabs
          id="channels"
          label="Channels"
          tabs={tabs}
          selected={selected}
          onSelect={setSelected}
        />
        <TabPanel tabsId="channels" tab={selected}>
          Showing {selected}
        </TabPanel>
      </div>
    );
  }

  const selectedTab = () => screen.getByRole("tab", { selected: true });

  it("is a named tablist with one tab selected", () => {
    render(<Example />);
    const list = screen.getByRole("tablist", { name: "Channels" });
    expect(within(list).getAllByRole("tab")).toHaveLength(3);
    expect(selectedTab()).toHaveAccessibleName("All channels");
  });

  it("names the panel after the selected tab", async () => {
    const user = userEvent.setup();
    render(<Example />);
    expect(
      screen.getByRole("tabpanel", { name: "All channels" }),
    ).toHaveTextContent("Showing all");

    await user.click(screen.getByRole("tab", { name: "Favorites" }));
    expect(
      screen.getByRole("tabpanel", { name: "Favorites" }),
    ).toHaveTextContent("Showing favorites");
    expect(selectedTab()).toHaveAttribute(
      "aria-controls",
      screen.getByRole("tabpanel").id,
    );
  });

  it("is one tab stop, on the selected tab", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Example />
        <button>After</button>
      </>,
    );
    await user.tab();
    expect(selectedTab()).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
  });

  it("moves with Left, Right, Home and End, wrapping at the ends", async () => {
    const user = userEvent.setup();
    render(<Example />);
    await user.tab();

    await user.keyboard("{ArrowRight}");
    expect(selectedTab()).toHaveAccessibleName("Favorites");
    expect(selectedTab()).toHaveFocus();
    await user.keyboard("{End}");
    expect(selectedTab()).toHaveAccessibleName("Recent");
    await user.keyboard("{ArrowRight}");
    expect(selectedTab()).toHaveAccessibleName("All channels");
    await user.keyboard("{ArrowLeft}");
    expect(selectedTab()).toHaveAccessibleName("Recent");
    await user.keyboard("{Home}");
    expect(selectedTab()).toHaveAccessibleName("All channels");
    expect(selectedTab()).toHaveFocus();
  });

  it("leaves a key held with a modifier to the browser", async () => {
    const user = userEvent.setup();
    const onPageKey = vi.fn();
    render(<Example onPageKey={onPageKey} />);
    await user.tab();

    await user.keyboard("{Alt>}{ArrowRight}{/Alt}");
    expect(selectedTab()).toHaveAccessibleName("All channels");
    expect(onPageKey).toHaveBeenCalled();
  });

  it("keeps the keys it uses from the page, and passes on the rest", async () => {
    const user = userEvent.setup();
    const onPageKey = vi.fn();
    render(<Example onPageKey={onPageKey} />);
    await user.tab();

    await user.keyboard("{ArrowRight}{ArrowLeft}{Home}{End}");
    expect(onPageKey).not.toHaveBeenCalled();
    await user.keyboard("g");
    expect(onPageKey).toHaveBeenCalledTimes(1);
  });
});

describe("ProgressBar", () => {
  it("is a named progress bar reporting how far along it is", () => {
    render(<ProgressBar label="Programme progress" value={0.62} />);
    const bar = screen.getByRole("progressbar", {
      name: "Programme progress",
    });
    expect(bar).toHaveAttribute("aria-valuenow", "62");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
  });

  it.each([
    [-1, "0"],
    [7, "100"],
    [NaN, "0"],
  ])("keeps %s inside the bar", (value, shown) => {
    render(<ProgressBar label="Time left" value={value} />);
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      shown,
    );
  });

  it("reports no value while the length of the wait is unknown", () => {
    render(<ProgressBar label="Tuning" />);
    expect(
      screen.getByRole("progressbar", { name: "Tuning" }),
    ).not.toHaveAttribute("aria-valuenow");
  });
});

describe("LiveBadge", () => {
  it("says Live", () => {
    render(<LiveBadge />);
    expect(screen.getByText("Live")).toBeInTheDocument();
  });

  it("says Paused while the picture is stopped", () => {
    render(<LiveBadge paused />);
    expect(screen.getByText("Paused")).toBeInTheDocument();
    expect(screen.queryByText("Live")).not.toBeInTheDocument();
  });
});

describe("PlayButton", () => {
  it("is a button called Play, and its icon is decoration", () => {
    render(<PlayButton />);
    const button = screen.getByRole("button", { name: "Play" });
    expect(button).toHaveAttribute("type", "button");
    expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("answers a press", async () => {
    const onClick = vi.fn();
    render(<PlayButton size="lg" onClick={onClick} />);
    await userEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe("ViewerBadge", () => {
  it("is plain text when there is nothing to open", () => {
    const { container } = render(<ViewerBadge count={5} />);
    expect(container).toHaveTextContent("5 watching");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps the word for screen readers when it shows only the number", () => {
    const { container } = render(<ViewerBadge count={3} compact />);
    expect(container).toHaveTextContent("3 watching");
  });

  // e2e/viewerBadge.spec.ts lays this markup out in a real browser.
  it("holds the hidden word inside the box it is placed from", () => {
    render(<ViewerBadge count={3} compact />);
    const word = screen.getByText("watching");
    expect(word).toHaveClass(badgeStyles.unseen!);
    expect(word.parentElement).toHaveClass(badgeStyles.compact!);
  });

  it("adds a note after the count", () => {
    const { container } = render(
      <ViewerBadge count={3} compact note="you are here" />,
    );
    expect(container).toHaveTextContent("3 watching, you are here");
  });

  it("is a button when it opens something, and answers the keyboard", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<ViewerBadge count={5} aria-expanded={false} onClick={onClick} />);

    const button = screen.getByRole("button", { name: "5 watching" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    await user.tab();
    await user.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("ListRow", () => {
  it("is one button named by everything in the row", () => {
    render(
      <ListRow
        lead="7.1"
        title="Friday Night Football"
        sub="Next at 10:00, Postgame Report"
        meta={<ViewerBadge count={3} compact />}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: "7.1 Friday Night Football Next at 10:00, Postgame Report 3 watching",
      }),
    ).toBeInTheDocument();
  });

  it("renders nothing for a part that is switched off", () => {
    const watching = 0;
    const { container } = render(
      <ListRow
        lead="9.1"
        title="Trivia Night Live"
        sub={null}
        meta={watching > 0 && <ViewerBadge count={watching} compact />}
      />,
    );
    expect(container.querySelectorAll("span:empty")).toHaveLength(0);
  });

  it("passes what a button takes on to its button", () => {
    render(<ListRow lead="5.1" title="City Desk Tonight" data-autofocus />);
    expect(screen.getByRole("button")).toHaveAttribute("data-autofocus");
  });

  it("answers a click and the keyboard", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<ListRow lead="5.1" title="City Desk Tonight" onClick={onClick} />);

    await user.tab();
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it("marks the channel being watched", () => {
    render(
      <>
        <ListRow lead="7.1" title="Friday Night Football" current />
        <ListRow lead="5.1" title="City Desk Tonight" />
      </>,
    );
    expect(
      screen.getByRole("button", { name: /Friday Night Football/ }),
    ).toHaveAttribute("aria-current", "true");
    expect(
      screen.getByRole("button", { name: /City Desk Tonight/ }),
    ).not.toHaveAttribute("aria-current");
  });

  it("says which choice is in use", () => {
    render(
      <>
        <ListRow size="option" title="Off" selected={false} />
        <ListRow size="option" title="English" selected />
      </>,
    );
    expect(screen.getByRole("button", { name: "Off" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "English" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("lets its title wrap only when asked to", () => {
    render(
      <>
        <ListRow size="option" title="Descriptive audio (Spanish)" wrap />
        <ListRow size="option" title="English" />
      </>,
    );
    expect(screen.getByText("Descriptive audio (Spanish)")).toHaveAttribute(
      "data-wrap",
    );
    expect(screen.getByText("English")).not.toHaveAttribute("data-wrap");
  });

  it("keeps a trailing control beside the row, not inside its button", async () => {
    const user = userEvent.setup();
    const onRow = vi.fn();
    const onStar = vi.fn();
    render(
      <ListRow
        lead="9.1"
        title="Trivia Night Live"
        dimmed
        onClick={onRow}
        trailing={
          <IconButton icon="star" label="Favorite 9.1" onClick={onStar} />
        }
      />,
    );

    const row = screen.getByRole("button", { name: /Trivia Night Live/ });
    const star = screen.getByRole("button", { name: "Favorite 9.1" });
    expect(row).not.toContainElement(star);
    await user.click(star);
    expect(onStar).toHaveBeenCalledTimes(1);
    expect(onRow).not.toHaveBeenCalled();
    // A dimmed row is still a row the viewer can choose.
    await user.click(row);
    expect(onRow).toHaveBeenCalledTimes(1);
  });
});
