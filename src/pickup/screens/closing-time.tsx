"use client";

import { useBrowserValue } from "./use-browser-value";

const format = (closesAt: string, timeZone?: string) =>
  new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone,
  }).format(new Date(closesAt));

/** In the visitor's own time zone, which the server doesn't know. UTC until then. */
export function ClosingTime({ closesAt }: { closesAt: string }) {
  const text = useBrowserValue(() => format(closesAt), format(closesAt, "UTC"));
  return <time dateTime={closesAt}>{text}</time>;
}
