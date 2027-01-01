// Runs every automated check. Independent checks run side by side. With --quick,
// it runs only the browser tests tagged @quick: one main story for each area, at phone width.
import { spawn } from "node:child_process";
import { delimiter, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const browserTests = process.argv.includes("--quick") ? "test:e2e:quick" : "test:e2e";
const PATH = dirname(process.execPath) + delimiter + process.env.PATH;

function run(script) {
  const start = Date.now();
  return new Promise((resolve) => {
    const child = spawn(`npm run --silent ${script}`, {
      cwd: root,
      env: { ...process.env, PATH },
      shell: true,
    });
    let output = "";
    child.stdout.on("data", (data) => (output += data));
    child.stderr.on("data", (data) => (output += data));
    child.on("close", (code) => {
      const seconds = Math.round((Date.now() - start) / 1000);
      resolve({ script, passed: code === 0, output, seconds });
    });
  });
}

// Rebuilds the local database first, so new and edited migrations are tested.
async function runDatabaseTests() {
  const reset = await run("db:reset");
  return reset.passed ? run("test:db") : reset;
}

const results = await Promise.all([
  ...["typecheck", "lint", "test"].map(run),
  runDatabaseTests(),
]);
// The build and the type check both write to .next, so the build waits.
results.push(await run("build"));
if (results.at(-1).passed) results.push(await run(browserTests));

for (const { script, passed, output, seconds } of results) {
  console.log(`${passed ? "PASS" : "FAIL"} ${script} (${seconds} s)`);
  if (!passed) console.log(output.trim().slice(-4000));
  if (!passed && script === "db:reset") {
    console.log("If the database isn't running, start Docker and run `npm run db:start`.");
  }
}
if (!results.some(({ script }) => script === browserTests)) {
  console.log(`SKIPPED ${browserTests} because the build failed`);
}
process.exitCode = results.every(({ passed }) => passed) ? 0 : 1;
