// "Deleting closed sessions" in docs/design/pickup.md: PICK-6. What the database
// deletes is in supabase/tests/pickup_deleting.test.sql, and the times of the jobs
// in tests/unit/pickup/daily-jobs.test.ts.
import { expect } from "@playwright/test";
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

test("PICK-6 the deleting address deletes closed sessions, every time it is called", async ({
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
