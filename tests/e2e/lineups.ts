// Shared steps for the browser tests of lineups, and the words that the pages have to use. See
// docs/design/lineups.md.
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page } from "@playwright/test";
import { callSupabase, newAccount, type Account } from "./accounts";
import { withSite } from "./breaking";
import { newGame, startIn, stored, type Answer, type Game } from "./games";
import { main, runAsOwner, visibleText } from "./pickup";
import { accountsSettings, databaseUrl } from "./sites";
import { joinTeam, newTeam, type Team } from "./teams";

// What the pages say

export const WAITING = "The lineup is being generated. It will be here in a few minutes.";
export const NOT_PLAYING = "You're not playing";
export const HAS_LEFT =
  "Someone in this lineup has left the team. Fill the open place, or work the lineup out again.";
const noLineup = (who: string) => `No lineup. ${who} coming, and it takes 5.`;
export const TOO_FEW = {
  four: noLineup("Only 4 players are"),
  one: noLineup("Only 1 player is"),
  nobody: noLineup("Nobody is"),
  // Once the game has started
  fourBefore: noLineup("Only 4 players were"),
  oneBefore: noLineup("Only 1 player was"),
  nobodyBefore: noLineup("Nobody was"),
};
export const FIRST = "Got first choice";
export const SECOND = "Got second choice";
export const NEITHER = "Got neither choice";
export const MOVED_UP = "Got second choice, which counted as first";
export const REASONS = {
  first: "This is your first choice.",
  second: "Second choice: your first choice was full.",
  neither: "Both of your choices were full. You have a better chance next time.",
  movedUp: "There's no Libero with 6 players, so your second choice counted as your first.",
  shared: "There are more than 7 players, so some share a position.",
  offered: "You offered to be a sub.",
  chosen: "Your captain chose this place for you.",
  added: "Your captain added you to this game.",
  // For whoever isn't playing
  cantCome: "You said you can't come.",
  noAnswer: "You didn't answer before the lineup was generated.",
  takenOut: "Your captain marked you as not coming.",
};
/** What moving a game to another day clears. */
export const andLineup = (answers: string) => `${answers} and the lineup`;

// Teams and games

const quoted = (text: string | null) => (text === null ? "null" : `'${text}'`);

/** Adds made-up players with these names to a team, in this order. They never sign in. */
const addNamed = ({ id }: Team, names: string[]) =>
  runAsOwner(`
    with named as materialized (
      select gen_random_uuid() as id, name, place
      from unnest(array[${names.map(quoted).join()}]) with ordinality names (name, place)
    ), people as (
      insert into auth.users (id, email) select id, id || '@example.com' from named returning id
    ), profiles as (
      insert into public.profiles (user_id, display_name, confirmed_adult_at)
      select id, name, now() from named join people using (id) returning user_id
    )
    insert into public.team_members (team_id, user_id, joined_at)
    select '${id}', user_id, now() + place * interval '1 millisecond' from profiles join named on named.id = user_id`);

/** What each player answers, by their name. `null` for no answer. */
export type Answers = Record<string, Answer | null>;

/** Stores answers for a game, whether it still takes them or not. */
export async function answersBy({ id }: Game, answers: Answers) {
  const rows = Object.entries(answers).flatMap(([name, answer]) =>
    answer
      ? [`(${quoted(name)}, ${answer.isComing}, ${quoted(stored(answer.first))}, ${quoted(stored(answer.second))}, ${answer.sub ?? false})`]
      : [],
  );
  await runAsOwner(`
    insert into public.game_answers (game_id, team_id, user_id, is_coming, first_choice, second_choice, willing_to_sub)
    select g.id, g.team_id, p.user_id, a.is_coming, a.first::text, a.second::text, a.sub
    from (values ${rows.join()}) a (name, is_coming, first, second, sub)
    join public.games g on g.id = '${id}'
    join public.team_members m on m.team_id = g.team_id
    join public.profiles p on p.user_id = m.user_id and p.display_name = a.name`);
}

export type Setting = { juniper: Account; marlowe: Account; team: Team; game: Game };

/** Another game for the same team, whose answers have closed. */
export async function nextGame(juniper: Account, team: Team, answers: Answers, minutes = 60): Promise<Game> {
  const game = await newGame(juniper, team);
  await answersBy(game, answers);
  return startIn(minutes, game);
}

/**
 * A team with a game in 20 days, which still takes answers. Juniper is the captain and joined first,
 * then Marlowe. Those two can sign in, and the others are made up, in the order of `answers`.
 */
export async function openGame(answers: Answers): Promise<Setting> {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  const others = Object.keys(answers).filter((name) => name !== "Juniper" && name !== "Marlowe");
  await addNamed(team, others);
  const game = await newGame(juniper, team);
  await answersBy(game, answers);
  return { juniper, marlowe, team, game };
}

