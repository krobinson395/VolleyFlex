// The address that the job in the database calls, and a lineup at the same moment as something
// else. See "How a game locks on time" in docs/design/lineups.md. The job itself, and everything
// that the database checks, is in supabase/tests/lineups_locking.test.sql.
import { expect } from "@playwright/test";
import { newAccount } from "./accounts";
import { withBreakableDatabase } from "./breaking";
import { COMING, dayIn } from "./games";
import {
  askToLock,
  closedGame,
  newKey,
  nextGame,
  placementsFor,
  storedLineup,
  takeDue,
  withLockingSite,
  type Plan,
} from "./lineups";
import { runAsOwner, test } from "./pickup";
import { accountsSettings, accountsSite, pickupSite } from "./sites";
import { atTheSameMoment, callAs, joinTeam } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "Doesn't use a browser");

const send = (key: unknown) => JSON.stringify({ key });
const five = { Juniper: COMING, Marlowe: COMING, Aster: COMING, Bramble: COMING, Clover: COMING };

test("LOCK-2 QUAL-3 without a key that works, the address does nothing, and with accounts off there is none", async () => {
  const { game } = await closedGame(five);
  // These can't lock anything, so this can be the site that every test uses.
  const refused: [what: string, body: string][] = [
    ["no body", ""],
    ["something else than JSON", "key=1"],
    ["a list", "[]"],
    ["nothing", "null"],
    ["no key", "{}"],
    ["an empty key", send("")],
    ["null as the key", send(null)],
    ["a number as the key", send(1)],
    ["an object as the key", send({ like: "%" })],
    ["a made-up key", send("0b0e7a3e-0000-4000-8000-000000000000")],
    ["a very long key", send("k".repeat(100_000))],
    ["a key that is over", send(await newKey(-1))],
  ];
  for (const [what, body] of refused) expect.soft(await askToLock(accountsSite, body), what).toBe(403);
  const key = send(await newKey());
  expect.soft(await askToLock(accountsSite, key, "GET"), "opening the address").toBe(405);
  expect.soft(await askToLock(pickupSite, key), "with accounts off").toBe(404);
  expect(await storedLineup(game)).toBe("");
});

test("LOCK-1 LOCK-3 LOCK-4 one call locks every game that is due, and later ones change nothing", async ({}, testInfo) => {
  const { juniper, team, game: one } = await closedGame({ ...five, Dahlia: null, Elder: null });
  const [two, few, open] = [
    await nextGame(juniper, team, { ...five, Dahlia: COMING, Elder: COMING }, 90),
    await nextGame(juniper, team, { Aster: COMING, Bramble: COMING, Clover: COMING, Dahlia: COMING }, 100),
    await nextGame(juniper, team, five, 60 * 24 * 9),
  ];
  const games = [one, two, few, open];
  const stored = () => Promise.all(games.map(storedLineup));
  await withLockingSite(testInfo.parallelIndex, games, async (site) => {
    const key = send(await newKey());
    // Also when two calls come at once.
    expect(await Promise.all([askToLock(site, key), askToLock(site, key)])).toEqual([204, 204]);
    expect(await stored()).toEqual(["true 5 0", "true 7 0", expect.stringMatching(/^false [04] 0$/), ""]);
    const versions = () =>
      runAsOwner(`select string_agg(version::text, ' ' order by game_id) from public.lineups where team_id = '${team.id}'`);
    const before = await versions();
    expect(await askToLock(site, key), "with nothing to do").toBe(204);
    expect(await versions()).toBe(before);
  });
});

test("LOCK-2 when the database can't be reached or fails, the address says so, and the next try works", async ({
  page,
}, testInfo) => {
  const { game } = await closedGame(five);
  const key = await newKey();
  const log = await withBreakableDatabase(
    page,
    testInfo.parallelIndex,
    async (site, setLink) => {
      expect(await askToLock(site, send("answers-500")), "the database fails").toBe(500);
      setLink("down");
      expect(await askToLock(site, send(key)), "the database is down").toBe(500);
    },
    accountsSettings,
  );
  expect(log, "keys stay out of the log").not.toContain(key);
  expect(await storedLineup(game)).toBe("");
  await withLockingSite(testInfo.parallelIndex, [game], async (site) => {
    expect(await askToLock(site, send(key))).toBe(204);
  });
  expect(await storedLineup(game)).toBe("true 5 0");
});

test("LOCK-2 LOCK-11 a game that changes while its lineup is made is no failure, and the next call locks it", async ({}, testInfo) => {
  const { marlowe, team, game } = await closedGame({ ...five, Dahlia: COMING });
  const got: string[] = [];
  const leave = () => callAs(marlowe, "leave_team", { p_team_id: team.id });
  await withLockingSite(
    testInfo.parallelIndex,
    [game],
    async (site) => {
      const key = send(await newKey());
      expect(await askToLock(site, key), "someone has left").toBe(204);
      expect(await storedLineup(game)).toBe("");
      expect(got.length, "it stops when the same game comes back").toBeLessThanOrEqual(2);
      expect(await askToLock(site, key)).toBe(204);
      expect(await storedLineup(game)).toBe("true 5 0");
    },
    { afterFirstDue: leave, got },
  );
});

