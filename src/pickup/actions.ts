"use server";

import { refresh } from "next/cache";
import { canMakeTeams, teamCounts } from "@/matching/teams";
import * as database from "./database";
import { giveDeviceToken, readDeviceToken } from "./device";
import { mergeEntry, readEntry, TICK_FOR_THEM, type EntryErrors } from "./entry";
import { newTeams } from "./teams";

// Anyone can call these directly with any arguments, so each argument is
// `unknown` until it has been checked.

/** Empty when it worked. `message` is about the whole form. */
export interface ActionResult {
  message?: string;
  errors?: EntryErrors;
  /** Nothing is saved yet. This device now has a cookie, so send the form again. */
  sendAgain?: true;
  isClosed?: true;
  /** The database didn't answer, so it may or may not have worked. */
  isUnclear?: true;
  /** The host was changing a player who isn't there anymore. The new page says so. */
  isGone?: true;
}

/** Empty when there are too few players now, which the new page explains. */
export interface TeamsResult {
  outcome?: "made" | "already best" | "impossible" | "only one team";
  /** What went wrong. */
  message?: string;
}

/** Empty when the page is up to date. */
export interface UpdateResult {
  isClosed?: true;
  message?: string;
}

const UNREACHABLE =
  "We can't reach our database right now. Please try again in a minute.";
const UNAVAILABLE = "This session isn't available. It may have closed.";
const IMPOSSIBLE_TEAM_COUNT =
  "That number of teams isn't possible anymore. Choose again.";
const ONLY_ONE_TEAM = "Only one team is possible now.";

const REFUSAL_RESULTS: Record<database.Refusal, ActionResult> = {
  session_unavailable: { message: UNAVAILABLE, isClosed: true },
  session_full: {
    message:
      "This session is full, so you haven't been added. If someone leaves, you can try again.",
  },
  not_open: {
    message:
      "This session is closed to new players, so you haven't been added. If you'd like to play, ask the host to add you.",
  },
  not_adult: {
    errors: { isAdult: "Tick this box to confirm you're 18 or older." },
  },
  // Only if the checks in entry.ts ever differ from the database's.
  invalid_entry: {
    message: "Something in the form isn't allowed. Check your name and choices.",
  },
  players_changed: { message: "The players keep changing. Please try again." },
  // Only if the matching engine ever makes teams that the database refuses.
  invalid_teams: { message: "Something went wrong, so nothing was saved. Please try again." },
  player_gone: { isGone: true },
  too_many_sessions: {
    message: "Too many sessions are being started right now. Try again in an hour.",
  },
  too_many_changes: {
    message: "Lots of changes are coming in right now. Wait a minute and try again.",
  },
};

/** The same, for a host whose form is about someone else. */
const HOST_REFUSAL_RESULTS: Record<database.Refusal, ActionResult> = {
  ...REFUSAL_RESULTS,
  session_full: {
    message:
      "This session is full, so they haven't been added. If someone leaves, you can try again.",
  },
  not_adult: {
    errors: { isAdult: TICK_FOR_THEM },
  },
  invalid_entry: {
    message: "Something in the form isn't allowed. Check the name and choices.",
  },
};

function refuse(refusal: database.Refusal, results = REFUSAL_RESULTS): ActionResult {
  // The page is out of date, so send a new one along.
  if (["session_full", "not_open", "player_gone"].includes(refusal)) refresh();
  return results[refusal];
}

/** Explains a failed database call. Any other error is a bug, so it is passed on. */
function explain(error: unknown): ActionResult {
  if (error instanceof database.DatabaseError) {
    return { message: UNREACHABLE, isUnclear: true };
  }
  throw error;
}

/**
 * Gives back the address of the new host page. It doesn't redirect, because then
 * Next.js would load the page's files itself, and wait for them forever.
 */
export async function startSession(): Promise<ActionResult & { hostPath?: string }> {
  if (!database.isPickupOn()) {
    return { message: "Pickup sessions aren't available yet." };
  }
  try {
    const { hostToken, refusal } = await database.createSession();
    if (refusal) return refuse(refusal);
    return { hostPath: `/pickup/host/${hostToken}` };
  } catch (error) {
    return explain(error);
  }
}

/**
 * Joins a session, or changes this device's entry if it already has one.
 *
 * Joining takes two calls. The first only gives the device its cookie, and the
 * second saves. An entry is never saved with a token that the browser hasn't
 * proved it has, because if the reply were lost nobody could change that entry.
 *
 * `shown` is what the form showed of the entry when it was opened.
 */
export async function saveEntry(
  joinCode: unknown,
  form: unknown,
  shown: unknown,
): Promise<ActionResult> {
  if (typeof joinCode !== "string" || !(form instanceof FormData)) {
    return { message: UNAVAILABLE };
  }
  try {
    const token = await readDeviceToken(joinCode);
    const session = await database.getSession(joinCode, token);
    if (!session) return REFUSAL_RESULTS.session_unavailable;

    const { entry, errors } = readEntry(form);
    // Someone who has joined already confirmed their age, so they aren't asked.
    const isAdult = session.me !== null || form.has("isAdult");
    if (errors || !isAdult) {
      // This device has no entry, or not anymore. The new page then turns a form for
      // changing it into one for joining, and says so.
      if (!isAdult) refresh();
      return {
        errors: { ...errors, ...(isAdult ? {} : REFUSAL_RESULTS.not_adult.errors) },
      };
    }

    if (!token) {
      if (!session.isOpen) return refuse("not_open");
      if (session.isFull) return refuse("session_full");
      await giveDeviceToken(joinCode, session.closesAt);
      return { sendAgain: true };
    }
    const toSave = session.me ? mergeEntry(entry, shown, session.me) : entry;
    const refusal = await database.saveEntry(joinCode, token, toSave, isAdult);
    if (refusal) return refuse(refusal);
  } catch (error) {
    return explain(error);
  }
  refresh();
  return {};
}

