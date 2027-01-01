// Two things that happen to a team's games at the same moment. See docs/design/schedule.md.
// Everything else that the database checks is in supabase/tests/schedule.test.sql.
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { newAccount } from "./accounts";
import { addPastGames, newGame, storedGames } from "./games";
import { runAsOwner, test } from "./pickup";
import { atTheSameMoment, callAs, joinTeam, newTeam, runAs } from "./teams";

test.describe.configure({ mode: "parallel" });

test("SCH-1 SCH-3 SCH-4 TEAM-2 TEAM-6 TEAM-9 two things at the same moment never break the rules for games", async () => {
  const people = await Promise.all(["Juniper", "Marlowe", "Aster", "Bramble"].map(newAccount));
  // Before each, a team has a game in the main gym. After "->" come its games then.
  const cases: [first: string, second: string, refusal: string, after: string, coming?: number, past?: number][] = [
    ["adds", "adds another", "too_many_games", "50 games", 48],
    ["adds", "adds another", "schedule_full", "500 games", 0, 498],
    ["adds", "adds", "done", "Main gym, New gym"],
    ["changes", "cancels", "done", "Changed gym (cancelled)"],
    ["cancels", "changes", "game_cancelled", "Main gym (cancelled)"],
    ["cancels", "cancels", "done", "Main gym (cancelled)"],
    ["adds", "moves the team", "done", "Main gym, New gym"],
    ["moves the team", "adds", "done", "Main gym, New gym"],
    ["changes", "moves the team", "done", "Changed gym"],
    ["moves the team", "changes", "done", "Changed gym"],
    ["adds", "deletes the team", "done", ""],
    ["deletes the team", "adds", "team_unavailable", ""],
    ["deletes the team", "cancels", "game_unavailable", ""],
    ["hands over", "adds", "team_unavailable", "Main gym"],
    ["hands over", "changes", "team_unavailable", "Main gym"],
    ["hands over", "cancels", "game_unavailable", "Main gym"],
    ["hands over", "moves the team", "team_unavailable", "Main gym"],
  ];
  await Promise.all(
    cases.map(async ([first, second, refusal, after, coming = 0, past = 0], index) => {
      // Taking turns, because nobody can lead more than 10 teams.
      const [juniper, marlowe] = [people[index % 4], people[(index + 1) % 4]];
      const team = await newTeam(juniper);
      const { id, code } = team;
      await joinTeam(marlowe, code);
      const { players } = await callAs(juniper, "get_team", { p_team_id: id });
      const game = await newGame(juniper, team);
      if (past) await addPastGames(team, past);
      if (coming) {
        await runAs(
          juniper,
          `select public.save_game('${id}', gen_random_uuid(), current_date + 30 + n, '19:00', 'Gym', null, null)
           from generate_series(1, ${coming}) n`,
        );
      }
      const save = (gameId: string, days: number, gym: string) =>
        `save_game('${id}', '${gameId}', current_date + ${days}, '20:00', '${gym}', null, null)`;
      const newId = randomUUID();
      const calls: Record<string, string> = {
        adds: save(newId, 25, "New gym"),
        "adds another": save(randomUUID(), 26, "Other gym"),
        changes: save(game.id, 27, "Changed gym"),
        cancels: `cancel_game('${game.id}')`,
        "moves the team": `save_team('${id}', 'Falcons', 'Europe/London')`,
        "deletes the team": `delete_team('${id}')`,
        "hands over": `hand_over_team('${id}', '${players[1].id}')`,
      };
      const what = `${first}, and then ${second}`;
      const before = await storedGames(team);
      const outcomes = await atTheSameMoment([juniper, calls[first]], [juniper, calls[second]]);
      expect.soft(outcomes, what).toEqual(["done", refusal]);
      const [stored, wrong] = (
        await runAsOwner(`
          select case when count(*) > 9 then count(*) || ' games' else string_agg(
              location || case when cancelled_at is null then '' else ' (cancelled)' end, ', ' order by starts_at
            ) end,
            count(*) filter (where starts_at <> (day + start_time) at time zone time_zone
              or answers_close_at <> public.answers_close_at(p_day => day, p_start_time => start_time,
                p_time_zone => time_zone, p_now => now(), p_lineup_when => t.lineup_when, p_lineup_time => t.lineup_time,
                p_lineup_hours => t.lineup_hours))
          from public.games g left join public.teams t on t.id = g.team_id where g.team_id = '${id}'`)
      ).split("|");
      expect.soft(stored, what).toBe(after);
      // Handing over changes no game, and the old captain can't anymore.
      if (first === "hands over") expect.soft(await storedGames(team), what).toBe(before);
      expect.soft(wrong, `${what}: games whose moments don't fit the time zone`).toBe("0");
    }),
  );
});
