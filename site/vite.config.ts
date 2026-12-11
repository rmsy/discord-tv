import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * Which build of the site this is: the commit it was built from, or a
 * made-up id where git cannot say. The page and the Worker are built
 * together and both get it, so the Worker names on `/config` the build that
 * every page it served runs, and a page can tell when it runs another
 * ("A newer site" in docs/architecture.md).
 */
function siteBuild() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: import.meta.dirname,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return randomUUID();
  }
}

const build = siteBuild();

export default defineConfig({
  define: { "import.meta.env.SITE_BUILD": JSON.stringify(build) },
  plugins: [
    react(),
    // A variable of whichever environment is built, beside its own.
    cloudflare({
      config: ({ vars }) => ({ vars: { ...vars, SITE_BUILD: build } }),
    }),
  ],
});
