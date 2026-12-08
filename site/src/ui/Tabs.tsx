import type { KeyboardEvent, ReactNode } from "react";
import { cx } from "./cx";
import styles from "./Tabs.module.css";

export interface Tab<Id extends string> {
  id: Id;
  label: string;
}

export interface TabsProps<Id extends string> {
  /**
   * Ties each tab to its panel. Give the same value to the `TabPanel`s, and
   * keep it unique on the page.
   */
  id: string;
  /** What the tabs choose between, such as "Channels". Not shown. */
  label: string;
  tabs: readonly Tab<Id>[];
  selected: Id;
  onSelect: (id: Id) => void;
  className?: string;
}

function tabId(id: string, tab: string) {
  return `${id}-${tab}-tab`;
}

function panelId(id: string, tab: string) {
  return `${id}-${tab}-panel`;
}

/**
 * A row of tabs. Left, Right, Home and End move between them, and the tab
 * that takes focus is selected. Render the selected tab's content in a
 * `TabPanel`.
 */
export function Tabs<Id extends string>({
  id,
  label,
  tabs,
  selected,
  onSelect,
  className,
}: TabsProps<Id>) {
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    // With a modifier the key is the browser's, as in Alt and Left for back.
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const current = tabs.findIndex((tab) => tab.id === selected);
    const last = tabs.length - 1;
    const target = {
      ArrowRight: current === last ? 0 : current + 1,
      ArrowLeft: current <= 0 ? last : current - 1,
      Home: 0,
      End: last,
    }[event.key];
    const next = target === undefined ? undefined : tabs[target];
    if (!next) return;

    // The key is spent here, so a page shortcut on the same key stays quiet.
    event.preventDefault();
    event.stopPropagation();
    onSelect(next.id);
    document.getElementById(tabId(id, next.id))?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      className={cx(styles.tabs, className)}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={tabId(id, tab.id)}
          aria-selected={tab.id === selected}
          aria-controls={panelId(id, tab.id)}
          tabIndex={tab.id === selected ? 0 : -1}
          className={styles.tab}
          onClick={() => onSelect(tab.id)}
          onKeyDown={onKeyDown}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export interface TabPanelProps {
  /** The `id` given to the `Tabs` this panel belongs to. */
  tabsId: string;
  /** The id of the tab that shows this panel. */
  tab: string;
  className?: string;
  children: ReactNode;
}

/** The content of the selected tab. Render only the selected one. */
export function TabPanel({ tabsId, tab, className, children }: TabPanelProps) {
  return (
    <div
      role="tabpanel"
      id={panelId(tabsId, tab)}
      aria-labelledby={tabId(tabsId, tab)}
      className={className}
    >
      {children}
    </div>
  );
}
