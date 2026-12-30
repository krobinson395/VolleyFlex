import { describe, expect, it } from "vitest";
import { isSameEntry, readEntry, type HostedEntry } from "@/pickup/entry";
import { updateRows } from "@/pickup/rows";

const player = (id: string, name = id): HostedEntry => ({
  id,
  name,
  firstChoice: "fill",
  secondChoice: null,
  willingToSub: false,
});
const open = (...ids: string[]) => new Set(ids);
/** Such as "a b? c", where b has gone. */
const show = (rows: ReturnType<typeof updateRows>) =>
  rows.map(({ player, isGone }) => player.name + (isGone ? "?" : "")).join(" ");

describe("PICK-3: the host's list", () => {
  const before = updateRows([], ["a", "b", "c", "d"].map((id) => player(id)), open());

  it("shows the players there are now", () => {
    expect(show(before)).toBe("a b c d");
    expect(show(updateRows(before, [player("b", "B"), player("e")], open()))).toBe("B e");
  });

  it.each([
    ["a", "a? b c d"],
    ["b", "a b? c d"],
    ["d", "a b c d?"],
  ])("keeps %s in place while their form is open", (gone, expected) => {
    const left = ["a", "b", "c", "d"].filter((id) => id !== gone).map((id) => player(id));
    const rows = updateRows(before, left, open(gone));
    expect(show(rows)).toBe(expected);
    // Still there after another update, and until the form is closed.
    expect(show(updateRows(rows, [...left, player("e")], open(gone)))).toBe(
      gone === "d" ? "a b c d? e" : `${expected} e`,
    );
    expect(show(updateRows(rows, left, open()))).toBe(expected.replace(`${gone}?`, "").replace("  ", " ").trim());
  });

  it("keeps several people who have gone in order, even when nobody is left", () => {
    expect(show(updateRows(before, [player("d")], open("a", "c")))).toBe("a? c? d");
    expect(show(updateRows(before, [], open("b", "c")))).toBe("b? c?");
  });
});

describe("PICK-3: the host's form", () => {
  const read = (fields: Record<string, string>) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    return readEntry(form, false);
  };

  it("explains mistakes as being about someone else", () => {
    expect(read({}).errors?.name).toBe("Enter a name.");
    expect(
      read({ name: "Fen", firstChoice: "setter", secondChoice: "setter" }).errors,
    ).toEqual({ secondChoice: "Choose something different from the first choice." });
  });

  it("tells whether what was sent is what was saved", () => {
    const fen = player("1", "Fen");
    expect(isSameEntry(fen, { ...fen })).toBe(true);
    for (const change of [
      { name: "Fern" },
      { firstChoice: "setter" as const },
      { secondChoice: "setter" as const },
      { willingToSub: true },
    ]) {
      expect(isSameEntry(fen, { ...fen, ...change })).toBe(false);
    }
  });
});
