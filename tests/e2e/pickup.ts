// Shared steps for the pickup browser tests.
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  test as base,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { databaseUrl } from "./sites";

export { databaseUrl };
export const databaseContainer = "supabase_db_volleyflex";

/** The random ID that only the host is told, and never the table's own number. */
export const PLAYER_ID = expect.stringMatching(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);

export type Session = { joinCode: string; hostToken: string };

export type Player = {
  name: string;
  first: string;
  second?: string;
  sub?: boolean;
};

export const joinPath = (session: Session) => `/pickup/${session.joinCode}`;
export const hostPath = (session: Session) =>
  `/pickup/host/${session.hostToken}`;

type ContextOptions = Parameters<Browser["newContext"]>[0];

// `newPerson` opens a page in a browser of its own, with its own cookies.
export const test = base.extend<{
  newPerson: (options?: ContextOptions) => Promise<Page>;
}>({
  newPerson: async ({ browser }, provide) => {
    const contexts: BrowserContext[] = [];
    await provide(async (options) => {
      const context = await browser.newContext(options);
      contexts.push(context);
      return context.newPage();
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

// Calls a database function as a visitor, to prepare data quickly or to act as
// a device that skips the website.
export async function callDatabase(name: string, args: object = {}) {
  const response = await fetch(`${databaseUrl}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  return { ok: response.ok, body, error: response.ok ? null : body.message };
}

export async function createSession(): Promise<Session> {
  const { ok, body } = await callDatabase("create_pickup_session");
  expect(ok, `create_pickup_session failed: ${JSON.stringify(body)}`).toBe(true);
  return body;
}

export function saveEntry(
  session: Session,
  device: string,
  name: string,
  first = "fill",
  second: string | null = null,
  sub = false,
) {
  return callDatabase("save_pickup_entry", {
    p_join_code: session.joinCode,
    p_device_token: device.padEnd(40, "-"),
    p_name: name,
    p_first_choice: first,
    p_second_choice: second,
    p_willing_to_sub: sub,
    p_is_adult: true,
  });
}

/**
 * Fills a session up to this many players, besides anyone else. Those who are there
 * already aren't saved again, because that would count toward the limit of 60 a minute.
 */
export async function addPlayers(session: Session, count: number) {
  const { players } = await getAsHost(session);
  const there = new Set(players.map(({ name }: { name: string }) => name));
  const results = await Promise.all(
    Array.from({ length: count }, (_, index) => ({ index, name: `Filler ${index + 1}` }))
      .filter(({ name }) => !there.has(name))
      .map(({ index, name }) => saveEntry(session, `filler-${index}`, name)),
  );
  expect(results.filter(({ ok }) => !ok)).toEqual([]);
}

export async function getAsHost(session: Session) {
  const { body } = await callDatabase("get_pickup_session_as_host", {
    p_host_token: session.hostToken,
  });
  return body;
}

// The host's tools, without the website. Each gives back the error, or null.
export async function addByHost(
  session: Session,
  name: string,
  first = "fill",
  second: string | null = null,
  sub = false,
  id: string = randomUUID(),
): Promise<string | null> {
  const { error } = await callDatabase("add_pickup_player", {
    p_host_token: session.hostToken,
    p_player_id: id,
    p_name: name,
    p_first_choice: first,
    p_second_choice: second,
    p_willing_to_sub: sub,
    p_is_adult: true,
  });
  return error;
}

export async function removeByHost(session: Session, name: string) {
  const { players } = await getAsHost(session);
  const player = players.find((one: { name: string }) => one.name === name);
  expect(player, `${name} is in the session`).toBeDefined();
  const { error } = await callDatabase("remove_pickup_player", {
    p_host_token: session.hostToken,
    p_player_id: player.id,
  });
  expect(error).toBeNull();
}

/** Closes a session to new players, or opens it again. */
export async function setOpen(session: Session, isOpen: boolean) {
  const { error } = await callDatabase("set_pickup_open", {
    p_host_token: session.hostToken,
    p_is_open: isOpen,
  });
  expect(error).toBeNull();
}

/** Runs SQL as the owner of the local database, for what visitors can't do. */
export async function runAsOwner(sql: string): Promise<string> {
  const { stdout } = await promisify(execFile)("docker", [
    "exec",
    databaseContainer,
    "psql",
    "--username=postgres",
    "--tuples-only",
    "--no-align",
    "--command",
    sql,
  ]);
  return stdout.trim();
}

// Makes a session look older than it is.
export async function ageSession(session: Session, hours: number) {
  expect(session.joinCode).toMatch(/^[A-Za-z0-9_-]+$/);
  const result = await runAsOwner(
    `update public.pickup_sessions
     set created_at = created_at - interval '${hours} hours',
         closes_at = closes_at - interval '${hours} hours'
     where join_code = '${session.joinCode}'`,
  );
  expect(result).toBe("UPDATE 1");
}

/** Saves entries until the session's players have reached the limit for this minute. */
export async function reachEntryLimit(session: Session) {
  await Promise.all(Array.from({ length: 60 }, () => saveEntry(session, "busy", "Busy")));
  expect((await saveEntry(session, "busy", "Busy")).error).toBe("too_many_changes");
}

/**
 * Moves every time that is stored about a session back, whatever the columns are
 * called, so that nobody has to wait.
 */
export async function passMinutes(session: Session, minutes: number) {
  expect(session.joinCode).toMatch(/^[A-Za-z0-9_-]+$/);
  await runAsOwner(`do $$
    declare
      session bigint := (select id from public.pickup_sessions where join_code = '${session.joinCode}');
      place record;
    begin
      for place in
        select t.relname, a.attname, case when t.relname = 'pickup_sessions' then 'id' else 'session_id' end as key
        from pg_class t join pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
        where t.relnamespace = 'public'::regnamespace and t.relkind = 'r'
          and a.atttypid in ('timestamptz'::regtype, 'timestamp'::regtype)
          and (t.relname = 'pickup_sessions' or exists (
            select from pg_attribute k where k.attrelid = t.oid and k.attname = 'session_id'
          ))
      loop
        execute format('update public.%I set %I = %2$I - interval ''${minutes} minutes'' where %I = %L',
          place.relname, place.attname, place.key, session);
      end loop;
    end $$`);
}

export const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
export const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, exact: true });
export const field = (page: Page, label: string) =>
  page.getByLabel(label, { exact: true });

export async function fillForm(page: Page, player: Player) {
  await field(page, "Your name").fill(player.name);
  await field(page, "First choice").selectOption({ label: player.first });
  if (player.second) {
    await field(page, "Second choice").selectOption({ label: player.second });
  }
  await field(page, "I'm willing to be a sub").setChecked(player.sub ?? false);
}

const HOST_FORM_BUTTONS = {
  add: /^(Add player|Adding…)$/,
  change: /^(Save changes|Saving…)$/,
};

/** The host page's form for adding someone, or those for changing players. */
export const hostForm = (page: Page, kind: keyof typeof HOST_FORM_BUTTONS) =>
  page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: HOST_FORM_BUTTONS[kind] }) });

/** Everyone in the host page's own list, which is the last one on the page. */
export const hostList = (page: Page) =>
  main(page).getByRole("list").last().getByRole("listitem");

/** Fills in one of the host's forms. They have labels of their own. */
export async function fillHostForm(form: Locator, player: Player) {
  const field = (label: string) => form.getByLabel(label, { exact: true });
  await field("Name").fill(player.name);
  await field("First choice").selectOption({ label: player.first });
  if (player.second) {
    await field("Second choice").selectOption({ label: player.second });
  }
  await field("Willing to be a sub").setChecked(player.sub ?? false);
}

/** Opens the form for adding someone and fills it in, ready to send. */
export async function startAdding(page: Page, player: Player): Promise<Locator> {
  await button(page, "Add a player").click();
  const form = hostForm(page, "add");
  await fillHostForm(form, player);
  await field(page, "They're 18 or older").check();
  return form;
}

/** Opens the form for changing the player at this number in the list. */
export async function startChanging(page: Page, number: number) {
  await hostList(page)
    .nth(number - 1)
    .getByRole("button", { name: "Change", exact: true })
    .click();
}

export async function join(page: Page, session: Session, player: Player) {
  await page.goto(joinPath(session));
  await fillForm(page, player);
  await field(page, "I'm 18 or older").check();
  await button(page, "Join").click();
  await expect(heading(page, "You're in")).toBeVisible();
}

// Only the screen in view: Next.js can keep the last one in the page, hidden.
export const main = (page: Page) => page.locator("main:visible");
export const visibleText = (page: Page) => main(page).innerText();

type Way = "unlocking" | "Back" | "both";

/**
 * Waits until the scripts of any page have run. React adds its own properties to an element
 * then, and there is nothing to see for it. Before that, nothing notices "Back", and most
 * buttons do nothing. Someone who follows a link and presses something is slower than that, but
 * a test isn't. First check that the new page is there, because the old one works already.
 */
export const pageWorks = (page: Page) =>
  expect
    .poll(() =>
      main(page).evaluate((element) =>
        Object.keys(element).some((key) => key.startsWith("__reactProps$")),
      ),
    )
    .toBe(true);

/** Sends the events a browser sends when someone comes back to a page. */
export async function comeBack(page: Page, way: Way = "unlocking") {
  if (way !== "unlocking") await pageWorks(page);
  await page.evaluate((way) => {
    if (way !== "unlocking") {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    }
    if (way !== "Back") document.dispatchEvent(new Event("visibilitychange"));
  }, way);
}

/** Counts what a page sends to the server, apart from opening pages. */
export function countSent(page: Page) {
  const sent = { count: 0 };
  page.on("request", (request) => {
    if (request.method() === "POST" || "rsc" in request.headers()) sent.count += 1;
  });
  return sent;
}

/** What someone is told about the whole page or form, wherever it is. */
export const told = (page: Page, text: string | RegExp) =>
  page.getByRole("alert").filter({ hasText: text });

/**
 * Waits until the host page's scripts have run. Its links are there before that,
 * and the buttons that copy them don't work yet.
 */
export const hostPageWorks = (page: Page) =>
  expect(button(page, "Copy host link")).toBeEnabled();

/** Long enough for an update that shouldn't happen to show itself. */
export const settle = (page: Page) => page.waitForTimeout(700);

// The page as the server sends it, with the seams between streamed pieces
// removed so that a word can't be split across two of them.
export async function pageSource(context: BrowserContext, path: string) {
  const html = await (await context.request.get(path)).text();
  return html.replace(/"\]\)<\/script><script[^>]*>self\.__next_f\.push\(\[1,"/g, "");
}

/**
 * With one team, nothing may mention others. The dropdown is an exception, and
 * so is the "Make teams" heading that comes with it.
 */
export async function expectNoOtherTeams(page: Page) {
  const text = await main(page).evaluate((root) => {
    const words: string[] = [];
    for (const element of [root, ...root.querySelectorAll("*")]) {
      if (!element.checkVisibility() || element.closest("select, label")) continue;
      words.push(element.getAttribute("aria-label") ?? "", element.getAttribute("title") ?? "");
      for (const node of element.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) words.push(node.textContent!);
      }
    }
    return words.join(" ").replace(/\s+/g, " ").replace("Make teams", "");
  });
  expect(text).not.toMatch(/\bteams\b|\bteam ?\d|\bopponents?\b|\bopposing\b|\bother team/i);
}

const backgrounds = {
  light: "rgb(255, 255, 255)",
  dark: "rgb(15, 23, 42)",
} as const;

// Checks a whole screen in the state it is in now: QUAL-1 and QUAL-2.
export async function expectScreenPasses(
  page: Page,
  colorScheme: keyof typeof backgrounds,
  screen: string,
) {
  // Proves the stylesheet loaded, since unstyled text would pass the scan below.
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    backgrounds[colorScheme],
  );
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect.soft(overflow, `${screen} scrolls sideways by`).toBe(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect.soft(violations, `${screen} accessibility problems`).toEqual([]);
}

/** Checks the state a screen is in now with text at twice the normal size: QUAL-1. */
export async function expectFitsLargeText(page: Page, screen: string) {
  const style = await page.addStyleTag({ content: "html { font-size: 200% }" });
  const { overflow, cutOff } = await page.evaluate(() => {
    const root = document.documentElement;
    const range = document.createRange();
    // What is typed or chosen can scroll inside its box, so only plain words count.
    const words = [...document.querySelectorAll("main :is(h1, h2, h3, p, button, label, li, span)")];
    return {
      overflow: root.scrollWidth - root.clientWidth,
      cutOff: words
        .filter((element) => element.checkVisibility() && !element.closest(".sr-only"))
        .filter((element) => {
          range.selectNodeContents(element);
          return range.getBoundingClientRect().right > root.clientWidth + 1;
        })
        .map((element) => element.textContent),
    };
  });
  expect.soft(overflow, `${screen} scrolls sideways by`).toBe(0);
  expect.soft(cutOff, `${screen} has words past the edge`).toEqual([]);
  await style.evaluate((element) => element.parentNode!.removeChild(element));
}

/** Presses Tab until this has focus, as someone without a mouse would. */
export async function tabTo(page: Page, target: Locator) {
  for (let presses = 0; presses < 40; presses += 1) {
    if (await target.evaluate((node) => node === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Pressing Tab never reached the next control");
}

/** Keyboard users would have to start again from the top if focus went nowhere. */
export async function expectFocusKept(page: Page) {
  await settle(page);
  await expect(page.locator("body")).not.toBeFocused();
}

// An error counts as explained when assistive technology would read it out with
// the field, which also means it is on the page and not only a browser pop-up.
export async function expectFieldError(target: Locator) {
  await expect(target).toHaveAttribute("aria-invalid", "true");
  const explanation = await target.evaluate((element) =>
    ["aria-errormessage", "aria-describedby"]
      .flatMap((name) => element.getAttribute(name)?.split(/\s+/) ?? [])
      .map((id) => document.getElementById(id))
      .filter((node) => node?.checkVisibility())
      .map((node) => node?.textContent?.trim())
      .join(" "),
  );
  expect(explanation).toMatch(/\w/);
}
