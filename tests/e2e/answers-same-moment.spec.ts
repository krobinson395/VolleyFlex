// An answer at the same moment as something else that happens to the game, the team or the
// player. See docs/design/schedule.md. Everything else that the database checks is in
// supabase/tests/answers.test.sql.
import { expect } from "@playwright/test";
import { newAccount } from "./accounts";
import { addDays, COMING, newGame, saveAnswer, storedAnswers } from "./games";
import { runAsOwner, test } from "./pickup";
import { addTeammates, atTheSameMoment, callAs, joinTeam, newTeam, runAs } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "Doesn't use a browser");

/** For each of these the page has something to say, unlike for a deadlock or a missing row. */
const isGone = expect.stringMatching(/^(game_unavailable|no_profile|not_signed_in)$/);

test("PREF-1 PREF-3 PREF-4 SCH-3 SCH-4 TEAM-5 ACC-4 an answer at the same moment as something else is never for the wrong day or for someone who left", async () => {
  const captains = await Promise.all(["Juniper", "Clover", "Aster"].map(newAccount));
  // Marlowe answers. After "->" come the answers that are there then.
  const cases: [first: string, second: string, refusal: unknown, after: string, players?: number][] = [
    ["answers", "is asked about moving it", "clears_answers", "Marlowe fill"],
    ["is asked about moving it", "answers", "day_changed", ""],
    ["answers", "is moved", "done", ""],
    ["is moved", "answers", "day_changed", ""],
    ["answers", "gets another time", "done", "Marlowe fill"],
    ["gets another time", "answers", "done", "Marlowe fill"],
    ["answers", "is cancelled", "done", "Marlowe fill"],
    ["is cancelled", "answers", "game_cancelled", ""],
    ["answers", "is removed", "done", ""],
    ["is removed", "answers", "game_unavailable", ""],
    ["answers", "leaves", "done", ""],
    ["leaves", "answers", "game_unavailable", ""],
    ["answers", "deletes the account", "done", ""],
    ["deletes the account", "answers", isGone, ""],
    ["answers", "sees the team deleted", "done", ""],
    ["sees the team deleted", "answers", "game_unavailable", ""],
    ["answers", "answers on another phone", "done", "Marlowe no"],
    ["answers on another phone", "answers", "done", "Marlowe fill"],
    ["answers", "sees someone join", "done", "Marlowe fill", 7],
    ["sees someone join", "answers", "done", "Marlowe fill sub", 7],
  ];
  await Promise.all(
    cases.map(async ([first, second, refusal, after, players = 2], index) => {
      // Taking turns, because nobody can lead more than 10 teams.
      const captain = captains[index % captains.length];
      const [marlowe, late, { id, code }] = await Promise.all([
        newAccount("Marlowe"),
        newAccount("Bramble"),
        newTeam(captain),
      ]);
      await joinTeam(marlowe, code);
      const { players: people } = await callAs(captain, "get_team", { p_team_id: id });
      if (players > 2) await addTeammates({ id, code, name: "Falcons" }, players - 2);
      const game = await newGame(captain, { id, code, name: "Falcons" });
      const save = (day: string, time: string, clears: boolean) =>
        `save_game('${id}', '${game.id}', '${day}', '${time}', 'New gym', null, null, ${clears})`;
      const nextDay = addDays(game.day, 1);
      const act = (what: string): Parameters<typeof atTheSameMoment>[0] => {
        if (what === "answers") return [marlowe, `save_answer('${game.id}', '${game.day}', true, 'fill', null, true)`];
        if (what === "answers on another phone") {
          return [marlowe, `save_answer('${game.id}', '${game.day}', false, null, null, false)`];
        }
        if (what === "is asked about moving it") return [captain, save(nextDay, "20:00", false)];
        if (what === "is moved") return [captain, save(nextDay, "20:00", true)];
        if (what === "gets another time") return [captain, save(game.day, "20:00", false)];
        if (what === "is cancelled") return [captain, `cancel_game('${game.id}')`];
        if (what === "is removed") return [captain, `remove_player('${id}', '${people[1].id}')`];
        if (what === "leaves") return [marlowe, `leave_team('${id}')`];
        if (what === "deletes the account") return [marlowe, "delete_my_account()"];
        if (what === "sees the team deleted") return [captain, `delete_team('${id}')`];
        return [late, `join_team('${code}')`];
      };
      const what = `Marlowe or the game ${first}, and then ${second}`;
      const outcomes = await atTheSameMoment(act(first), act(second));
      expect.soft(outcomes, what).toEqual(["done", refusal]);
      expect.soft(await storedAnswers(game), what).toBe(after);
    }),
  );
});

