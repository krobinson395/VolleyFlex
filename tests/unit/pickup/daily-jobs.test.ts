/** The jobs in vercel.json that delete closed sessions: PICK-6. */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** All except the one for accounts, which is in tests/unit/accounts/daily-job.test.ts. */
const readJobs = (): { path: string; schedule: string }[] =>
  JSON.parse(readFileSync("vercel.json", "utf8")).crons.filter(
    ({ path }: { path: string }) => path !== "/api/delete-unfinished-sign-ups",
  );

describe("PICK-6: the daily jobs that delete closed sessions", () => {
  it("are four, and all call an address that is part of the site", () => {
    const paths = readJobs().map(({ path }) => path);
    expect(paths).toEqual(new Array(4).fill("/api/delete-closed-sessions"));
    expect(existsSync(`src/app${paths[0]}/route.ts`)).toBe(true);
  });

  it("each run once a day, six hours apart", () => {
    const minutes = readJobs()
      .map(({ schedule }) => {
        // Vercel's free plan refuses anything that runs more than once a day.
        const [, minute, hour] = schedule.match(/^(\d{1,2}) (\d{1,2}) \* \* \*$/) ?? [];
        expect(Number(minute), schedule).toBeLessThan(60);
        expect(Number(hour), schedule).toBeLessThan(24);
        return Number(hour) * 60 + Number(minute);
      })
      .sort((a, b) => a - b);
    const gaps = minutes.map((time, i) => (minutes[i + 1] ?? minutes[0] + 24 * 60) - time);
    expect(gaps).toEqual([360, 360, 360, 360]);
  });
});