test("LOCK-2 a game that keeps failing isn't tried again in the same call, and doesn't hold up another team's", async ({}, testInfo) => {
  const [{ game: broken }, { game: fine }] = await Promise.all([closedGame(five, 60), closedGame(five, 90)]);
  const cannotSave = new Set([broken.id]);
  const got: string[] = [];
  await withLockingSite(
    testInfo.parallelIndex,
    [broken, fine],
    async (site) => {
      const key = send(await newKey());
      expect(await askToLock(site, key), "something failed").toBe(500);
      expect(await storedLineup(broken)).toBe("");
      expect(got.filter((id) => id === broken.id).length).toBeLessThanOrEqual(2);
      // Either in the same call, or in the next one, because it has fewer tries.
      if ((await storedLineup(fine)) === "") await askToLock(site, key);
      expect(await storedLineup(fine)).toBe("true 5 0");
      cannotSave.clear();
      expect(await askToLock(site, key)).toBe(204);
      expect(await storedLineup(broken)).toBe("true 5 0");
    },
    { cannotSave, got },
  );
});

test("LOCK-1 LOCK-3 LOCK-11 SCH-3 SCH-4 ACC-4 a lineup that is saved at the same moment as something else is for whoever is left, or isn't there", async () => {
  const plan: Plan = { Juniper: "setter", Marlowe: "outside", Aster: "outside", Bramble: "middle", Clover: "middle" };
  // After "->" comes whether it has locked, and how many places are taken and open.
  const cases: [first: string, second: string, refusal: string, after: string | RegExp][] = [
    ["is saved", "is saved again", "done", "true 5 0"],
    ["is saved", "Marlowe leaves", "done", "true 4 1"],
    ["Marlowe leaves", "is saved", "lineup_changed", ""],
    ["is saved", "Marlowe is removed", "done", "true 4 1"],
    ["Marlowe is removed", "is saved", "lineup_changed", ""],
    ["is saved", "Marlowe's account is deleted", "done", "true 4 1"],
    ["Marlowe's account is deleted", "is saved", "lineup_changed", ""],
    // Nobody sees it anymore, so whether it's still stored makes no difference.
    ["is saved", "the game is cancelled", "done", /^(true 5 0)?$/],
    ["the game is cancelled", "is saved", "lineup_changed", ""],
    ["is saved", "the game moves", "done", ""],
    ["the game moves", "is saved", "lineup_changed", ""],
    ["is saved", "the team is deleted", "done", ""],
    ["the team is deleted", "is saved", "lineup_changed", ""],
  ];
  await Promise.all(
    cases.map(async ([first, second, refusal, after]) => {
      const { juniper, marlowe, team, game } = await closedGame(five);
      const { players } = await callAs(juniper, "get_team", { p_team_id: team.id });
      const { id: marlowesId } = players.find(({ name }: { name: string }) => name === "Marlowe");
      const key = await newKey();
      const due = await takeDue(game, key);
      const places = JSON.stringify(await placementsFor(due, plan));
      const act = (what: string): Parameters<typeof atTheSameMoment>[0] => {
        if (what.startsWith("is saved")) {
          return ["a visitor", `save_locked_lineup('${key}', '${game.id}', '${due.stamp}', '${places}')`];
        }
        if (what === "Marlowe leaves") return [marlowe, `leave_team('${team.id}')`];
        if (what === "Marlowe is removed") return [juniper, `remove_player('${team.id}', '${marlowesId}')`];
        if (what === "Marlowe's account is deleted") return [marlowe, "delete_my_account()"];
        if (what === "the game is cancelled") return [juniper, `cancel_game('${game.id}')`];
        if (what === "the team is deleted") return [juniper, `delete_team('${team.id}')`];
        return [juniper, `save_game('${team.id}', '${game.id}', '${dayIn(9)}', '19:00', 'New gym', null, null, true)`];
      };
      const what = `the lineup or the team: ${first}, and then ${second}`;
      expect.soft(await atTheSameMoment(act(first), act(second)), what).toEqual(["done", refusal]);
      expect.soft(await storedLineup(game), what).toMatch(typeof after === "string" ? new RegExp(`^${after}$`) : after);
    }),
  );
});

test("LOCK-11 someone who joins or comes back while a lineup is saved isn't in it", async () => {
  const late = await newAccount("Poppy");
  const { juniper, marlowe, team, game } = await closedGame({ ...five, Dahlia: COMING });
  const key = await newKey();
  const due = await takeDue(game, key);
  const plan = { Juniper: "setter", Marlowe: "outside", Aster: "outside", Bramble: "middle", Clover: "middle", Dahlia: "opposite" };
  const places = JSON.stringify(await placementsFor(due, plan));
  expect(
    await atTheSameMoment(
      ["a visitor", `save_locked_lineup('${key}', '${game.id}', '${due.stamp}', '${places}')`],
      [late, `join_team('${team.code}')`],
    ),
  ).toEqual(["done", "done"]);
  await callAs(marlowe, "leave_team", { p_team_id: team.id });
  await joinTeam(marlowe, team.code);
  expect(await storedLineup(game)).toBe("true 5 1");
  const { lineup, notComing } = await callAs(juniper, "get_game", { p_game_id: game.id });
  expect(lineup.filter(({ isOpen }: { isOpen: boolean }) => isOpen)).toHaveLength(1);
  expect(notComing.map(({ name }: { name: string }) => name)).toEqual(["Poppy", "Marlowe"]);
});
