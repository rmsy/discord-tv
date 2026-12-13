// First, so that it reports errors from everything after it.
import "./monitoring/start";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
// The font, the tokens and the page defaults.
import "./ui";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root element");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
