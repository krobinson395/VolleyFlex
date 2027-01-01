/**
 * When lineups are generated (LOCK-1): what the forms say under "Generate lineup", and what they send.
 * See "Times, in part 3b" in docs/design/locking.md. What the database does with it is in
 * supabase/tests/lineup_times.test.sql.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gameContent, readGame } from "@/accounts/games";
import { readTeam, teamContent } from "@/accounts/teams";

/** As `get_team` and `get_game` give it. */
type LineupTime = { when: "day" | "day_before" | "hours_before"; time: string | null; hours: number | null };
/** The names that the site has to use. */
type Texts = {
  /** The text for what is in the form now. `null` for nothing. */
  describeLineupTime(
    game: { day: string; startTime: string },
    about: {
      timeZone: string;
      /** The one that counts for this game: its own, or else the team's. */
      lineupTime: LineupTime;
      now: Date;
      /** The saved day of a game that has locked already. */
      lockedDay?: string | null;
    },
  ): string | null;
};
const TEXTS = "@/accounts/lineup-times";
/** With ordinary spaces, because "PM" stays on the same line as the time. */
async function describeTime(...args: Parameters<Texts["describeLineupTime"]>) {
  const { describeLineupTime } = (await import(TEXTS)) as Texts;
  return describeLineupTime(...args)?.replace(/\s/g, " ") ?? null;
}

const asSet = (moment: string) => `The lineup for this game is generated ${moment}. Players can answer until then.`;
const notAsSet = (moment: string) =>
  `That time doesn't work for this game, so its lineup is generated ${moment}. Players can answer until then.`;
const AT_ONCE = "There's no time left for answers, so the lineup is generated as soon as you save.";
const HAS_LINEUP =
  "This game has its lineup already. The time only counts if you undo that or move the game to another day.";

const day = (time: string): LineupTime => ({ when: "day", time, hours: null });
const dayBefore = (time: string): LineupTime => ({ when: "day_before", time, hours: null });
const hoursBefore = (hours: number): LineupTime => ({ when: "hours_before", time: null, hours });

describe("LOCK-1: what it says under the field", () => {
  const about = { timeZone: "America/Denver", now: new Date("2027-01-10T12:00:00Z") };
  const game = { day: "2027-01-16", startTime: "19:00" };

  it.each([
    ["the evening before", dayBefore("20:00"), asSet("Fri, Jan 15, 8:00 PM")],
    ["exactly 2 hours before", day("17:00"), asSet("Sat, Jan 16, 5:00 PM")],
    ["1 hour before", hoursBefore(1), asSet("Sat, Jan 16, 6:00 PM")],
    ["a time that is too late", day("18:00"), notAsSet("Sat, Jan 16, 5:00 PM")],
  ])("%s", async (_, lineupTime, text) => {
    expect(await describeTime(game, { ...about, lineupTime })).toBe(text);
  });

  it("nothing without a date or a start time", async () => {
    for (const missing of [{ day: "" }, { startTime: "" }]) {
      expect(await describeTime({ ...game, ...missing }, { ...about, lineupTime: day("08:00") })).toBeNull();
    }
  });

  it("LOCK-16: a game that has locked says so, unless it moves to another day", async () => {
    const locked = { ...about, lineupTime: dayBefore("20:00"), lockedDay: game.day };
    expect(await describeTime(game, locked)).toBe(HAS_LINEUP);
    expect(await describeTime({ ...game, startTime: "21:00" }, locked)).toBe(HAS_LINEUP);
    expect(await describeTime({ ...game, day: "2027-01-17" }, locked)).toBe(asSet("Sat, Jan 16, 8:00 PM"));
  });
});

