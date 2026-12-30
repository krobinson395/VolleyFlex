// Shared steps for the pickup browser tests.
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

const databaseUrl = "http://127.0.0.1:54321";
export const databaseContainer = "supabase_db_volleyflex";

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

export async function addPlayers(session: Session, count: number) {
  const results = await Promise.all(
    Array.from({ length: count }, (_, index) =>
      saveEntry(session, `filler-${index}`, `Filler ${index + 1}`),
    ),
  );
  expect(results.filter(({ ok }) => !ok)).toEqual([]);
}

export async function getAsHost(session: Session) {
  const { body } = await callDatabase("get_pickup_session_as_host", {
    p_host_token: session.hostToken,
  });
  return body;
}

// Makes a session look older than it is. Visitors can't do this, so it goes
// straight to the local database.
export async function ageSession(session: Session, hours: number) {
  expect(session.joinCode).toMatch(/^[A-Za-z0-9_-]+$/);
  const { stdout } = await promisify(execFile)("docker", [
    "exec",
    databaseContainer,
    "psql",
    "--username=postgres",
    "--command",
    `update public.pickup_sessions
     set created_at = created_at - interval '${hours} hours',
         closes_at = closes_at - interval '${hours} hours'
     where join_code = '${session.joinCode}'`,
  ]);
  expect(stdout.trim()).toBe("UPDATE 1");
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

// The page as the server sends it, with the seams between streamed pieces
// removed so that a word can't be split across two of them.
export async function pageSource(context: BrowserContext, path: string) {
  const html = await (await context.request.get(path)).text();
  return html.replace(/"\]\)<\/script><script[^>]*>self\.__next_f\.push\(\[1,"/g, "");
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
