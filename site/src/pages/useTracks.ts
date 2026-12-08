import { useEffect, useMemo, useState } from "react";
import type { PlayerActions } from "../player/PlayerScreen";
import type { Player } from "./usePlayer";

/**
 * Puts the caption and audio tracks of the picture into what the page draws,
 * and the viewer's choice of them into the engine (P3, P4).
 *
 * It takes what `usePlayer` gives and returns it with those parts filled in:
 * `state.picture`'s `tracks`, `captionTrack` and `audioTrack`, from
 * `player.video`, and the actions `setCaptionTrack` and `setAudioTrack`,
 * into `player.engine`.
 *
 * Captions on or off is the viewer's choice for as long as the page is open,
 * whatever the channel. With captions on, a channel shows the track the
 * viewer chose when it carries it, and its first caption track otherwise.
 * `captionTrack` names the track showing, so it is null while the channel
 * has none, and the menu then has "Off" chosen.
 */
export function useTracks(player: Player): Player {
  const { state, actions, engine, video } = player;
  /** The viewer's last choice: a caption track, or null for off. */
  const [chosen, setChosen] = useState<string | null>(null);

  const stream = video?.stream ?? null;
  const showing = showingFor(chosen, stream?.tracks.captions ?? []);
  // A caption track is listed only once its first words arrive, so until the
  // channel lists one the engine is told the viewer's own choice: it shows
  // that track the moment it does arrive.
  const forEngine = showing ?? chosen;
  const engineHas = video?.captionTrack;
  useEffect(() => {
    if (engine && engineHas !== undefined && engineHas !== forEngine) {
      engine.setCaptionTrack(forEngine);
    }
  }, [engine, engineHas, forEngine]);

  const withTracks = useMemo<PlayerActions>(
    () => ({
      ...actions,
      setCaptionTrack: setChosen,
      setAudioTrack: (id) => engine?.setAudioTrack(id),
    }),
    [actions, engine],
  );

  return useMemo(() => {
    if (state?.access !== "granted" || !state.picture) {
      return { ...player, actions: withTracks };
    }
    const picture = {
      ...state.picture,
      captionTrack: showing,
      ...(stream && {
        tracks: stream.tracks,
        audioTrack: stream.audioTrack,
      }),
    };
    return { ...player, state: { ...state, picture }, actions: withTracks };
  }, [player, state, stream, showing, withTracks]);
}

/**
 * The track to show: none with captions off, and with them on the one
 * chosen, or else the first listed.
 */
function showingFor(
  chosen: string | null,
  listed: readonly { id: string }[],
): string | null {
  if (chosen === null) return null;
  return (listed.find(({ id }) => id === chosen) ?? listed[0])?.id ?? null;
}
