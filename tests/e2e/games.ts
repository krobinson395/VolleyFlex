// Shared steps for the browser tests of the schedule. See docs/design/schedule.md.
import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { newAccount, putSession, type Account } from "./accounts";
import { button, expectFieldError, main, runAsOwner } from "./pickup";
import { callAs, joinTeam, newTeam, teamPath, type Team } from "./teams";

export const GAME_UNAVAILABLE = "This game isn't available";
export const HAS_STARTED = "This game has started, so it can't be changed anymore.";
export const WAS_CANCELLED = "This game was cancelled, so it can't be changed anymore.";
export const GAME_CHANGED =
  'This game has changed since you opened it, so nothing was saved. Press "Cancel" to see how it is now.';
export const ADDED_AND_CHANGED =
  "This game was already added, and has changed since. Nothing was saved. Check the team's games.";
export const MAYBE_ADDED =
  "We got no answer. The game may have been added. Trying again here is safe. Before you start over, check the team's games.";

/** The clocks never change in Phoenix, so a time there is always one moment. */
export const PHOENIX = "America/Phoenix";
/** Where the teams of `newTeam` are. */
export const DENVER = "America/Denver";

/** A day such as "2027-01-14" and a time such as "19:00", on the clock where the team is. */
export type Clock = { day: string; time: string };
export type Details = Clock & { location: string; opponent?: string; notes?: string };
export type Game = Details & { id: string };

export const newGamePath = ({ id }: Team, after?: string) =>
  `${teamPath(id)}/games/new${after ? `?after=${after}` : ""}`;
export const gamePath = ({ id }: Team, game: string) => `${teamPath(id)}/games/${game}`;

/** What the clock says somewhere, this many minutes from now. */
export function clockIn(zone: string, minutes = 0): Clock {
  const moment = new Date(Date.now() + minutes * 60_000);
  // Sweden writes "2027-01-14 19:00:00".
  const [day, time] = moment.toLocaleString("sv-SE", { timeZone: zone }).split(" ");
  return { day, time: time.slice(0, 5) };
}

export const addDays = (day: string, count: number) =>
  new Date(Date.parse(day) + count * 86_400_000).toISOString().slice(0, 10);
/** The date where a team is, this many days from today. */
export const dayIn = (count: number, zone = DENVER) => addDays(clockIn(zone).day, count);

