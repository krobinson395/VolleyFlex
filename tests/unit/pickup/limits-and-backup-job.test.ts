/**
 * The job on GitHub that also deletes closed sessions (PICK-6), and the only place
 * that raises the limit on new sessions (PICK-1). See "Deleting closed sessions" and
 * "Limits" in docs/design/pickup.md.
 */
import { execFile, execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ADDRESS = "https://volley-flex.vercel.app/api/delete-closed-sessions";

/** The workflow without its comments. No YAML reader is installed. */
const readWorkflow = () =>
  readFileSync(".github/workflows/delete-closed-sessions.yml", "utf8")
    .replaceAll("\r", "")
    .replace(/^\s*#.*\n/gm, "")
    .replace(/\s+#\s.*$/gm, "");

/** What the job runs: its only `run`, on one line or as a block. */
function readScript(workflow: string): string {
  const runs = [...workflow.matchAll(/^([ -]*)run: *(.*)\n((?:\1 .*\n|\s*\n)*)/gm)];
  expect(runs, "steps that run something").toHaveLength(1);
  const [, , first, rest] = runs[0];
  return /^[|>]/.test(first) ? rest.replaceAll(/^ +/gm, "") : first;
}

/** Git for Windows brings its own bash. The one Windows finds can be another. */
const bash =
  process.platform === "win32"
    ? resolve(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "../../../bin/bash.exe")
    : "bash";

/**
 * Runs the job against a server that gives these answers in turn, and then repeats
 * the last one. Waiting between tries is cut short.
 */
async function runJob(...answers: number[]) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const answer = answers[Math.min(requests.length, answers.length - 1)];
    requests.push(`${request.method} ${request.url}`);
    response.writeHead(answer, { Location: "/elsewhere" }).end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const workflow = readWorkflow().replaceAll(new URL(ADDRESS).origin, site);
    const variables = [...workflow.matchAll(/^ +([A-Z][A-Z_]*): *["']?([^"'\n]*)["']?$/gm)];
    const script = [
      "sleep() { :; }",
      'curl() { command curl "$@" --retry-delay 1; }',
      readScript(workflow),
    ].join("\n");
    const passed = await new Promise<boolean>((done) => {
      const env = { ...process.env, ...Object.fromEntries(variables.map(([, name, value]) => [name, value])) };
      // How GitHub runs a step.
      const child = execFile(bash, ["-e", "-s"], { env }, (error) => done(!error));
      child.stdin!.end(script);
    });
    return { passed, requests };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

describe("PICK-6: the job on GitHub that deletes closed sessions", () => {
  it("runs once a day, not at the start of an hour, or by hand", () => {
    const workflow = readWorkflow();
    const times = [...workflow.matchAll(/^ *- cron: *["']?([^"'\n]*?)["']? *$/gm)];
    expect(times).toHaveLength(1);
    const [, minute, hour] = times[0][1].match(/^(\d{1,2}) (\d{1,2}) \* \* \*$/) ?? [];
    expect(Number(minute)).toBeGreaterThan(0);
    expect(Number(minute)).toBeLessThan(60);
    expect(Number(hour)).toBeLessThan(24);
    expect(workflow).toMatch(/^ +workflow_dispatch:/m);
    expect(workflow).not.toMatch(/^ +(push|pull_request\w*):/m);
  });

  it("waits until pickup is live, and has no permissions, secrets or code", () => {
    const workflow = readWorkflow();
    expect(workflow).toMatch(/^ +if: .*\bvars\.PICKUP_IS_LIVE == 'true'/m);
    expect(workflow.match(/^ *permissions:.*$/gm)).toEqual(["permissions: {}"]);
    expect(workflow).not.toMatch(/\bsecrets\b|github\.token|GITHUB_TOKEN|\buses:/);
  });

  it("calls the address that deletes them", () => {
    expect(readWorkflow()).toContain(new URL(ADDRESS).origin);
  });

  it("asks once when that works", async () => {
    expect(await runJob(204)).toEqual({
      passed: true,
      requests: ["GET /api/delete-closed-sessions"],
    });
  }, 20_000);

  it("tries again, and works if a later answer is 204", async () => {
    const { passed, requests } = await runJob(500, 204);
    expect(passed).toBe(true);
    expect(requests).toEqual(new Array(2).fill("GET /api/delete-closed-sessions"));
  }, 20_000);

  it("waits at least 30 seconds between tries, and has time for all of them", () => {
    const workflow = readWorkflow();
    // A number that isn't there is NaN, which fails every comparison.
    const read = (name: string) => Number(workflow.match(new RegExp(`${name}:? +(\\d+)\\b`))?.[1]);
    const [retries, wait, longestTry] = ["--retry", "--retry-delay", "--max-time"].map(read);
    expect(retries).toBeGreaterThanOrEqual(2);
    expect(wait, "seconds between tries").toBeGreaterThanOrEqual(30);
    // curl starts counting --max-time again for each try.
    expect((retries + 1) * longestTry + retries * wait, "seconds at worst").toBeLessThan(
      read("timeout-minutes") * 60,
    );
  });

  it.each([200, 302, 404, 429, 500])("fails when the answer stays %i", async (answer) => {
    const { passed, requests } = await runJob(answer);
    expect(passed).toBe(false);
    // Trying again can only help when something is wrong for a moment.
    if (answer === 500) expect(requests.length).toBeGreaterThan(1);
    expect(new Set(requests)).toEqual(new Set(["GET /api/delete-closed-sessions"]));
  }, 20_000);
});

describe("PICK-1: the limit on new sessions", () => {
  it("is only raised in seed.sql, which is never used for the hosted database", () => {
    const files = ["supabase", "scripts", "src", ".github"].flatMap((folder) =>
      readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map(({ parentPath, name }) => join(parentPath, name).replaceAll("\\", "/")),
    );
    // The migrations set the real limit, which pickup_limits.test.sql checks.
    const raising = [...files, "package.json", "vercel.json"].filter(
      (file) =>
        !/^supabase\/(tests|migrations)\//.test(file) &&
        /\bpickup_settings\b/.test(readFileSync(file, "utf8").replace(/--.*$/gm, "")),
    );
    expect(raising).toEqual(["supabase/seed.sql"]);
    expect(readFileSync("supabase/seed.sql", "utf8")).toContain("max_new_sessions_per_hour");
  });
});
