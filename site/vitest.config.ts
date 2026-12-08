import react from "@vitejs/plugin-react";
import { defineProject } from "vitest/config";

// The Cloudflare plugin is left out on purpose: component tests run in jsdom,
// and the Worker is small enough to test as a plain function.
export default defineProject({
  plugins: [react()],
  test: {
    name: "site",
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    // In tests a stylesheet is empty and a CSS module gives stable class
    // names. Only a `?raw` import is read, so a test can check the CSS text.
    css: { include: /\.css\?raw$/ },
  },
});
