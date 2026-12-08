// Stub left by ticket 9. Ticket 24 replaces the body of this file and keeps
// the props, which are what PlayerScreen passes. If something is missing,
// stop and raise it instead of editing PlayerScreen.

export interface NumberEntryProps {
  /**
   * The digits typed so far, with any period the viewer typed. Null when no
   * number is being entered.
   */
  digits: string | null;
}

/** The channel number as the viewer types it. */
export function NumberEntry({ digits }: NumberEntryProps) {
  if (digits === null) return null;
  return <p data-stub>Channel number entry (ticket 24): {digits}</p>;
}
