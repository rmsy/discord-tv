import { createContext } from "react";

/**
 * Where a screen wants the captions drawn, in place of over the picture: a
 * layer of its own, the size of the picture, that lies over the shades the
 * chrome is read against. Null, they are drawn over the picture.
 */
export const CaptionLayer = createContext<HTMLElement | null>(null);
