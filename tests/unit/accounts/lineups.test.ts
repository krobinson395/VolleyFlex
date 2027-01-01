/**
 * The reason for a place: LOCK-8. And what moving a locked game asks: SCH-3. See "The reason for a place" in docs/design/lineups.md. What
 * the pages say around it is in tests/e2e/lineups.spec.ts.
 */
import { describe, expect, it } from "vitest";
import { describeClearing } from "@/accounts/answers";
import { POSITIONS, type Choice, type Position } from "@/matching/types";

// The names that the site has to use. Nothing else here depends on them.
const MODULE = "@/accounts/lineups";
/** Gives back the whole text about a place, for whoever has it. */
const FUNCTION = "describeReason";

type Result = "first_choice" | "moved_up_choice" | "second_choice" | "neither_choice" | "fill_alone";
/** As `myPlace` in `get_game`. */
type Place = {
  position: Position;
  isSub: boolean;
  result: Result;
  firstChoice: Choice;
  secondChoice: Choice | null;
  willingToSub: boolean;
  /** Whether the captain added them, and chose this place. */
  isAdded?: boolean;
  isPlaceChosen?: boolean;
};

/** `placeCount` is how many places the lineup has, open ones included. */
async function reason(place: Place, placeCount: number): Promise<string> {
  const site = (await import(MODULE)) as Record<string, (place: Place, placeCount: number) => string>;
  // Whether each sentence is on its own line makes no difference.
  return site[FUNCTION](place, placeCount).replace(/\s+/g, " ");
}

/** A place in the lineup, from "setter then libero, at middle". */
function placeFrom(text: string, result: Result): Place {
  const [, first, second, position] = /^(\w+)(?: then (\w+))?, at (\w+)$/.exec(text)!;
  return {
    position: position as Position,
    isSub: false,
    result,
    firstChoice: first as Choice,
    secondChoice: (second as Choice | undefined) ?? null,
    willingToSub: false,
  };
}

describe("LOCK-8: a starter reads why they have their place", () => {
  it.each<[placeCount: number, place: string, result: Result, reason: string]>([
    [7, "outside then setter, at outside", "first_choice", "This is your first choice."],
    [5, "setter then fill, at setter", "first_choice", "This is your first choice."],
    // The other choice isn't in the lineup, but that made no difference.
    [6, "setter then libero, at setter", "first_choice", "This is your first choice."],
    [6, "opposite then middle, at opposite", "first_choice", "This is your first choice."],
    [7, "setter then outside, at outside", "second_choice", "Second choice: your first choice was full."],
    [7, "outside then libero, at libero", "second_choice", "Second choice: your first choice was full."],
    [6, "setter then opposite, at opposite", "second_choice", "Second choice: your first choice was full."],
    [7, "setter then fill, at middle", "second_choice", "Your first choice was full, and you chose Fill as your second."],
    [5, "setter then fill, at outside", "second_choice", "Your first choice was full, and you chose Fill as your second."],
    [7, "setter then libero, at middle", "neither_choice", "Both of your choices were full. You have a better chance next time."],
    [5, "setter then outside, at middle", "neither_choice", "Both of your choices were full. You have a better chance next time."],
    [7, "fill, at middle", "fill_alone", "You chose Fill, so you can play anywhere."],
    [5, "fill, at setter", "fill_alone", "You chose Fill, so you can play anywhere."],
    // M-5, with the first choice missing
    [6, "libero then setter, at setter", "moved_up_choice", "There's no Libero with 6 players, so your second choice counted as your first."],
    [5, "libero then setter, at setter", "moved_up_choice", "There's no Libero with 5 players, so your second choice counted as your first."],
    [5, "opposite then middle, at middle", "moved_up_choice", "There's no Opposite with 5 players, so your second choice counted as your first."],
    [6, "libero then setter, at middle", "second_choice", "There's no Libero with 6 players, and your second choice was full."],
    [5, "opposite then setter, at outside", "second_choice", "There's no Opposite with 5 players, and your second choice was full."],
    // The second one is missing
    [6, "setter then libero, at middle", "second_choice", "Your first choice was full. There's no Libero with 6 players, so your second choice counted as Fill."],
    [5, "setter then opposite, at middle", "second_choice", "Your first choice was full. There's no Opposite with 5 players, so your second choice counted as Fill."],
    // Only Fill is left
    [6, "libero then fill, at outside", "fill_alone", "There's no Libero with 6 players, so you counted as Fill."],
    [5, "opposite then fill, at outside", "fill_alone", "There's no Opposite with 5 players, so you counted as Fill."],
    [5, "opposite then libero, at setter", "fill_alone", "There's no Opposite or Libero with 5 players, so you counted as Fill."],
    [5, "libero then opposite, at setter", "fill_alone", "There's no Opposite or Libero with 5 players, so you counted as Fill."],
  ])("with %i places, %s", async (placeCount, place, result, expected) => {
    expect(await reason(placeFrom(place, result), placeCount)).toBe(expected);
  });
});

