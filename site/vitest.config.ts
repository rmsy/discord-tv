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
  },
});
