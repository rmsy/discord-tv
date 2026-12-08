// Playwright's WebKit for Linux, which CI uses, now and then stops running
// a page as its video starts (issue 208). The page then answers nothing, and
// the test waits out its timeout. Safari itself plays video another way.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type Browser, type TestInfo } from "@playwright/test";
import { within } from "./processes";

/** A page that has not answered in this long is not going to. */
const FROZEN_AFTER_MS = 5_000;

/**
 * Where the first try of a test leaves word that WebKit froze. The second
 * try runs in a new process, so a file is what joins the two. Playwright
 * empties the folder when a run starts, so word from an earlier run is gone.
 */
const markOf = ({ project, testId }: TestInfo) =>
  join(project.outputDir, `froze-${testId}`);

/**
 * Every page the test has open: its own, and those of any context it made
 * for another viewer.
 */
export const openPages = (browser: Browser) =>
  browser.contexts().flatMap((context) => context.pages());

/**
 * Gives every test of the file, or of the `describe`, one more try when its
 * WebKit page froze, and only then: a test that failed for any other reason
 * fails. Call it once, beside the tests.
 */
export function retryWhenWebKitFreezes() {
  test.describe.configure({ retries: 1 });

  test.beforeEach(async () => {
    const info = test.info();
    if (info.retry === 0) return;
    const froze = await rm(markOf(info)).then(
      () => true,
      () => false,
    );
    if (!froze) {
      throw new Error(
        "Not retried: the first try failed, and not because WebKit froze.",
      );
    }
  });

  test.afterEach(async ({ browser, browserName }) => {
    const info = test.info();
    const failed = info.status !== info.expectedStatus;
    if (browserName !== "webkit" || info.retry > 0 || !failed) return;

    const answered = await Promise.all(
      openPages(browser).map((page) =>
        within(
          FROZEN_AFTER_MS,
          // A page that has closed or crashed has not frozen.
          page.evaluate(() => true).catch(() => true),
          false,
        ),
      ),
    );
    if (answered.every(Boolean)) return;
    console.log(
      `WebKit froze a page of "${info.title}" (issue 208). It gets one more try.`,
    );
    await mkdir(info.project.outputDir, { recursive: true });
    await writeFile(markOf(info), "");
  });
}
