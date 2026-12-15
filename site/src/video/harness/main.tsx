import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Harness } from "./Harness";

// Only the browser test builds this page: see vite.config.js beside it. The
// built site has one page, index.html, and never includes this one.
const root = document.getElementById("root");
if (!root) throw new Error("The harness page has no #root element");

createRoot(root).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);
