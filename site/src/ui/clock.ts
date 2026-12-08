/**
 * The browser's own way of writing a time of day, in the viewer's language
 * and time zone: "8:52 PM" in the US, "20:52" in much of the world. Made
 * once, because the guide writes thousands of times. Tests replace it with
 * one pinned to a language and a time zone.
 */
export const clock = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
