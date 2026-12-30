// The time limit on requests for server actions, in src/instrumentation-client.ts.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Next.js provides it, and it only stops the browser from loading a file.
vi.mock("server-only", () => ({}));

const action = { method: "POST", headers: { "next-action": "id" } };
const signalOf = (call: number) => send.mock.calls[call][1]!.signal!;

/** Never answers, and fails when it is given up, as the browser's own does. */
const send = vi.fn(
  (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const { signal } = init ?? {};
      if (signal?.aborted) reject(signal.reason);
      signal?.addEventListener("abort", () => reject(signal.reason));
    }),
);

let limited: typeof fetch;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  send.mockClear();
  const fakeWindow = { fetch: send as typeof fetch };
  vi.stubGlobal("window", fakeWindow);
  await import("@/instrumentation-client");
  limited = fakeWindow.fetch;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("other requests pass through untouched, and have no limit", async () => {
  const init = { headers: { accept: "text/html" } };
  void limited("/page", init);
  void limited("/page");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(send.mock.calls).toEqual([["/page", init], ["/page", undefined]]);
  expect(send.mock.calls[0][1]).toBe(init);
});

test("a request for an action is given up after 20 seconds", async () => {
  const failed = expect(limited("/", action)).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(19_999);
  expect(signalOf(0).aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await failed;
});

test("a signal that the request already has still works", async () => {
  const own = new AbortController();
  const failed = expect(limited("/", { ...action, signal: own.signal })).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(0);
  own.abort();
  await failed;
});

test("a whole answer comes through, and is too late to give up", async () => {
  send.mockImplementationOnce(async () => new Response("whole", { status: 201 }));
  const own = new AbortController();
  const answer = await limited("/", { ...action, signal: own.signal });
  own.abort();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(signalOf(0).aborted).toBe(false);
  expect(answer.status).toBe(201);
  expect(await answer.text()).toBe("whole");
});

test("only the next request is given the signal of an update", async () => {
  // The same module that the time limit reads, after the reset above.
  const { setUpdateSignal } = await import("@/pickup/update-signal");
  const update = new AbortController();
  setUpdateSignal(update.signal);
  void limited("/page");
  const failed = expect(limited("/", action)).rejects.toThrow();
  void limited("/", action).catch(() => {});
  await vi.advanceTimersByTimeAsync(0);
  update.abort();
  await failed;
  expect(signalOf(2).aborted).toBe(false);
});

test("three calls to a database that never answers fit inside the limit", async () => {
  // Someone who raises one of the two limits has to look at the other.
  const timeout = vi.spyOn(AbortSignal, "timeout");
  vi.stubEnv("SUPABASE_URL", "http://database.test");
  vi.stubGlobal("fetch", async () => Response.json(null));
  const { getSession } = await import("@/pickup/database");
  await getSession("code");
  const [[databaseLimit]] = timeout.mock.calls;
  timeout.mockRestore();
  vi.unstubAllEnvs();

  const start = Date.now();
  let gaveUpAfter = 0;
  void limited("/", action).catch(() => (gaveUpAfter = Date.now() - start));
  await vi.advanceTimersByTimeAsync(60_000);
  // With some time left for the way there and back.
  expect(3 * databaseLimit).toBeLessThanOrEqual(gaveUpAfter - 5_000);
  expect(gaveUpAfter).toBeGreaterThan(0);
});
