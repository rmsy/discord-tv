import { join } from "node:path";
import js from "@eslint/js";
import { defineConfig, includeIgnoreFile } from "eslint/config";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

// server/ reached by climbing out of a folder, or by its package name. Only
// the text of the import is seen, so a file or folder of e2e's own named
// server is caught too when a folder beside it imports it.
const serverImport = /^([./]*\.\.\/|@discord-tv\/)server(\/|$)/iu;
const serverImportMessage =
  "e2e/ never imports server code: start the home server and the fake device as separate processes. Rename a file or folder of e2e's own that is called server.";

/**
 * Code outside site/src/ui/ reaches the primitives only through the folder's
 * index, which loads the font, the tokens and the page defaults first and so
 * keeps the `base` CSS layer under `ui`. Tests, and test helpers named
 * testing, may also use ui/'s test helpers. `glob` names the linted files
 * without their extension. Only the text of the import is seen, so `up`
 * matches how they write the way to site/src/. `also` names more files in
 * ui/ that they may import.
 */
function primitivesOnlyFromIndex({ glob, ignores = [], up, also = [] }) {
  const tests = [
    `${glob}.test.{ts,tsx}`,
    `${glob.replace(/\*$/u, "testing")}.{ts,tsx}`,
  ];
  return [
    {
      files: [`${glob}.{ts,tsx}`],
      ignores: [...ignores, ...tests],
      rules: importsFromUi(up, also),
    },
    { files: tests, ignores, rules: importsFromUi(up, [...also, "testing"]) },
  ];
}

function importsFromUi(up, also) {
  const allowed = ["index", ...also].join("|");
  const pattern = new RegExp(
    `^${up}(ui/(?!(${allowed})(\\.[jt]sx?)?$).|styles(/|$))`,
    "u",
  );
  const message = "Import the design primitives from site/src/ui.";
  return {
    "no-restricted-imports": [
      "error",
      { patterns: [{ regex: pattern.source, caseSensitive: true, message }] },
    ],
    // import("…") and typeof import("…"), which the rule above does not see.
    "no-restricted-syntax": [
      "error",
      {
        selector: `:matches(ImportExpression, TSImportType) > Literal[value=${pattern}]`,
        message,
      },
    ],
  };
}

export default defineConfig(
  // Lint skips exactly what git and the format check skip.
  includeIgnoreFile([
    join(import.meta.dirname, ".gitignore"),
    join(import.meta.dirname, ".prettierignore"),
  ]),
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  { languageOptions: { parserOptions: { projectService: true } } },
  {
    files: ["site/src/**/*.{ts,tsx}"],
    extends: [
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
      jsxA11y.flatConfigs.recommended,
    ],
    rules: {
      // Captions arrive inside the stream, so there is never a <track> child.
      "jsx-a11y/media-has-caption": "off",
    },
  },
  ...primitivesOnlyFromIndex({ glob: "site/src/*", up: "\\./" }),
  ...primitivesOnlyFromIndex({
    glob: "site/src/*/**/*",
    ignores: ["site/src/ui/**"],
    up: "(\\.\\./)+",
  }),
  // The scene gallery shows the primitives' own showcase.
  ...primitivesOnlyFromIndex({
    glob: "site/src/dev/**/*",
    up: "(\\.\\./)+",
    also: ["Showcase"],
  }),
  {
    // server/core/ stays pure: no I/O, no clock of its own, no environment.
    files: ["server/core/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(?!\\./(?!.*\\.\\.)|@discord-tv/shared(/|$)|zod$)",
              message:
                "server/core/ is pure: it imports only its own files, the contract and zod.",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        {
          name: "process",
          message: "server/core/ is pure: take settings as arguments.",
        },
        { name: "fetch", message: "server/core/ is pure: no I/O." },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "Date",
          property: "now",
          message: "server/core/ is pure: the clock is passed in.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: "server/core/ is pure: the clock is passed in.",
        },
      ],
    },
  },
  {
    // e2e/ is typechecked with the DOM types, which clash with the Node
    // stream and fetch types that server code uses.
    files: ["e2e/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { regex: serverImport.source, message: serverImportMessage },
          ],
        },
      ],
      // import("…") and typeof import("…"), which the rule above does not see.
      "no-restricted-syntax": [
        "error",
        {
          selector: `:matches(ImportExpression, TSImportType) > Literal[value=${serverImport}]`,
          message: serverImportMessage,
        },
      ],
    },
  },
  {
    // Config files gain little from the typed rules, and the plugins above
    // ship no types.
    files: ["**/*.js", "**/*.config.ts"],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
