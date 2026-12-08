import type { PlayerActions } from "../player/PlayerScreen";
import { IconButton, Scrim } from "../ui";
import prompt from "./prompt.module.css";
import { shortcutList } from "./shortcutList";
import styles from "./Shortcuts.module.css";

export interface ShortcutsProps {
  open: boolean;
  actions: Pick<PlayerActions, "close">;
}

const HEADING = "Keyboard shortcuts";

/** The list of keyboard shortcuts. */
export function Shortcuts({ open, actions }: ShortcutsProps) {
  return (
    <Scrim
      open={open}
      label={HEADING}
      onClose={actions.close}
      strong
      className={prompt.scrim}
    >
      <div className={styles.sheet}>
        <div className={styles.header}>
          <h2 className={styles.heading}>{HEADING}</h2>
          <IconButton
            icon="close"
            label="Close"
            onClick={() => actions.close()}
            data-autofocus
          />
        </div>
        <dl className={styles.list}>
          {shortcutList.map(({ keys, does }) => (
            <div key={keys} className={styles.row}>
              <dt className={styles.keys}>
                <kbd>{keys}</kbd>
              </dt>
              <dd className={styles.does}>{does}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Scrim>
  );
}
