// Shared steps for the browser tests of teams and invites, and of deleting. See teams.md,
// running-a-team.md and deleting-an-account.md in docs/design.
import { randomUUID } from "node:crypto";
import { expect, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { callSupabase, expectSignedOut, putSession, type Account } from "./accounts";
import { button, field, heading, main, pageWorks, runAsOwner, told } from "./pickup";

export const UNAVAILABLE = "This team isn't available";
export const INVITED = "You're invited to a team";
export const WRONG_LINK = "This invite link doesn't work. Ask your captain for a new one.";
export const FULL = "This team is full. It already has 14 players.";

export type Team = { id: string; name: string; code: string };

export const teamPath = (id: string) => `/account/teams/${id}`;
/** The page behind "Manage team", for the captain and for players. */
export const managePath = (id: string) => `${teamPath(id)}/manage`;
export const invitePath = (code: string) => `/account/join/${code}`;

/** Runs one of the database's functions as someone who is signed in. */
export const callAs = ({ session }: Account, name: string, args: object = {}) =>
  callSupabase(`/rest/v1/rpc/${name}`, args, session);

/** Makes a team, without the website. */
export async function newTeam(captain: Account, name = "Falcons"): Promise<Team> {
  const id = await callAs(captain, "create_team", { p_name: name, p_time_zone: "America/Denver" });
  const { inviteCode } = await callAs(captain, "get_team", { p_team_id: id });
  return { id, name, code: inviteCode };
}

export const joinTeam = (account: Account, code: string) =>
  callAs(account, "join_team", { p_code: code });

/** Runs statements as someone who is signed in, or as a visitor, all in one transaction. */
export const runAs = (account: Account | "a visitor", statements: string) => {
  const claims =
    account === "a visitor" ? { role: "anon" } : { role: "authenticated", sub: account.id };
  return runAsOwner(`begin;
    select set_config('request.jwt.claims', '${JSON.stringify(claims)}', true);
    set local role ${claims.role};
    ${statements};
    commit`);
};

export type Act = [who: Parameters<typeof runAs>[0], call: string];

/**
 * Runs two of the database's functions at the same moment: the second starts when the first
 * has done its work, and before that is stored. Gives back what the database refuses for
 * each, or "done".
 */
export function atTheSameMoment(first: Act, second: Act) {
  const lock = `hashtext('${randomUUID()}')`;
  const outcome = async ([who, call]: Act, before: string, after: string) => {
    try {
      await runAs(who, `${before}; select public.${call}; ${after}`);
      return "done";
    } catch (error) {
      return /ERROR: +(\w+)/.exec(String(error))?.[1];
    }
  };
  return Promise.all([
    outcome(first, "select 1", `select pg_advisory_xact_lock(${lock}); select pg_sleep(0.5)`),
    outcome(
      second,
      `do $$ begin
        for i in 1..100 loop
          exit when not pg_try_advisory_lock(${lock});
          perform pg_advisory_unlock(${lock});
          perform pg_sleep(0.02);
        end loop;
      end $$`,
      "select 1",
    ),
  ]);
}

/** Runs these one shortly after the other, while something else holds the rows of this query. */
export async function whileHeld(rows: string, acts: Act[]) {
  const holding = runAsOwner(`begin; ${rows}; select pg_sleep(2); commit`);
  const results = await Promise.all(
    acts.map(async ([who, call], turn) => {
      await new Promise((resolve) => setTimeout(resolve, 600 * (turn + 1)));
      try {
        await runAs(who, `select public.${call}`);
        return "done";
      } catch (error) {
        return /ERROR: +(.+)/.exec(String(error))?.[1];
      }
    }),
  );
  await holding;
  return results;
}

/** What runs one of the captain's functions for the player with this name. */
async function forPlayer(captain: Account, team: Team, name: string) {
  const { players } = await callAs(captain, "get_team", { p_team_id: team.id });
  const { id } = players.find((player: { name: string }) => player.name === name);
  expect(id, `the ID that the captain gets for ${name}`).toMatch(/^[\da-f-]{36}$/);
  return { p_team_id: team.id, p_player_id: id as string };
}

/** Like the website's buttons, but without the website. */
export const leaveTeam = (player: Account, { id }: Team) =>
  callAs(player, "leave_team", { p_team_id: id });
export const removePlayer = async (captain: Account, team: Team, name: string) =>
  callAs(captain, "remove_player", await forPlayer(captain, team, name));
export const handOver = async (captain: Account, team: Team, name: string) =>
  callAs(captain, "hand_over_team", await forPlayer(captain, team, name));
export const deleteTeam = (captain: Account, { id }: Team) =>
  callAs(captain, "delete_team", { p_team_id: id });

/** Adds this many made-up players to a team, who never sign in. Long names are cut off. */
export const addTeammates = ({ id }: Team, count: number, name = "Player") =>
  runAsOwner(`
    with people as (
      insert into auth.users (id, email)
      select id, id || '@example.com' from (select gen_random_uuid() as id from generate_series(1, ${count})) ids
      returning id
    ), profiles as (
      insert into public.profiles (user_id, display_name, confirmed_adult_at)
      select id, left('${name}', 37) || ' ' || row_number() over (), now() from people returning user_id
    )
    insert into public.team_members (team_id, user_id, joined_at) select '${id}', user_id, now() from profiles`);

/** Everything that is stored about these people's teams, to see that nothing changed. */
export const storedTeams = (...accounts: Account[]) => {
  const ids = accounts.map(({ id }) => `'${id}'`).join();
  return runAsOwner(`
    select t.*, (select string_agg(m.user_id::text, ' ' order by m.user_id) from public.team_members m where m.team_id = t.id)
    from public.teams t
    where t.id in (select team_id from public.team_members where user_id in (${ids})) order by t.id`);
};

export async function openAs(page: Page, account: Account, path: string) {
  await putSession(page.context(), account.session);
  await page.goto(path);
}

export const createTeamButton = (page: Page) => {
  const name = { name: "Create a team", exact: true };
  return page.getByRole("link", name).or(page.getByRole("button", name));
};

/** The form for a new team, or for changing one, and the button that sends it. */
export const teamForm = (page: Page) =>
  page.locator("form").filter({ has: field(page, "Team name") });
export const sendTeam = (page: Page) => teamForm(page).locator("button:not([type=button])");

export const joinQuestion = (page: Page, team: string) => heading(page, `Join ${team}?`);

/** Checks the players on the team's page. After each name comes what else it says about them. */
export async function expectPlayers(page: Page, players: [name: string, ...marks: string[]][]) {
  const list: Locator = main(page).getByRole("list").filter({ hasText: players[0][0] }).getByRole("listitem");
  await expect(list).toHaveCount(players.length);
  for (const [index, [name, ...marks]] of players.entries()) {
    await expect(list.nth(index)).toContainText(name);
    for (const mark of ["Captain", "You"]) {
      await expect(list.nth(index).getByText(mark, { exact: true })).toHaveCount(marks.includes(mark) ? 1 : 0);
    }
  }
}

/** Leads from the team's page to the one for managing it. */
export const manageTeam = (page: Page) =>
  main(page).getByRole("link", { name: "Manage team", exact: true });

/** Leads the captain of an incomplete team to the invite link. */
export const invitePlayers = (page: Page) => {
  const name = { name: "Invite players", exact: true };
  return main(page).getByRole("link", name).or(main(page).getByRole("button", name));
};

/** The way back to the players. It has the name of the team, as it is now. */
export const linkToTeam = (page: Page, name: string) =>
  main(page).getByRole("link", { name, exact: true });

/** Follows the link back, and checks the players there. */
export async function expectRoster(page: Page, team: string, players: Parameters<typeof expectPlayers>[1]) {
  await linkToTeam(page, team).click();
  await expect(heading(page, team)).toBeVisible();
  await expectPlayers(page, players);
}

/** Checks the players on the captain's page for managing the team, where the captain isn't one of them. */
export async function expectOthers(page: Page, names: string[]) {
  await expect(main(page).getByRole("listitem")).toHaveCount(names.length);
  for (const [index, name] of names.entries()) {
    const player = main(page).getByRole("listitem").nth(index);
    await expect(player).toContainText(name);
    await expect(player.getByRole("button", { name: "Manage", exact: true })).toBeVisible();
  }
}

const CAPTAINS = ["Manage", "Copy invite link", "Reset invite link", "Change team", "Delete team"];
/** Checks that the page for managing the team has what a player gets there, and nothing else. */
export async function expectManagesAsPlayer(page: Page) {
  await expect(heading(page, "Manage team")).toBeVisible();
  await expect(button(page, "Leave team")).toBeVisible();
  for (const name of CAPTAINS) await expect(button(page, name), name).toHaveCount(0);
  await expect(field(page, "Invite link")).toHaveCount(0);
  await expect(main(page).getByRole("listitem")).toHaveCount(0);
}

/** The cookies that keep an invite while someone signs in, whatever they are called. */
export const inviteCookies = async (context: BrowserContext) =>
  (await context.cookies()).filter(({ name }) => !name.startsWith("sb-"));

/** As if they had pressed the Google button on this invite. */
export const keepInvite = (context: BrowserContext, code: string) =>
  context.addCookies([{ name: "team-invite", value: code, domain: "localhost", path: "/account" }]);

/** Has the page keep what it copies. Gives back a way to read it. */
export async function watchCopying(page: Page) {
  await page.addInitScript(() => {
    const writeText = async (text: string) => void (document.documentElement.dataset.copied = text);
    Object.defineProperty(navigator, "clipboard", { value: { writeText } });
  });
  return () => page.evaluate(() => document.documentElement.dataset.copied);
}

/** Presses a button on a page that may have just been opened with a link. */
async function pressOnceItWorks(page: Page, name: string) {
  await expect(button(page, name)).toBeVisible();
  await pageWorks(page);
  await button(page, name).click();
}

/** Follows the link on the dashboard to the form for a new team. */
export async function openTeamForm(page: Page) {
  await createTeamButton(page).click();
  await expect(teamForm(page)).toBeVisible();
  await pageWorks(page);
}

/** Opens the question about resetting the link. */
export async function askToReset(page: Page) {
  await pressOnceItWorks(page, "Reset invite link");
  await expect(main(page)).toContainText(
    "The old link will stop working. Everyone who has joined stays on the team.",
  );
}

/** Checks what the form for a new team says when nobody can know whether it worked. */
export async function expectMaybeCreated(page: Page, typed: string, options?: { timeout: number }) {
  await expect(
    told(page, /Your team may have been created\. Check .Your teams. before you try again\./),
  ).toBeVisible(options);
  await expect(teamForm(page).locator('a[href="/account"]')).toBeVisible();
  await expect(field(page, "Team name")).toHaveValue(typed);
}

/** Checks that the page hides a link that may not work, and shows the one that does after reloading. */
export async function expectMaybeReset(page: Page, captain: Account, options?: { timeout: number }) {
  await expect(main(page)).toContainText(
    "The link may have been reset. Reload this page to see the one that works.",
    options,
  );
  await expect(field(page, "Invite link")).toHaveCount(0);
  await expect(button(page, "Copy invite link")).toHaveCount(0);
  return async () => {
    await main(page).getByRole("link", { name: "Reload this page", exact: true }).click();
    const link = await field(page, "Invite link").inputValue();
    expect(await storedTeams(captain)).toContain(link.split("/").at(-1)!);
    return link;
  };
}

/** Checks what the page says, also when it is split over several paragraphs. */
const expectSays = (page: Page, text: string) =>
  expect(main(page)).toContainText(text, { useInnerText: true });

const QUESTIONS = {
  "Make captain": {
    asks: (name: string) =>
      `Make ${name} the captain? You stay on the team as a player, and only the new captain can change this back.`,
    yes: "Yes, hand over",
  },
  "Remove from team": {
    asks: (name: string) =>
      `Remove ${name}? They won't see the team anymore. The invite link is reset too, so they can't come back with the old one.`,
    yes: "Yes, remove",
  },
};

export const manageButton = (page: Page, player: string) =>
  main(page)
    .getByRole("listitem")
    .filter({ hasText: player })
    .getByRole("button", { name: "Manage", exact: true });

/** Opens the captain's two choices for a player, unless they are open already. */
export async function manage(page: Page, player: string) {
  await expect(manageButton(page, player).or(button(page, "Make captain")).first()).toBeVisible();
  await pageWorks(page);
  if (!(await button(page, "Make captain").isVisible())) await manageButton(page, player).click();
  await expect(button(page, "Make captain")).toBeVisible();
  await expect(button(page, "Remove from team")).toBeVisible();
}

export async function expectAsked(page: Page, player: string, choice: keyof typeof QUESTIONS) {
  const { asks, yes } = QUESTIONS[choice];
  await expectSays(page, asks(player));
  await expect(button(page, "Cancel")).toBeVisible();
  return button(page, yes);
}

/** Opens a question about a player. Gives back the button that says yes. */
export async function askAbout(page: Page, player: string, choice: keyof typeof QUESTIONS) {
  await manage(page, player);
  await button(page, choice).click();
  return expectAsked(page, player, choice);
}

/** Opens the question about leaving. Gives back the button that says yes. */
export async function askToLeave(page: Page, team: string) {
  await pressOnceItWorks(page, "Leave team");
  await expectSays(
    page,
    `Leave ${team}? You won't see the team anymore. To come back, you need an invite link.`,
  );
  await expect(button(page, "Stay")).toBeVisible();
  return button(page, "Yes, leave");
}

export const wordField = (page: Page) =>
  page.getByRole("textbox", { name: /^Type .delete. to confirm$/ });
/** The button in the form, which says the same as the one that opens it. */
export const sendDeletion = (page: Page, name = "Delete team") =>
  page.locator("form").filter({ has: wordField(page) }).getByRole("button", { name, exact: true });

/** Opens the form for deleting a team, and types something in it. */
export async function askToDelete(page: Page, team: string, word: string) {
  await pressOnceItWorks(page, "Delete team");
  await expect(main(page)).toContainText(new RegExp(`This permanently deletes ${team}\\b.* It can't be undone\\.`));
  await expect(button(page, "Keep the team")).toBeVisible();
  await wordField(page).fill(word);
  return sendDeletion(page);
}

/** What a captain is told instead of getting the form for deleting their account. */
export const stillCaptain = (led: "this team" | "these teams") =>
  `You lead ${led}. Make someone else the captain or delete the team first, and then you can delete your account.`;

/** Opens the form for deleting an account, and types something in it. */
export async function askToDeleteAccount(page: Page, word = "delete") {
  await pressOnceItWorks(page, "Delete account");
  await expect(main(page)).toContainText(
    /This permanently deletes your account and your name\b.*\. It can't be undone\./,
  );
  await expect(button(page, "Keep my account")).toBeVisible();
  await wordField(page).fill(word);
  return sendDeletion(page, "Delete account");
}

export const deletedMessage = (page: Page) =>
  main(page).getByText("Your account is deleted.", { exact: true });

export async function expectDeleted(page: Page) {
  await expect(deletedMessage(page)).toBeVisible();
  await expectSignedOut(page);
}

/** The tables that still have something about an account, Supabase's own too. */
export const placesWith = ({ id, email }: Account) =>
  runAsOwner(
    `select string_agg(oid::regclass::text, ', ' order by oid::regclass::text) from pg_class
     where relnamespace in ('auth'::regnamespace, 'public'::regnamespace) and relkind = 'r'
       and query_to_xml(format('select * from %s', oid::regclass), true, true, '')::text ~ '${id}|${email}'`,
  );
