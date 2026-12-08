import type { ReactNode } from "react";
import prompt from "../prompts/prompt.module.css";
import { cx } from "../ui";
import page from "./page.module.css";

export interface FullPageProps {
  heading: string;
  /** What goes under the heading. */
  children?: ReactNode;
}

/** A black page with the wordmark and one centred column, as drawn. */
export function FullPage({ heading, children }: FullPageProps) {
  return (
    <div className={cx(page.page, prompt.scrim)}>
      <p className={page.wordmark}>Discord TV</p>
      <div className={prompt.column}>
        <h1 className={prompt.heading}>{heading}</h1>
        {children}
      </div>
    </div>
  );
}
