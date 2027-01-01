# Roadmap

Each milestone ends with something the owner can try. Work on a milestone starts when the owner approves the one before it.

| # | Milestone | Requirements | Done when |
|---|---|---|---|
| 1 | Foundation | QUAL-4 | A placeholder page is live at a public URL, and a pull request with a failing test cannot be merged |
| 2 | Matching engine | M-1 to M-9 | Every item under "Required checks" in MATCHING.md passes |
| 3 | Pickup mode | PICK, M-11 to M-14, QUAL-3 | A group can join by link on their phones and get teams |
| 4 | Accounts and teams | ACC, TEAM except TEAM-8, QUAL-3 | Two people can sign up and share a team, and an outsider cannot see it |
| 5 | Schedule and preferences | SCH except SCH-5, PREF, LOCK-1 | A captain can enter a season and players can answer for each game |
| 6 | Lock and lineups | LOCK, M-10 | A game locks on time without anyone acting, and miss points carry into the next game |
| 7 | Final check and launch | QUAL | The accessibility and security reviews are clear, and a real team has played a game with it |
| Later | Emails | NOTE, the emailed link in ACC-1 | Emails reach real players |

Pickup mode went live on December 30, 2026 (UTC) at https://volley-flex.vercel.app. Accounts and teams followed on December 31, 2026 (UTC), and milestone 5 later that day: first the schedule, then players' answers. Milestone 6 comes in three parts (see [design/lineups.md](design/lineups.md)). Part 1, the lineup at lock, and part 2, changing a lineup, are live. Automatic lineups were switched on on January 1, 2027 (UTC). Part 3, generating a lineup early, undoing that, and choosing when lineups are generated, is live since the same day. The owner put that before seasons (TEAM-8), which aren't planned for now, and before "not played" (SCH-5).

Milestones 2 and 4 don't depend on each other, so either can come first after the foundation.

QUAL-1 and QUAL-2 apply to every milestone with a screen, and QUAL-3 to every milestone that stores data. Milestone 7 is the final full check (see [design/launch.md](design/launch.md)).

Some requirements are finished in a later milestone than the one that starts them:

- Milestone 5 calculates lock times and refuses late answers. Milestone 6 adds the lineup made at lock.
- Milestone 6 also completes the parts of ACC-4, SCH-3, SCH-4 and TEAM-6 that involve past lineups or locked games.
- Emails come after the launch, by the owner's choice on January 1, 2027. They include the captain's email in LOCK-11, those in LOCK-13 and the emailed sign-in link in ACC-1.

## Foundation steps

Needs the owner:

- [x] Sign in to GitHub on this computer, and choose the name shown on commits
- [x] Approve installing Node.js
- [x] Create a Vercel account
- [x] Create a Supabase account, needed when pickup mode goes live

Then:

- [x] Connect this folder to the GitHub repository and push the documents
- [x] Create the Next.js project with type checking, linting, unit tests and browser tests
- [x] Run all checks on every pull request with GitHub Actions
- [x] Protect the main branch: checks must pass, and changes need a pull request
- [x] Add a Claude Code hook that runs the checks before the builder can finish
- [x] Set up a local Supabase database in Docker for testing
- [x] Put the placeholder page live
- [x] Add the project's commands to CLAUDE.md

## Needed along the way

- [x] **Before milestone 3:** write a short privacy policy, because pickup collects names. The approved text is in `src/app/privacy/page.tsx`, and shows at `/privacy` once pickup is on
- [ ] **Now that pickup is live:** make sure sessions are deleted on time even in a quiet week. Four daily Vercel jobs start the deletion, and a daily GitHub job backs them up. The GitHub job is on, and worked when it was run by hand. The Vercel jobs run too, judging by how often the database has done it by January 1, 2027. Still to check: that the first sessions are gone on January 7, and that the daily jobs keep the free Supabase project from pausing. GitHub's email about a failed job hasn't been tested, by the owner's choice. The GitHub job can't tell when the Vercel jobs stop, so look at both now and then, and at the size of the database
- [x] **Before milestone 3 goes live:** create the hosted database in East US (North Virginia), which can't be changed later and is where Vercel runs the site by default. Automatic access to new tables is off, and all database tests passed on it. After each new migration, run them there again with `npx supabase test db --remote`. Never load `supabase/seed.sql` there, because it lifts the limit on new sessions
- [x] **Before milestone 3 goes live:** put the finished privacy policy on the site, linked from the join form, and limit new sessions and entry changes in the database
- [x] **Before milestone 3 goes live:** add the Vercel firewall rule that limits requests from one internet address (see "Limits" in [design/pickup.md](design/pickup.md)). A test on the live site was stopped after about 300 requests
- [x] **Before milestone 3 goes live:** try joining, unlocking, Back and a weak signal on a real iPhone and Android phone. The owner did, and reported that every step worked
- [x] **Before milestone 4:** choose an email provider and get a domain, or start with Google sign-in only. The owner chose Google. The privacy policy stays as it is, and there are no terms of use, by the owner's choice
- [x] **Before milestone 4 goes live:** load its migrations into the hosted database, run all database tests there, and check the settings in [design/accounts.md](design/accounts.md)
- [x] **Before friends are invited to teams:** try the real Google button, an invite from a chat app, running a team, deleting an account and pickup on real phones. The owner did, and reported that every step worked
- [ ] **Now that accounts are live:** sign out with a session that is over an hour old and reload, and do the same with deleting an account (see "Settings for going live" in [design/accounts.md](design/accounts.md))
- [ ] **Before emails:** choose an email provider and get a domain, for the emailed sign-in link and the other emails
- [x] **Before milestone 6:** decide whether to pay for Supabase, since free projects pause after a week of inactivity and a paused project can't lock games. The owner stays on the free plan (see [design/lineups.md](design/lineups.md))
- [ ] **Before launch:** check Vercel's terms if the app will ever charge money
