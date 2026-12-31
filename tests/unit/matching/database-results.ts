/**
 * What the engine gives, as text for supabase/tests/lineups_points.test.sql. The database works
 * out results and points by itself, and is compared with this there.
 */
import { matchLineup, POSITIONS, updateHistory, type Player, type Position } from "@/matching";
import { choicesForGame, PLACES, resultOf } from "@/matching/rules";
import { Random, randomChoices } from "./helpers";

type Choices = Pick<Player, "first" | "second">;

/** Everything that someone can choose. Fill alone comes last. */
const EVERY_CHOICE: Choices[] = [
  ...POSITIONS.flatMap((first) =>
    [...POSITIONS.filter((position) => position !== first), "fill" as const].map((second) => ({ first, second })),
  ),
  { first: "fill", second: null },
];

/** The name that the database has for a result. */
function nameResult(choices: Choices, position: Position, attending: number): string {
  const player: Player = { id: "", ...choices, willingToSub: false, missPoints: 0, subAppearances: 0 };
  const counted = choicesForGame(player, attending);
  const result = resultOf(counted, position);
  return result === "first choice" && counted.movedUp ? "moved_up_choice" : result.replace(" ", "_");
}

const LETTERS: Record<string, string> = {
  first_choice: "f",
  moved_up_choice: "m",
  second_choice: "s",
  neither_choice: "n",
  fill_alone: "a",
};

/** For each number of players and each position, a letter for each choice in the order above. */
function everyResult(): string[] {
  return Array.from({ length: 10 }, (_, index) => 5 + index).flatMap((attending) =>
    POSITIONS.filter((position) => attending >= PLACES[position].minAttending).map((position) => {
      const results = EVERY_CHOICE.map((choices) => LETTERS[nameResult(choices, position, attending)]);
      return `${attending} ${position} ${results.join("")}`;
    }),
  );
}

/**
 * Eight games of one team, with the lineups that the engine makes. Everyone always wants the
 * same, and most want Outside first, so that miss points add up. Each line has the game, a
 * player, their choices, whether they are willing to be a sub, where they play, whether as a
 * sub, the result, and their miss points and sub appearances before and after.
 */
function season(): string[] {
  // With this seed, there is every result, for starters and for subs.
  const random = new Random(2976);
  const team = Array.from({ length: 14 }, (_, index) => ({
    id: `P${String(index + 1).padStart(2, "0")}`,
    ...(index === 13 ? { first: "fill" as const, second: null } : randomChoices(random, "outside")),
    willingToSub: random.chance(0.3),
    missPoints: 0,
    subAppearances: 0,
  }));
  return [14, 6, 12, 9, 5, 13, 8, 10].flatMap((attending, index) => {
    const present = new Set(random.shuffle(team).slice(0, attending));
    const players = team.filter((player) => present.has(player)).map((player) => ({ ...player }));
    const lineup = matchLineup(players, `season-${index}`);
    const history = updateHistory(players, lineup);
    return players.map((player, at) => {
      const { position, isSub } = lineup[at];
      const { missPoints, subAppearances } = history[at];
      Object.assign(team.find(({ id }) => id === player.id)!, { missPoints, subAppearances });
      return [
        index + 1,
        player.id,
        player.first,
        player.second ?? "-",
        player.willingToSub,
        position,
        isSub,
        nameResult(player, position, attending),
        player.missPoints,
        player.subAppearances,
        missPoints,
        subAppearances,
      ].join(" ");
    });
  });
}

export const databaseResults = () => ({
  results: everyResult().join("\n"),
  season: season().join("\n"),
});
