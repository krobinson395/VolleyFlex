import { isCode } from "@/accounts/session";
import { askSupabase, isAccountsOn, UnreachableError } from "@/accounts/supabase";
import { matchLineup } from "@/matching";
import { MIN_PLAYERS } from "@/matching/rules";
import type { Choice, Player } from "@/matching/types";

/**
 * Called by the job `ask-for-lineups` in the database when answers for a game have closed. See
 * "How a game locks on time" in docs/design/lineups.md. The key comes from the database, which
 * checks it in every call. Nothing here may log it.
 */
export async function POST(request: Request) {
  return new Response(null, {
    status: await run(request),
    headers: { "Cache-Control": "no-store" },
  });
}

/** What the database gives back about a game that needs a lineup. */
interface DueGame {
  id: string;
  /** Stands for the players as they are now. */
  stamp: string;
  players: (Pick<Player, "id" | "willingToSub" | "missPoints" | "subAppearances"> & {
    firstChoice: Choice;
    secondChoice: Choice | null;
  })[];
}

/** The rest has its turn a minute later. */
const MOST_GAMES = 50;

/** The database doesn't know the key, or it's over. */
class WrongKeyError extends Error {}

async function run(request: Request): Promise<number> {
  if (!isAccountsOn()) return 404;
  const key = await readKey(request);
  if (!isCode(key)) return 403;
  try {
    return (await lockGames(key)) ? 204 : 500;
  } catch (error) {
    if (error instanceof WrongKeyError) return 403;
    // It has been logged already.
    if (error instanceof UnreachableError) return 500;
    throw error;
  }
}

async function readKey(request: Request): Promise<unknown> {
  try {
    return (await request.json())?.key;
  } catch {
    // Not JSON.
  }
}

/** Makes a lineup for each game that is due. Gives back whether all of them worked. */
async function lockGames(key: string): Promise<boolean> {
  const done = new Set<string>();
  let hasWorked = true;
  while (done.size < MOST_GAMES) {
    const game = (await ask("get_due_game", { p_key: key })) as DueGame | null;
    // One that comes back has failed or changed. The next minute takes care of it.
    if (!game || done.has(game.id)) break;
    done.add(game.id);
    try {
      await ask("save_locked_lineup", {
        p_key: key,
        p_game_id: game.id,
        p_stamp: game.stamp,
        p_placements: makeLineup(game),
      });
    } catch (error) {
      if (error instanceof WrongKeyError) throw error;
      hasWorked = false;
      // Only the kind of error, because the rest can hold someone's choices. The others have
      // been logged already.
      if (!(error instanceof UnreachableError)) {
        console.error(`Lineups: one failed (${error instanceof Error ? error.name : "unknown"})`);
      }
    }
  }
  return hasWorked;
}

/** Empty when too few are coming. */
const makeLineup = ({ id, players }: DueGame) =>
  players.length < MIN_PLAYERS
    ? []
    : matchLineup(
        players.map(({ firstChoice, secondChoice, ...player }) => ({
          ...player,
          first: firstChoice,
          second: secondChoice,
        })),
        id,
      );

/** Runs a function as a visitor who isn't signed in, with a time limit of its own. */
const ask = (name: string, args: object): Promise<unknown> =>
  askSupabase({ headers: new Headers(), getAll: () => [] }, async (supabase) => {
    const { data, error, status } = await supabase.rpc(name, args);
    if (error?.message === "key_invalid") throw new WrongKeyError();
    // Something has changed since the site got the game. That is no failure.
    if (error && error.message !== "lineup_changed") {
      throw new UnreachableError(`${name} failed (status ${status})`);
    }
    return data;
  });
