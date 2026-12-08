import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

// Placeholder so the build passes. Ticket 9 replaces this file.
const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");

createRoot(root).render(
  <StrictMode>
    <p>Discord TV</p>
  </StrictMode>,
);