export async function removeEntry(joinCode: unknown): Promise<ActionResult> {
  if (typeof joinCode !== "string") return { message: UNAVAILABLE };
  try {
    const token = await readDeviceToken(joinCode);
    if (token) {
      const refusal = await database.removeEntry(joinCode, token);
      if (refusal) return refuse(refusal);
    }
  } catch (error) {
    return explain(error);
  }
  refresh();
  return {};
}

/**
 * Puts everyone in the session on a team. Every answer brings the page up to
 * date, because it may have been open while people came and went.
 */
export async function makeTeams(
  hostToken: unknown,
  teamCount: unknown,
): Promise<TeamsResult> {
  if (typeof hostToken !== "string") return { message: UNAVAILABLE };
  try {
    for (let tries = 0; tries < 3; tries++) {
      const session = await database.getSessionAsHost(hostToken);
      if (!session) {
        // The page then says so itself.
        refresh();
        return { message: UNAVAILABLE };
      }

      const { players, teamsStatus, entriesVersion } = session;
      if (!canMakeTeams(players.length, teamCount)) {
        refresh();
        const counts = teamCounts(players.length);
        if (!counts) return {};
        return counts.max === 1
          ? { outcome: "only one team", message: ONLY_ONE_TEAM }
          : { outcome: "impossible", message: IMPOSSIBLE_TEAM_COUNT };
      }
      const places = newTeams(players, teamsStatus, teamCount);
      if (!places) {
        refresh();
        return { outcome: "already best" };
      }
      const refusal = await database.saveTeams(hostToken, entriesVersion, places);
      if (!refusal) {
        refresh();
        return { outcome: "made" };
      }
      if (refusal !== "players_changed") return refuse(refusal);
    }
  } catch (error) {
    return explain(error);
  }
  refresh();
  return REFUSAL_RESULTS.players_changed;
}

/** Adds a player for the host, or changes them if they were added already. */
export async function addPlayer(
  hostToken: unknown,
  playerId: unknown,
  form: unknown,
): Promise<ActionResult> {
  if (!(form instanceof FormData)) return HOST_REFUSAL_RESULTS.invalid_entry;
  const { entry, errors } = readEntry(form, false);
  const isAdult = form.has("isAdult");
  if (errors || !isAdult) {
    return {
      errors: { ...errors, ...(isAdult ? {} : HOST_REFUSAL_RESULTS.not_adult.errors) },
    };
  }
  return answerHost(() => database.addPlayer(hostToken, playerId, entry, isAdult));
}

/** `shown` is what the form showed of the player when it was opened. */
export async function changePlayer(
  hostToken: unknown,
  playerId: unknown,
  form: unknown,
  shown: unknown,
): Promise<ActionResult> {
  if (!(form instanceof FormData)) return HOST_REFUSAL_RESULTS.invalid_entry;
  const { entry, errors } = readEntry(form, false);
  if (errors) return { errors };
  return answerHost(async () => {
    const session = await database.getSessionAsHost(hostToken);
    if (!session) return "session_unavailable";
    const latest = session.players.find(({ id }) => id === playerId);
    if (!latest) return "player_gone";
    return database.changePlayer(hostToken, playerId, mergeEntry(entry, shown, latest));
  });
}

export async function removePlayer(
  hostToken: unknown,
  playerId: unknown,
): Promise<ActionResult> {
  return answerHost(() => database.removePlayer(hostToken, playerId));
}

/** Closes the session to new players, or opens it again. */
export async function setOpen(hostToken: unknown, isOpen: unknown): Promise<ActionResult> {
  if (typeof isOpen !== "boolean") return HOST_REFUSAL_RESULTS.invalid_entry;
  return answerHost(() => database.setOpen(hostToken, isOpen));
}

async function answerHost(
  save: () => Promise<database.Refusal | null>,
): Promise<ActionResult> {
  try {
    const refusal = await save();
    if (refusal) return refuse(refusal, HOST_REFUSAL_RESULTS);
  } catch (error) {
    return explain(error);
  }
  refresh();
  return {};
}

export async function updateHostPage(hostToken: unknown): Promise<UpdateResult> {
  return updatePage(database.getSessionAsHost(hostToken));
}

export async function updateJoinPage(joinCode: unknown): Promise<UpdateResult> {
  return updatePage(database.getSession(joinCode));
}

/**
 * Sends the page again, but only if its session can be read. Otherwise an error
 * would take the place of the page, and of anything typed in it. That can still
 * happen if the database fails right after this, because the page reads the
 * session again. Next.js has no simple way for the two to share one read: React's
 * `cache` only works inside the page.
 */
async function updatePage(reading: Promise<object | null>): Promise<UpdateResult> {
  try {
    if (!(await reading)) return { isClosed: true, message: UNAVAILABLE };
  } catch (error) {
    return explain(error);
  }
  refresh();
  return {};
}
