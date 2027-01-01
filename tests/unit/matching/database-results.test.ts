/** What the database is compared with really comes from the engine: LOCK-9, M-3 to M-5. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { databaseResults } from "./database-results";

const file = readFileSync("supabase/tests/lineups_points.test.sql", "utf8").replaceAll("\r\n", "\n");

// If the rules ever change, copy the new text from the failure into that file.
it.each(Object.entries(databaseResults()))(
  "LOCK-9 M-3 M-5: the text $%s$ in lineups_points.test.sql is what the engine gives",
  (name, text) => {
    expect(file.split(`$${name}$`)[1]).toBe(`\n${text}\n`);
  },
);

it("LOCK-9 M-3 M-5: it has every result, for starters and for subs", () => {
  const { results, season } = databaseResults();
  // 3 positions with 5 players, 4 with 6, and 5 with each number from 7 to 14.
  expect(results.split("\n")).toHaveLength(3 + 4 + 8 * 5);
  for (const letter of "fmsna") expect(results).toMatch(new RegExp(` [fmsna]*${letter}[fmsna]*$`, "m"));
  // Nothing moves up with 7 or more players, so never for a sub.
  expect(season).toContain(" false moved_up_choice ");
  for (const result of ["first_choice", "second_choice", "neither_choice", "fill_alone"]) {
    expect(season).toContain(` false ${result} `);
    expect(season).toContain(` true ${result} `);
  }
});
