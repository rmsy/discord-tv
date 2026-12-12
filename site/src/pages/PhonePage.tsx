import { useLayoutEffect, useRef, useState } from "react";
import { PlayerScreen, type PhoneLayout } from "../player/PlayerScreen";
import { Logos } from "../ui";
import { Picture } from "../video";
import { usePlayer } from "./usePlayer";
import { useShortcuts } from "./useShortcuts";
import { useTracks } from "./useTracks";
import { canSetVolume } from "./volume";

export interface PhonePageProps {
  /** It changes when the phone is turned. The page stays mounted, so the picture keeps playing. */
  layout: PhoneLayout;
}

/**
 * The live page for the phone: `usePlayer` into `PlayerScreen`, with `touch`
 * on. It holds the same live state as the desktop page, laid out the phone's
 * way, and turning the phone changes only the layout.
 */
export function PhonePage({ layout }: PhonePageProps) {
  // Where the browser keeps the volume to itself, as an iPhone's does, Up
  // and Down are left off and the shortcut sheet leaves its volume line out.
  const [volumeSettable] = useState(canSetVolume);
  const { state, actions, engine, video, logos } = useShortcuts(
    useTracks(usePlayer()),
    {
      canSetVolume: volumeSettable,
    },
  );

  // Upright, the channels are on the page and no drawer is drawn. A drawer
  // left open sideways is put away as the phone turns upright, before the
  // upright page is painted, so it does not spring back over the picture
  // when the phone is turned again. With nothing on it stays: the channels
  // are what there is to do then.
  const drawerOverPicture =
    state?.access === "granted" &&
    state.open?.panel === "drawer" &&
    (state.picture !== null || state.tuning !== null);
  const { close } = actions;
  const turnedFrom = useRef(layout);
  useLayoutEffect(() => {
    if (turnedFrom.current === layout) return;
    turnedFrom.current = layout;
    if (layout === "phonePortrait" && drawerOverPicture) close();
  }, [layout, drawerOverPicture, close]);

  // Nothing to draw until the home server has answered, or failed to.
  if (!state) return null;
  return (
    <Logos value={logos}>
      <PlayerScreen
        layout={layout}
        touch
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
