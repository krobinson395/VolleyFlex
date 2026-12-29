// Stops the builder agent from finishing while checks fail. It blocks once per
// attempt to finish, so a builder that is truly stuck can still report back.
// The coordinator's own check run and GitHub's required checks are the real gates.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const input = JSON.parse(readFileSync(0, "utf8"));
if (!input.stop_hook_active) {
  // Check the copy the builder worked in, which may be a separate Git worktree.
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
    cwd: input.cwd,
    encoding: "utf8",
  }).trim();
  const checks = spawnSync(process.execPath, [join(root, "scripts/check.mjs")], {
    encoding: "utf8",
  });
  if (checks.status !== 0) {
    console.error(
      `Checks are failing. Fix them, or report exactly what still fails.\n\n${checks.stdout}${checks.stderr}`,
    );
    process.exitCode = 2;
  }
}
