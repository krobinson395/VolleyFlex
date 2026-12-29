import { useSyncExternalStore } from "react";

const neverChanges = () => () => {};

/**
 * Something only the visitor's browser knows, such as its time zone. The server,
 * and the page until it becomes interactive, use `onServer` instead.
 */
export function useBrowserValue(read: () => string, onServer: string): string {
  return useSyncExternalStore(neverChanges, read, () => onServer);
}
