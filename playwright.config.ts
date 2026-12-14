import { globSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

/**
 * About how many seconds each spec file takes in CI, hooks included, by its
 * path under e2e/. Only for sharing the files out between machines: a figure
 * that is wrong, or a file missing here, makes one machine finish later but
 * never leaves a test out. Measured on GitHub's four-core runners, the slower
 * of Chromium and WebKit.
 */
const SPEC_SECONDS: Record<string, number> = {
  "a11y.spec.ts": 210,
  "viewerSync.spec.ts": 112,
  "videoEngine.spec.ts": 107,
  "phone.spec.ts": 100,
  "watch.spec.ts": 68,
  "smallWindows.spec.ts": 57,
  "features.spec.ts": 48,
  "idle.spec.ts": 45,
  "tracks.spec.ts": 44,
  "stopped.spec.ts": 40,
  "busy.spec.ts": 32,
  "primitives.spec.ts": 30,
  "tracing.spec.ts": 20,
  "wordmark.spec.ts": 18,
  "helpers/harness.spec.ts": 16,
  "logos.spec.ts": 13,
  "access.spec.ts": 12,
  "captionsAudioMenu.spec.ts": 8,
  "playerShades.spec.ts": 4,
  "viewerBadge.spec.ts": 1,
};
/** For a spec not measured yet. */
const NEW_SPEC_SECONDS = 30;

/**
 * The spec files that are other machines' to run, when `E2E_SHARD` is set,
 * such as "2/4": this machine is the second of four. Playwright's own
 * `--shard` shares tests out by how many there are, and a file of quick
 * tests weighs more than a slow one there. Here each file goes in turn,
 * longest first, to the machine with the least to do so far.
 */
function otherShardsSpecs(shard: string | undefined): string[] {
  if (!shard) return [];
  const [current = 0, total = 0] = (/^(\d+)\/(\d+)$/.exec(shard) ?? [])
    .slice(1)
    .map(Number);
  if (current < 1 || current > total) {
    throw new Error(`E2E_SHARD is "${shard}", not a shard such as "2/4"`);
  }
  const seconds = (file: string) => SPEC_SECONDS[file] ?? NEW_SPEC_SECONDS;
  const files = globSync("**/*.spec.ts", {
    cwd: `${import.meta.dirname}/e2e`,
  }).sort((a, b) => seconds(b) - seconds(a) || a.localeCompare(b));
  const loads = Array.from({ length: total }, () => 0);
  const others: string[] = [];
  for (const file of files) {
    const least = loads.indexOf(Math.min(...loads));
    loads[least]! += seconds(file);
    if (least !== current - 1) others.push(file);
  }
  return others;
}

export default defineConfig({
  testDir: "e2e",
  // Only those named: anything else is still run, wherever it falls.
  testIgnore: otherShardsSpecs(process.env.E2E_SHARD).map(
    (file) => `e2e/${file}`,
  ),
  forbidOnly: !!process.env.CI,
  // The built site reads one home server address from /config, so every test
  // shares one home server and its tuners. One worker keeps them apart.
  workers: 1,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // For machines whose Chromium is not the one this Playwright downloads.
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
        },
      },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
    },
  ],
});
