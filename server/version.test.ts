import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { readVersion } from "./version";

test("is the full commit checked out here", async () => {
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: import.meta.dirname,
    encoding: "utf8",
  }).trim();

  expect(await readVersion()).toBe(head);
});

test("is null outside a git checkout, without throwing", async () => {
  const folder = await mkdtemp(join(tmpdir(), "discord-tv-version-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));

  expect(await readVersion(folder)).toBeNull();
});
