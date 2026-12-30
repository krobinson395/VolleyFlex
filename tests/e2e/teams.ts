// Shared steps for the browser tests of teams and invites. See docs/design/teams.md.
import { expect, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { callSupabase, putSession, type Account } from "./accounts";
import { button, field, heading, main, runAsOwner, told } from "./pickup";

export const UNAVAILABLE = "This team isn't available";
export const INVITED = "You're invited to a team";
export const WRONG_LINK = "This invite link doesn't work. Ask your captain for a new one.";
export const FULL = "This team is full. It already has 14 players.";

export type Team = { id: string; name: string; code: string };

export const teamPath = (id: string) => `/account/teams/${id}`;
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

/** Adds this many made-up players to a team, who never sign in. */
export const addTeammates = ({ id }: Team, count: number) =>
  runAsOwner(`
    with people as (
      insert into auth.users (id, email)
      select id, id || '@example.com' from (select gen_random_uuid() as id from generate_series(1, ${count})) ids
      returning id
    ), profiles as (
      insert into public.profiles (user_id, display_name, confirmed_adult_at)
      select id, 'Player ' || row_number() over (), now() from people returning user_id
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

/** Opens the question about resetting the link. */
export async function askToReset(page: Page) {
  await button(page, "Reset invite link").click();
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