describe("LOCK-8: a sub also reads why they are one", () => {
  const OFFERED = "You offered to be a sub.";
  const SHARED = "There are more than 7 players, so some share a position.";
  it.each([8, 14])("with %i players", async (placeCount) => {
    const sub = { ...placeFrom("outside then setter, at outside", "first_choice"), isSub: true };
    expect(await reason(sub, placeCount)).toBe(`This is your first choice. ${SHARED}`);
    expect(await reason({ ...sub, willingToSub: true }, placeCount)).toBe(`This is your first choice. ${SHARED} ${OFFERED}`);
  });

  it.each([7, 8])("but a starter doesn't, with %i players", async (placeCount) => {
    const starter = { ...placeFrom("outside then setter, at outside", "first_choice"), willingToSub: true };
    expect(await reason(starter, placeCount)).toBe("This is your first choice.");
  });

  it("also with each other result", async () => {
    const cases: [place: string, result: Result, reason: string][] = [
      ["setter then outside, at outside", "second_choice", "Second choice: your first choice was full."],
      ["setter then fill, at outside", "second_choice", "Your first choice was full, and you chose Fill as your second."],
      ["setter then libero, at middle", "neither_choice", "Both of your choices were full. You have a better chance next time."],
      ["fill, at opposite", "fill_alone", "You chose Fill, so you can play anywhere."],
    ];
    for (const [place, result, expected] of cases) {
      expect(await reason({ ...placeFrom(place, result), isSub: true }, 8)).toBe(`${expected} ${SHARED}`);
    }
  });
});

describe("LOCK-8 LOCK-6: what the captain changed is the reason", () => {
  const CHOSEN = "Your captain chose this place for you.";
  const ADDED = "Your captain added you to this game.";
  const SHARED = "There are more than 7 players, so some share a position.";

  it.each<[placeCount: number, place: string, result: Result]>([
    [7, "setter then outside, at outside", "second_choice"],
    [7, "setter then fill, at middle", "second_choice"],
    [7, "setter then libero, at middle", "neither_choice"],
    [7, "fill, at middle", "fill_alone"],
    [6, "libero then setter, at middle", "second_choice"],
    [6, "setter then libero, at middle", "second_choice"],
    [5, "opposite then libero, at setter", "fill_alone"],
  ])("with %i places, a place that the captain chose for %s", async (placeCount, place, result) => {
    expect(await reason({ ...placeFrom(place, result), isPlaceChosen: true }, placeCount)).toBe(CHOSEN);
  });

  it("but not if it's the first choice", async () => {
    const first = placeFrom("outside then setter, at outside", "first_choice");
    expect(await reason({ ...first, isPlaceChosen: true }, 7)).toBe("This is your first choice.");
    expect(await reason({ ...first, isPlaceChosen: true, isAdded: true }, 7)).toBe("This is your first choice.");
  });

  it("someone who was added without choices reads that, also if the captain chose the place", async () => {
    const fill = { ...placeFrom("fill, at middle", "fill_alone"), isAdded: true };
    expect(await reason(fill, 7)).toBe(ADDED);
    expect(await reason({ ...fill, isPlaceChosen: true }, 7)).toBe(ADDED);
  });

  it("someone who was added with choices reads the same as anyone else", async () => {
    const second = { ...placeFrom("setter then outside, at outside", "second_choice"), isAdded: true };
    expect(await reason(second, 7)).toBe("Second choice: your first choice was full.");
    expect(await reason({ ...second, isPlaceChosen: true }, 7)).toBe(CHOSEN);
    const neither = { ...placeFrom("setter then libero, at middle", "neither_choice"), isAdded: true };
    expect(await reason(neither, 7)).toBe("Both of your choices were full. You have a better chance next time.");
  });

  it("a sub also reads why they are one", async () => {
    const sub = { ...placeFrom("setter then libero, at middle", "neither_choice"), isSub: true, isPlaceChosen: true };
    expect(await reason(sub, 8)).toBe(`${CHOSEN} ${SHARED}`);
    expect(await reason({ ...sub, willingToSub: true }, 8)).toBe(`${CHOSEN} ${SHARED} You offered to be a sub.`);
    const added = { ...placeFrom("fill, at outside", "fill_alone"), isSub: true, isAdded: true };
    expect(await reason(added, 8)).toBe(`${ADDED} ${SHARED}`);
  });

  it("without a change by the captain, the reasons stay the same", async () => {
    const neither = { ...placeFrom("setter then libero, at middle", "neither_choice"), isAdded: false, isPlaceChosen: false };
    expect(await reason(neither, 7)).toBe("Both of your choices were full. You have a better chance next time.");
  });
});

it("LOCK-8 LOCK-9: a reason is never empty, and has no numbers of miss points or names of the database", async () => {
  for (const position of POSITIONS) {
    for (const result of ["first_choice", "second_choice", "neither_choice", "fill_alone"] as const) {
      const first: Choice = result === "first_choice" ? position : result === "fill_alone" ? "fill" : POSITIONS.find((one) => one !== position)!;
      const others = POSITIONS.filter((one) => one !== position && one !== first);
      const second = result === "fill_alone" ? null : result === "second_choice" ? position : others[0];
      for (const isSub of [false, true]) {
        const place: Place = { position, isSub, result, firstChoice: first, secondChoice: second, willingToSub: false };
        const text = await reason(place, 14);
        expect(text).toMatch(/^[A-Z].*\.$/);
        expect(text).not.toMatch(/_|undefined|null|miss point|\d (point|time)/);
      }
    }
  }
});

it("SCH-3: moving a game that has a lineup with someone in it says so, besides how many answers it clears", () => {
  // The second argument is new: whether there is such a lineup.
  const describe: (answerCount: number, hasLineup?: boolean) => string = describeClearing;
  const question = (cleared: string) => `Moving this game to another day clears ${cleared}, and everyone has to answer again.`;
  expect([1, 2, 6].map((count) => describe(count, true))).toEqual([
    question("the 1 answer and the lineup"),
    question("both answers and the lineup"),
    question("all 6 answers and the lineup"),
  ]);
  expect(describe(0, true)).toBe(question("the lineup"));
  expect(describe(6, false)).toBe(question("all 6 answers"));
});
