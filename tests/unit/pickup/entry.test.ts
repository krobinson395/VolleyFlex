import { describe, expect, it } from "vitest";
import { describeChoices, readEntry } from "@/pickup/entry";

function form(fields: Record<string, string | Blob>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.append(name, value);
  return data;
}
const valid = { name: "Aster", firstChoice: "setter", secondChoice: "fill" };

describe("readEntry", () => {
  it("PICK-2 reads a valid form and trims the name", () => {
    expect(readEntry(form({ ...valid, name: "  Aster ", willingToSub: "on" }))).toEqual({
      entry: {
        name: "Aster",
        firstChoice: "setter",
        secondChoice: "fill",
        willingToSub: true,
      },
      errors: null,
    });
  });

  it("PICK-2 ignores a second choice after Fill", () => {
    const { entry } = readEntry(form({ ...valid, firstChoice: "fill", secondChoice: "setter" }));
    expect(entry).toMatchObject({ firstChoice: "fill", secondChoice: null, willingToSub: false });
  });

  // The same names as in supabase/tests/pickup_entries.test.sql, so that the
  // form explains exactly what the database refuses.
  it.each(["Q", "q".repeat(40), "é".repeat(40), '<b>Fen</b> & "Tib"', "花", "7", "🏐".repeat(39) + "q"])(
    "PICK-2 accepts the name %j",
    (name) => {
      expect(readEntry(form({ ...valid, name })).errors).toBeNull();
    },
  );
  it.each([
    "", "   ", "q".repeat(41), "Fen\tTib", "Fen\nTib", "Fen\u001bTib", "Fen\u007fTib",
    "Fen\u0085Tib", "\u200b\u200b", "\u00a0", "...",
  ])("PICK-2 explains what is wrong with the name %j", (name) => {
    expect(readEntry(form({ ...valid, name })).errors).toEqual({ name: expect.any(String) });
  });

  it.each([
    [{ firstChoice: "bench" }, "firstChoice"],
    [{ firstChoice: "" }, "firstChoice"],
    [{ firstChoice: "toString" }, "firstChoice"],
    [{ secondChoice: "" }, "secondChoice"],
    [{ secondChoice: "bench" }, "secondChoice"],
    [{ secondChoice: "setter" }, "secondChoice"],
  ])("PICK-2 explains what is wrong with the choices %j", (choices, field) => {
    expect(readEntry(form({ ...valid, ...choices })).errors).toEqual({
      [field]: expect.any(String),
    });
  });

  it("treats missing fields and files as unanswered", () => {
    const file = new Blob(["x"]);
    const unanswered = { name: expect.any(String), firstChoice: expect.any(String) };
    expect(readEntry(form({})).errors).toEqual(unanswered);
    expect(readEntry(form({ name: file, firstChoice: file })).errors).toEqual(unanswered);
  });
});

describe("describeChoices", () => {
  it("names one or two choices", () => {
    const player = { name: "Aster", willingToSub: false };
    expect(describeChoices({ ...player, firstChoice: "fill", secondChoice: null })).toBe(
      "Fill (any position)",
    );
    expect(describeChoices({ ...player, firstChoice: "setter", secondChoice: "libero" })).toBe(
      "Setter, then Libero",
    );
  });
});
