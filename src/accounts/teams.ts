import { nameError } from "@/pickup/entry";
import type { NextGame } from "./games";
import { lineupTimeContent, readLineupTime, type LineupTime } from "./lineup-times";
import type { Numbers } from "./lineups";
import { isPlace } from "./time-zones";

/** What the database gives back about teams. See "Functions" in docs/design/teams.md. */

export interface TeamSummary {
  id: string;
  name: string;
  playerCount: number;
  isCaptain: boolean;
  timeZone: string;
  /** `null` without a game that is still to come. */
  nextGame: NextGame | null;
}

export interface Team {
  id: string;
  name: string;
  timeZone: string;
  isCaptain: boolean;
  /** Only the captain gets it. */
  inviteCode: string | null;
  /** When lineups are generated. Only the captain gets it. */
  lineupTime: LineupTime | null;
  /** In the order they joined. */
  players: Player[];
}

/**
 * The numbers are only there for the reader, and for the captain in everyone's. Nobody has them
 * while games don't lock by themselves and the team has no lineup.
 */
export interface Player extends Partial<Numbers> {
  /** For "Manage". Only the captain gets it, for each other player. */
  id: string | null;
  name: string;
  isCaptain: boolean;
  isYou: boolean;
}

export interface Invite {
  teamName: string;
  captainName: string;
  isFull: boolean;
  /** Only for someone who is on the team already. */
  teamId: string | null;
}

/** What someone who opens an invite can do with it. `null` is a wrong or old link. */
export function inviteState(invite: Invite | null) {
  if (!invite) return "wrong";
  if (invite.teamId) return "joined";
  return invite.isFull ? "full" : "open";
}

/** What the captain can change about a team, as text, to compare it with how it was. */
export const teamContent = ({
  name,
  timeZone,
  lineupTime,
}: Pick<Team, "name" | "timeZone" | "lineupTime">) =>
  JSON.stringify([name, timeZone, lineupTimeContent(lineupTime)]);

/**
 * Whether a form may replace what a game or team says now: the form asks for the same, or
 * knows about it. `known` comes from the browser.
 */
export const isKnown = (now: string, known: unknown, asked: string) =>
  now === asked || (Array.isArray(known) && known.includes(now));

export interface TeamErrors {
  name?: string;
  timeZone?: string;
}

/**
 * Reads the form for a team. Only the one for changing it has the time for lineups. Anyone can send
 * anything here. The database checks it again.
 */
export function readTeam(form: FormData) {
  const text = (field: string) => {
    const value = form.get(field);
    return typeof value === "string" ? value : "";
  };
  const name = text("name").trim();
  const timeZone = text("timeZone");
  const { args: lineupArgs, lineupTime } = readLineupTime(form);
  const errors: TeamErrors = {
    name: nameError(name, false),
    timeZone: isPlace(timeZone) ? undefined : "Choose a time zone.",
  };
  return {
    args: { p_name: name, p_time_zone: timeZone, ...lineupArgs },
    content: teamContent({ name, timeZone, lineupTime }),
    errors: errors.name || errors.timeZone ? errors : null,
  };
}

/** The database's own limit is in its functions. */
export const MAX_TEAMS_LED = 10;

export const teamPath = (id: string) => `/account/teams/${id}`;
/** The page behind "Manage team". */
export const managePath = (id: string) => `${teamPath(id)}/manage`;
/** The two halves of a team's page. */
export type TeamTab = "schedule" | "roster";
export const tabPath = (id: string, tab: TeamTab) => `${teamPath(id)}?tab=${tab}`;
export const invitePath = (code: string) => `/account/join/${code}`;

/** Whether this looks like the ID of a team or a player. */
export const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);

export const describePlayerCount = (count: number) =>
  `${count} ${count === 1 ? "player" : "players"}`;
