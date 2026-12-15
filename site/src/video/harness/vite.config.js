import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Builds the harness page by itself, for the browser test. The site's own
// build never includes it. Run from site/:
//
//     vite build --config src/video/harness/vite.config.js --outDir <folder>
export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  plugins: [react()],
});
