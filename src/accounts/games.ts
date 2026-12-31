import { teamPath } from "./teams";

/**
 * What the database gives back about games, apart from the exact moments. See "Functions" in
 * docs/design/schedule.md.
 */

export interface GameSummary {
  id: string;
  /** Such as "2027-01-14", as on the calendar where the team is. */
  day: string;
  /** Such as "19:00", as on the clock there. */
  startTime: string;
  location: string;
  opponent: string | null;
  isCancelled: boolean;
  hasStarted: boolean;
}

export interface Game extends GameSummary {
  teamId: string;
  teamName: string;
  timeZone: string;
  isCaptain: boolean;
  notes: string | null;
}

/** What the captain can change about a game, as text, to compare it with another one. */
export const gameContent = ({
  day,
  startTime,
  location,
  opponent,
  notes,
}: Pick<Game, keyof GameErrors>) =>
  JSON.stringify([day, startTime, location, opponent, notes]);

export const gamePath = (teamId: string, id: string) => `${teamPath(teamId)}/games/${id}`;
/** With `after`, the form starts with what is usually the same as for that game. */
export const newGamePath = (teamId: string, after?: string) =>
  `${teamPath(teamId)}/games/new${after ? `?after=${after}` : ""}`;

// Sweden writes a date like "2027-01-14".
const todayIn = (timeZone: string) => new Date().toLocaleDateString("sv-SE", { timeZone });

/**
 * Such as "Thu, Jan 14, 7:00 PM", with the year if it isn't the current one where the team
 * is. Only for the server, because a browser could write it differently.
 */
export function describeStart(
  { day, startTime }: Pick<GameSummary, "day" | "startTime">,
  timeZone: string,
): string {
  const isThisYear = day.slice(0, 4) === todayIn(timeZone).slice(0, 4);
  // These already are what the clock says there, so nothing may shift them.
  const text = new Date(`${day}T${startTime}Z`).toLocaleString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: isThisYear ? undefined : "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  // Keeps "PM" on the same line as the time.
  return text.replace(/\s([AP]M)$/, "\u00a0$1");
}

/** The date a week after a game, or nothing if that has passed too. */
export function weekAfter({ day }: Pick<GameSummary, "day">, timeZone: string): string {
  const next = new Date(Date.parse(day) + 7 * 86_400_000).toISOString().slice(0, 10);
  return next < todayIn(timeZone) ? "" : next;
}

export interface GameErrors {
  day?: string;
  startTime?: string;
  location?: string;
  opponent?: string;
  notes?: string;
}

function isDay(text: string): boolean {
  if (!/^\d{4}-\d\d-\d\d$/.test(text)) return false;
  const moment = new Date(`${text}T00:00Z`);
  // February 30 becomes a day in March.
  return !Number.isNaN(moment.getTime()) && moment.toISOString().startsWith(text);
}

function textError(text: string, maxLength: number): string | undefined {
  // Counts characters the way the database does, so an emoji is one, not two.
  if ([...text].length > maxLength) return `Use at most ${maxLength} characters.`;
  if (/\p{Cc}/u.test(text)) return "This has a character that can't be saved. Type it again.";
}

const hasLetterOrNumber = (text: string) => /[\p{L}\p{Nd}]/u.test(text);

/**
 * Reads the form for a game. Anyone can send anything here, so fields may be missing or
 * files. The database checks the same rules again, and whether the start is in the future.
 */
export function readGame(form: FormData) {
  const text = (field: string) => {
    const value = form.get(field);
    return typeof value === "string" ? value.trim() : "";
  };
  const day = text("day");
  const startTime = text("startTime");
  const location = text("location");
  const opponent = text("opponent");
  // Browsers send the end of a line as two characters.
  const notes = text("notes").replace(/\r\n?/g, "\n");

  const errors: GameErrors = {
    day: isDay(day) ? undefined : "Choose a date.",
    startTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)
      ? undefined
      : "Choose a start time.",
    location:
      textError(location, 100) ??
      (hasLetterOrNumber(location) ? undefined : "Enter a location."),
    opponent:
      textError(opponent, 40) ??
      (opponent === "" || hasLetterOrNumber(opponent)
        ? undefined
        : "Enter a name with a letter or number, or leave this empty."),
    // Only the ends of lines are fine here.
    notes: textError(notes.replaceAll("\n", " "), 500),
  };
  const args = {
    p_day: day,
    p_start_time: startTime,
    p_location: location,
    p_opponent: opponent || null,
    p_notes: notes || null,
  };
  return {
    args,
    content: gameContent({
      day,
      startTime,
      location,
      opponent: args.p_opponent,
      notes: args.p_notes,
    }),
    errors: Object.values(errors).some(Boolean) ? errors : null,
  };
}
