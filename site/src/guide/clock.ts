/** Writes a time as the viewer's own clock does, such as "8:52 PM". */
export const clock = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
