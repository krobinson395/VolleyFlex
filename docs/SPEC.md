# VolleyFlex specification

VolleyFlex assigns volleyball players to positions for each game, based on who is attending, what they want to play, and who has missed out recently. It has two modes: **team mode** (a season with accounts and history) and **pickup mode** (quick teams with no accounts).

This file says what the app must do. [MATCHING.md](MATCHING.md) defines the matching rules, and [ROADMAP.md](ROADMAP.md) gives the build order. Tests and reviews refer to the requirement IDs below.

Items marked † are details the owner has not explicitly confirmed. They are listed again under "Details to confirm".

## Terms

| Term | Meaning |
|---|---|
| Position | Outside, Opposite, Setter, Middle or Libero |
| Fill | Willing to play any position |
| Starter | A player in one of the 7 lineup places |
| Sub | A player beyond the first 7. Shares a position and rotates with its starters |
| Lock | The moment preferences close and the lineup is generated |
| Miss points | A player's running score for not getting their first choice |

## Accounts

- **ACC-1** Anyone can sign up with Google or an emailed sign-in link. There are no passwords. (The emailed link comes after the launch.)
- **ACC-2** A new user gives a display name and confirms they are 18 or older.
- **ACC-3** One account can belong to any number of teams at once.
- **ACC-4** A user can delete their account. Past lineups then show "Former player". A captain must first hand over or delete each team they lead.
- **ACC-5** † Email addresses are never shown to other users.

## Teams

- **TEAM-1** Any signed-in user can create a team, and becomes its captain. The captain is also a player. One person can lead at most 10 teams.
- **TEAM-2** A team has exactly one captain. The captain can hand the role to another member, and must do so, or delete the team, before leaving.
- **TEAM-3** A team has 5 to 14 players. It can be created with fewer, but is shown as incomplete until it reaches 5. A 15th player cannot join.
- **TEAM-4** The captain invites players with a link, and can reset that link so the old one stops working.
- **TEAM-5** The captain can remove a member, which also resets the invite link so they cannot rejoin with it. A member can leave.
- **TEAM-6** Each team has a time zone, set by the captain. All game and lock times use it. If it changes, games that have not started keep their clock time, so a 7:00 PM game stays at 7:00 PM. This counts as a time-only change under SCH-3. Games that have started are not affected.
- **TEAM-7** Only team members can see a team's roster, schedule and lineups. The one exception is the captain's name, which signed-in people with the invite link see before joining.
- **TEAM-8** (Not planned for now. The captain can make a new team for a new season.) The captain can start a new season, which resets everyone's miss points and sub appearances. Past games stay visible. A game belongs to the season that is current when it starts.
- **TEAM-9** The captain can delete the team, after a warning that this permanently removes its games and lineups.

## Schedule

- **SCH-1** The captain can add, edit and cancel games. A game has a date, start time and location, and optionally an opponent and notes.
- **SCH-2** Every team member can see the full season schedule. Only the captain can change it.
- **SCH-3** Until a game starts, the captain can move it. Moving it to another day clears its answers and any lineup, unlocks it and sets a new lock time. Changing only the time keeps the answers. If the game was already locked, it stays locked with its lineup; otherwise its lock time is recalculated.
- **SCH-4** Until a game starts, the captain can cancel it. It stays visible, marked as cancelled, and does not affect miss points or sub appearances.
- **SCH-5** Once a game starts, it cannot be moved or cancelled. The captain can mark it "not played" until the first game on a later day locks. Miss points and sub appearances are then recalculated as if it had never happened, but only within that game's season. A later season's totals never change.

The schedule belongs to one team. League-wide features such as standings are out of scope.

## Attendance and preferences

- **PREF-1** For each game, a player marks themselves as attending or not attending. No answer counts as not attending.
- **PREF-2** An attending player chooses either a first and a second choice, or Fill alone. The second choice can be a different position or Fill.
- **PREF-3** On a team with more than 7 players, an attending player can say for each game whether they are willing to be a sub. On smaller teams the option is hidden.
- **PREF-4** A player can change their answers for a game until its lock time. Later changes are refused, even if the lock job has not run yet.
- **PREF-5** Every member can see who is attending. Position choices, miss points and whether someone volunteered to sub are visible only to that player and the captain, before and after lock.

## Lock and lineup

