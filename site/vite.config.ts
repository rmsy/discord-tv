import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cloudflare } from "@cloudflare/vite-plugin";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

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

/**
 * The Sentry DSN of the environment being built, from its variables in
 * `wrangler.jsonc`. Only production has one. The Cloudflare plugin reads
 * them in its `config` step, which Vite runs before any plugin's
 * `configEnvironment`.
 */
let sentryDsn = "";

/** Builds that DSN into the page, as `import.meta.env.SENTRY_DSN`. */
const pageDsn: Plugin = {
  name: "discord-tv-sentry-dsn",
  configEnvironment: (name) =>
    name === "client"
      ? { define: { "import.meta.env.SENTRY_DSN": JSON.stringify(sentryDsn) } }
      : undefined,
};

/**
 * Uploads the page's source maps to the site's Sentry project, then leaves
 * them out of the files the Worker serves, and links the release to the
 * commits it brings. Only the deploy workflow has the token, so no other
 * build sends anything. A step that fails warns and lets the deploy go on:
 * the site is more use without readable stack traces than not out at all.
 */
function sourceMaps(authToken: string | undefined) {
  if (!authToken) return [];
  // The plugin's own setting does not reach the Sentry CLI it runs, which
  // would otherwise report its own errors to Sentry.
  process.env.SENTRY_CLI_NO_TELEMETRY = "1";
  const plugins: Plugin[] = sentryVitePlugin({
    org: "moore-media",
    project: "discord-tv-site",
    authToken,
    telemetry: false,
    // The page names its release itself, from SITE_BUILD. Written into the
    // libraries' file, it would change that file's name on every deploy.
    // Sentry's GitHub integration reads the commits from GitHub, so the
    // deploy's shallow checkout is enough; without it, only HEAD is linked.
    // Once the home server reports to Sentry (issue 414), its release has
    // the same name and gets them too. If linking fails, the release is
    // left unfinalized: the warning below beats a failure nobody sees.
    release: { name: build, inject: false, setCommits: { auto: true } },
    sourcemaps: { delete: true },
    errorHandler: (error) => {
      console.warn(`A Sentry step failed: ${error.message}`);
    },
  });
  // The page's files only, not the Worker's.
  return plugins.map((plugin): Plugin => ({
    ...plugin,
    applyToEnvironment: (environment) =>
      environment.name === "client" &&
      (plugin.applyToEnvironment?.(environment) ?? true),
  }));
}

/**
 * The libraries go in a file of their own, loaded with the app when the page
 * opens. That file changes only when a library does, so after most deploys a
 * browser downloads only the app again. Nothing is loaded later, since a
 * page left open across a deploy would ask for a file the Worker no longer
 * serves ("Across versions" in docs/architecture.md).
 */
const LIBRARIES = /[\\/]node_modules[\\/]/;

export default defineConfig({
  define: {
    "import.meta.env.SITE_BUILD": JSON.stringify(build),
    // Leaves Sentry's own debug logging out of the page.
    __SENTRY_DEBUG__: "false",
  },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [{ name: "libraries", test: LIBRARIES }],
            },
          },
        },
      },
    },
  },
  plugins: [
    react(),
    // A variable of whichever environment is built, beside its own.
    cloudflare({
      config: ({ vars }) => {
        sentryDsn = typeof vars?.SENTRY_DSN === "string" ? vars.SENTRY_DSN : "";
        return { vars: { ...vars, SITE_BUILD: build } };
      },
    }),
    pageDsn,
    sourceMaps(process.env.SENTRY_AUTH_TOKEN),
  ],
});
