// Runs every automated check. Independent checks run side by side.
import { spawn } from "node:child_process";
import { delimiter, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const PATH = dirname(process.execPath) + delimiter + process.env.PATH;

function run(script) {
  return new Promise((resolve) => {
    const child = spawn(`npm run --silent ${script}`, {
      cwd: root,
      env: { ...process.env, PATH },
      shell: true,
    });
    let output = "";
    child.stdout.on("data", (data) => (output += data));
    child.stderr.on("data", (data) => (output += data));
    child.on("close", (code) => resolve({ script, passed: code === 0, output }));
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
if (results.at(-1).passed) results.push(await run("test:e2e"));

for (const { script, passed, output } of results) {
  console.log(`${passed ? "PASS" : "FAIL"} ${script}`);
  if (!passed) console.log(output.trim().slice(-4000));
  if (!passed && script === "db:reset") {
    console.log("If the database isn't running, start Docker and run `npm run db:start`.");
  }
}
if (!results.some(({ script }) => script === "test:e2e")) {
  console.log("SKIPPED test:e2e because the build failed");
}
process.exitCode = results.every(({ passed }) => passed) ? 0 : 1;
