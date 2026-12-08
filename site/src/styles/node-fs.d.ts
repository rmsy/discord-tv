/*
 * The site's TypeScript project leaves Node's types out, so page code cannot
 * reach for them by accident. The token tests read the stylesheets from disk,
 * because the test runner hands back an empty string for imported CSS. These
 * are the two calls they make, and nothing else of Node's is declared.
 */
declare module "node:fs" {
  export function readFileSync(path: URL, encoding: "utf8"): string;
  export function readdirSync(path: URL): string[];
}
