/**
 * The three sizes every scene is shown at. The desktop frame is the size of
 * the artboards in `design/`, and the phone is an iPhone 14. A frame is a
 * window on this computer, so the phone frames say they are worked by touch.
 */
export const frames = [
  { name: "Desktop", width: 1280, height: 800, touch: false },
  { name: "Phone", width: 390, height: 844, touch: true },
  { name: "Phone, turned sideways", width: 844, height: 390, touch: true },
] as const;
