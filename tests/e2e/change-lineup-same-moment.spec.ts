// The captain publishes a lineup at the same moment as something else that happens to the game, the
// team or a player. See "Functions" and "Part 2" in docs/design/lineups.md. Everything else that
// the database checks is in supabase/tests/change_lineup.test.sql.
import { expect } from "@playwright/test";
import { newAccount } from "./accounts";
import { publishCall, publishPlan, SEVEN, SEVEN_PLAN } from "./change-lineup";
import { addDays } from "./games";
import { closedGame, newKey, placementsFor, storedLineup, storedPlaces, takeDue, type Plan } from "./lineups";
import { runAsOwner, test } from "./pickup";
import { atTheSameMoment, callAs, joinTeam, runAs, type Act } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "Doesn't use a browser");

const SWAPPED: Plan = { ...SEVEN_PLAN, Aster: "middle", Bramble: "outside" };
const TURNED: Plan = { ...SEVEN_PLAN, Dahlia: "libero", Elder: "opposite" };
const SIX: Plan = {
  Juniper: "setter", Aster: "outside", Elder: "outside", Bramble: "middle", Clover: "middle", Dahlia: "opposite",
};
/** What is stored for a plan, without the players who are gone. */
const placesOf = (plan: Plan, ...gone: string[]) =>
  Object.entries(plan)
    .filter(([name]) => !gone.includes(name))
    .sort(([a], [b]) => a.localeCompare(b))
    .map((place) => place.join(" "))
    .join(", ");

/** Waits in the database until something else has this lock. */
const waitFor = (lock: string) => `do $$ begin
  for i in 1..500 loop
    exit when not pg_try_advisory_lock(${lock});
    perform pg_advisory_unlock(${lock});
    perform pg_sleep(0.02);
  end loop;
end $$`;
const outcomeOf = (running: Promise<unknown>) =>
  running.then(
    () => "done",
    (error) => /ERROR: +(\w+)/.exec(String(error))?.[1],
  );

const MARLOWE_GOES = ["leaves", "is removed", "deletes the account"];
type Case = [first: string, second: string, refusal: string, lineup: string, places: string];
/** All but the last few start with the lineup in `SEVEN_PLAN`. After the refusal comes what is stored then. */
const CASES: Case[] = [
  ...MARLOWE_GOES.flatMap((goes): Case[] => [
    ["publishes", goes, "done", "true 6 1", placesOf(SWAPPED, "Marlowe")],
    [goes, "publishes", "lineup_changed", "true 6 1", placesOf(SEVEN_PLAN, "Marlowe")],
    // Without Marlowe, neither is in the way.
    ["publishes without Marlowe", goes, "done", "true 6 0", placesOf(SIX)],
    [goes, "publishes without Marlowe", "done", "true 6 0", placesOf(SIX)],
  ]),
  ["publishes", "moves it to another day", "done", "", ""],
  ["moves it to another day", "publishes", "answers_open", "", ""],
  ["publishes", "moves it to another time", "done", "true 7 0", placesOf(SWAPPED)],
  ["moves it to another time", "publishes", "done", "true 7 0", placesOf(SWAPPED)],
  ["publishes", "cancels it", "done", "true 7 0", placesOf(SWAPPED)],
  ["cancels it", "publishes", "game_cancelled", "true 7 0", placesOf(SEVEN_PLAN)],
  ["publishes", "hands over the team", "done", "true 7 0", placesOf(SWAPPED)],
  ["hands over the team", "publishes", "game_unavailable", "true 7 0", placesOf(SEVEN_PLAN)],
  ["publishes", "deletes the team", "done", "", ""],
  ["deletes the team", "publishes", "game_unavailable", "", ""],
  ["publishes", "sees someone join", "done", "true 7 0", placesOf(SWAPPED)],
  ["sees someone join", "publishes", "done", "true 7 0", placesOf(SWAPPED)],
  ["publishes", "publishes the same", "done", "true 7 0", placesOf(SWAPPED)],
  ["publishes", "publishes something else", "lineup_changed", "true 7 0", placesOf(SWAPPED)],
  ["publishes", "publishes 'no lineup'", "lineup_changed", "true 7 0", placesOf(SWAPPED)],
  ["publishes 'no lineup'", "publishes", "lineup_changed", "false 1 0", "Juniper"],
  // Before there is a lineup. The job does nothing then, and that is no error.
  ["publishes", "is locked by the job", "done", "true 7 0", placesOf(SWAPPED)],
  ["is locked by the job", "publishes", "lineup_changed", "true 7 0", placesOf(SEVEN_PLAN)],
  ["is locked by the job", "publishes the job's lineup", "done", "true 7 0", placesOf(SEVEN_PLAN)],
];

