"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import * as database from "./database";
import { giveDeviceToken, readDeviceToken } from "./device";
import { readEntry, type EntryErrors } from "./entry";

// Anyone can call these directly with any arguments, so each argument is
// `unknown` until it has been checked.

/** Empty when it worked. `message` is about the whole form. */
export interface ActionResult {
  message?: string;
  errors?: EntryErrors;
  /** Nothing is saved yet. This device now has a cookie, so send the form again. */
  sendAgain?: true;
}

const UNREACHABLE =
  "We can't reach our database right now. Please try again in a minute.";
const UNAVAILABLE = "This session isn't available. It may have closed.";

const REFUSAL_RESULTS: Record<database.Refusal, ActionResult> = {
  session_unavailable: { message: UNAVAILABLE },
  session_full: {
    message:
      "This session is full, so you haven't been added. If someone leaves, you can try again.",
  },
  not_adult: {
    errors: { isAdult: "Tick this box to confirm you're 18 or older." },
  },
  // Only if the checks in entry.ts ever differ from the database's.
  invalid_entry: {
    message: "Something in the form isn't allowed. Check your name and choices.",
  },
};

function refuse(refusal: database.Refusal): ActionResult {
  // The list on the page is out of date, so send a new one along.
  if (refusal === "session_full") refresh();
  return REFUSAL_RESULTS[refusal];
}

/** Explains a failed database call. Any other error is a bug, so it is passed on. */
function explain(error: unknown): ActionResult {
  if (error instanceof database.DatabaseError) return { message: UNREACHABLE };
  throw error;
}

export async function startSession(): Promise<ActionResult> {
  if (!database.isPickupOn()) {
    return { message: "Pickup sessions aren't available yet." };
  }
  let hostToken: string;
  try {
    ({ hostToken } = await database.createSession());
  } catch (error) {
    return explain(error);
  }
  // Outside the try block, because it works by throwing.
  redirect(`/pickup/host/${hostToken}`);
}

/**
 * Joins a session, or changes this device's entry if it already has one.
 *
 * Joining takes two calls. The first only gives the device its cookie, and the
 * second saves. An entry is never saved with a token that the browser hasn't
 * proved it has, because if the reply were lost nobody could change that entry.
 */
export async function saveEntry(
  joinCode: unknown,
  form: unknown,
): Promise<ActionResult> {
  if (typeof joinCode !== "string" || !(form instanceof FormData)) {
    return { message: UNAVAILABLE };
  }
  try {
    const token = await readDeviceToken(joinCode);
    const session = await database.getSession(joinCode, token);
    if (!session) return { message: UNAVAILABLE };

    const { entry, errors } = readEntry(form);
    // Someone who has joined already confirmed their age, so they aren't asked.
    const isAdult = session.me !== null || form.has("isAdult");
    if (errors || !isAdult) {
      return {
        errors: { ...errors, ...(isAdult ? {} : REFUSAL_RESULTS.not_adult.errors) },
      };
    }

    if (!token) {
      if (session.isFull) return refuse("session_full");
      await giveDeviceToken(joinCode, session.closesAt);
      return { sendAgain: true };
    }
    const refusal = await database.saveEntry(joinCode, token, entry, isAdult);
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
