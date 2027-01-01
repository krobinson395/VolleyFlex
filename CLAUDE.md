# VolleyFlex

A website that assigns volleyball players to positions for each game.

- `docs/SPEC.md`: what the app must do, with requirement IDs
- `docs/MATCHING.md`: the matching rules and worked examples
- `docs/ROADMAP.md`: build order and what is done

If the code and the spec disagree, the spec is right. If the spec is unclear or seems wrong, ask the owner; don't guess, and don't change it without their approval.

## Workflow

The main session is the coordinator. It plans the work, briefs the agents, and reports to the owner. For each feature:

1. **Brief.** Pick one small feature and list its requirement IDs and what done looks like. Create a branch for it.
2. **Test first.** The `tester` agent writes failing tests from the spec.
3. **Build.** The `builder` agent makes them pass. It runs only the tests for what it's changing, and a hook runs the quick check when it finishes.
4. **Review.** Save the full diff to `.review/diff.patch` and give the `reviewer` agent that path and the requirement IDs. Don't pass on the builder's explanation.
5. **Try it.** For anything with a screen, the `tester` uses the feature in a browser. This can run beside the review.
6. **Fix.** The builder fixes confirmed findings, then the review repeats for the fixes. After 3 rounds, stop and ask the owner.
7. **Open a pull request** and summarize it for the owner. GitHub runs every check on it, so don't run `npm run check` here as well. Before that, run only the tests for what changed, types, lint and the build. Failures on GitHub go back to the builder.
8. **Merge** once GitHub's checks pass. **Only the owner approves merging.**

Run one builder at a time. Two check runs at once collide, because they share a port and a build folder. Run a security review as well for anything involving sign-in, access rules or personal data.

Small fixes such as typos can skip the agents, but not the checks or the owner's approval.

## Rules

- The repository is public. Never commit secrets, real player data or `.env` files.
- Never weaken, skip or delete a test to make it pass. If a test contradicts the spec, tell the coordinator.
- Keep the matching engine free of website and database code.
- Enforce access rules in the database, and test them with a user who should be refused.
- Store times in UTC, and show and calculate them in the team's time zone. Test around daylight saving changes.
- Ask the owner before adding a paid service, or a dependency that handles sign-in or personal data.

## Commands

| Command | What it does |
|---|---|
| `npm ci` | Install the exact package versions |
| `npm run dev` | Run the site locally at http://localhost:3000 |
| `npm run check` | Run every check below. GitHub does this on every pull request, so it's rarely needed here. Rebuilds the local database first, wiping its data |
| `npm run check:quick` | The same, but with only the browser tests tagged `@quick`, at phone width. For frequent use |
| `npm run typecheck` | Check types |
| `npm run lint` | Check code style and common mistakes |
| `npm run test` | Run unit tests: `tests/unit/**/*.test.ts` |
| `npm run db:start` | Start the local test database. Needs Docker, and must be running for `npm run check` |
| `npm run db:reset` | Rebuild the local database from `supabase/migrations`, wiping its data |
| `npm run db:stop` | Stop the local database, keeping its data |
| `npm run test:db` | Run database tests in `supabase/tests` |
| `npm run build` | Build the production site |
| `npm run test:e2e` | Run browser tests in `tests/e2e` against the last build. Needs the local database running |

Browser tests run at phone width, and the few tagged `@wide` also at desktop width. On Windows they use the installed Edge. GitHub runs the same checks on every pull request.

The local database starts only the services listed as enabled in `supabase/config.jsonc`, and holds made-up data only. It has a well-known default password, and on Windows other devices on the same network may be able to reach it, so run `npm run db:stop` when you finish. Change the database only through a new file in `supabase/migrations`. Every table needs row level security, and its own tests in `supabase/tests` that include a user who should be refused. Nothing is reachable until a migration grants it, and every grant must also be added to the list in `access_rules.test.sql`.

Next.js changes quickly, so read its bundled guides before using a feature:

@AGENTS.md