for (const [name, cases] of [
  ["LOCK-11 TEAM-5 ACC-4 a player who goes", CASES.slice(0, 12)],
  ["LOCK-6 SCH-3 SCH-4 TEAM-2 TEAM-9 a change to the game or the team", CASES.slice(12, 24)],
  ["LOCK-3 LOCK-10 LOCK-13 another lineup", CASES.slice(24)],
] as const) {
  test(`${name}, at the same moment as publishing a lineup, never leaves something that is wrong`, async () => {
    await Promise.all(
      cases.map(async ([first, second, refusal, lineup, places]) => {
        const { juniper, marlowe, team, game } = await closedGame(SEVEN);
        const withJob = [first, second].includes("is locked by the job");
        // Not with `lockGame`, which has to wait for every other game that is due. So many at once
        // would hold up the tests in lineups-locking.spec.ts for too long.
        if (!withJob) await publishPlan(juniper, game, SEVEN_PLAN);
        const { players } = await callAs(juniper, "get_team", { p_team_id: team.id });
        const late = second === "sees someone join" || first === "sees someone join" ? await newAccount("Fern") : juniper;
        const key = await newKey();
        const due = withJob ? await takeDue(game, key) : null;
        const publishes = async (plan: Plan): Promise<Act> => [juniper, (await publishCall(juniper, game, plan)).sql];
        const save = (day: string, time: string) =>
          `save_game('${team.id}', '${game.id}', '${day}', '${time}', 'New gym', null, null, true)`;
        const act = async (what: string): Promise<Act> => {
          switch (what) {
            case "publishes":
            case "publishes the same":
              return publishes(SWAPPED);
            case "publishes without Marlowe":
              return publishes(SIX);
            case "publishes something else":
              return publishes(TURNED);
            case "publishes 'no lineup'":
              return publishes({ Juniper: "-" });
            case "publishes the job's lineup":
              return publishes(SEVEN_PLAN);
            case "is locked by the job": {
              const placements = JSON.stringify(await placementsFor(due!, SEVEN_PLAN));
              return ["a visitor", `save_locked_lineup('${key}', '${game.id}', '${due!.stamp}', '${placements}')`];
            }
            case "leaves":
              return [marlowe, `leave_team('${team.id}')`];
            case "is removed":
              return [juniper, `remove_player('${team.id}', '${players[1].id}')`];
            case "deletes the account":
              return [marlowe, "delete_my_account()"];
            case "moves it to another day":
              return [juniper, save(addDays(game.day, 3), "20:00")];
            case "moves it to another time":
              // Late that day, so that it's still to come. It is the day of the game's start.
              return [juniper, save(game.day, "23:59")];
            case "cancels it":
              return [juniper, `cancel_game('${game.id}')`];
            case "hands over the team":
              return [juniper, `hand_over_team('${team.id}', '${players[1].id}')`];
            case "deletes the team":
              return [juniper, `delete_team('${team.id}')`];
            default:
              return [late, `join_team('${team.code}')`];
          }
        };
        const what = `${first}, and then ${second}`;
        const acts = [await act(first), await act(second)] as const;
        expect.soft(await atTheSameMoment(...acts), what).toEqual(["done", refusal]);
        expect.soft(await storedLineup(game), what).toBe(lineup);
        expect.soft(await storedPlaces(game), what).toBe(places);
      }),
    );
  });
}

test("LOCK-6 LOCK-1 publishing that has to wait until after the start is too late, even if it was sent before", async () => {
  const { juniper, team, game } = await closedGame(SEVEN);
  await publishPlan(juniper, game, SEVEN_PLAN);
  const { sql } = await publishCall(juniper, game, SWAPPED);
  const lock = `hashtext('${game.id}')`;
  // Something else has the team's row. The start only comes once publishing is waiting for it.
  const holding = runAsOwner(`begin;
    select id from public.teams where id = '${team.id}' for update;
    select pg_advisory_xact_lock(${lock});
    do $$ begin
      for i in 1..500 loop
        if exists (select from pg_locks where not granted and pg_backend_pid() = any (pg_blocking_pids(pid))) then
          return;
        end if;
        perform pg_sleep(0.02);
      end loop;
      raise exception 'nothing is waiting';
    end $$;
    update public.games set starts_at = clock_timestamp() + interval '0.1 seconds' where id = '${game.id}';
    select pg_sleep(0.3);
    commit`);
  const publishing = outcomeOf(runAs(juniper, `${waitFor(lock)}; select public.${sql}`));
  await expect(holding).resolves.toContain("COMMIT");
  expect(await publishing).toBe("game_started");
  expect(await storedPlaces(game)).toBe(placesOf(SEVEN_PLAN));
});

test("LOCK-11 ACC-4 deleting accounts never gets stuck with publishing a lineup, whichever of them has started", async () => {
  const { juniper, marlowe, team, game } = await closedGame(SEVEN);
  const poppy = await newAccount("Poppy");
  await joinTeam(poppy, team.code);
  await publishPlan(juniper, game, SEVEN_PLAN);
  const { sql } = await publishCall(juniper, game, { ...SWAPPED, Poppy: "outside sub" });
  // Deleting locks the profile first. Both have done that when publishing starts, in either order.
  const deleting = [marlowe, poppy].map(({ id }) =>
    outcomeOf(
      runAsOwner(`begin;
        select user_id from public.profiles where user_id = '${id}' for update;
        select pg_advisory_xact_lock_shared(hashtext('${game.id}'));
        select pg_sleep(1);
        select public.delete_account('${id}');
        commit`),
    ),
  );
  const publishing = outcomeOf(
    runAs(juniper, `${waitFor(`hashtext('${game.id}')`)}; select pg_sleep(0.3); select public.${sql}`),
  );
  expect(await Promise.all(deleting)).toEqual(["done", "done"]);
  expect(await publishing).toBe("lineup_changed");
  expect(await storedLineup(game)).toBe("true 6 1");
  const gone = [marlowe, poppy].map(({ id }) => `'${id}'`).join();
  expect(await runAsOwner(`select count(*) from public.lineup_players where user_id in (${gone})`)).toBe("0");
});
