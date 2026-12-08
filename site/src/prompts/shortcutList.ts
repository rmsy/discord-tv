/**
 * The approved shortcut sheet (D6), in the order it is drawn: across, then
 * down. Ticket 33 makes each key do what its line says. The line marked
 * `volume` is left out where the page cannot set the volume.
 */
export const shortcutList = [
  { keys: "M", does: "Mute or unmute" },
  { keys: "Up / Down", does: "Volume", volume: true },
  { keys: "Left / Right", does: "Previous or next channel" },
  { keys: "0 to 9", does: "Type a channel number" },
  { keys: "G", does: "Guide" },
  { keys: "S", does: "Favorite this channel" },
  { keys: "C", does: "Captions" },
  { keys: "A", does: "Audio track" },
  { keys: "P", does: "Picture in picture" },
  { keys: "F", does: "Full screen" },
  { keys: "?", does: "This list" },
  { keys: "Esc", does: "Close" },
] as const;
