import { join } from "node:path";
import js from "@eslint/js";
import { defineConfig, includeIgnoreFile } from "eslint/config";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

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
    // Config files gain little from the typed rules, and the plugins above
    // ship no types.
    files: ["**/*.js", "**/*.config.ts"],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