/** The first day of a year that isn't this one, and at least 2 days away. */
export function nextNewYear(zone: string) {
  const year = Number(dayIn(2, zone).slice(0, 4)) + 1;
  return `${year}-01-01`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Such as "Thu, Jan 14", and with the year if that isn't the current one where the team is. */
export function shownDay(day: string, zone = DENVER) {
  const [year, month, date] = day.split("-").map(Number);
  const text = `${WEEKDAYS[new Date(day).getUTCDay()]}, ${MONTHS[month - 1]} ${date}`;
  return day.slice(0, 4) === clockIn(zone).day.slice(0, 4) ? text : `${text}, ${year}`;
}
/** Such as "7:00 PM". */
export function shownTime(time: string) {
  const [hour, minute] = time.split(":");
  return `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? "AM" : "PM"}`;
}
/** Such as "Thu, Jan 14, 7:00 PM". */
export const shown = ({ day, time }: Clock, zone = DENVER) =>
  `${shownDay(day, zone)}, ${shownTime(time)}`;

/** Adds a game without the website, or changes it if it has the ID of one. */
export async function newGame(captain: Account, team: Team, details: Partial<Game> = {}): Promise<Game> {
  const game = { id: randomUUID(), day: dayIn(20), time: "19:00", location: "Main gym", ...details };
  await callAs(captain, "save_game", {
    p_team_id: team.id,
    p_game_id: game.id,
    p_day: game.day,
    p_start_time: game.time,
    p_location: game.location,
    p_opponent: game.opponent ?? null,
    p_notes: game.notes ?? null,
  });
  return game;
}
export const cancelGame = (captain: Account, { id }: Game) =>
  callAs(captain, "cancel_game", { p_game_id: id });

export const moveTeam = (captain: Account, { id, name }: Team, zone: string) =>
  callAs(captain, "save_team", { p_team_id: id, p_name: name, p_time_zone: zone });

/** As if a game was added long ago: it starts this many minutes from now, or did so before. */
export async function startIn(minutes: number, game: Game): Promise<Game> {
  const answer = await runAsOwner(`
    update public.games g set starts_at = moment, answers_close_at = moment - interval '2 hours',
      day = (moment at time zone time_zone)::date, start_time = (moment at time zone time_zone)::time
    from public.teams t, (select date_trunc('minute', now() + interval '${minutes} minutes') as moment) moments
    where t.id = g.team_id and g.id = '${game.id}'
    returning g.day, to_char(g.start_time, 'HH24:MI')`);
  const [day, time] = answer.split("\n")[0].split("|");
  return { ...game, day, time };
}

/** Adds this many games that are over, as if long ago. A third of them were cancelled. */
export const addPastGames = ({ id }: Team, count: number) =>
  runAsOwner(`
    insert into public.games (id, team_id, day, start_time, starts_at, answers_close_at, location, cancelled_at)
    select gen_random_uuid(), '${id}', day, '19:00', start, start - interval '2 hours', 'Past gym ' || n, case when n % 3 = 0 then start end
    from (
      select n, day, (day + time '19:00') at time zone '${DENVER}' as start
      from (select n, current_date - 1 - n as day from generate_series(1, ${count}) n) days
    ) starts`);

/** Everything that is stored about a team's games. */
export const storedGames = ({ id }: Team) =>
  runAsOwner(`select * from public.games where team_id = '${id}' order by created_at, id`);
/** Where a team's games are, by their start, such as "Main gym, Side gym". */
export const storedLocations = ({ id }: Team) =>
  runAsOwner(`select string_agg(location, ', ' order by starts_at, location) from public.games where team_id = '${id}'`);

export type Tab = "Schedule" | "Roster";
/** The team's page with one of its tabs. Without one, it depends on whether there are games. */
export const tabPath = ({ id }: Pick<Team, "id">, tab: Tab) => `${teamPath(id)}?tab=${tab.toLowerCase()}`;
export const tabLink = (page: Page, tab: Tab) =>
  main(page).getByRole("link", { name: tab, exact: true });

/** Checks which tab of the team's page can be seen. */
export async function expectTab(page: Page, tab: Tab) {
  // Everything there can be in "Schedule", whoever is looking.
  const schedule = main(page)
    .getByText("No games yet.", { exact: true })
    .or(toForm(page, "Add a game"))
    .or(gameItems(page))
    .or(pastGames(page))
    .filter({ visible: true });
  const roster = main(page).getByRole("heading", { name: /^Players \(\d+\)$/ });
  await expect(tab === "Schedule" ? schedule.first() : roster, `"${tab}" can be seen`).toBeVisible();
  await expect(tab === "Schedule" ? roster : schedule, `only "${tab}" can be seen`).toHaveCount(0);
}
export async function switchTo(page: Page, tab: Tab) {
  await expect(tabLink(page, tab)).toBeVisible();
  await tabLink(page, tab).click();
  await expectTab(page, tab);
}

/** What leads to the form for a game, whether it is a link or a button. */
export const toForm = (page: Page, name: "Add a game" | "Add another game") =>
  main(page).getByRole("link", { name, exact: true }).or(button(page, name));

/** Presses "Add another game". It is ignored for half a second, because it just appeared. */
export async function addAnother(page: Page) {
  await expect(async () => {
    if (!page.url().includes("?after=")) {
      await toForm(page, "Add another game").click({ timeout: 1000 });
    }
    await expect(page).toHaveURL(/\?after=/, { timeout: 1000 });
  }).toPass();
  await expect(gameForm(page)).toBeVisible();
}

/**
 * The form for a new game, or for changing one, and the button that sends it. After a new
 * page has taken the place of the form, Next.js can keep the old one, hidden.
 */
export const gameForm = (page: Page) =>
  main(page).locator("form").filter({ has: page.getByLabel("Location", { exact: true }) });
export const sendGame = (page: Page) => gameForm(page).locator("button:not([type=button])");

const LABELS = {
  day: "Date",
  time: "Start time",
  location: "Location",
  opponent: "Opponent (optional)",
  notes: "Notes (optional)",
} as const;
export const gameField = (page: Page, name: keyof typeof LABELS) =>
  main(page).getByLabel(LABELS[name], { exact: true });

/** Fills in some of the fields, and leaves the others alone. */
export async function fillGame(page: Page, details: Partial<Details>) {
  for (const name of Object.keys(LABELS) as (keyof typeof LABELS)[]) {
    if (details[name] !== undefined) await gameField(page, name).fill(details[name]);
  }
}
export async function expectFilled(page: Page, details: Partial<Details>) {
  for (const name of Object.keys(LABELS) as (keyof typeof LABELS)[]) {
    if (details[name] !== undefined) await expect(gameField(page, name)).toHaveValue(details[name]);
  }
}

/** Checks what it says beside a field that isn't right. */
export async function expectMistake(page: Page, name: keyof typeof LABELS, message: string) {
  const target = gameField(page, name);
  // The answer can take a moment, and the last one can still be there until then.
  const isSaid = () =>
    target.evaluate((element) =>
      ["aria-errormessage", "aria-describedby"]
        .flatMap((one) => element.getAttribute(one)?.split(/\s+/) ?? [])
        .map((id) => document.getElementById(id)?.textContent)
        .join(" "),
    );
  await expect.poll(isSaid, `beside "${LABELS[name]}"`).toContain(message);
  await expectFieldError(target);
}

export const openForm = async (page: Page) => {
  await button(page, "Change game").click();
  await expect(gameForm(page)).toBeVisible();
};

export type Setting = { page: Page; juniper: Account; team: Team; game: Game };

/**
 * Each gets the page of a game, in a team of its own, all in the same browser. At most 10,
 * because nobody can lead more teams.
 */
export async function openEach(page: Page, cases: ((setting: Setting) => Promise<void>)[]) {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  await putSession(page.context(), juniper.session);
  await Promise.all(
    cases.map(async (steps) => {
      const team = await newTeam(juniper);
      await joinTeam(marlowe, team.code);
      const game = await newGame(juniper, team);
      const one = await page.context().newPage();
      await one.goto(gamePath(team, game.id));
      await steps({ page: one, juniper, team, game });
    }),
  );
}

/** Opens the question about cancelling. Gives back the button that says yes. */
export async function askToCancel(page: Page) {
  await button(page, "Cancel game").click();
  await expect(main(page)).toContainText(
    "Cancel this game? It stays on the schedule, marked as cancelled. This can't be undone.",
    { useInnerText: true },
  );
  await expect(button(page, "Keep the game")).toBeVisible();
  return button(page, "Yes, cancel it");
}

/** Checks what the page of a game says about it. */
export async function expectGame(page: Page, game: Details, zone = DENVER) {
  for (const text of [game.location, shownTime(game.time), ...(game.opponent ? [game.opponent] : [])]) {
    await expect(main(page)).toContainText(text);
  }
  await expect
    .poll(async () => (await main(page).innerText()).replace(/\s+/g, " "))
    .toContain(shownDay(game.day, zone));
}
/** Players can't answer before part 2, so a page that mentions answers would confuse them. */
export const expectNothingAboutAnswers = (page: Page) => expect(main(page)).not.toContainText(/answer/i);
/** Checks that the page of a game has none of the captain's buttons. */
export async function expectNoButtons(page: Page) {
  for (const name of ["Change game", "Cancel game"]) await expect(button(page, name)).toHaveCount(0);
}

/** The games that can be seen on the team's page. Each has a link to its own page. */
export const gameItems = (page: Page) =>
  main(page)
    .getByRole("listitem")
    .filter({ has: page.locator('a[href*="/games/"]:not([href*="/games/new"])') });

/** Checks which games can be seen on the team's page, in this order, and what each says. */
export async function expectGames(page: Page, games: string[][]) {
  await expect(gameItems(page)).toHaveCount(games.length);
  for (const [index, texts] of games.entries()) {
    for (const text of texts) await expect(gameItems(page).nth(index)).toContainText(text);
    await expect(gameItems(page).nth(index).getByText("Cancelled")).toHaveCount(
      texts.includes("Cancelled") ? 1 : 0,
    );
  }
}
export const pastGames = (page: Page) => main(page).getByText(/^Past games/).first();