describe("LOCK-1: it says what the database does", () => {
  // The database is compared with the same list there, which also says how to read it.
  const file = readFileSync("supabase/tests/lineup_times.test.sql", "utf8").replaceAll("\r\n", "\n");
  const [first, ...lines] = file.split("$games$")[1].trim().split("\n");
  const choices = first.split(" ").map((choice): [string, LineupTime] => {
    const [when, value] = choice.split("/");
    return [choice, when === "hours_before" ? hoursBefore(Number(value)) : when === "day" ? day(value) : dayBefore(value)];
  });

  it("the list has every choice and enough games", () => {
    expect(choices).toHaveLength(17);
    expect(lines.length).toBeGreaterThan(50);
  });

  it.each(lines)("%s", async (line) => {
    const [gameDay, startTime, timeZone, startsAt, seen, ...results] = line.split(" ");
    const now = new Date(seen);
    const yearOf = (moment: Date) => moment.toLocaleDateString("en-US", { timeZone, year: "numeric" });
    const closing = (minutes: number) => {
      const moment = new Date(Date.parse(startsAt) - minutes * 60_000);
      const date = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } as const;
      const year = yearOf(moment) === yearOf(now) ? undefined : "numeric";
      return moment.toLocaleString("en-US", { timeZone, ...date, year }).replace(/\s/g, " ");
    };
    const expected = results.map((result, index) => {
      const text = result === "now" ? AT_ONCE : result === "2h" ? notAsSet(closing(120)) : asSet(closing(Number(result)));
      return [choices[index][0], text];
    });
    const texts = [];
    for (const [choice, lineupTime] of choices) {
      texts.push([choice, await describeTime({ day: gameDay, startTime }, { timeZone, lineupTime, now })]);
    }
    expect(texts).toEqual(expected);
  });
});

// What the forms send, and how they notice a change from another tab

function formWith(fields: Record<string, string>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
}
/** What the fields can hold, what goes to the database, and what that gives back. */
const CASES: [fields: Record<string, string>, args: object, saved: LineupTime | null][] = [
  [{ lineupWhen: "day", lineupTime: "08:00" }, { p_lineup_when: "day", p_lineup_time: "08:00", p_lineup_hours: null }, day("08:00")],
  // The fields that don't count can still be there.
  [
    { lineupWhen: "day_before", lineupTime: "20:00", lineupHours: "3" },
    { p_lineup_when: "day_before", p_lineup_time: "20:00", p_lineup_hours: null },
    dayBefore("20:00"),
  ],
  [
    { lineupWhen: "hours_before", lineupTime: "08:00", lineupHours: "3" },
    { p_lineup_when: "hours_before", p_lineup_time: null, p_lineup_hours: 3 },
    hoursBefore(3),
  ],
  [
    { lineupWhen: "team", lineupTime: "08:00", lineupHours: "3" },
    { p_lineup_when: "team", p_lineup_time: null, p_lineup_hours: null },
    null,
  ],
];

describe("LOCK-1 SCH-3: the form for a game", () => {
  const game = { day: "2027-01-16", startTime: "19:00", location: "Main gym", opponent: null, notes: null };
  const contentWith = (lineupTime: LineupTime | null, teamLineupTime = day("08:00")) =>
    gameContent({ ...game, ...{ lineupTime, teamLineupTime } });

  it.each(CASES)("sends %j, and knows it again once it's saved", (fields, args, saved) => {
    const read = readGame(formWith({ day: game.day, startTime: game.startTime, location: game.location, ...fields }));
    expect(read.errors).toBeNull();
    expect(read.args).toMatchObject(args);
    expect(read.content).toBe(contentWith(saved));
  });

  it("notices another time for the game, and not another one for the team", () => {
    const contents = [null, day("08:00"), day("09:00"), dayBefore("08:00"), hoursBefore(3), hoursBefore(4)].map((one) => contentWith(one));
    expect(new Set(contents).size).toBe(contents.length);
    expect(contentWith(null, hoursBefore(3))).toBe(contentWith(null));
  });
});

describe("LOCK-1 TEAM-6: the form for a team", () => {
  const team = { name: "Falcons", timeZone: "America/Denver" };
  const contentWith = (lineupTime: LineupTime) => teamContent({ ...team, ...{ lineupTime } });

  it.each(CASES.slice(0, 3))("sends %j, and knows it again once it's saved", (fields, args, saved) => {
    const read = readTeam(formWith({ ...team, ...fields }));
    expect(read.errors).toBeNull();
    expect(read.args).toMatchObject(args);
    expect(read.content).toBe(contentWith(saved!));
  });

  it("notices another time", () => {
    const contents = [day("08:00"), day("09:00"), dayBefore("08:00"), hoursBefore(3), hoursBefore(4)].map(contentWith);
    expect(new Set(contents).size).toBe(contents.length);
  });

  it("TEAM-1: a new team isn't asked, and sends nothing about it", () => {
    const { args, errors } = readTeam(formWith(team));
    expect(errors).toBeNull();
    // What is undefined isn't sent.
    expect(args).toEqual({ p_name: "Falcons", p_time_zone: "America/Denver" });
  });
});
