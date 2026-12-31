/** What the form for an answer accepts, and how the pages write about answers: PREF-1, SCH-3. */
import { expect, it } from "vitest";
import { describeClearing, readAnswer } from "@/accounts/answers";
import { describeClosing, placesOf } from "@/accounts/games";

function read(fields: Record<string, string>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return readAnswer(form);
}

it("PREF-1: an answer has to say whether they're coming", () => {
  const incomplete: Record<string, string>[] = [{}, { isComing: "" }, { isComing: "maybe" }, { firstChoice: "fill" }];
  for (const fields of incomplete) {
    expect(read(fields)).toEqual({ args: null, errors: { isComing: "Choose whether you're coming." } });
  }
});

it("PREF-1: 'I can't come' needs no choices, and sends none", () => {
  expect(read({ isComing: "no", firstChoice: "setter", secondChoice: "bench", willingToSub: "on" })).toEqual({
    args: { p_is_coming: false, p_first_choice: null, p_second_choice: null, p_willing_to_sub: false },
    errors: null,
  });
});

it("PREF-2 PREF-3: 'I'm coming' needs choices, and sends them", () => {
  expect(read({ isComing: "yes", firstChoice: "setter", secondChoice: "setter" })).toEqual({
    args: null,
    errors: { secondChoice: "Choose something different from your first choice." },
  });
  expect(read({ isComing: "yes", firstChoice: "fill", secondChoice: "setter", willingToSub: "on" })).toEqual({
    args: { p_is_coming: true, p_first_choice: "fill", p_second_choice: null, p_willing_to_sub: true },
    errors: null,
  });
});

it("SCH-3: a move says how many answers it clears", () => {
  const answers = [1, 2, 6].map((count) => /clears (.*), and/.exec(describeClearing(count))?.[1]);
  expect(answers).toEqual(["the 1 answer", "both answers", "all 6 answers"]);
});

it("LOCK-1: when answers close is by the team's clock, which can be the evening before", () => {
  const game = { answersCloseAt: "2030-01-01T06:00:00+00:00" };
  expect(describeClosing(game, "America/Denver")).toBe("Mon, Dec 31, 2029, 11:00\u00a0PM");
  expect(describeClosing(game, "Asia/Tokyo")).toBe("Tue, Jan 1, 2030, 3:00\u00a0PM");
});

it("SCH-1: each place is there once, as the latest game spells it", () => {
  const games = ["Main gym", "side GYM", "MAIN gym", "Side gym", "Éclair", "éclair"];
  expect(placesOf(games.map((location) => ({ location })))).toEqual(["éclair", "Side gym", "MAIN gym"]);
});
