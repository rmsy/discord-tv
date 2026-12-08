import { readFileSync } from "node:fs";

/** The text of one of ticket 1's captures in `fixtures/device/`. */
export function fixture(name: string): string {
  return readFileSync(
    new URL(`./fixtures/device/${name}`, import.meta.url),
    "utf8",
  );
}
