import type { CSSProperties } from "react";
import styles from "./VolumeSlider.module.css";

export interface VolumeSliderProps {
  /** From 0 to 1. */
  volume: number;
  /** Called with the volume the viewer picked, from 0 to 1. */
  onChange: (volume: number) => void;
}

/**
 * How far one press of an arrow key moves the volume, in percent. The
 * keyboard's Up and Down move it as far.
 */
export const VOLUME_STEP = 5;

/** The volume, from 0 to 1, in percent on the step it sits on. */
// eslint-disable-next-line react-refresh/only-export-components -- the keyboard's too
export function percentOf(volume: number): number {
  return Math.round((volume * 100) / VOLUME_STEP) * VOLUME_STEP;
}

/** The keys a slider moves on. The page has shortcuts on some of them. */
const SLIDER_KEYS = /^(Arrow|Page|Home$|End$)/;

/** The short line beside "Mute", with a round thumb at the volume. */
export function VolumeSlider({ volume, onChange }: VolumeSliderProps) {
  // A range input sits only on its steps, so the line and the words follow.
  const percent = percentOf(volume);
  return (
    <input
      type="range"
      aria-label="Volume"
      aria-valuetext={`${percent}%`}
      className={styles.slider}
      min={0}
      max={100}
      step={VOLUME_STEP}
      value={percent}
      style={{ "--volume": percent / 100 } as CSSProperties}
      onChange={(event) => onChange(Number(event.currentTarget.value) / 100)}
      onKeyDown={(event) => {
        // Spent here, so Left does not also change the channel.
        if (SLIDER_KEYS.test(event.key)) event.stopPropagation();
      }}
    />
  );
}
