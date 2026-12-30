# Roadmap

Each milestone ends with something the owner can try. Work on a milestone starts when the owner approves the one before it.

| # | Milestone | Requirements | Done when |
|---|---|---|---|
| 1 | Foundation | QUAL-4 | A placeholder page is live at a public URL, and a pull request with a failing test cannot be merged |
| 2 | Matching engine | M-1 to M-9 | Every item under "Required checks" in MATCHING.md passes |
| 3 | Pickup mode | PICK, M-11 to M-14, QUAL-3 | A group can join by link on their phones and get teams |
| 4 | Accounts and teams | ACC, TEAM except TEAM-8, QUAL-3 | Two people can sign up and share a team, and an outsider cannot see it |
| 5 | Schedule and preferences | SCH except SCH-5, PREF, LOCK-1 | A captain can enter a season and players can answer for each game |
| 6 | Lock and lineups | LOCK, M-10, TEAM-8, SCH-5 | A game locks on time without anyone acting, and miss points carry into the next game |
| 7 | Notifications and launch | NOTE, QUAL | Emails reach real players, and the accessibility and security reviews are clear |

Milestones 2 and 4 don't depend on each other, so either can come first after the foundation.

QUAL-1 and QUAL-2 apply to every milestone with a screen, and QUAL-3 to every milestone that stores data. Milestone 7 is the final full check.

Some requirements are finished in a later milestone than the one that starts them:

- Milestone 5 calculates lock times and refuses late answers. Milestone 6 adds the lineup made at lock.
- Milestone 6 also completes the parts of ACC-4, SCH-3, SCH-4 and TEAM-6 that involve past lineups or locked games.
- Milestone 7 adds all emails apart from sign-in links, including the captain's email in LOCK-11.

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
- [ ] **Before milestone 3 goes live:** make sure pickup sessions are deleted on time even in a quiet week. Four daily Vercel jobs start the deletion, and a daily GitHub job backs them up. Once the hosted database exists, check that they run and that they keep a free Supabase project from pausing. Set the repository variable `PICKUP_IS_LIVE` to `true` to start the GitHub job, and make it fail once on purpose to check that the owner gets an email. It can't tell when the Vercel jobs stop, so look at both now and then, and at the size of the database
- [x] **Before milestone 3 goes live:** create the hosted database in East US (North Virginia), which can't be changed later and is where Vercel runs the site by default. Automatic access to new tables is off, and all database tests passed on it. After each new migration, run them there again with `npx supabase test db --remote`. Never load `supabase/seed.sql` there, because it lifts the limit on new sessions
- [x] **Before milestone 3 goes live:** put the finished privacy policy on the site, linked from the join form, and limit new sessions and entry changes in the database
- [ ] **Before milestone 3 goes live:** add the Vercel firewall rule that limits requests from one internet address (see "Limits" in [design/pickup.md](design/pickup.md))
- [ ] **Before milestone 3 goes live:** try joining, unlocking, Back and a weak signal on a real iPhone and Android phone
- [ ] **Before milestone 4:** choose an email provider and get a domain, or start with Google sign-in only. Extend the privacy policy to cover accounts, and write terms of use
- [ ] **Before milestone 6:** decide whether to pay for Supabase, since free projects pause after a week of inactivity and a paused project can't lock games
- [ ] **Before launch:** check Vercel's terms if the app will ever charge money
