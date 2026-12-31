// Deleting an account, and sign-ups that were never finished. See
// docs/design/deleting-an-account.md. What the database refuses, and that nothing is left in
// any table, is in supabase/tests/accounts_deleting.test.sql. How the pages look is in
// accounts-teams-screens.spec.ts, and what happens while Supabase doesn't answer in
// accounts-session-problems.spec.ts.
import { expect, type Locator, type Page } from "@playwright/test";
import {
  callSupabase,
  expectSignedOut,
  expired,
  googleButton,
  nameField,
  newAccount,
  openAccount,
  pressGoogle,
  putSession,
  sessionCookies,
  signInAgain,
  signOutButton,
  storedName,
} from "./accounts";
import { connectionProblem, loseNextAnswer, openWithClock, press, withCutAnswer } from "./breaking";
import {
  button,
  expectFieldError,
  expectFocusKept,
  field,
  main,
  runAsOwner,
  settle,
  tabTo,
  test,
  told,
} from "./pickup";
import { accountsSite } from "./sites";
import {
  askAbout,
  askToDeleteAccount,
  atTheSameMoment,
  callAs,
  deletedMessage,
  expectDeleted,
  expectPlayers,
  expectRoster,
  handOver,
  joinQuestion,
  joinTeam,
  keepInvite,
  managePath,
  newTeam,
  openAs,
  placesWith,
  sendDeletion,
  sendTeam,
  stillCaptain,
  teamPath,
  UNAVAILABLE,
  wordField,
} from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite });

/** The button that opens the form, and the one in the form once it is open. */
const deleteButton = (page: Page) => button(page, "Delete account");
const teamLink = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
const top = async (target: Locator) => (await target.boundingBox())!.y;

test("ACC-4 TEAM-2 a captain hands over the team, deletes their account and starts again from nothing", { tag: "@quick" }, async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  const [{ code }] = await Promise.all([newTeam(marlowe, "Herons"), joinTeam(marlowe, team.code)]);
  const other = await newPerson();
  await Promise.all([openAs(page, juniper, "/account"), openAs(other, marlowe, teamPath(team.id))]);
  await expectPlayers(other, [["Juniper", "Captain"], ["Marlowe", "You"]]);

  expect(await top(deleteButton(page))).toBeGreaterThan(await top(signOutButton(page)));
  await deleteButton(page).click();
  await expect(main(page)).toContainText(stillCaptain("this team"));
  await expect(wordField(page)).toHaveCount(0);
  // The first one is under "Your teams", and the second leads to where this can be done.
  await expect(teamLink(page, "Falcons").first()).toHaveAttribute("href", teamPath(team.id));
  await expect(teamLink(page, "Falcons").nth(1)).toBeEnabled();
  await teamLink(page, "Falcons").nth(1).click();
  await expect(page).toHaveURL(managePath(team.id));
  await (await askAbout(page, "Marlowe", "Make captain")).click();
  await expectRoster(page, "Falcons", [["Juniper", "You"], ["Marlowe", "Captain"]]);

  await keepInvite(page.context(), code);
  await openAccount(page);
  await expect(joinQuestion(page, "Herons")).toBeVisible();
  const send = await askToDeleteAccount(page);
  await expect(main(page)).toContainText("and takes you off your team. It can't be undone.");
  await send.click();
  await expectDeleted(page);
  expect(await top(deletedMessage(page))).toBeLessThan(await top(googleButton(page)));
  // The waiting invite is put away too.
  expect(await page.context().cookies(`${accountsSite}/account`)).toEqual([]);
  expect(await placesWith(juniper), "tables with something about them").toBe("");

  await teamLink(other, "Refresh").click();
  await expectPlayers(other, [["Marlowe", "Captain", "You"]]);

  await openAccount(page);
  await expectSignedOut(page);
  await expect(deletedMessage(page)).toHaveCount(0);
  const { email, password } = juniper;
  await putSession(page.context(), await callSupabase("/auth/v1/signup", { email, password }));
  await openAccount(page);
  await expect(nameField(page)).toHaveValue("");
  await expect(main(page)).not.toContainText(/Juniper|Falcons|Herons/);
  // Their sign-up is deleted by itself if they never finish it.
  await expect(deleteButton(page)).toHaveCount(0);
});

/** What the form says when the session is gone. */
const MAYBE_GONE =
  "You're not signed in anymore. If you deleted your account, it's gone. If not, sign in again, then delete it.";

