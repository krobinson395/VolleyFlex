/**
 * Groups of 5 to 8 with every best lineup worked out by hand.
 *
 * solvers.test.ts confirms the lists with an exhaustive search, so they can be
 * trusted without the engine. match-lineup.test.ts then checks the engine.
 */
import type { Placement, Player, Position } from "@/matching/types";
import { player } from "./helpers";

export interface Case {
  name: string;
  players: Player[];
  /** Every best lineup. More than one means a random tie. */
  best: Placement[][];
}

type Spot = Position | `${Position} sub`;

function lineup(spots: Record<string, Spot>): Placement[] {
  return Object.entries(spots).map(([playerId, spot]) => ({
    playerId,
    position: spot.replace(" sub", "") as Position,
    isSub: spot.endsWith(" sub"),
  }));
}

/** One lineup for each player who could be the odd one out. */
function oneOf(
  base: Record<string, Spot>,
  names: string[],
  usual: Spot,
  odd: Spot,
): Placement[][] {
  return names.map((name) =>
    lineup({
      ...base,
      ...Object.fromEntries(names.map((n) => [n, n === name ? odd : usual])),
    }),
  );
}

type Extra = Parameters<typeof player>[3];

/** The base group from "Worked examples", with changes to some players. */
export function baseGroup(changes: Record<string, Extra> = {}): Player[] {
  return [
    player("Ana", "outside", "middle", changes.Ana),
    player("Ben", "outside", "opposite", changes.Ben),
    player("Cam", "outside", "middle", changes.Cam),
    player("Dee", "middle", "outside", changes.Dee),
    player("Eli", "middle", "opposite", changes.Eli),
    player("Fay", "setter", "libero", changes.Fay),
    player("Gus", "libero", "fill", changes.Gus),
  ];
}

const example1: Record<string, Spot> = {
  Ana: "outside",
  Ben: "opposite",
  Cam: "outside",
  Dee: "middle",
  Eli: "middle",
  Fay: "setter",
  Gus: "libero",
};
const example2: Record<string, Spot> = {
  Ben: "outside",
  Dee: "middle",
  Eli: "opposite",
  Fay: "setter",
  Gus: "libero",
};
const example4: Record<string, Spot> = {
  Dee: "middle",
  Eli: "middle",
  Fay: "setter",
  Gus: "libero",
  Hal: "opposite",
};
const hopefuls = ["Ana", "Ben", "Cam"];

export const workedExamples: Case[] = [
  {
    name: "Example 1: the base group",
    players: baseGroup(),
    best: [lineup(example1)],
  },
  {
    name: "Example 2: Ben has 2 miss points",
    players: baseGroup({ Ben: { miss: 2 } }),
    best: oneOf(example2, ["Ana", "Cam"], "outside", "middle"),
  },
  {
    name: "Example 3: Hal wants Middle and is willing to sub",
    players: [...baseGroup(), player("Hal", "middle", "outside", { willing: true })],
    best: [lineup({ ...example1, Hal: "middle sub" })],
  },
  {
    name: "Example 4: Hal wants Opposite and nobody is willing to sub",
    players: [...baseGroup(), player("Hal", "opposite", "outside")],
    best: oneOf(example4, hopefuls, "outside", "outside sub"),
  },
  {
    name: "Example 6: Hal wants Setter, is willing to sub and has 1 miss point",
    players: [
      ...baseGroup(),
      player("Hal", "setter", "outside", { willing: true, miss: 1 }),
    ],
    best: oneOf(
      {
        Dee: "middle",
        Eli: "middle",
        Fay: "libero",
        Gus: "opposite",
        Hal: "setter",
      },
      hopefuls,
      "outside",
      "outside sub",
    ),
  },
  {
    name: "Example 7: 6 players, so no Libero",
    players: [
      player("Xan", "setter", "fill", { miss: 1 }),
      player("Yui", "setter", "libero"),
      player("Ana", "outside", "middle"),
      player("Cam", "outside", "middle"),
      player("Dee", "middle", "outside"),
      player("Eli", "middle", "opposite"),
    ],
    best: [
      lineup({
        Xan: "setter",
        Yui: "opposite",
        Ana: "outside",
        Cam: "outside",
        Dee: "middle",
        Eli: "middle",
      }),
    ],
  },
];

