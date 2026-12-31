// "Deleting closed sessions" in docs/design/pickup.md: PICK-6. What the database
// deletes is in supabase/tests/pickup_deleting.test.sql, and the times of the jobs
// in tests/unit/pickup/daily-jobs.test.ts. That the address gives a 404 while
// pickup is off is in pickup-privacy.spec.ts, with the rest of that state.
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { withBreakableDatabase } from "./breaking";
import {
  addPlayers,
  ageSession,
  createSession,
  getAsHost,
  runAsOwner,
  setOpen,
  test,
  type Session,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

const ADDRESS = "/api/delete-closed-sessions";

/** What is left of a session, whether or not anyone can open it. */
const leftOf = (session: Session) =>
  runAsOwner(
    `select count(distinct s.id) || ' session, ' || count(p.id) || ' players'
     from public.pickup_sessions s left join public.pickup_players p on p.session_id = s.id
     where s.join_code = '${session.joinCode}'`,
  );

test("PICK-6 the deleting address deletes closed sessions, every time it is called", { tag: "@quick" }, async ({
  request,
}) => {
  const open = await createSession();
  await addPlayers(open, 2);
  await setOpen(open, false);
  // Twice, because an answer kept from the first time would delete nothing.
  for (const round of [1, 2]) {
    const closed = await createSession();
    await addPlayers(closed, 3);
    expect(await leftOf(closed)).toBe("1 session, 3 players");
    await ageSession(closed, 7 * 24);
    const response = await request.get(ADDRESS);
    expect(response.status(), `round ${round}`).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers()["cache-control"]).toContain("no-store");
    expect(await leftOf(closed), `round ${round}`).toBe("0 session, 0 players");
  }
  // Closed to new players, but its 7 days aren't over.
  expect(await leftOf(open)).toBe("1 session, 2 players");
  expect((await getAsHost(open)).players).toHaveLength(2);
});

test("PICK-6 the deleting address says when it didn't work, without details", async ({
  page,
}, testInfo) => {
  const log = await withBreakableDatabase(
    page,
    testInfo.parallelIndex,
    async (site, setLink, address) => {
      setLink("down");
      const failed = await page.request.get(site + ADDRESS);
      expect(failed.status()).toBe(500);
      expect(failed.headers()["cache-control"]).toContain("no-store");
      expect(await failed.text()).not.toContain(address);
      setLink("up");
      expect((await page.request.get(site + ADDRESS)).status()).toBe(204);
    },
  );
  // Someone has to be able to find out why.
  expect(log).toContain("delete_closed_pickup_sessions failed");
});

test("PICK-6 every daily job calls an address that works", async ({ request }) => {
  const { crons } = JSON.parse(readFileSync("vercel.json", "utf8"));
  // The other one is for accounts, which are off here.
  const paths: string[] = crons.map(({ path }: { path: string }) => path);
  const ours = paths.filter((path) => path !== "/api/delete-unfinished-sign-ups");
  expect(ours).toHaveLength(4);
  for (const path of ours) {
    expect(path).toBe(ADDRESS);
    // Vercel doesn't follow a job to another address.
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(204);
  }
});
