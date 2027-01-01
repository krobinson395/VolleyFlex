/**
 * When lineups are generated (LOCK-1): a default for the team, and a time of its own for a single
 * game. See "Times, in part 3b" in docs/design/locking.md.
 */

/** As the database gives it back. Only the field that counts has a value. */
export interface LineupTime {
  when: "day" | "day_before" | "hours_before";
  /** Such as "08:00", as on the clock where the team is. */
  time: string | null;
  hours: number | null;
}

/** Every full hour from 5:00 AM to 11:00 PM. */
export const LINEUP_TIMES = Array.from(
  { length: 19 },
  (_, index) => `${String(index + 5).padStart(2, "0")}:00`,
);
export const LINEUP_HOURS = [1, 2, 3, 4, 6, 12, 24];

/** For comparing two of them, as part of a longer text. */
export const lineupTimeContent = (lineupTime?: LineupTime | null) =>
  lineupTime ? [lineupTime.when, lineupTime.time, lineupTime.hours] : null;

/**
 * Reads the fields for it, which the form for a new team doesn't have. Anyone can send anything
 * here. What isn't a time or a number is left out, and the database then refuses it.
 */
export function readLineupTime(form: FormData) {
  const text = (field: string) => {
    const value = form.get(field);
    return typeof value === "string" ? value : "";
  };
  const when = text("lineupWhen");
  // The other fields keep what was chosen in them while they're hidden.
  const isHours = when === "hours_before";
  const atTime = text("lineupTime");
  const howLong = text("lineupHours");
  const isTime = when !== "team" && !isHours && /^([01]\d|2[0-3]):[0-5]\d$/.test(atTime);
  const time = isTime ? atTime : null;
  const hours = isHours && /^\d\d?$/.test(howLong) ? Number(howLong) : null;
  return {
    args: when ? { p_lineup_when: when, p_lineup_time: time, p_lineup_hours: hours } : {},
    /** `null` also stands for "as usual for the team". */
    lineupTime:
      when && when !== "team" ? { when: when as LineupTime["when"], time, hours } : null,
  };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  ...["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
  ...["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
];

/** Such as "7:00 PM", with a space that keeps "PM" on the same line. */
export function writeTime(time: string): string {
  const [hour, minute] = time.split(":");
  return `${Number(hour) % 12 || 12}:${minute}\u00a0${Number(hour) < 12 ? "AM" : "PM"}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Making one is slow, and the text is worked out on every change in the form.
const clocks = new Map<string, Intl.DateTimeFormat>();

/** How far the clock in a place is ahead of UTC at a moment. */
function offsetAt(moment: number, timeZone: string): number {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    clocks.set(timeZone, clock);
  }
  const part: Record<string, number> = {};
  for (const { type, value } of clock.formatToParts(moment)) part[type] = Number(value);
  const there = Date.UTC(
    part.year,
    part.month - 1,
    part.day,
    part.hour,
    part.minute,
    part.second,
  );
  return there - Math.floor(moment / 1000) * 1000;
}

/**
 * The exact moment of a time on the clock in a place, which is given as if it was in UTC. When the
 * clocks change, a time that is skipped counts as an hour later, and one that happens twice as the
 * second, as in the database.
 */
function momentOf(clock: number, timeZone: string): number {
  const later = offsetAt(clock + DAY, timeZone);
  const moment = clock - later;
  return offsetAt(moment, timeZone) === later
    ? moment
    : clock - offsetAt(clock - DAY, timeZone);
}

interface About {
  timeZone: string;
  /** The one that counts for this game: its own, or else the team's. */
  lineupTime: LineupTime;
  now: Date;
  /** The saved day of a game that has locked already. */
  lockedDay?: string | null;
}

/**
 * What saving a game like this means for its lineup, or `null` if nobody can know yet. The rule is
 * the one of `answers_close_at` in the database, which decides. A list in
 * supabase/tests/lineup_times.test.sql compares the two.
 */
export function describeLineupTime(
  { day, startTime }: { day: string; startTime: string },
  { timeZone, lineupTime, now, lockedDay }: About,
): string | null {
  const midnight = Date.parse(`${day}T00:00Z`);
  const start = Date.parse(`${day}T${startTime}Z`);
  // Also while only a part of the date has been typed.
  if (Number.isNaN(start)) return null;
  const { when, time, hours } = lineupTime;
  const startsAt = momentOf(start, timeZone);
  if (startsAt <= now.getTime()) return null;
  if (day === lockedDay) {
    return "This game has its lineup already. The time only counts if you undo that or move the game to another day.";
  }

  const twoHoursBefore = startsAt - 2 * HOUR;
  const asSet =
    when === "hours_before"
      ? startsAt - Number(hours) * HOUR
      : momentOf(
          midnight - (when === "day_before" ? DAY : 0) + Number(time?.slice(0, 2)) * HOUR,
          timeZone,
        );
  const works =
    now.getTime() < asSet &&
    // Only who chose 1 hour gets less than 2.
    (asSet <= twoHoursBefore || (when === "hours_before" && hours === 1));
  const closesAt = works ? asSet : twoHoursBefore;
  if (closesAt <= now.getTime()) {
    return "There's no time left for answers, so the lineup is generated as soon as you save.";
  }

  const clockOf = (moment: number) =>
    new Date(moment + offsetAt(moment, timeZone)).toISOString();
  const [closingDay, closingTime] = clockOf(closesAt).split("T");
  const text = writeClock(closingDay, closingTime, clockOf(now.getTime()).slice(0, 4));
  return works
    ? `The lineup for this game is generated ${text}. Players can answer until then.`
    : `That time doesn't work for this game, so its lineup is generated ${text}. Players can answer until then.`;
}

/**
 * Such as "Thu, Jan 14, 7:00 PM", with the year if it isn't this one. Written here rather than by
 * `Intl`, so that it's the same in every browser and on the server.
 */
export function writeClock(day: string, time: string, thisYear: string): string {
  const [year, month, date] = day.split("-");
  const weekday = WEEKDAYS[new Date(day).getUTCDay()];
  const text = `${weekday}, ${MONTHS[Number(month) - 1]} ${Number(date)}`;
  return `${text}${year === thisYear ? "" : `, ${Number(year)}`}, ${writeTime(time)}`;
}
