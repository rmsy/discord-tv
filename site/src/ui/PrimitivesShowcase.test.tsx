import { render, screen } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it } from "vitest";
import {
  PrimitivesShowcase,
  type PrimitivesShowcaseProps,
} from "./PrimitivesShowcase";

// jsdom lays nothing out, so axe cannot measure contrast here. Contrast is
// checked from the tokens instead, in `styles/tokens.test.ts`.
const options = { rules: { "color-contrast": { enabled: false } } };

const states: [string, PrimitivesShowcaseProps["open"]][] = [
  ["nothing", []],
  ["the drawer", ["drawer"]],
  ["the guide sheet", ["peek"]],
  ["the popover", ["popover"]],
  ["the phone sheet", ["sheet"]],
  ["the scrim", ["scrim"]],
];

describe("the page showing every primitive", () => {
  it.each(states)("passes axe with %s open", async (_name, open) => {
    const { container } = render(<PrimitivesShowcase open={open} />);
    const { violations } = await axe.run(container, options);
    expect(
      violations.map((violation) => ({
        rule: violation.id,
        nodes: violation.nodes.map((node) => node.html),
      })),
    ).toEqual([]);
  });

  it("names every control", () => {
    render(<PrimitivesShowcase open={["drawer", "popover"]} />);
    const controls = [
      ...screen.getAllByRole("button"),
      ...screen.getAllByRole("tab"),
      ...screen.getAllByRole("progressbar"),
      ...screen.getAllByRole("dialog"),
    ];
    expect(controls.length).toBeGreaterThan(20);
    for (const control of controls) expect(control).toHaveAccessibleName();
  });
});
