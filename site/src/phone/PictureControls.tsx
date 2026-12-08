import { captionsAudioId } from "../menus/CaptionsAudio";
import type { PlayerChromeProps } from "../player/PlayerChrome";
import { IconButton, type IconButtonProps } from "../ui";
import { opener, type Opening } from "./opener";
import { at } from "./useKeepPlace";

export interface PictureControlsProps extends Opening {
  size?: IconButtonProps["size"];
  actions: Pick<
    PlayerChromeProps["actions"],
    "open" | "close" | "togglePictureInPicture" | "toggleFullScreen"
  >;
  /** How each of the two that open the sheet of tracks looks while it is open. */
  captionsClassName?: string;
  audioClassName?: string;
}

/**
 * The four controls after the sound control, the same in both layouts:
 * "Captions", "Audio track", "Picture in picture" and "Full screen".
 */
export function PictureControls({
  size,
  open,
  actions,
  captionsClassName,
  audioClassName,
}: PictureControlsProps) {
  // One sheet holds the captions and the audio tracks, and either control
  // opens it.
  const tracks = opener("captions-audio", captionsAudioId, { open, actions });
  return (
    <>
      <IconButton
        size={size}
        icon="captions"
        {...at("captions")}
        label="Captions"
        className={captionsClassName}
        {...tracks}
      />
      <IconButton
        size={size}
        icon="audio"
        {...at("audio")}
        label="Audio track"
        className={audioClassName}
        {...tracks}
      />
      <IconButton
        size={size}
        icon="pictureInPicture"
        {...at("pictureInPicture")}
        label="Picture in picture"
        onClick={() => actions.togglePictureInPicture()}
      />
      <IconButton
        size={size}
        icon="fullScreen"
        {...at("fullScreen")}
        label="Full screen"
        onClick={() => actions.toggleFullScreen()}
      />
    </>
  );
}