test("PREF-4 LOCK-1 an answer that has to wait until after the closing time is too late, even if it was sent before", async () => {
  const juniper = await newAccount("Juniper");
  await Promise.all(
    [false, true].map(async (hadAnswer) => {
      const [marlowe, team] = await Promise.all([newAccount("Marlowe"), newTeam(juniper)]);
      await joinTeam(marlowe, team.code);
      const game = await newGame(juniper, team);
      if (hadAnswer) await saveAnswer(marlowe, game, COMING);
      const lock = `hashtext('${game.id}')`;
      // Something else has the team's row. The closing time only comes once the answer is
      // waiting for that row, so the answer always began before it, however slow this is.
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
          raise exception 'no answer is waiting';
        end $$;
        update public.games set answers_close_at = clock_timestamp() + interval '0.1 seconds' where id = '${game.id}';
        select pg_sleep(0.3);
        commit`);
      const isHeld = `do $$ begin
        for i in 1..500 loop
          exit when not pg_try_advisory_lock(${lock});
          perform pg_advisory_unlock(${lock});
          perform pg_sleep(0.02);
        end loop;
      end $$`;
      const answering = runAs(
        marlowe,
        `${isHeld}; select public.save_answer('${game.id}', '${game.day}', false, null, null, false)`,
      ).then(
        () => "done",
        (error) => /ERROR: +(\w+)/.exec(String(error))?.[1],
      );
      const what = hadAnswer ? "changing an answer" : "a first answer";
      await expect(holding, what).resolves.toContain("COMMIT");
      expect.soft(await answering, what).toBe("answers_closed");
      expect.soft(await storedAnswers(game), what).toBe(hadAnswer ? "Marlowe fill" : "");
    }),
  );
});

test("PREF-1 ACC-4 deleting an account never gets stuck with an answer, whichever of them has started", async () => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  await Promise.all(
    [false, true].map(async (hadAnswer) => {
      const marlowe = await newAccount("Marlowe");
      await joinTeam(marlowe, team.code);
      const answer = (isComing: boolean, before = "select 1") =>
        runAs(
          marlowe,
          `${before}; select public.save_answer('${game.id}', '${game.day}', ${isComing}, ${isComing ? "'fill'" : "null"}, null, false)`,
        );
      if (hadAnswer) await answer(true);
      const lock = `hashtext('${marlowe.id}')`;
      const deleting = runAsOwner(`begin;
        select user_id from public.profiles where user_id = '${marlowe.id}' for update;
        select pg_advisory_xact_lock(${lock});
        select pg_sleep(1);
        select public.delete_account('${marlowe.id}');
        commit`);
      // Deleting locks the profile first. The answer starts right after that.
      const isDeleting = `do $$ begin
        for i in 1..500 loop
          exit when not pg_try_advisory_lock(${lock});
          perform pg_advisory_unlock(${lock});
          perform pg_sleep(0.02);
        end loop;
      end $$`;
      const answering = answer(false, isDeleting).then(
        () => "done",
        (error) => /ERROR: +(\w+)/.exec(String(error))?.[1],
      );
      await expect(deleting, "deleting").resolves.toContain("COMMIT");
      expect.soft(await answering, "answering").toMatch(/^(done|game_unavailable|no_profile|not_signed_in)$/);
      const left = `select count(*) from public.game_answers where user_id = '${marlowe.id}'`;
      expect.soft(await runAsOwner(left)).toBe("0");
    }),
  );
});
