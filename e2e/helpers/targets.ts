// The size of what a finger is asked to hit: 44 by 44 pixels at least.
//
//     expect(tooSmall(await page.evaluate(touchTargets))).toEqual([]);
import { withChecks } from "./seen";

interface Target {
  /** Its label or its words, cut short. */
  name: string;
  width: number;
  height: number;
}

/**
 * Runs in the page. Every button, link, field, tab and slider the viewer can
 * press, with the size it is drawn at. One drawn at no size at all is too
 * small, not hidden; one behind an open prompt cannot be pressed.
 */
export const touchTargets = withChecks(({ named }): Target[] =>
  Array.from(
    document.querySelectorAll(
      'button, a[href], input, [role="button"], [role="link"], [role="tab"], [role="slider"]',
    ),
  )
    .filter(
      (target) =>
        !target.closest("[inert]") &&
        target.checkVisibility({ visibilityProperty: true }),
    )
    .map((target) => {
      const { width, height } = target.getBoundingClientRect();
      return { name: named(target), width, height };
    }),
);

/** Those under 44 by 44 pixels, the least a finger can be asked to hit, in words. */
export const tooSmall = (targets: Target[]) =>
  targets
    .filter(({ width, height }) => width < 44 || height < 44)
    .map(
      ({ name, width, height }) =>
        `"${name}" is ${Math.round(width)} by ${Math.round(height)}`,
    );
