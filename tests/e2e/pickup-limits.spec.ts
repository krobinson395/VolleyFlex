// What people see at the limits in "Limits" in docs/design/pickup.md. The limits
// themselves are in supabase/tests/pickup_limits.test.sql.
import { expect, type Page } from "@playwright/test";
import { connectionProblem, withBreakableDatabase } from "./breaking";
import {
  addPlayers,
  button,
  createSession,
  databaseUrl,
  field,
  fillForm,
  getAsHost,
  heading,
  hostPath,
  join,
  joinPath,
  passMinutes,
  reachEntryLimit,
  test,
} from "./pickup";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");

const TOO_MANY_SESSIONS = "Too many sessions are being started right now. Try again in an hour.";
const TOO_MANY_CHANGES = "Lots of changes are coming in right now. Wait a minute and try again.";

test("PICK-1 someone who can't start a session is told why, and can try again", async ({
  page,
}, testInfo) => {
  await withBreakableDatabase(page, testInfo.parallelIndex, async (site, setLink) => {
    setLink("refuses new sessions");
    await button(page, "Start a pickup session").click();
    await expect(page.getByText(TOO_MANY_SESSIONS, { exact: true })).toBeVisible();
    await expect(page).toHaveURL(site);

    setLink("up");
    await button(page, "Start a pickup session").click();
    await expect(heading(page, "Your pickup session")).toBeVisible();
  });
});

test("PICK-2 PICK-4 PICK-8 too many changes stop players for a minute, but not the host", async ({
  newPerson,
}) => {
  const [aster, bramble, host] = await Promise.all([newPerson(), newPerson(), newPerson()]);
  const session = await createSession();
  await addPlayers(session, 5);
  await join(aster, session, { name: "Aster", first: "Libero", second: "Middle" });
  await button(aster, "Change my entry").click();
  await field(aster, "Your name").fill("Aster Two");
  await field(aster, "First choice").selectOption({ label: "Setter" });
  await bramble.goto(joinPath(session));
  await fillForm(bramble, { name: "Bramble", first: "Opposite", second: "Libero", sub: true });
  await field(bramble, "I'm 18 or older").check();
  await host.goto(hostPath(session));
  await reachEntryLimit(session);

  /** Presses the button in the form, and finds the message in the same form. */
  const isRefused = async (page: Page, send: string) => {
    await button(page, send).click();
    const form = page.locator("form").filter({ has: button(page, send) });
    await expect(form.getByText(TOO_MANY_CHANGES, { exact: true })).toBeVisible();
  };
  await isRefused(aster, "Save changes");
  await expect(field(aster, "Your name")).toHaveValue("Aster Two");
  await expect(field(aster, "First choice")).toHaveValue("setter");
  await expect(field(aster, "Second choice")).toHaveValue("middle");
  await isRefused(bramble, "Join");
  await expect(field(bramble, "Your name")).toHaveValue("Bramble");
  await expect(field(bramble, "First choice")).toHaveValue("opposite");
  await expect(field(bramble, "Second choice")).toHaveValue("libero");
  await expect(field(bramble, "I'm willing to be a sub")).toBeChecked();
  await expect(field(bramble, "I'm 18 or older")).toBeChecked();

  await button(host, "Assign positions").click();
  await expect(heading(host, "Your lineup")).toBeVisible();

  await passMinutes(session, 1);
  await button(aster, "Save changes").click();
  await button(bramble, "Join").click();
  for (const page of [aster, bramble]) await expect(heading(page, "You're in")).toBeVisible();
  expect((await getAsHost(session)).players).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: "Aster Two", firstChoice: "setter" }),
      expect.objectContaining({ name: "Bramble", firstChoice: "opposite" }),
    ]),
  );
});

test("PICK-2 a request that Vercel refuses says that there was no answer", async ({ page }) => {
  const session = await createSession();
  await page.goto(joinPath(session));
  await fillForm(page, { name: "Aster", first: "Fill (any position)" });
  await field(page, "I'm 18 or older").check();
  await page.route("**" + joinPath(session), (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 429, contentType: "text/plain", body: "Too Many Requests" })
      : route.fallback(),
  );
  await button(page, "Join").click();
  await expect(connectionProblem(page)).toBeVisible();
  await expect(field(page, "Your name")).toHaveValue("Aster");
});

test("QUAL-3 visitors can't read or change the limit on new sessions through the database's API", async ({
  request,
}) => {
  const address = `${databaseUrl}/rest/v1/pickup_settings?max_new_sessions_per_hour=gt.0`;
  for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
    const data = method === "POST" || method === "PATCH" ? { max_new_sessions_per_hour: 9999 } : undefined;
    const response = await request.fetch(address, { method, data });
    expect((await response.json()).message, method).toBe(
      "permission denied for table pickup_settings",
    );
  }
});
