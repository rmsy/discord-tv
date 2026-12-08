import { iconPaths, type IconName } from "./iconPaths";

export interface IconProps {
  name: IconName;
  /** Width and height in pixels. The canvas uses 14, 16, 18 and 20. */
  size?: number;
  /** Fill the shape with the current colour, as a favorite's star is. */
  filled?: boolean;
}

/**
 * One of the Whisper line icons. It is decoration: the control it sits in
 * carries the name.
 */
export function Icon({ name, size = 20, filled = false }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flex: "none" }}
    >
      {iconPaths[name]}
    </svg>
  );
}