test("ACC-4 QUAL-2 a captain and a player get what fits them, with the keyboard alone", async ({
  page,
  context,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const [falcons, owls, herons] = await Promise.all([
    newTeam(juniper),
    newTeam(juniper, "Night Owls"),
    newTeam(marlowe, "Herons"),
  ]);
  await Promise.all([joinTeam(marlowe, falcons.code), joinTeam(juniper, herons.code)]);
  const hasFocus = () => expect(main(page).locator(":focus")).toHaveCount(1);

  await putSession(context, juniper.session);
  await openWithClock(page, "/account", deleteButton(page));
  await tabTo(page, deleteButton(page));
  await page.keyboard.press("Enter");
  await expect(main(page)).toContainText(stillCaptain("these teams"));
  await expect(wordField(page)).toHaveCount(0);
  // Everyone's teams are listed at the top of the page. These are links to the ones they lead.
  await expect(teamLink(page, "Falcons")).toHaveCount(2);
  await expect(teamLink(page, "Night Owls")).toHaveCount(2);
  for (const [name, { id }] of [["Falcons", falcons], ["Night Owls", owls]] as const) {
    await expect(teamLink(page, name).last()).toHaveAttribute("href", managePath(id));
  }
  await expect(teamLink(page, "Herons")).toHaveCount(1);
  await hasFocus();
  await page.clock.runFor(1000);
  await tabTo(page, button(page, "Close"));
  await page.keyboard.press("Enter");
  await expect(main(page)).not.toContainText(stillCaptain("these teams"));
  await expect(deleteButton(page)).toBeFocused();

  // Marlowe is on two teams, and doesn't lead any.
  await handOver(marlowe, herons, "Juniper");
  await putSession(context, marlowe.session);
  await openAccount(page);
  await tabTo(page, deleteButton(page));
  await page.keyboard.press("Enter");
  await expect(main(page)).toContainText(
    "This permanently deletes your account and your name, and takes you off your 2 teams. It can't be undone.",
  );
  await hasFocus();
  await tabTo(page, wordField(page));
  await page.keyboard.type("deleted");
  await page.clock.runFor(1000);
  await page.keyboard.press("Enter");
  await expectFieldError(wordField(page));
  await expect(main(page)).toContainText('Type the word "delete".');
  await expect(wordField(page)).toHaveValue("deleted");
  await hasFocus();
  await press(page, "Keep my account");
  await expect(wordField(page)).toHaveCount(0);
  await expect(deleteButton(page)).toBeFocused();
  expect(await storedName(marlowe)).toBe("Marlowe");

  await page.clock.runFor(1000);
  await page.keyboard.press("Enter");
  await tabTo(page, wordField(page));
  await page.keyboard.type(" DELETE ");
  await page.clock.runFor(1000);
  await page.keyboard.press("Enter");
  await expectDeleted(page);
  await expectFocusKept(page);
  expect(await placesWith(marlowe)).toBe("");
});

test("ACC-4 TEAM-2 QUAL-3 a form that is out of date deletes nothing, and says why", async ({
  page,
  context,
}) => {
  const [juniper, marlowe, bramble] = await Promise.all(["Juniper", "Marlowe", "Bramble"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await openAs(page, marlowe, "/account");
  const send = await askToDeleteAccount(page);

  for (const { someoneElse, message } of [
    { someoneElse: null, message: MAYBE_GONE },
    {
      someoneElse: bramble,
      message: "Someone else has signed in since you opened this page, so nothing was deleted.",
    },
  ]) {
    await context.clearCookies({ name: /^sb-/ });
    if (someoneElse) await putSession(context, someoneElse.session);
    await send.click();
    await expect.soft(told(page, message)).toBeVisible();
    await expect(main(page).getByRole("alert").getByRole("link")).toHaveAttribute("href", "/account");
    await expect(wordField(page)).toHaveValue("delete");
  }

  await putSession(context, marlowe.session);
  await handOver(juniper, team, "Marlowe");
  await send.click();
  await expect(wordField(page)).toHaveCount(0);
  await expect(main(page).getByText("Captain", { exact: true })).toBeVisible();
  const reason = main(page).locator("div").filter({ hasText: stillCaptain("this team") }).last();
  await expect(reason).toBeVisible();
  const hasFocus = () => reason.evaluate((box) => box.contains(document.activeElement));
  await expect.poll(hasFocus, "the focus is in what took the form's place").toBe(true);
  expect(await storedName(marlowe)).toBe("Marlowe");
  expect(await storedName(bramble)).toBe("Bramble");
});

test("ACC-4 QUAL-3 another device can't see or change anything after the account is deleted", async ({
  page,
  context,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  const session = await signInAgain(marlowe);
  await openAs(page, { ...marlowe, session }, teamPath(team.id));
  await expectPlayers(page, [["Juniper", "Captain"], ["Marlowe", "You"]]);
  const form = await context.newPage();
  await form.goto(`${accountsSite}/account/teams/new`);
  await field(form, "Team name").fill("Herons");
  await field(form, "Time zone").selectOption("America/Denver");
  await callAs(marlowe, "delete_my_account");

  await sendTeam(form).click();
  await expect(told(form, "You're not signed in anymore.")).toBeVisible();
  expect(await placesWith(marlowe)).toBe("");
  await teamLink(page, "Refresh").click();
  await expect(main(page)).toContainText(UNAVAILABLE);
  // The old session would still count for up to an hour.
  await openAccount(page);
  await expectSignedOut(page);
  await expect(main(page)).not.toContainText(/Marlowe|Falcons/);
  await putSession(context, expired(session));
  await openAccount(page);
  await expectSignedOut(page);
});

test("ACC-4 when the answer gets lost, trying again is safe, and so is giving up", async ({ newPerson }) => {
  await Promise.all(
    [
      { next: "Delete account", keepsCookies: true },
      { next: "Keep my account", keepsCookies: true },
      { next: "Delete account", keepsCookies: false },
    ].map(({ next, keepsCookies }) =>
      test.step(`${next}, ${keepsCookies ? "with" : "without"} the old cookies`, async () => {
        const [page, fern] = await Promise.all([newPerson(), newAccount("Fern")]);
        await openAs(page, fern, "/account");
        const send = await askToDeleteAccount(page);
        // Fern isn't on a team.
        await expect(main(page)).toContainText(
          "This permanently deletes your account and your name. It can't be undone.",
        );
        if (keepsCookies) {
          await loseNextAnswer(page);
          await send.click();
        } else {
          await withCutAnswer(page, "just before its end", async (isCut) => {
            await send.click();
            await isCut();
          });
        }
        await expect(connectionProblem(page)).toBeVisible();
        expect(await placesWith(fern)).toBe("");
        // Without any part of the answer, the browser still has these.
        if (keepsCookies) await putSession(page.context(), fern.session);
        else expect(await sessionCookies(page.context())).toEqual([]);
        await button(page, next).click();
        if (!keepsCookies) {
          await expect(told(page, MAYBE_GONE)).toBeVisible();
        } else if (next === "Delete account") {
          await expectDeleted(page);
          expect(await sessionCookies(page.context())).toEqual([]);
        } else {
          await expectSignedOut(page);
          await expect(deleteButton(page)).toHaveCount(0);
          await expect(main(page)).not.toContainText("Fern");
        }
      }),
    ),
  );
});

test("ACC-4 QUAL-1 tapping again and again never sends the form, or presses what appears next", async ({
  newPerson,
}) => {
  const page = await newPerson({ hasTouch: true, isMobile: true });
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  let sent = 0;
  page.on("request", (request) => (sent += Number(request.method() === "POST")));

  /**
   * Taps a button twice, and the same spot again after 400 ms. Also presses what appeared,
   * every 400 ms, which is always too soon.
   */
  const keepTapping = async (target: Locator, appears: Locator, next = appears) => {
    await target.scrollIntoViewIfNeeded();
    const { x, y, width, height } = (await target.boundingBox())!;
    const tap = () => page.touchscreen.tap(x + width / 2, y + height / 2);
    await tap();
    await tap();
    await expect(appears).toBeVisible();
    await page.clock.runFor(400);
    await tap();
    await next.click({ force: true, timeout: 2000 });
    await page.clock.runFor(400);
    await next.click({ force: true, timeout: 2000 });
    await settle(page);
  };
  const [close, keep] = [button(page, "Close"), button(page, "Keep my account")];
  const send = sendDeletion(page, "Delete account");

  await putSession(page.context(), juniper.session);
  await openWithClock(page, "/account", deleteButton(page));
  await keepTapping(deleteButton(page), close, teamLink(page, "Falcons").last());
  await expect(page).toHaveURL("/account");
  await expect(close).toBeVisible();
  await page.clock.runFor(1000);
  await keepTapping(close, deleteButton(page));
  await expect(close).toHaveCount(0);
  await page.clock.runFor(1000);
  await deleteButton(page).tap();
  await page.clock.runFor(1000);
  await teamLink(page, "Falcons").last().tap();
  await expect(page).toHaveURL(managePath(team.id));

  await putSession(page.context(), marlowe.session);
  await openAccount(page);
  await keepTapping(deleteButton(page), wordField(page), send);
  // Sending it without the word would show a mistake.
  await expect(wordField(page)).not.toHaveAttribute("aria-invalid", "true");
  await page.clock.runFor(1000);
  await keepTapping(keep, deleteButton(page));
  await expect(wordField(page)).toHaveCount(0);
  await page.clock.runFor(1000);
  await deleteButton(page).tap();
  await wordField(page).fill("delete");
  await send.click({ force: true });
  await settle(page);
  expect(sent, "forms sent before the half second is over").toBe(0);
  await page.clock.runFor(1000);
  await keepTapping(send, deletedMessage(page), googleButton(page));
  await expectDeleted(page);
  expect(sent, "forms sent").toBe(1);
  await page.clock.runFor(1000);
  await pressGoogle(page);
});

test("ACC-4 TEAM-2 TEAM-5 deleting an account while something else happens to it never breaks a team", async () => {
  const juniper = await newAccount("Juniper");
  const isRefused = expect.stringMatching(/^(?!done$|deadlock$)/);
  const isCaptain = "account, Fern (captain), Juniper";
  const isGone = "no account, Juniper (captain)";
  const cases: [first: string, second: string, outcome: unknown, after: string][] = [
    ["is made captain", "deletes", "is_captain", isCaptain],
    ["deletes", "is made captain", "player_unavailable", isGone],
    ["joins", "deletes", "done", isGone],
    ["deletes", "joins", isRefused, isGone],
    ["is removed", "deletes", "done", isGone],
    ["deletes", "is removed", "player_unavailable", isGone],
    ["creates a team", "deletes", "is_captain", "account, Fern, Juniper (captain)"],
    ["deletes", "creates a team", isRefused, isGone],
    ["deletes", "deletes", "done", isGone],
  ];
  await Promise.all(
    cases.map(async ([first, second, outcome, after]) => {
      const [fern, { id, code }] = await Promise.all([newAccount("Fern"), newTeam(juniper)]);
      if (![first, second].includes("joins")) await joinTeam(fern, code);
      const { players } = await callAs(juniper, "get_team", { p_team_id: id });
      const args = `'${id}', '${players[1]?.id}'`;
      const act = (what: string): Parameters<typeof atTheSameMoment>[0] => {
        if (what === "is made captain") return [juniper, `hand_over_team(${args})`];
        if (what === "is removed") return [juniper, `remove_player(${args})`];
        if (what === "joins") return [fern, `join_team('${code}')`];
        if (what === "creates a team") return [fern, "create_team('Herons', 'America/Denver')"];
        return [fern, "delete_my_account()"];
      };
      const outcomes = await atTheSameMoment(act(first), act(second));
      expect.soft(outcomes, `Fern ${first}, and then ${second}`).toEqual(["done", outcome]);
      const stored = await runAsOwner(`
        select case when exists (select from auth.users where id = '${fern.id}') then 'account, ' else 'no account, ' end
          || string_agg(p.display_name || case when p.user_id = t.captain_id then ' (captain)' else '' end, ', ' order by p.display_name)
        from public.team_members m join public.profiles p using (user_id) join public.teams t on t.id = m.team_id
        where t.id = '${id}'`);
      expect.soft(stored, `Fern ${first}, and then ${second}`).toBe(after);
    }),
  );
});

// The only test that makes sign-ups older than a day, because the job deletes them all. That
// the address says when it didn't work is in accounts-session-problems.spec.ts, and that it
// is a 404 while accounts are off in accounts-off.spec.ts.
test("ACC-4 the daily job deletes unfinished sign-ups, but not one that is finished at the same moment", async ({
  request,
}) => {
  const aged = async (hours: number, displayName: string | null = null) => {
    const account = await newAccount(displayName);
    await runAsOwner(`update auth.users set created_at = created_at - interval '${hours} hours',
      last_sign_in_at = last_sign_in_at - interval '${hours} hours' where id = '${account.id}'`);
    return account;
  };
  const [recent, finished] = await Promise.all([aged(23), aged(9999, "Juniper")]);
  // Twice, because an answer kept from the first time would delete nothing.
  for (const round of [1, 2]) {
    const due = await aged(25);
    const response = await request.get("/api/delete-unfinished-sign-ups", { maxRedirects: 0 });
    expect(response.status(), `round ${round}`).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers()["cache-control"]).toContain("no-store");
    expect(await placesWith(due), `round ${round}`).toBe("");
  }
  expect(await placesWith(recent)).toContain("auth.users");
  expect(await storedName(finished)).toBe("Juniper");

  const run: Parameters<typeof atTheSameMoment>[0] = ["a visitor", "delete_unfinished_sign_ups()"];
  const finishing = await aged(25);
  const finish = "save_my_profile('Marlowe', true)";
  expect(await atTheSameMoment([finishing, finish], run)).toEqual(["done", "done"]);
  expect(await storedName(finishing), "someone who was just finishing").toBe("Marlowe");
  const late = await aged(25);
  expect(await atTheSameMoment(run, [late, finish])).toEqual(["done", "not_signed_in"]);
  expect(await placesWith(late), "someone who was just too late").toBe("");
});
