/** The job in vercel.json that deletes sign-ups that were never finished: ACC-4. */
import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("ACC-4: one job a day deletes unfinished sign-ups, at an address that is part of the site", () => {
  const address = "/api/delete-unfinished-sign-ups";
  const { crons } = JSON.parse(readFileSync("vercel.json", "utf8"));
  const jobs = crons.filter(({ path }: { path: string }) => path === address);
  // Vercel's free plan refuses anything that runs more than once a day.
  expect(jobs).toEqual([{ path: address, schedule: expect.stringMatching(/^[0-5]?\d (1?\d|2[0-3]) \* \* \*$/) }]);
  expect(existsSync(`src/app${address}/route.ts`)).toBe(true);
});
