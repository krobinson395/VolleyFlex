// Ways to break things on purpose, for the pickup browser tests.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type APIResponse, type Locator, type Page, type Route } from "@playwright/test";
import { button, settle } from "./pickup";
import { databaseUrl, pickupSettings } from "./sites";

type Link =
  | "up"
  | "down"
  | "sign-in is down"
  | "never answers"
  | "loses saving answers"
  | "refuses new sessions";

/** Runs before each call is passed on, with the name of the database function. */
type Hook = (name: string, path: string) => Promise<unknown> | void;

/** Runs a copy of the site with other settings, until the steps are done. Gives back its log. */
export async function withSite(
  port: number,
  settings: Record<string, string>,
  steps: (site: string) => Promise<void>,
): Promise<string> {
  const server = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--port", String(port)],
    { env: { ...process.env, ...settings } },
  );
  let log = "";
  server.stdout.on("data", (data) => (log += data));
  server.stderr.on("data", (data) => (log += data));
  try {
    const site = `http://localhost:${port}`;
    await expect(async () => {
      expect((await fetch(site)).status).toBe(200);
    }).toPass();
    await steps(site);
  } finally {
    server.kill();
  }
  return log;
}

/**
 * Runs a copy of the site whose link to the database can be broken, and gives
 * back its log. Behind the link is the real database, so an answer can be lost
 * after the work is done, or something else can happen just before it.
 */
export async function withBreakableDatabase(
  page: Page,
  portOffset: number,
  steps: (
    site: string,
    setLink: (state: Link) => void,
    address: string,
    beforeCalls: (hook: Hook) => void,
  ) => Promise<void>,
  settings: Record<string, string> = pickupSettings,
): Promise<string> {
  let state: Link = "up";
  let hook: Hook = () => {};
  const link = createServer(async (request, response) => {
    if (state === "down") return void request.socket.destroy();
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    // A name or token like "answers-500" gets that answer, without the real database.
    const status = /"answers-(\d{3})"/.exec(Buffer.concat(chunks).toString())?.[1];
    if (status) return void response.writeHead(Number(status)).end('{"message":"Made up"}');
    const name = request.url!.split("/").at(-1)!;
    await hook(name, request.url!);
    if (state === "never answers") return;
    if (state === "sign-in is down" && request.url!.startsWith("/auth/")) {
      return void request.socket.destroy();
    }
    if (state === "refuses new sessions" && name === "create_pickup_session") {
      // The real limit is for the whole database, so reaching it would stop every
      // other test. pickup_limits.test.sql shows that the database answers this.
      const refusal = { code: "P0001", details: null, hint: null, message: "too_many_sessions" };
      return void response.writeHead(400).end(JSON.stringify(refusal));
    }
    const { apikey, authorization } = request.headers as Record<string, string | undefined>;
    const answer = await fetch(databaseUrl + request.url, {
      method: request.method,
      headers: {
        "Content-Type": "application/json",
        ...(apikey && { apikey }),
        ...(authorization && { authorization }),
      },
      body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
    });
    const isSaving = /\/(save_pickup_entry|add_pickup_player)$/.test(request.url!);
    if (state === "loses saving answers" && isSaving) return;
    response.writeHead(answer.status).end(await answer.text());
  });
  await new Promise<void>((resolve) => link.listen(0, "127.0.0.1", resolve));
  const address = `127.0.0.1:${(link.address() as AddressInfo).port}`;

  try {
    return await withSite(
      3300 + portOffset,
      { ...settings, SUPABASE_URL: `http://${address}` },
      async (site) => {
        await page.goto(site);
        await steps(site, (next) => (state = next), address, (next) => (hook = next));
      },
    );
  } finally {
    link.closeAllConnections();
    link.close();
  }
}

/** Holds back the replies to a page's forms. Each call lets one go. */
export async function holdReplies(page: Page, path: string) {
  const held: Route[] = [];
  await page.route("**" + path, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    held.push(route);
  });
  return async (reply: "arrives" | "is lost") => {
    await expect.poll(() => held.length).toBeGreaterThan(0);
    const route = held.shift()!;
    await (reply === "arrives" ? route.fallback() : route.abort("connectionreset"));
  };
}