/** The same with a game that starts in this many minutes, whose answers have closed. */
export async function closedGame(answers: Answers, minutes = 60): Promise<Setting> {
  const setting = await openGame(answers);
  return { ...setting, game: await startIn(minutes, setting.game) };
}

// Locking

/** Makes a key as the job in the database does, which works for this many minutes. */
export async function newKey(minutes = 5): Promise<string> {
  const key = randomUUID();
  const hash = createHash("sha256").update(key).digest("hex");
  await runAsOwner(
    `insert into public.lock_keys (key_hash, expires_at) values ('${hash}', now() + interval '${minutes} minutes')`,
  );
  return key;
}

const callAsSite = (name: string, args: object) => callSupabase(`/rest/v1/rpc/${name}`, args);

/**
 * Gets what the site would get if there were no other tests, as JSON, with the rights of someone who
 * isn't signed in. "null" if nothing is due. Other tests have games that are due at the same time,
 * and waiting for all of those takes too long. So the teams of these games go first: they all move by
 * the same 1000 years, which keeps the order among them, and then back. In one go, so that no other
 * test notices, or takes the turn.
 */
async function dueWithoutOthers(ids: string[], key: string): Promise<string> {
  const list = ids.map(quoted).join();
  const answer = await runAsOwner(`begin;
    select set_config('test.is_due', exists (select from public.due_games where id in (${list}))::text, true);
    update public.teams set last_lock_try_at = coalesce(last_lock_try_at, created_at) - interval '1000 years'
    where id in (select team_id from public.games where id in (${list}));
    set local role anon;
    select case when current_setting('test.is_due') = 'true' then public.get_due_game(${quoted(key)}) end;
    reset role;
    update public.teams set last_lock_try_at = last_lock_try_at + interval '1000 years'
    where id in (select team_id from public.games where id in (${list})) and last_lock_try_at < '1500-01-01';
    commit`);
  return /^{.*}$/m.exec(answer)?.[0] ?? "null";
}

type Due = { id: string; stamp: string; players: { id: string }[] };

/** Gets this game as the site would. It leaves the games of other tests alone. */
export async function takeDue({ id }: Game, key: string): Promise<Due> {
  // An earlier game of the same team can come first, but only a few times.
  for (let turn = 0; turn < 20; turn += 1) {
    const due: Due | null = JSON.parse(await dueWithoutOthers([id], key));
    if (due?.id === id) return due;
    if (!due) break;
  }
  throw new Error("This game isn't due.");
}

/** Who plays where, such as `{ Juniper: "setter", Marlowe: "outside sub" }`. */
export type Plan = Record<string, string>;

/** The places in the way that the site saves them. */
export async function placementsFor({ id, players }: Due, plan: Plan) {
  const names = JSON.parse(
    await runAsOwner(`
      select json_object_agg(m.player_id, p.display_name)
      from public.games g join public.team_members m using (team_id) join public.profiles p using (user_id)
      where g.id = '${id}'`),
  );
  if (players.length < 5) return [];
  return players.map(({ id: playerId }) => {
    const [position, sub] = plan[names[playerId]].split(" ");
    return { playerId, position, isSub: sub === "sub" };
  });
}

/** Locks a game with this lineup, without the website. It has to fit whoever is coming. */
export async function lockGame(game: Game, plan: Plan = {}) {
  const key = await newKey();
  const due = await takeDue(game, key);
  await callAsSite("save_locked_lineup", {
    p_key: key,
    p_game_id: game.id,
    p_stamp: due.stamp,
    p_placements: await placementsFor(due, plan),
  });
}

/** Whether a game has locked, and how many places are taken and open, such as "true 5 0". */
export const storedLineup = ({ id }: Game) =>
  runAsOwner(`
    select concat_ws(' ', l.has_lineup::text, count(p.game_id) filter (where p.user_id is not null), count(p.game_id) filter (where p.is_open))
    from public.lineups l left join public.lineup_players p using (game_id)
    where l.game_id = '${id}' group by l.game_id, l.has_lineup`);

/** Who plays where, by name, such as "Ana outside, Ben outside sub". */
export const storedPlaces = ({ id }: Game) =>
  runAsOwner(`
    select string_agg(concat_ws(' ', p.display_name, l.position, case when l.is_sub then 'sub' end), ', ' order by p.display_name)
    from public.lineup_players l join public.profiles p using (user_id) where l.game_id = '${id}'`);

/** Does what the job in the database does for a site. Gives back the status. */
export async function askToLock(site: string, body: string, method = "POST"): Promise<number> {
  const response = await fetch(`${site}/api/lock-games`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: method === "GET" ? undefined : body,
    redirect: "manual",
  });
  return response.status;
}

