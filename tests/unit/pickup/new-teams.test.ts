/** Whether the teams were made again since the host pressed the button: PICK-4. */
import { expect, test } from "vitest";
import { hasNewTeams } from "@/pickup/new-teams";
import type { TeamPlace, TeamsStatus } from "@/pickup/teams";

const setter: TeamPlace = { team: 1, position: "setter", isSub: false };
const middle: TeamPlace = { team: 1, position: "middle", isSub: false };
const page = (teamsStatus: TeamsStatus, places: Record<string, TeamPlace | null>) => ({
  teamsStatus,
  players: Object.entries(places).map(([id, placement]) => ({ id, placement })),
});
const start = page("current", { a: setter, b: middle });

test("teams that are the same aren't new, whoever joins or leaves", () => {
  expect(hasNewTeams(start, page("current", { a: { ...setter }, b: middle }))).toBe(false);
  expect(hasNewTeams(start, page("outdated", { a: setter }))).toBe(false);
  expect(hasNewTeams(start, page("outdated", { a: setter, b: middle, c: null }))).toBe(false);
});

test("teams are new when someone has another place, or a first one", () => {
  expect(hasNewTeams(start, page("current", { a: middle, b: setter }))).toBe(true);
  expect(hasNewTeams(start, page("outdated", { a: setter, b: { ...middle, team: 2 } }))).toBe(true);
  expect(hasNewTeams(start, page("current", { a: setter, b: { ...middle, isSub: true } }))).toBe(true);
  expect(hasNewTeams(page(null, { a: null }), page("current", { a: setter }))).toBe(true);
});

test("teams that aren't outdated anymore are new, even with the same places", () => {
  expect(hasNewTeams(page("outdated", { a: setter }), page("current", { a: setter }))).toBe(true);
});