/** Val and Wes both want Setter. The loser plays Opposite, which nobody chose. */
function setterRivals(wesMiss: number, attending: 7 | 8): Player[] {
  const group = [
    player("Val", "setter", "fill", { willing: true }),
    player("Wes", "setter", "fill", { miss: wesMiss }),
    player("Ana", "outside", "fill"),
    player("Bea", "outside", "fill"),
    player("Cal", "middle", "fill"),
    player("Dot", "middle", "fill"),
    player("Gus", "libero", "fill"),
  ];
  return attending === 7
    ? group
    : [...group, player("Hal", "middle", "fill", { willing: true })];
}

function setterRivalsLineup(setter: "Val" | "Wes", attending: 7 | 8) {
  return lineup({
    Val: setter === "Val" ? "setter" : "opposite",
    Wes: setter === "Wes" ? "setter" : "opposite",
    Ana: "outside",
    Bea: "outside",
    Cal: "middle",
    Dot: "middle",
    Gus: "libero",
    ...(attending === 8 ? { Hal: "middle sub" as const } : {}),
  });
}

/** Seven players who fit the seven places exactly, plus Zed on Fill alone. */
function zedGroup(zed: Extra, others: Record<string, Extra> = {}): Player[] {
  return [
    player("Sam", "setter", "fill", others.Sam),
    player("Ana", "outside", "fill", others.Ana),
    player("Bea", "outside", "fill", others.Bea),
    player("Cal", "middle", "fill", others.Cal),
    player("Dot", "middle", "fill", others.Dot),
    player("Oli", "opposite", "fill", others.Oli),
    player("Lou", "libero", "fill", others.Lou),
    player("Zed", "fill", null, zed),
  ];
}

const zedStarters: Record<string, Spot> = {
  Sam: "setter",
  Ana: "outside",
  Bea: "outside",
  Cal: "middle",
  Dot: "middle",
  Oli: "opposite",
  Lou: "libero",
};

