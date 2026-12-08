/**
 * The sizes every scene is shown at. The desktop frame is the size of the
 * artboards in `design/`, and the phone is an iPhone 14. A frame is a window
 * on this computer, so the phone frames say they are worked by touch.
 *
 * The small window is a friend watching beside Discord, and the narrow one a
 * window pushed to the side of the screen. Both are worked with a mouse, so
 * they keep the desktop layout, which has to fit them (D31).
 */
export const frames = [
  { name: "Desktop", width: 1280, height: 800, touch: false },
  { name: "Phone", width: 390, height: 844, touch: true },
  { name: "Phone, turned sideways", width: 844, height: 390, touch: true },
  { name: "Small window", width: 854, height: 480, touch: false },
  { name: "Narrow window", width: 480, height: 800, touch: false },
] as const;
