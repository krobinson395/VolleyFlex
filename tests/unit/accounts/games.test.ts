/** How games are written, and what the form for one accepts: SCH-1, TEAM-6. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { describeStart, readGame, weekAfter } from "@/accounts/games";

beforeEach(() => {
  vi.useFakeTimers();
  // Already January 1 in Tokyo, and still December 31 in Denver.
  vi.setSystemTime("2026-12-31T20:00:00Z");
});
afterEach(() => void vi.useRealTimers());

it("TEAM-6: a start has the year only if it isn't the current one where the team is", () => {
  const game = { day: "2027-01-14", startTime: "19:00" };
  expect(describeStart(game, "Asia/Tokyo")).toBe("Thu, Jan 14, 7:00\u00a0PM");
  expect(describeStart(game, "America/Denver")).toBe("Thu, Jan 14, 2027, 7:00\u00a0PM");
  // Skipped when the clocks change, and midnight.
  expect(describeStart({ day: "2027-03-14", startTime: "02:30" }, "Asia/Tokyo")).toBe("Sun, Mar 14, 2:30\u00a0AM");
  expect(describeStart({ day: "2027-01-01", startTime: "00:05" }, "Asia/Tokyo")).toBe("Fri, Jan 1, 12:05\u00a0AM");
});

it("SCH-1: the next game is a week later, unless that has passed where the team is", () => {
  expect(weekAfter({ day: "2026-12-28" }, "Asia/Tokyo")).toBe("2027-01-04");
  expect(weekAfter({ day: "2026-12-24" }, "America/Denver")).toBe("2026-12-31");
  expect(weekAfter({ day: "2026-12-24" }, "Asia/Tokyo")).toBe("");
});

function read(fields: Record<string, string>) {
  const form = new FormData();
  const good = { day: "2027-01-14", startTime: "19:00", location: "Main gym", lineupWhen: "team" };
  for (const [name, value] of Object.entries({ ...good, ...fields })) form.set(name, value);
  return readGame(form);
}

it("SCH-1: spaces and the ends of lines are tidied before counting", () => {
  const { args, errors } = read({
    location: "  Main gym ",
    opponent: "  ",
    notes: ` One\r\n${"🏐".repeat(496)} `,
  });
  expect(errors).toBeNull();
  expect(args).toMatchObject({ p_location: "Main gym", p_opponent: null, p_notes: `One\n${"🏐".repeat(496)}` });
});

it("SCH-1: a control character is explained, except the end of a line in the notes", () => {
  const message = "This has a character that can't be saved. Type it again.";
  expect(read({ location: "Main\tgym", opponent: "Night\u0001Owls", notes: "One\nTwo\u0007" }).errors).toEqual({
    location: message,
    opponent: message,
    notes: message,
  });
});