/** What happens to a copy of the site on its way to the database. */
type Trouble = {
  /** Runs once, when the site has got a due game and before it can save anything. */
  afterFirstDue?: () => Promise<unknown>;
  /** The games that can't be saved, because the database gives an error. */
  cannotSave?: Set<string>;
  /** The games that the site has got, in this order. */
  got?: string[];
};

/**
 * Runs a copy of the site that only gets these games when it asks what is due. The real address
 * would also lock the games of the tests that run at the same time. This copy also seems to be
 * switched on: setting a site's address in the database would do that for every test.
 */
export async function withLockingSite(
  parallelIndex: number,
  games: Game[],
  steps: (site: string) => Promise<void>,
  trouble: Trouble = {},
) {
  const ids = games.map(({ id }) => id);
  const link = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { apikey, authorization } = request.headers as Record<string, string | undefined>;
    const ask = async () => {
      const answer = await fetch(databaseUrl + request.url, {
        method: request.method,
        headers: {
          "Content-Type": "application/json",
          ...(apikey && { apikey }),
          ...(authorization && { authorization }),
        },
        body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
      });
      return { status: answer.status, text: await answer.text() };
    };
    if (request.url!.endsWith("/save_locked_lineup") && trouble.cannotSave) {
      const { p_game_id: game } = JSON.parse(Buffer.concat(chunks).toString());
      if (trouble.cannotSave.has(game)) return void response.writeHead(500).end('{"message":"Made up"}');
    }
    const asksWhatIsDue = request.url!.endsWith("/get_due_game");
    let answer = await ask();
    if (asksWhatIsDue) {
      // It is another test's turn. The site only waits for 5 seconds.
      if (answer.status === 200 && !ids.includes(JSON.parse(answer.text)?.id)) {
        const { p_key: key } = JSON.parse(Buffer.concat(chunks).toString());
        answer = { status: 200, text: await dueWithoutOthers(ids, key) };
      }
      const id = answer.status === 200 && JSON.parse(answer.text)?.id;
      if (id) {
        trouble.got?.push(id);
        const change = trouble.afterFirstDue;
        trouble.afterFirstDue = undefined;
        await change?.();
      }
    }
    response
      .writeHead(answer.status, { "Content-Type": "application/json" })
      .end(answer.text.replace(/("lineupState": ?)"off"/g, '$1"waiting"'));
  });
  await new Promise<void>((resolve) => link.listen(0, "127.0.0.1", resolve));
  const { port } = link.address() as AddressInfo;
  try {
    // Other tests use the ports from 3200, 3300 and 3400 on.
    await withSite(3500 + parallelIndex, { ...accountsSettings, SUPABASE_URL: `http://127.0.0.1:${port}` }, steps);
  } finally {
    link.closeAllConnections();
    link.close();
  }
}

// What can be seen

const INSIDE = /^(Subs|Setter|Outside|Middle|Opposite|Libero)$/;
/** Everything under "Lineup" in one line, up to the next heading, link or button. */
async function lineupText(page: Page): Promise<string> {
  const lines = (await visibleText(page)).split("\n").map((line) => line.replace(/\s+/g, " ").trim());
  const start = lines.indexOf("Lineup");
  if (start < 0) return "no lineup";
  const after = (await main(page).locator("h1, h2, h3, a, button").allInnerTexts()).map((text) => text.trim());
  // "Refresh" can be beside the heading, as on the roster.
  const rest = lines.slice(start + 1).filter((line) => line !== "Refresh");
  const end = rest.findIndex((line) => !INSIDE.test(line) && after.includes(line));
  return (end < 0 ? rest : rest.slice(0, end)).filter(Boolean).join(" ");
}
/**
 * Checks the whole lineup, such as "Setter Juniper Outside Aster Open Subs Outside Marlowe". So
 * that anything else about someone fails. It may mark the reader with "You".
 */
export async function expectLineup(page: Page, ...lineup: string[]) {
  await expect
    .poll(async () => (await lineupText(page)).replace(/ You\b/g, ""), "the lineup")
    .toBe(lineup.join(" "));
}

/** Checks what the page says about the reader's own place, and that nothing else is said. */
export async function expectPlace(page: Page, place: string, ...reasons: string[]) {
  await expect(main(page).getByText(place, { exact: true })).toBeVisible();
  const text = (await visibleText(page)).replace(/\s+/g, " ");
  for (const reason of reasons) expect(text).toContain(reason);
  for (const reason of Object.values(REASONS)) {
    if (!reasons.some((one) => one.includes(reason))) expect(text, "another reason").not.toContain(reason);
  }
  expect(text).not.toMatch(/The lineup is (being )?generated|Your captain makes the lineup/);
  // This was the answer, before there was a place.
  expect(text).not.toMatch(/You're (not )?coming/);
}