export const ruleCases: Case[] = [
  {
    name: "M-7 step 2: the player left outside their top two has the lowest priority",
    players: [
      player("Ann", "setter", "outside", { miss: 3 }),
      player("Bob", "setter", "outside", { miss: 2 }),
      player("Cat", "setter", "outside", { miss: 1 }),
      player("Dan", "setter", "outside"),
      player("Eve", "middle", "setter"),
    ],
    best: [
      lineup({
        Ann: "setter",
        Bob: "outside",
        Cat: "outside",
        Dan: "middle",
        Eve: "middle",
      }),
    ],
  },
  {
    name: "M-6: with 7 attending, being willing to sub gives no bonus",
    players: setterRivals(1, 7),
    best: [setterRivalsLineup("Wes", 7)],
  },
  {
    name: "M-6: with 8 attending, a volunteer beats 3 miss points",
    players: setterRivals(3, 8),
    best: [setterRivalsLineup("Val", 8)],
  },
  {
    name: "M-6: with 8 attending, a volunteer ties with 4 miss points",
    players: setterRivals(4, 8),
    best: [setterRivalsLineup("Val", 8), setterRivalsLineup("Wes", 8)],
  },
  {
    name: "M-6: with 8 attending, a volunteer loses to 5 miss points",
    players: setterRivals(5, 8),
    best: [setterRivalsLineup("Wes", 8)],
  },
  {
    name: "M-7 step 3: a non-volunteer can be subbed so a volunteer keeps their first choice",
    players: [
      ...baseGroup({ Fay: { willing: true } }),
      player("Hal", "opposite", "outside"),
    ],
    best: oneOf(example4, hopefuls, "outside", "outside sub"),
  },
  {
    name: "M-7 step 3: a volunteer is subbed before others, even with more past sub appearances",
    players: zedGroup({ willing: true, subs: 9 }),
    best: [
      lineup({ ...zedStarters, Zed: "outside sub" }),
      lineup({ ...zedStarters, Zed: "middle sub" }),
    ],
  },
  {
    name: "M-7 step 3: a Fill player who did not volunteer also costs 4 as a sub",
    players: zedGroup({ subs: 1 }),
    best: [
      lineup({ ...zedStarters, Ana: "outside sub", Zed: "outside" }),
      lineup({ ...zedStarters, Bea: "outside sub", Zed: "outside" }),
      lineup({ ...zedStarters, Cal: "middle sub", Zed: "middle" }),
      lineup({ ...zedStarters, Dot: "middle sub", Zed: "middle" }),
    ],
  },
  {
    name: "M-7 step 4: the sub is the one with fewest past sub appearances",
    players: [
      ...baseGroup({ Ana: { subs: 2 }, Ben: { subs: 1 }, Cam: { subs: 2 } }),
      player("Hal", "opposite", "outside"),
    ],
    best: [
      lineup({
        ...example4,
        Ana: "outside",
        Ben: "outside sub",
        Cam: "outside",
      }),
    ],
  },
  {
    name: "M-7 step 4: past sub appearances outrank an even spread",
    players: zedGroup(
      { subs: 1 },
      Object.fromEntries(
        ["Ana", "Bea", "Cal", "Dot", "Lou"].map((name) => [name, { subs: 1 }]),
      ),
    ),
    best: [lineup({ ...zedStarters, Oli: "opposite sub", Zed: "opposite" })],
  },
  {
    name: "M-9: 1,000,000 miss points do not hide a difference of 1 in the score",
    players: baseGroup({ Ben: { miss: 2 }, Fay: { miss: 1_000_000 } }),
    best: oneOf(example2, ["Ana", "Cam"], "outside", "middle"),
  },
  {
    name: "M-9: 1,000,000 miss points do not hide a difference in past sub appearances",
    players: [
      ...baseGroup({
        Ana: { subs: 2 },
        Ben: { subs: 1 },
        Cam: { subs: 2 },
        Fay: { miss: 1_000_000 },
      }),
      player("Hal", "opposite", "outside"),
    ],
    best: [
      lineup({
        ...example4,
        Ana: "outside",
        Ben: "outside sub",
        Cam: "outside",
      }),
    ],
  },
  {
    name: "M-9: 1,000,000 miss points do not hide a difference in the spread of subs",
    players: zedGroup({ willing: true }, { Sam: { miss: 1_000_000 } }),
    best: [
      lineup({ ...zedStarters, Zed: "outside sub" }),
      lineup({ ...zedStarters, Zed: "middle sub" }),
    ],
  },
  {
    name: "M-5: with 6 players, a second choice moves up when the first was Libero",
    players: [
      player("Lou", "libero", "setter", { miss: 1 }),
      player("Sam", "setter", "opposite"),
      player("Ana", "outside", "middle"),
      player("Bea", "outside", "middle"),
      player("Cal", "middle", "outside"),
      player("Dot", "middle", "outside"),
    ],
    best: [
      lineup({
        Lou: "setter",
        Sam: "opposite",
        Ana: "outside",
        Bea: "outside",
        Cal: "middle",
        Dot: "middle",
      }),
    ],
  },
  {
    name: "M-5: with 5 players, Opposite and Libero together count as Fill alone",
    players: [
      player("Pat", "opposite", "libero", { miss: 100 }),
      player("Quin", "opposite", "setter", { miss: 1 }),
      player("Ana", "outside", "middle"),
      player("Bea", "outside", "middle"),
      player("Cal", "middle", "outside"),
    ],
    best: [
      lineup({
        Pat: "middle",
        Quin: "setter",
        Ana: "outside",
        Bea: "outside",
        Cal: "middle",
      }),
    ],
  },
];

/** Example 5: the same seven choices every game. */
export const seasonGroup: Player[] = [
  player("Set1", "setter", "outside"),
  player("Set2", "setter", "outside"),
  player("Set3", "setter", "middle"),
  player("Out", "outside", "middle"),
  player("Mid", "middle", "outside"),
  player("Opp", "opposite", "outside"),
  player("Lib", "libero", "middle"),
];
export const setterHopefuls = ["Set1", "Set2", "Set3"];
