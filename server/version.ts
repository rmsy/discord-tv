// Which commit this server runs, so anyone can tell without asking Isaac
// (issue 368). The server Mac runs from a git checkout, which its updater
// moves, so git knows. Read once, as the server starts.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

/** The response header that carries the commit on every answer. */
export const VERSION_HEADER = "Home-Server-Version";

const run = promisify(execFile);

/**
 * The full commit checked out in `folder`, or null when git cannot say: not
 * a checkout, or no git. Never throws.
 *
 * @param folder Defaults to this file's own folder, wherever it was started.
 */
export async function readVersion(
  folder: string = import.meta.dirname,
): Promise<string | null> {
  try {
    const { stdout } = await run("git", ["rev-parse", "HEAD"], {
      cwd: folder,
      // A GIT_DIR or GIT_WORK_TREE from whatever started the server, such
      // as a git hook, would name another checkout than this folder's.
      env: Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => !name.startsWith("GIT_"),
        ),
      ),
      timeout: 5_000,
    });
    const commit = stdout.trim();
    return /^[0-9a-f]{40,64}$/.test(commit) ? commit : null;
  } catch {
    return null;
  }
}
