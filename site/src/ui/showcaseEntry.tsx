import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Showcase } from "./Showcase";

// Development only: `pnpm dev`, then open /src/ui/showcase.html. The built
// site has one page, index.html, and never includes this one.
const root = document.getElementById("root");
if (!root) throw new Error("showcase.html has no #root element");

createRoot(root).render(
  <StrictMode>
    <Showcase />
  </StrictMode>,
);
