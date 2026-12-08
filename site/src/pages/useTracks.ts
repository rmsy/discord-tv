// Stub left by ticket 32. Ticket 34 replaces the body of this hook and keeps
// what it takes and gives, which is how the pages call it.
import type { Player } from "./usePlayer";

/**
 * Puts the caption and audio tracks of the picture into what the page draws,
 * and the viewer's choice of them into the engine (P3, P4).
 *
 * It takes what `usePlayer` gives and returns it with those parts filled in:
 * `state.picture`'s `tracks`, `captionTrack` and `audioTrack`, from
 * `player.video` and `player.engine`, and the actions `setCaptionTrack` and
 * `setAudioTrack`. Until ticket 34 it changes nothing, so the menu lists no
 * tracks and choosing one does nothing.
 */
export function useTracks(player: Player): Player {
  return player;
}
