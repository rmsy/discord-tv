/**
 * The sizes every scene is shown at. The desktop frame is the size of the
 * artboards in `design/`, and the phone is an iPhone 14. A frame is a window
 * on this computer, so the phone frames say they are worked by touch.
 *
 * The small window is a friend watching beside Discord. It is worked with a
 * mouse, so it keeps the desktop layout, which has to fit it (D31).
 */
export const frames = [
  { name: "Desktop", width: 1280, height: 800, touch: false },
  { name: "Phone", width: 390, height: 844, touch: true },
  { name: "Phone, turned sideways", width: 844, height: 390, touch: true },
  { name: "Small window", width: 854, height: 480, touch: false },
] as const;
