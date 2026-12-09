import { afterEach, describe, expect, it } from "vitest";
import { handFocusBack } from "./focus";

/** A page with a button, and a layer holding a button, focused. */
function page() {
  document.body.innerHTML =
    '<button id="before">Before</button><div id="layer" tabindex="-1"><button id="inside">Inside</button></div><button id="after">After</button>';
  const get = (id: string) => document.getElementById(id) as HTMLElement;
  return {
    before: get("before"),
    layer: get("layer"),
    inside: get("inside"),
    after: get("after"),
  };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("handFocusBack", () => {
  it("hands focus back to what had it before", () => {
    const { before, layer } = page();
    layer.focus();
    handFocusBack(before, layer);
    expect(before).toHaveFocus();
  });

  it("leaves focus that has gone somewhere else where it is", () => {
    const { before, layer, after } = page();
    after.focus();
    handFocusBack(before, layer);
    expect(after).toHaveFocus();
  });

  it.each([
    ["nothing had focus before", () => document.body],
    ["what had it has left the page", () => document.createElement("button")],
    ["what had it is inside the layer", (inside: HTMLElement) => inside],
  ])(
    "when %s, has the next Tab start from the top of the page",
    (_when, earlier) => {
      const { layer, inside } = page();
      layer.focus();
      const reached: EventTarget[] = [];
      const onFocus = (event: FocusEvent) => reached.push(event.target!);
      document.addEventListener("focusin", onFocus);
      try {
        handFocusBack(earlier(inside), layer);
      } finally {
        document.removeEventListener("focusin", onFocus);
      }
      // Focused and let go, so the browser starts Tab from there.
      expect(reached).toContain(document.body);
      expect(document.body).toHaveFocus();
      expect(document.body).not.toHaveAttribute("tabindex");
    },
  );
});
