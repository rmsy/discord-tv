import type { Timestamp } from "@discord-tv/shared";
import type { PlayerActions } from "../player/PlayerScreen";
import prompt from "../prompts/prompt.module.css";
import { cx, formatTime, PillButton } from "../ui";
import { FullPage } from "./FullPage";
import page from "./page.module.css";

export interface OfflineProps {
  /** Who to reach out to. */
  contactName: string;
  /** When the page last tried the home server. */
  lastCheckedAt: Timestamp;
  actions: Pick<PlayerActions, "checkNow">;
}

/** The whole page when the home server does not answer (A4, D12). */
export function Offline({ contactName, lastCheckedAt, actions }: OfflineProps) {
  return (
    <FullPage heading="The TV is off right now">
      <p className={prompt.body}>
        {`It should be back soon. Feel free to reach out to ${contactName}.`}
      </p>
      <div className={cx(prompt.actions, page.check)}>
        <PillButton variant="outline" onClick={() => actions.checkNow()}>
          Check now
        </PillButton>
        <span className={page.checked}>
          {`Last checked ${formatTime(lastCheckedAt)}`}
        </span>
      </div>
    </FullPage>
  );
}
