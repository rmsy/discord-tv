import { useState } from "react";
import { PlayerScreen } from "../player/PlayerScreen";
import { Logos } from "../ui";
import { Picture } from "../video";
import { usePlayer } from "./usePlayer";
import { useShortcuts } from "./useShortcuts";
import { useTracks } from "./useTracks";
import { canSetVolume } from "./volume";

export interface PlayerPageProps {
  /** True on a touch screen, such as a tablet. It is `PlayerScreen`'s `touch`. */
  touch: boolean;
}

/**
 * The live page for desktop: `usePlayer` into `PlayerScreen`. The tracks and
 * the keyboard each add their part to what `usePlayer` gives on the way.
 */
export function PlayerPage({ touch }: PlayerPageProps) {
  const [volumeSettable] = useState(canSetVolume);
  const { state, actions, engine, video, logos } = useShortcuts(
    useTracks(usePlayer()),
    { canSetVolume: volumeSettable },
  );
  // Nothing to draw until the home server has answered, or failed to.
  if (!state) return null;
  return (
    <Logos value={logos}>
      <PlayerScreen
        layout="desktop"
        touch={touch}
        state={state}
        actions={actions}
        video={engine && <Picture engine={engine} />}
        presentation={video ?? undefined}
        paused={video?.held}
        canSetVolume={volumeSettable}
      />
    </Logos>
  );
}
