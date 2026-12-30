import { describe, expect, it } from "vitest";
import { mergeEntry, unchangedParts, type Entry } from "@/pickup/entry";

const shown: Entry = {
  name: "Fen",
  firstChoice: "setter",
  secondChoice: "outside",
  willingToSub: false,
};
/** Someone else changed everything since. */
const latest: Entry = {
  name: "Tib",
  firstChoice: "fill",
  secondChoice: null,
  willingToSub: true,
};

describe("PICK-8: saving only replaces what the person changed", () => {
  it("keeps the latest answers when nothing was changed", () => {
    expect(mergeEntry(shown, shown, latest)).toEqual(latest);
  });

  it.each<[string, Partial<Entry>, Partial<Entry>]>([
    ["name", { name: "Fern" }, { name: "Fern" }],
    ["sub answer", { willingToSub: true }, { willingToSub: true }],
    [
      "first choice, with the second",
      { firstChoice: "libero" },
      { firstChoice: "libero", secondChoice: "outside" },
    ],
    [
      "second choice, with the first",
      { secondChoice: "fill" },
      { firstChoice: "setter", secondChoice: "fill" },
    ],
  ])("saves a new %s, and nothing else", (_what, change, expected) => {
    const other = { ...latest, willingToSub: false };
    expect(mergeEntry({ ...shown, ...change }, shown, other)).toEqual({ ...other, ...expected });
  });

  it.each([undefined, null, "text", 1, [], {}, { name: ["Fen"], firstChoice: {} }])(
    "saves everything when what the form showed makes no sense: %j",
    (nonsense) => {
      expect(mergeEntry(shown, nonsense, latest)).toEqual(shown);
    },
  );

  it("gives back only an entry, whatever else is in the others", () => {
    const more = { ...latest, id: "1", placement: null };
    expect(mergeEntry(shown, { ...shown, id: "2" }, more)).toEqual(latest);
  });

  it("remembers which parts were never changed", () => {
    expect(unchangedParts({ ...shown, name: "Fern" }, shown)).toEqual({
      firstChoice: "setter",
      secondChoice: "outside",
      willingToSub: false,
    });
    expect(unchangedParts({ ...shown, secondChoice: "fill" }, shown)).toEqual({
      name: "Fen",
      willingToSub: false,
    });
  });
});
