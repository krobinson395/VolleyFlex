// The captain generates a lineup early, or undoes that, at the same moment as something else. See
// "At the same moment" in docs/design/locking.md. Without a browser, because only two connections to
// the database are needed. The rest of what it checks is in supabase/tests/generate_early.test.sql.
import { expect } from "@playwright/test";
import { publishCall, SEVEN, SEVEN_PLAN } from "./change-lineup";
import { addDays, storedAnswers } from "./games";
import { earlyGame, storedTimes, storedVersion } from "./generate-early";
import { newKey, openGame, placementsFor, storedPlaces, takeDue, type Answers, type Plan } from "./lineups";
import { runAsOwner, test } from "./pickup";
import { atTheSameMoment, callAs, runAs, type Act } from "./teams";

test.describe.configure({ mode: "parallel" });

const SWAPPED: Plan = { ...SEVEN_PLAN, Aster: "middle", Bramble: "outside" };
const placesOf = (plan: Plan) =>
  Object.entries(plan)
    .sort(([a], [b]) => a.localeCompare(b))
    .map((place) => place.join(" "))
    .join(", ");
const FIVE: Answers = Object.fromEntries(Object.entries(SEVEN).slice(0, 5));

type Start = "open" | "five are coming" | "closed early" | "with a lineup";
type Case = [start: Start, first: string, second: string, refusal: string, times: "open" | "closed" | "moved", marlowe: string, places: string];
const OUTSIDE = "Marlowe outside setter";
/** After the refusal comes what is stored then: until when, Marlowe's answer, and the lineup. */
const CASES: Case[] = [
  ["open", "generates", "can't come", "answers_closed", "closed", OUTSIDE, ""],
  ["open", "can't come", "generates", "done", "closed", "Marlowe no", ""],
  ["five are coming", "can't come", "generates", "too_few_players", "open", "Marlowe no", ""],
  ["five are coming", "leaves", "generates", "too_few_players", "open", "", ""],
  ["open", "generates", "generates", "done", "closed", OUTSIDE, ""],
  ["open", "moves it to another day", "generates", "day_changed", "moved", "", ""],
  ["open", "hands over the team", "generates", "game_unavailable", "open", OUTSIDE, ""],
  ["with a lineup", "undoes", "publishes", "answers_open", "open", OUTSIDE, ""],
  ["with a lineup", "publishes", "undoes", "lineup_changed", "closed", OUTSIDE, placesOf(SWAPPED)],
  ["with a lineup", "undoes", "undoes", "done", "open", OUTSIDE, ""],
  ["with a lineup", "undoes", "can't come", "done", "open", "Marlowe no", ""],
  ["closed early", "undoes", "is locked by the job", "lineup_changed", "open", OUTSIDE, ""],
  ["closed early", "is locked by the job", "undoes", "lineup_changed", "closed", OUTSIDE, placesOf(SEVEN_PLAN)],
];

test("LOCK-14 LOCK-15 LOCK-3 LOCK-10 generating or undoing at the same moment as something else never loses an answer or leaves a lineup that doesn't fit", async () => {
  await Promise.all(
    CASES.map(async ([start, first, second, refusal, times, marlowesAnswer, places]) => {
      const isOpen = start === "open" || start === "five are coming";
      const answers = start === "five are coming" ? FIVE : SEVEN;
      const { juniper, marlowe, team, game } = await (isOpen
        ? openGame(answers)
        : earlyGame(answers, start === "with a lineup" ? SEVEN_PLAN : undefined));
      const moved = addDays(game.day, 3);
      const version = await storedVersion(game);
      const act = async (what: string): Promise<Act> => {
        switch (what) {
          case "generates":
            return [juniper, `close_answers('${game.id}', '${game.day}')`];
          case "undoes":
            return [juniper, `reopen_answers('${game.id}', ${version ? `'${version}'` : "null"})`];
          case "can't come":
            return [marlowe, `save_answer('${game.id}', '${game.day}', false, null, null, false)`];
          case "leaves":
            return [marlowe, `leave_team('${team.id}')`];
          case "moves it to another day":
            return [juniper, `save_game('${team.id}', '${game.id}', '${moved}', '19:00', 'Main gym', null, null, true)`];
          case "hands over the team": {
            const { players } = await callAs(juniper, "get_team", { p_team_id: team.id });
            return [juniper, `hand_over_team('${team.id}', '${players[1].id}')`];
          }
          case "publishes":
            return [juniper, (await publishCall(juniper, game, SWAPPED)).sql];
          default: {
            const key = await newKey();
            const due = await takeDue(game, key);
            const placements = JSON.stringify(await placementsFor(due, SEVEN_PLAN));
            return ["a visitor", `save_locked_lineup('${key}', '${game.id}', '${due.stamp}', '${placements}')`];
          }
        }
      };
      const what = `${start}: ${first}, and then ${second}`;
      const acts = [await act(first), await act(second)] as const;
      expect.soft(await atTheSameMoment(...acts), what).toEqual(["done", refusal]);
      const until = { open: `open until ${game.day}`, closed: `closed, undo until ${game.day}`, moved: `open until ${moved}` };
      expect.soft(await storedTimes(game), what).toBe(`${until[times]} 08:00`);
      const isMarlowes = (answer: string) => answer.startsWith("Marlowe");
      expect.soft((await storedAnswers(game)).split(", ").filter(isMarlowes).join(), what).toBe(marlowesAnswer);
      expect.soft(await storedPlaces(game), what).toBe(places);
    }),
  );
});

test("LOCK-15 undoing that has to wait until after the normal time is too late, even if it was sent before", async () => {
  const { juniper, team, game } = await earlyGame(SEVEN, SEVEN_PLAN);
  const version = await storedVersion(game);
  const lock = `hashtext('${game.id}')`;
  // Something else has the team's row. The normal time only comes once undoing is waiting for it.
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
    update public.games set would_close_at = clock_timestamp() + interval '0.1 seconds' where id = '${game.id}';
    select pg_sleep(0.3);
    commit`);
  const isHeld = `do $$ begin
    for i in 1..500 loop
      exit when not pg_try_advisory_lock(${lock});
      perform pg_advisory_unlock(${lock});
      perform pg_sleep(0.02);
    end loop;
  end $$`;
  const undoing = runAs(juniper, `${isHeld}; select public.reopen_answers('${game.id}', '${version}')`).then(
    () => "done",
    (error) => /ERROR: +(\w+)/.exec(String(error))?.[1],
  );
  await expect(holding).resolves.toContain("COMMIT");
  expect(await undoing).toBe("too_late");
  expect(await storedVersion(game)).toBe(version);
});
