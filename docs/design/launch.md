# Final check and launch

**Status: approved on 2027-01-01. Checks 1 to 5 are done, apart from the dashboards, and found nothing serious.** What is left is under "What the owner does". The owner decided to launch without emails. Emails (NOTE-1 to NOTE-5, and those in LOCK-11 and LOCK-13) and the emailed sign-in link in ACC-1 wait, and have no date. Until then, people sign in with Google, warnings to the captain are on the page of the game, and the captain tells the team about news.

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

## What the checks found

- **Two games and a pickup session from start to finish:** everything worked. A separate calculation confirmed the lineups and the miss points. Signing in at Google was simulated, and everything ran in Edge, not on real phones.
- **About 115 screens and states:** no sideways scrolling and no contrast problems, and everything works with only a keyboard.
- **Daily jobs:** the live database counts how often the deletion ran, and the number fits four runs a day plus the one from GitHub. That sessions really go is checked on January 7.
- **Security:** nothing serious. All 1,864 database tests pass on the live database, and its sign-in settings match [accounts.md](accounts.md). No secrets in the history of the repository or in the live pages.

Fixed:

- After tapping "VolleyFlex" on an account page, Back could show that page as it was before, also to someone else on the same computer. It is loaded again now, and the browser can't restore the "18 or older" tick on it.
- The warning before deleting a team now says that its lineups go too (TEAM-9).

Small, and left as they are unless the owner wants them changed:

- With text at 200% on a phone 360 pixels wide, the chosen text in a few dropdowns is cut off, such as "As usual for the tea" (QUAL-2).
- A captain who hands over the team while "Change lineup" is open on another device, and then publishes there, isn't told that nothing was saved.
- The page for a wrong address has no link home.

## What the owner does

1. **Sign out after an hour:** sign in on the live site, wait over an hour, sign out and reload. You should stay signed out. Do the same with deleting a test account, not the one that leads the team.
2. **Vercel:** untick "Preview" for the two older values, and turn off the shareable link that was made for the phone test.
3. **The real game** in check 6.

## After launch

- **January 7:** the first two pickup sessions on the live site close on January 6. Check that they are deleted within a day, because that is the first real proof that the daily deletion works.
- **Now and then:** look at the daily jobs and the size of the database, which was 21 MB on 2027-01-01.

## No copies of the data

The free plan has no backups, so a mistake or a fault could lose all teams and lineups. The owner knows this, and decided on 2027-01-01 to launch without making copies.
