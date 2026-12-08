import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import type { ReactNode } from "react";
import { expect } from "vitest";

export const button = (name: string | RegExp) =>
  screen.getByRole("button", { name });

/**
 * Opens a prompt on a page where something else has focus, and checks what
 * every prompt owes the keyboard: focus starts on `startsOn`, Tab goes round
 * from `last` to `first` and back, and closing gives focus back.
 */
export async function expectFocusKept(
  draw: (open: boolean) => ReactNode,
  { startsOn, first, last }: { startsOn: string; first: string; last: string },
) {
  const user = userEvent.setup();
  const page = (open: boolean) => (
    <>
      <button>Elsewhere</button>
      {draw(open)}
    </>
  );
  const { rerender } = render(page(false));
  act(() => button("Elsewhere").focus());

  rerender(page(true));
  expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
  expect(button(startsOn)).toHaveFocus();

  act(() => button(last).focus());
  await user.tab();
  expect(button(first)).toHaveFocus();
  await user.tab({ shift: true });
  expect(button(last)).toHaveFocus();
  act(() => button("Elsewhere").focus());
  expect(screen.getByRole("dialog")).toHaveFocus();

  rerender(page(false));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(button("Elsewhere")).toHaveFocus();
}

/** What axe finds wrong. jsdom lays nothing out, so contrast is left out. */
export async function axeViolations(container: Element) {
  const { violations } = await axe.run(container, {
    rules: { "color-contrast": { enabled: false } },
  });
  return violations.map((violation) => ({
    rule: violation.id,
    nodes: violation.nodes.map((node) => node.html),
  }));
}
