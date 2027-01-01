import type { Answer, ComingPlayer, GameChoices, ListedPlayer } from "./answers";
import {
  lineupTimeContent,
  readLineupTime,
  writeClock,
  type LineupTime,
} from "./lineup-times";
import type { LineupSummary, ListedPlace, OwnPlace } from "./lineups";
import { teamPath } from "./teams";

/**
 * What the database gives back about games. See "Functions" in docs/design/schedule.md and
 * docs/design/lineups.md.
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

/** A game in the team's schedule. */
export interface ListedGame extends GameSummary, LineupSummary {
  /** The reader's own answer, or `null` without one. */
  isComing: boolean | null;
  comingCount: number;
}

/** The next game of a team, for the dashboard. */
export type NextGame = Omit<GameSummary, "isCancelled" | "hasStarted"> &
  Pick<ListedGame, "isComing" | keyof LineupSummary>;

export interface Game extends GameSummary, LineupSummary {
  teamId: string;
  teamName: string;
  timeZone: string;
  isCaptain: boolean;
  notes: string | null;
  /** The exact moment. */
  answersCloseAt: string;
  areAnswersClosed: boolean;
  playerCount: number;
  myAnswer: Answer | null;
  /** From the reader's latest answer on this team that says they're coming. */
  lastChoices: GameChoices | null;
  /** By position, with starters before subs. `null` without one. */
  lineup: ListedPlace[] | null;
  myPlace: OwnPlace | null;
  /** Once the game has locked, whoever is in it, and then everyone else on the team. */
  coming: ComingPlayer[];
  notComing: ListedPlayer[];
  noAnswer: ListedPlayer[];
  /**
   * Only for the captain: whether the miss points or sub counts of anyone in the lineup have
   * changed since it was made. Never after the start.
   */
  haveNumbersChanged?: boolean;
  /**
   * Only for the captain: the exact moment until which they can undo generating the lineup early.
   * `null` if they can't.
   */
  undoUntil?: string | null;
  /** Only for the captain: the game's own time for its lineup, or `null` if it follows the team. */
  lineupTime?: LineupTime | null;
  /** Only for the captain. */
  teamLineupTime?: LineupTime;
}

/** Whether players can still answer. The database decides it again when they do. */
export const takesAnswers = ({
  isCancelled,
  hasStarted,
  areAnswersClosed,
}: Pick<Game, "isCancelled" | "hasStarted" | "areAnswersClosed">) =>
  !isCancelled && !hasStarted && !areAnswersClosed;

/** What the captain can change about a game, as text, to compare it with another one. */
export const gameContent = ({
  day,
  startTime,
  location,
  opponent,
  notes,
  lineupTime,
}: Pick<Game, keyof GameErrors | "lineupTime">) =>
  JSON.stringify([
    day,
    startTime,
    location,
    opponent,
    notes,
    lineupTimeContent(lineupTime),
  ]);

export const gamePath = (teamId: string, id: string) => `${teamPath(teamId)}/games/${id}`;
/** With `after`, the form starts with what is usually the same as for that game. */
export const newGamePath = (teamId: string, after?: string) =>
  `${teamPath(teamId)}/games/new${after ? `?after=${after}` : ""}`;

// Sweden writes a date like "2027-01-14".
const todayIn = (timeZone: string) => new Date().toLocaleDateString("sv-SE", { timeZone });

/**
 * Such as "Thu, Jan 14, 7:00 PM", with the year if it isn't the current one where the team
 * is. Only for the server, whose clock decides which year that is.
 */
export function describeStart(
  { day, startTime }: Pick<GameSummary, "day" | "startTime">,
  timeZone: string,
): string {
  return writeClock(day, startTime, todayIn(timeZone).slice(0, 4));
}

/** When answers for a game close, in the same words. */
export function describeClosing(
  { answersCloseAt }: Pick<Game, "answersCloseAt">,
  timeZone: string,
): string {
  // Sweden writes a moment like "2027-01-14 08:00:00".
  const there = new Date(answersCloseAt).toLocaleString("sv-SE", { timeZone });
  const [day, startTime] = there.split(" ");
  return describeStart({ day, startTime }, timeZone);
}

/**
 * Every place where a team has played or will play, once, with the one of the latest game
 * first. Capitals don't make it another place. `games` are by their start.
 */
export function placesOf(games: Pick<GameSummary, "location">[]): string[] {
  const places = new Map<string, string>();
  for (const { location } of [...games].reverse()) {
    const key = location.toLowerCase();
    if (!places.has(key)) places.set(key, location);
  }
  return [...places.values()];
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

export function isDay(text: unknown): text is string {
  if (typeof text !== "string" || !/^\d{4}-\d\d-\d\d$/.test(text)) return false;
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

/** What the form for a game also sends once the captain knows that a move clears answers. */
export const CLEARS_ANSWERS = "clearsAnswers";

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

  const { args: lineupArgs, lineupTime } = readLineupTime(form);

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
    // From the button that says yes to that.
    p_clears_answers: form.has(CLEARS_ANSWERS),
    ...lineupArgs,
  };
  return {
    args,
    content: gameContent({
      day,
      startTime,
      location,
      opponent: args.p_opponent,
      notes: args.p_notes,
      lineupTime,
    }),
    errors: Object.values(errors).some(Boolean) ? errors : null,
  };
}
