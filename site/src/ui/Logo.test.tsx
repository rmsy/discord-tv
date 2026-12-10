import type { Channel } from "@discord-tv/shared";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { Logo, type LogoProps } from "./Logo";
import styles from "./Logo.module.css";
import css from "./Logo.module.css?raw";
import { findLogos, Logos } from "./logos";

const channels: Pick<Channel, "number" | "logo">[] = [
  { number: "7.1", logo: { id: "wdtv", dark: false } },
  { number: "26.3", logo: { id: "retro", dark: true } },
  { number: "11.1", logo: null },
  // Written before logos: read as none.
  { number: "9.1" },
];
const address = ({ id }: { id: string }) => `https://home.test/logos/${id}.png`;

function draw(props: Omit<LogoProps, "size"> & { size?: LogoProps["size"] }) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Logos value={findLogos(channels, address)}>{children}</Logos>
  );
  return render(<Logo size="lg" {...props} />, { wrapper });
}

const box = (container: HTMLElement) =>
  container.querySelector<HTMLElement>("[data-logo]");

describe("findLogos", () => {
  it("writes each channel's address, and has none for a channel without", () => {
    const address = vi.fn(({ id }: { id: string }) => `/${id}.png`);
    const find = findLogos(channels, address);
    expect(find("7.1")).toEqual({ src: "/wdtv.png", dark: false });
    expect(find("26.3")).toEqual({ src: "/retro.png", dark: true });
    expect(find("11.1")).toBeNull();
    expect(find("9.1")).toBeNull();
    expect(find("99.9")).toBeNull();
    // Once for each logo, when the list is read, not each time one is drawn.
    expect(address).toHaveBeenCalledTimes(2);
  });
});

describe("Logo", () => {
  it("draws the logo in its box, named by the channel", () => {
    const { container } = draw({ channel: "7.1", name: "WDTV" });
    const image = screen.getByRole("img", { name: "WDTV" });
    expect(image).toHaveAttribute("src", "https://home.test/logos/wdtv.png");
    expect(image).not.toHaveClass(styles.dark!);
    expect(image).not.toHaveAttribute("data-dark");
    // The box is the size it is before the image arrives, so nothing moves.
    expect(box(container)).toHaveClass(styles.logo!, styles.lg!);
    expect(image.parentElement).toBe(box(container));
  });

  it("draws a dark logo white", () => {
    draw({ channel: "26.3", name: "Retro" });
    const image = screen.getByRole("img", { name: "Retro" });
    expect(image).toHaveClass(styles.image!, styles.dark!);
    expect(image).toHaveAttribute("data-dark", "true");
    expect(css).toMatch(/\.dark\s*{\s*filter: brightness\(0\) invert\(1\);/);
  });

  it("says nothing more where the name is already said", () => {
    const { container } = draw({ channel: "7.1", name: "WDTV", named: true });
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.querySelector("img")).toHaveAttribute("alt", "");
  });

  it.each(["11.1", "9.1"])(
    "puts the name in its place for %s, which has no logo",
    (channel) => {
      const { container } = draw({ channel, name: "WPBT" });
      expect(container.querySelector("img")).toBeNull();
      const name = screen.getByText("WPBT");
      expect(name).toHaveClass(styles.name!);
      expect(name).not.toHaveAttribute("aria-hidden");
      // In the same box, so a list stays lined up.
      expect(name.parentElement).toBe(box(container));
      expect(box(container)).toHaveClass(styles.lg!);
    },
  );

  it("puts the name in its place when the image cannot be loaded", () => {
    const { container } = draw({ channel: "7.1", name: "WDTV" });
    fireEvent.error(screen.getByRole("img"));
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("WDTV")).toHaveClass(styles.name!);
  });

  it("tries again when the address changes", () => {
    const { container, rerender } = draw({ channel: "7.1", name: "WDTV" });
    fireEvent.error(screen.getByRole("img"));
    rerender(<Logo channel="26.3" name="Retro" size="lg" />);
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "https://home.test/logos/retro.png",
    );
  });

  it("hides the name in its place where the name is already said", () => {
    draw({ channel: "11.1", name: "WPBT", named: true });
    expect(screen.getByText("WPBT")).toHaveAttribute("aria-hidden", "true");
  });

  it("keeps an empty box for a channel the list does not have", () => {
    const { container } = draw({ channel: "99.9", name: null });
    expect(box(container)).toBeEmptyDOMElement();
  });

  it("draws nothing without a logo when asked to leave the name out", () => {
    const { container } = draw({
      channel: "11.1",
      name: "WPBT",
      standIn: false,
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps an empty box when the image fails and the name is left out", () => {
    const { container } = draw({
      channel: "7.1",
      name: "WDTV",
      standIn: false,
    });
    fireEvent.error(screen.getByRole("img"));
    expect(box(container)).toBeEmptyDOMElement();
    expect(box(container)).toHaveClass(styles.lg!);
  });

  it("tries a failed image again with the next list of channels", () => {
    const logo = <Logo channel="7.1" name="WDTV" size="lg" />;
    const first = findLogos(channels, address);
    const { container, rerender } = render(<Logos value={first}>{logo}</Logos>);
    fireEvent.error(screen.getByRole("img"));
    rerender(<Logos value={first}>{logo}</Logos>);
    expect(container.querySelector("img")).toBeNull();
    rerender(<Logos value={findLogos(channels, address)}>{logo}</Logos>);
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "https://home.test/logos/wdtv.png",
    );
  });

  it("has the name in every logo's place with no Logos given", () => {
    render(<Logo channel="7.1" name="WDTV" size="sm" />);
    expect(screen.getByText("WDTV")).toBeInTheDocument();
  });

  it.each([
    ["sm", 40],
    ["md", 48],
    ["lg", 56],
    ["xl", 96],
  ] as const)("makes the %s box %i wide", (size, width) => {
    expect(css).toMatch(
      new RegExp(`\\.${size}\\s*{\\s*--logo-width: ${width}px;`),
    );
  });

  it("makes every box 4:3, with the logo scaled to fit", () => {
    expect(css).toMatch(/height: calc\(var\(--logo-width\) \* 3 \/ 4\)/);
    expect(css).toMatch(/object-fit: contain/);
  });
});
