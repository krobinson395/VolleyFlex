# Final check and launch

**Status: waiting for the owner's approval.** On 2027-01-01 the owner decided to launch without emails. Emails (NOTE-1 to NOTE-5, and those in LOCK-11 and LOCK-13) and the emailed sign-in link in ACC-1 wait, and have no date. Until then, people sign in with Google, warnings to the captain are on the page of the game, and the captain tells the team about news.

The site has fewer than 100 users, so this is one round of checking, not a new test suite. Every part was reviewed when it was built. This looks at what only shows when everything runs together.

## What gets checked

| # | Check | Who | Done when |
|---|---|---|---|
| 1 | **Two games from start to finish**, on a local copy with made-up players: a new team, 8 players joining by link, answers, a lineup that the timer generates, a change by the captain, and a second game where the miss points count. Also someone leaving after the lineup is out, and a pickup session with one team | Tester | Every step works at phone width, and the second lineup uses the points from the first |
| 2 | **Every screen** at 360 pixels and at desktop width, light and dark: contrast, text size, and use with only a keyboard (QUAL-1, QUAL-2) | Tester | Nothing is cut off, unreadable or unreachable |
| 3 | **Security of the whole site:** who can reach what, from the addresses of the site down to the database, and what happens between the parts, such as an account deleted while a lineup is out (QUAL-3) | Reviewer | No serious finding is open |
| 4 | **Secrets:** the whole history of the repository, and what the live pages send to the browser (QUAL-4) | Coordinator | Nothing is found |
| 5 | **The live site:** settings compared with the list in [accounts.md](accounts.md), all database tests, and the daily jobs | Coordinator, and the owner for the dashboards | All match |
| 6 | **A real game with real players** on their own phones | Owner | At least 5 people answer, and the lineup appears on time |

Checks 1 and 2 run one after the other, and 3 to 5 beside them. Findings that are serious and likely get fixed in one pull request. Small ones are listed for the owner, who decides.

Not checked: screen readers, and many people at once.

## What the owner does

1. **Sign out after an hour:** sign in on the live site, wait over an hour, sign out and reload. You should stay signed out. Do the same with deleting a test account, not the one that leads the team.
2. **Vercel:** untick "Preview" for the two older values, and turn off the shareable link that was made for the phone test.
3. **The real game** in check 6.

## After launch

- **January 7:** the first two pickup sessions on the live site close on January 6. Check that they are deleted within a day, because that is the first real proof that the daily deletion works.
- **Now and then:** look at the daily jobs and the size of the database, which was 21 MB on 2027-01-01.

## To decide

**Keeping a copy of the data.** The free plan has no backups, so a mistake or a fault could lose all teams and lineups. Suggestion: a copy made by hand about once a month, with one command, kept on the owner's computer and never in the repository. It holds names and email addresses, so old copies are deleted when a new one is made. The alternatives are no copies, or Supabase's paid plan.