/** Has the server do what the next form or button asks, and then loses the answer. */
export async function loseNextAnswer(page: Page) {
  let isLost = false;
  await page.route("**", async (route) => {
    if (isLost || !isAction(route)) return route.fallback();
    isLost = true;
    await route.fetch({ maxRedirects: 0 });
    await route.abort("connectionreset");
  });
}

/** Loses the next form or button that a page sends, before the server gets it. */
export async function loseNextForm(page: Page) {
  let isLost = false;
  await page.route("**", async (route) => {
    if (isLost || !isAction(route)) return route.fallback();
    isLost = true;
    await route.abort("connectionreset");
  });
}

// With the keyboard, because Playwright won't click a button that is waiting.
export async function press(page: Page, name: string) {
  await button(page, name).focus();
  await page.keyboard.press("Enter");
}

export const connectionProblem = (page: Page) =>
  page.getByRole("alert").filter({ hasText: "Check your connection" });

const isAction = (route: Route) => "next-action" in route.request().headers();

/**
 * Holds back the answers to some of the forms and updates a page sends, counted
 * from now. The server gets them and does the work. An answer that is never let
 * go is a request that hangs, which ends when the test closes the page.
 */
export async function holdAnswers(page: Page, ...numbers: number[]) {
  const answers = new Map<number, { route: Route; response: APIResponse }>();
  let count = 0;
  await page.route("**", async (route) => {
    if (!isAction(route)) return route.fallback();
    count += 1;
    const number = count;
    if (!numbers.includes(number)) return route.fallback();
    answers.set(number, { route, response: await route.fetch({ maxRedirects: 0 }) });
  });
  return numbers.map((number) => ({
    /** Waits until the server has done the work. */
    isDone: () => expect.poll(() => answers.has(number)).toBe(true),
    /** Lets the answer go. It does nothing if the page has given up on it. */
    arrives: () => {
      const { route, response } = answers.get(number)!;
      return route.fulfill({ response });
    },
  }));
}

/**
 * Lets the answer to the first form a page sends start to arrive, and then stop.
 * The connection stays open, as it does when a phone loses its signal.
 */
export async function withCutAnswer(
  page: Page,
  stops: "after its headers" | "just before its end",
  steps: (isCut: () => Promise<void>) => Promise<void>,
) {
  // The headers are a name, its value, the next name and so on, because an answer can set
  // several cookies.
  let answer: { status: number; headers: string[]; body: Buffer } | undefined;
  let isCut = false;
  // Playwright can only give whole answers, so this one comes from a server.
  const server = createServer((_request, response) => {
    const { status, headers, body } = answer!;
    response.writeHead(status, headers);
    response.flushHeaders();
    if (stops === "just before its end") response.write(body.subarray(0, -20));
    isCut = true;
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await page.route("**", async (route) => {
    if (!isAction(route) || answer) return route.fallback();
    const response = await route.fetch({ maxRedirects: 0 });
    // The ones left out are about how the whole answer was sent.
    const headers = response
      .headersArray()
      .filter(({ name }) => !/^(content-(length|encoding)|transfer-encoding|connection)$/i.test(name))
      .flatMap(({ name, value }) => [name, value]);
    answer = { status: response.status(), headers, body: await response.body() };
    await route.continue({ url: `http://127.0.0.1:${port}/` });
  });
  try {
    await steps(() => expect.poll(() => isCut).toBe(true));
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

/** Presses every 400 ms. Each press is too soon, because it starts the half second again. */
export async function keepPressing(page: Page, press: () => Promise<unknown>) {
  for (let count = 0; count < 2; count += 1) {
    await page.clock.runFor(400);
    await press();
  }
  await settle(page);
}

/** Stops a page's clock, so that only `page.clock.runFor` moves it. */
export async function openWithClock(page: Page, path: string, ready: Locator) {
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.goto(path);
  await expect(ready).toBeVisible();
  // Later than any page takes to open, because a clock can't go back.
  await page.clock.pauseAt(start + 60_000);
}
