/** The time zones a team can have: only places, so that daylight saving is right. */

const MAIN_US_ZONES = new Map([
  ["America/New_York", "Eastern (New York)"],
  ["America/Chicago", "Central (Chicago)"],
  ["America/Denver", "Mountain (Denver)"],
  ["America/Phoenix", "Arizona (Phoenix)"],
  ["America/Los_Angeles", "Pacific (Los Angeles)"],
  ["America/Anchorage", "Alaska (Anchorage)"],
  ["Pacific/Honolulu", "Hawaii (Honolulu)"],
]);

/** Refuses UTC, Etc/GMT+7 and the like. The database checks this too, and that it exists. */
export const isPlace = (timeZone: string) =>
  /^(Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific)(\/[A-Z][A-Za-z_-]*)+$/.test(
    timeZone,
  );

export const timeZoneLabel = (timeZone: string) =>
  MAIN_US_ZONES.get(timeZone) ?? timeZone.replaceAll("_", " ");

/** The zones that this browser knows, with `current` even if it has another name for it. */
export function listTimeZones(current?: string) {
  const main = [...MAIN_US_ZONES.keys()];
  const known = new Set(Intl.supportedValuesOf("timeZone").filter(isPlace));
  if (current) known.add(current);
  return { main, others: [...known].filter((zone) => !MAIN_US_ZONES.has(zone)).sort() };
}
