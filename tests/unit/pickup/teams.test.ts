/** Choosing, describing and re-running pickup teams: PICK-4. */
import { describe, expect, it } from "vitest";
import type { Choice } from "@/matching/types";
import {
  describePlace,
  describeStanding,
  newTeams,
  openPlaces,
  startingTeamCount,
  teamOptions,
  type TeamPlace,
} from "@/pickup/teams";

const labels = (playerCount: number) => teamOptions(playerCount).map(({ label }) => label);

/** Players without choices that matter here, on these teams. */
const onTeams = (teams: (number | null)[]) =>
  teams.map((team) => ({
    placement: team === null ? null : { team, position: "setter" as const, isSub: false },
  }));

const group = (choices: [Choice, Choice | null][], places: TeamPlace[] | null = null) =>
  choices.map(([firstChoice, secondChoice], index) => ({
    name: `Player ${index}`,
    firstChoice,
    secondChoice,
    willingToSub: false,
    placement: places?.[index] ?? null,
  }));

describe("PICK-4: the numbers of teams to choose from", () => {
  it("names each size once, largest first", () => {
    expect(labels(4)).toEqual([]);
    expect(labels(7)).toEqual(["1 team of 7"]);
    expect(labels(10)).toEqual(["1 team of 10", "2 teams of 5"]);
    expect(labels(13)).toEqual(["1 team of 13", "2 teams of 7 and 6"]);
    expect(labels(16)).toEqual(["2 teams of 8", "3 teams of 6 and 5"]);
  });

  it("starts at what there is now if it is still possible, or else at the suggestion", () => {
    const placed = (team: number, count: number) => new Array<number>(count).fill(team);
    expect(startingTeamCount(onTeams(new Array<null>(12).fill(null)))).toBe(2);
    expect(startingTeamCount(onTeams(placed(1, 12)))).toBe(1);
    expect(startingTeamCount(onTeams([...placed(1, 12), null, null]))).toBe(1);
    // 15 players are too many for one team.
    expect(startingTeamCount(onTeams([...placed(1, 12), null, null, null]))).toBe(2);
    expect(startingTeamCount(onTeams([...placed(1, 5), ...placed(2, 4)]))).toBe(1);
  });
});

it.each<[TeamPlace, boolean, string]>([
  [{ team: 1, position: "setter", isSub: false }, true, "You're playing Setter"],
  [{ team: 1, position: "middle", isSub: true }, true, "You're a sub at Middle"],
  [{ team: 2, position: "setter", isSub: false }, false, "You're on Team 2, playing Setter"],
  [{ team: 2, position: "middle", isSub: true }, false, "You're on Team 2, as a sub at Middle"],
])("PICK-4: %j, only team: %s", (place, isOnlyTeam, text) => {
  expect(describePlace(place, isOnlyTeam)).toBe(text);
});

describe("PICK-4: making teams again", () => {
  const certain: [Choice, Choice | null][] = [
    ["setter", "libero"],
    ["outside", "middle"],
    ["outside", "middle"],
    ["middle", "outside"],
    ["middle", "opposite"],
    ["opposite", "setter"],
    ["libero", "fill"],
  ];
  // The first two can trade places.
  const trading: [Choice, Choice | null][] = [
    ["setter", "opposite"],
    ["setter", "opposite"],
    ...certain.slice(1, 5),
    ["libero", "fill"],
  ];

  it("makes nothing when current teams are the only best ones", () => {
    const places = newTeams(group(certain), null, 1)!;
    expect(places.map(({ position }) => position)).toEqual(certain.map(([first]) => first));
    expect(newTeams(group(certain, places), "current", 1)).toBeNull();
    // Outdated ones are always made again, so that they count as current.
    expect(newTeams(group(certain, places), "outdated", 1)).toEqual(places);
  });

  it("replaces current teams that aren't the best, even if there is only one best", () => {
    const best = newTeams(group(certain), null, 1)!;
    const worse = [best[1], best[0], ...best.slice(2)];
    expect(newTeams(group(certain, worse), "current", 1)).toEqual(best);
  });

  it("always changes current teams when it can", () => {
    let places = newTeams(group(trading), null, 1)!;
    for (let i = 0; i < 20; i++) {
      const next = newTeams(group(trading, places), "current", 1)!;
      expect(next[0].position).toBe(places[1].position);
      places = next;
    }
  });
});

describe("PICK-4: places that nobody has anymore", () => {
  const LINEUP = ["setter", "outside", "outside", "middle", "middle", "opposite", "libero"] as const;
  /** A lineup of this size, without the players at these places in it. */
  const without = (size: number, ...gone: number[]) =>
    [...LINEUP, "outside" as const, "libero" as const]
      .slice(0, size)
      .map((position, i) => ({ position, isSub: i >= 7 }))
      .filter((_, i) => !gone.includes(i));

  it.each([5, 6, 7, 8, 9])("a full team of %i has none", (size) => {
    expect(openPlaces(without(size))).toEqual([]);
  });

  it.each<[string, ReturnType<typeof without>, string[]]>([
    ["a Setter", without(5, 0), ["setter"]],
    ["an Outside and both Middles", without(7, 1, 3, 4), ["outside", "middle", "middle"]],
    ["an Opposite, when there is a Libero", without(7, 5), ["opposite"]],
    ["an Opposite and a Libero, when there are subs", without(8, 5, 6), ["opposite", "libero"]],
    ["a Libero, when only a Libero sub is left", without(9, 6, 7), ["libero"]],
    // These could have been teams of 5 or 6, so nobody can tell.
    ["no Opposite, when nothing shows there was one", without(6, 5), []],
    ["no Libero, when nothing shows there was one", without(7, 6), []],
  ])("shows %s", (_what, members, open) => {
    expect(openPlaces(members)).toEqual(open);
  });
});

it.each<[TeamPlace | null, "current" | "outdated" | null, (string | null)[]]>([
  [null, null, [null, "The host will assign positions. Come back to this page to see yours."]],
  [{ team: 1, position: "setter", isSub: false }, "current", ["You're playing Setter", null]],
  [
    { team: 1, position: "setter", isSub: false },
    "outdated",
    ["You're playing Setter", "The players have changed since, so this may change."],
  ],
  [null, "outdated", [null, "You don't have a place yet. The host needs to reshuffle."]],
])("PICK-7: how things stand with %j and teams that are %s", (placement, status, [place, note]) => {
  expect(describeStanding(placement, status, true)).toEqual({ place, note });
});