- **LOCK-1** A game locks at the time its team has set: at a full hour on the day of the game or the day before, or 1 to 24 hours before the start. A team starts with 8:00 AM on the day of the game. The captain can set another time for a single game. If the set time is less than 2 hours before the start, the game locks 2 hours before the start, unless the captain chose 1 hour before. If the time has already passed when a game is added or changed, or when the team's time or time zone changes, it locks 2 hours before the start instead. If that has passed too, it locks at once with the answers it has, and the captain can set the lineup by hand.
- **LOCK-2** Locking happens without anyone taking action, within 5 minutes of the lock time.
- **LOCK-3** Locking the same game twice has no extra effect.
- **LOCK-4** At lock, the app generates a lineup using [MATCHING.md](MATCHING.md) and shows it to the whole team.
- **LOCK-5** With fewer than 5 players attending, no lineup is made and the captain is warned.
- **LOCK-6** After lock, players cannot change their answers. Until the game starts, the captain can move players between places, change who is attending, and re-run the matching. A player the captain adds counts as Fill unless the captain enters their choices. Re-running replaces manual changes, after a warning.
- **LOCK-7** A lineup the captain publishes must be valid for the number attending: every starting place filled, and subs within the limits in M-2. The only exception is "no lineup" (LOCK-13).
- **LOCK-8** Each player sees a short reason for their own position. It never mentions other players' choices or points. Example: "Second choice: your first choice was full".
- **LOCK-9** Miss points and sub appearances update once, when the game starts, using the latest published lineup.
- **LOCK-10** The lineup made at lock is published automatically. The captain's later changes, including to attendance and choices, are a draft that only they can see until they press Publish. † Drafts still unpublished when the game starts are discarded.
- **LOCK-11** If a player leaves the team, is removed, or deletes their account between lock and start, their place is shown as open and the captain is emailed. The captain can fill it or re-run the matching.
- **LOCK-12** A lineup can have been matched using points that are out of date by now: because an earlier game that day was added, moved, cancelled or marked "not played", because its published lineup changed, or because a new season has started. If the miss points or sub appearances of anyone in a lineup really differ from those it was matched with, the captain is warned about each such game that has locked but not started, and offered a re-run. No lineup changes by itself.
- **LOCK-13** If fewer than 5 players are attending after lock, the captain can publish "no lineup". This replaces the published lineup, and players are emailed as for any other published change. Nobody's miss points or sub appearances change for that game. If enough players return before the game starts, the captain can re-run the matching.
- **LOCK-14** While answers are open and at least 5 players are coming, the captain can lock a game right away. The lineup is made and published as at the normal time.
- **LOCK-15** The captain can undo this until the time the game would have locked anyway. That removes the lineup and opens answers again. Nobody's answer is lost.
- **LOCK-16** Changing a time never changes a game that has locked.

## Notifications

All emails come after the launch, including those in LOCK-11 and LOCK-13. Until then, warnings to the captain are on the page of the game.

- **NOTE-1** Players who have not answered get an email reminder the day before the lock.
- **NOTE-2** Attending players get an email when the lineup is ready, and one more each time the captain publishes changes.
- **NOTE-3** The captain gets an email if fewer than 7 players are attending at lock.
- **NOTE-4** A user can turn off reminder and lineup emails.
- **NOTE-5** All team members get an email when a game is moved or cancelled.

## Pickup mode

- **PICK-1** Anyone can start a pickup session without an account. They get a private host link and a join link to share.
- **PICK-2** Players join with a name, their position choices, and whether they are willing to be a sub. No account is needed.
- **PICK-3** The host can add, edit and remove any player, including people without a phone handy, and can close the session to new players. When adding someone, the host confirms that they are 18 or older.
- **PICK-4** The host chooses the number of teams, starting from a suggested number, and generates them. They can re-run at any time. One team is a normal choice, for a group that only wants positions assigned. It is shown as a lineup, with no mention of other teams. If re-running can't change the result, the page says so.
- **PICK-5** Teams are balanced by position and size, not by skill. Pickup has no miss points or history.
- **PICK-6** † A session holds up to 42 players, and needs at least 5 to generate teams. It closes 7 days after it is created, and nobody can open it after that. Everything in it is deleted within a day of closing.
- **PICK-7** Anyone with the join link can see the players' names and the finished teams. Position choices and sub volunteering are visible only to that player and the host.
- **PICK-8** A player can edit or remove only their own entry, from the device they joined on. Each device can have one entry per session. If they lose access, the host can make changes for them.
- **PICK-9** To join, a player confirms they are 18 or older.

## Quality

- **QUAL-1** Every screen works on a phone 360 pixels wide.
- **QUAL-2** The app meets WCAG 2.2 AA for contrast, text size and keyboard use.
- **QUAL-3** Access rules are enforced in the database, not only in the interface.
- **QUAL-4** Secrets never go into the repository, which is public.

## Technology

- Next.js with TypeScript, hosted on Vercel
- Supabase for the database, sign-in and scheduled jobs. The lock job runs every minute, so that it can try again within the 5 minutes of LOCK-2. Vercel's free plan runs jobs only once a day
- A separate email provider, because Supabase's built-in email only reaches the project's own team. Email to players will probably need a domain
- The matching engine is plain TypeScript with no dependency on the website or database

## Out of scope for the first release

Standings, skill ratings, chat, payments, players under 18, and native phone apps.

## Details to confirm

The owner approved the main decisions and all 14 answers in [REVIEW.md](REVIEW.md) on 2026-12-29. These smaller details were filled in while writing:

1. Email addresses are hidden from teammates (ACC-5).
2. Unpublished lineup changes are discarded when the game starts (LOCK-10).
3. Pickup sessions hold up to 42 players (PICK-6).
4. The scoring numbers in [MATCHING.md](MATCHING.md): 1 and 3 miss points for a second choice and for neither choice.
