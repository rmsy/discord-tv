import type { StreamTracks } from "@discord-tv/shared";
import { useId, type ReactNode } from "react";
import type { PlayerActions } from "../player/PlayerScreen";
import { ListRow, Popover } from "../ui";
import styles from "./CaptionsAudio.module.css";

export interface CaptionsAudioProps {
  open: boolean;
  /** What the picture carries. There may be no caption tracks. */
  tracks: StreamTracks;
  /** The caption track in use. Null when captions are off. */
  captionTrack: string | null;
  audioTrack: string;
  actions: Pick<PlayerActions, "setCaptionTrack" | "setAudioTrack" | "close">;
}

/** The menu's `id`, for the `aria-controls` of the controls that open it. */
export const captionsAudioId = "captions-audio";

/**
 * The menu that turns captions on or off and picks an audio track. It sits
 * above the controls and stays open while the viewer chooses.
 */
export function CaptionsAudio({
  open,
  actions,
  ...choices
}: CaptionsAudioProps) {
  return (
    <Popover
      open={open}
      label="Captions and audio"
      id={captionsAudioId}
      onClose={actions.close}
      className={styles.menu}
    >
      <TrackChoices {...choices} actions={actions} />
    </Popover>
  );
}

export interface TrackChoicesProps extends Pick<
  CaptionsAudioProps,
  "tracks" | "captionTrack" | "audioTrack"
> {
  actions: Pick<PlayerActions, "setCaptionTrack" | "setAudioTrack">;
}

/**
 * The menu's two columns, "Captions" and "Audio", for whatever holds them:
 * the popover above, or the phone's sheet (ticket 26).
 */
export function TrackChoices({
  tracks,
  captionTrack,
  audioTrack,
  actions,
}: TrackChoicesProps) {
  return (
    <div className={styles.columns}>
      <Column heading="Captions">
        <Choice
          label="Off"
          selected={captionTrack === null}
          onChoose={() => actions.setCaptionTrack(null)}
        />
        {tracks.captions.map((track) => (
          <Choice
            key={track.id}
            label={track.label}
            selected={track.id === captionTrack}
            onChoose={() => actions.setCaptionTrack(track.id)}
          />
        ))}
      </Column>
      <Column heading="Audio">
        {tracks.audio.map((track) => (
          <Choice
            key={track.id}
            label={track.label}
            selected={track.id === audioTrack}
            onChoose={() => actions.setAudioTrack(track.id)}
          />
        ))}
      </Column>
    </div>
  );
}

function Column({
  heading,
  children,
}: {
  heading: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className={styles.column}>
      <h2 id={id} className={styles.heading}>
        {heading}
      </h2>
      {children}
    </div>
  );
}

function Choice({
  label,
  selected,
  onChoose,
}: {
  label: string;
  selected: boolean;
  onChoose: () => void;
}) {
  return (
    <ListRow
      size="option"
      // A long label, such as "Descriptive audio (Spanish)", takes a second
      // line instead of being cut short.
      title={<span className={styles.label}>{label}</span>}
      selected={selected}
      onClick={onChoose}
    />
  );
}
