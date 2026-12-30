import "server-only";
import type { Entry, HostedEntry } from "./entry";
import type { Placed, TeamPlace, TeamsStatus } from "./teams";

/**
 * The only code that talks to the database. Every function here runs one of the
 * functions in supabase/migrations, which check the join code or token.
 */

export interface PickupSession {
  /** An ISO date and time. */
  closesAt: string;
  isFull: boolean;
  /** False while the host has closed it to new players. */
  isOpen: boolean;
  teamsStatus: TeamsStatus;
  players: ({ name: string } & Placed)[];
  /** This device's own entry. */
  me: (Entry & Placed) | null;
}

export interface HostedSession {
  joinCode: string;
  closesAt: string;
  isFull: boolean;
  isOpen: boolean;
  teamsStatus: TeamsStatus;
  /** Goes up when the players change, other than their names. */
  entriesVersion: number;
  players: (HostedEntry & Placed)[];
}

const REFUSALS = [
  "session_unavailable",
  "session_full",
  "not_open",
  "not_adult",
  "invalid_entry",
  "players_changed",
  "invalid_teams",
  "player_gone",
  "too_many_sessions",
  "too_many_changes",
] as const;
export type Refusal = (typeof REFUSALS)[number];

/** The database can't be reached, or gave an answer that makes no sense. */
export class DatabaseError extends Error {
  name = "DatabaseError";
}

/** Without a database address, pickup is off. An empty one counts as missing. */
export const isPickupOn = () => Boolean(process.env.SUPABASE_URL);

/**
 * Whether this could be a join code or token at all. Saves asking the database
 * about text that it can't even store.
 */
const isSecret = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{1,100}$/.test(value);

/** The database gives an error of its own for an ID that isn't a UUID. */
const isPlayerId = (value: unknown): value is string =>
  typeof value === "string" && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);

type Answer = { data: unknown; refusal: null } | { data: null; refusal: Refusal };

async function call(name: string, args: object = {}): Promise<Answer> {
  let problem: string;
  try {
    const key = process.env.SUPABASE_PUBLISHABLE_KEY;
    const response = await fetch(
      new URL(`/rest/v1/rpc/${name}`, process.env.SUPABASE_URL),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(key ? { apikey: key } : {}),
        },
        body: JSON.stringify(args),
        cache: "no-store",
        // Less than the browser waits, even for three calls in a row.
        signal: AbortSignal.timeout(5000),
      },
    );
    if (response.ok) {
      const body = await response.text();
      return { data: body ? JSON.parse(body) : null, refusal: null };
    }
    const { message } = await response.json();
    const refusal = REFUSALS.find((known) => known === message);
    if (refusal) return { data: null, refusal };
    problem = `status ${response.status}`;
  } catch (error) {
    // Only the kind of error. Its message and cause can hold the address.
    problem = error instanceof Error ? error.name : "unknown error";
  }
  // Never log the arguments, because they hold names and tokens.
  console.error(`Pickup: ${name} failed (${problem})`);
  throw new DatabaseError(`${name} failed`);
}

/** Gives back the new session's host token, or why it was refused. */
export async function createSession(): Promise<
  { hostToken: string; refusal: null } | { hostToken: null; refusal: Refusal }
> {
  const { data, refusal } = await call("create_pickup_session");
  if (refusal) return { hostToken: null, refusal };
  return { hostToken: (data as { hostToken: string }).hostToken, refusal: null };
}

/** `null` when the session doesn't exist, has closed, or pickup is off. */
export async function getSession(
  joinCode: unknown,
  deviceToken: string | null = null,
): Promise<PickupSession | null> {
  if (!isPickupOn() || !isSecret(joinCode)) return null;
  const { data } = await call("get_pickup_session", {
    p_join_code: joinCode,
    p_device_token: deviceToken,
  });
  return data as PickupSession | null;
}

/** `null` when the session doesn't exist, has closed, or pickup is off. */
export async function getSessionAsHost(
  hostToken: unknown,
): Promise<HostedSession | null> {
  if (!isPickupOn() || !isSecret(hostToken)) return null;
  const { data } = await call("get_pickup_session_as_host", {
    p_host_token: hostToken,
  });
  return data as HostedSession | null;
}

/** Adds or changes a device's entry. Gives back why it was refused, if it was. */
export async function saveEntry(
  joinCode: string,
  deviceToken: string,
  entry: Entry,
  isAdult: boolean,
): Promise<Refusal | null> {
  const { refusal } = await call("save_pickup_entry", {
    p_join_code: joinCode,
    p_device_token: deviceToken,
    p_name: entry.name,
    p_first_choice: entry.firstChoice,
    p_second_choice: entry.secondChoice,
    p_willing_to_sub: entry.willingToSub,
    p_is_adult: isAdult,
  });
  return refusal;
}

export async function removeEntry(
  joinCode: string,
  deviceToken: string,
): Promise<Refusal | null> {
  const { refusal } = await call("remove_pickup_entry", {
    p_join_code: joinCode,
    p_device_token: deviceToken,
  });
  return refusal;
}

/**
 * Replaces the session's teams. `places` has one place for each player, in the
 * order they joined, and `entriesVersion` says which players it was made for.
 */
export async function saveTeams(
  hostToken: string,
  entriesVersion: number,
  places: readonly TeamPlace[],
): Promise<Refusal | null> {
  const { refusal } = await call("save_pickup_teams", {
    p_host_token: hostToken,
    p_entries_version: entriesVersion,
    p_placements: places,
  });
  return refusal;
}

/** Runs one of the host's functions. Gives back why it was refused, if it was. */
async function callAsHost(
  name: string,
  hostToken: unknown,
  args: object,
): Promise<Refusal | null> {
  if (!isPickupOn() || !isSecret(hostToken)) return "session_unavailable";
  const { refusal } = await call(name, { p_host_token: hostToken, ...args });
  return refusal;
}

/** The host picks the ID. Adding the same ID again changes that player instead. */
export async function addPlayer(
  hostToken: unknown,
  playerId: unknown,
  entry: Entry,
  isAdult: boolean,
): Promise<Refusal | null> {
  if (!isPlayerId(playerId)) return "invalid_entry";
  return callAsHost("add_pickup_player", hostToken, {
    p_player_id: playerId,
    p_name: entry.name,
    p_first_choice: entry.firstChoice,
    p_second_choice: entry.secondChoice,
    p_willing_to_sub: entry.willingToSub,
    p_is_adult: isAdult,
  });
}

export async function changePlayer(
  hostToken: unknown,
  playerId: unknown,
  entry: Entry,
): Promise<Refusal | null> {
  if (!isPlayerId(playerId)) return "invalid_entry";
  return callAsHost("change_pickup_player", hostToken, {
    p_player_id: playerId,
    p_name: entry.name,
    p_first_choice: entry.firstChoice,
    p_second_choice: entry.secondChoice,
    p_willing_to_sub: entry.willingToSub,
  });
}

export async function removePlayer(
  hostToken: unknown,
  playerId: unknown,
): Promise<Refusal | null> {
  if (!isPlayerId(playerId)) return "invalid_entry";
  return callAsHost("remove_pickup_player", hostToken, { p_player_id: playerId });
}

/** Closes a session to new players, or opens it again. */
export async function setOpen(hostToken: unknown, isOpen: boolean): Promise<Refusal | null> {
  return callAsHost("set_pickup_open", hostToken, { p_is_open: isOpen });
}

/** Deletes every session whose 7 days are over, with its players. */
export async function deleteClosedSessions(): Promise<void> {
  await call("delete_closed_pickup_sessions");
}
