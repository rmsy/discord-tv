// Stub left by ticket 32. Ticket 33 replaces the body of this hook and keeps
// what it takes and gives, which is how the pages call it.
import type { Player } from "./usePlayer";

/**
 * The keyboard (P5, D6, D14): every key on the shortcut sheet, and typing a
 * channel number.
 *
 * It takes what the page is about to draw, after `useTracks`, and returns it
 * with the digits typed so far in `state.numberEntry`. A key does its work
 * through `player.actions`. Until ticket 33 it listens for nothing and
 * changes nothing.
 */
export function useShortcuts(player: Player): Player {
  return player;
}
