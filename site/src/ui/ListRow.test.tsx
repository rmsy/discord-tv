import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ListRow } from "./ListRow";

// The rest of ListRow's tests are in controls.test.tsx.
describe("ListRow's logo", () => {
  it("comes after the number, in the row's name", () => {
    render(
      <ListRow
        lead="5.1"
        logo={<img src="wklb.png" alt="WKLB" />}
        title="City Desk Tonight"
      />,
    );
    const button = screen.getByRole("button", {
      name: "5.1 WKLB City Desk Tonight",
    });
    expect(button).toContainElement(screen.getByRole("img"));
    expect(screen.getByRole("img").parentElement).toHaveTextContent("5.1");
  });

  it("is left out of a row with no lead", () => {
    render(
      <ListRow logo={<img src="wklb.png" alt="WKLB" />} title="City Desk" />,
    );
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("leaves the lead's widths to the row", async () => {
    // The row's sizes set the lead's width. A screen that set it too
    // would drift out of line when the row changed.
    const sheets = import.meta.glob<string>("../**/*.css", {
      query: "?raw",
      import: "default",
    });
    const setting = [];
    for (const [path, load] of Object.entries(sheets)) {
      if (/--lead-(width|size)\s*:/.test(await load())) setting.push(path);
    }
    expect(setting).toEqual(["./ListRow.module.css"]);
  });
});
