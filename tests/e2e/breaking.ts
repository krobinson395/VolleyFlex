// Ways to break things on purpose, for the pickup browser tests.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, type Route } from "@playwright/test";
import { button } from "./pickup";

type Link = "up" | "down" | "loses saving answers";

/** Runs before each call is passed on, with the name of the database function. */
type Hook = (name: string) => Promise<unknown> | void;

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
): Promise<string> {
  let state: Link = "up";
  let hook: Hook = () => {};
  const link = createServer(async (request, response) => {
    if (state === "down") return void request.socket.destroy();
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    await hook(request.url!.split("/").at(-1)!);
    const answer = await fetch(`http://127.0.0.1:54321${request.url}`, {
      method: request.method,
      headers: { "Content-Type": "application/json" },
      body: Buffer.concat(chunks),
    });
    const isSaving = /\/(save_pickup_entry|add_pickup_player)$/.test(request.url!);
    if (state === "loses saving answers" && isSaving) return;
    response.writeHead(answer.status).end(await answer.text());
  });
  await new Promise<void>((resolve) => link.listen(0, "127.0.0.1", resolve));
  const address = `127.0.0.1:${(link.address() as AddressInfo).port}`;

  const port = 3300 + portOffset;
  const server = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--port", String(port)],
    { env: { ...process.env, SUPABASE_URL: `http://${address}` } },
  );
  let log = "";
  server.stdout.on("data", (data) => (log += data));
  server.stderr.on("data", (data) => (log += data));
  try {
    const site = `http://localhost:${port}`;
    await expect(async () => {
      expect((await page.goto(site))?.status()).toBe(200);
    }).toPass();
    await steps(site, (next) => (state = next), address, (next) => (hook = next));
  } finally {
    server.kill();
    link.closeAllConnections();
    link.close();
  }
  return log;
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

// With the keyboard, because Playwright won't click a button that is waiting.
export async function press(page: Page, name: string) {
  await button(page, name).focus();
  await page.keyboard.press("Enter");
}

export const connectionProblem = (page: Page) =>
  page.getByRole("alert").filter({ hasText: "Check your connection" });
