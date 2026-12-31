# Schedule and answers

How milestone 5 is built: SCH-1 to SCH-4, PREF-1 to PREF-5, the rest of TEAM-6 and LOCK-1 in [SPEC.md](../SPEC.md). It adds to [teams.md](teams.md) and [running-a-team.md](running-a-team.md), whose rules still apply.

| Part | What it adds | Requirements |
|---|---|---|
| 1. Schedule | The captain adds, changes, moves and cancels games, and the team sees them | SCH-1, SCH-2, SCH-4, TEAM-6, LOCK-1, and SCH-3 without answers |
| 2. Answers | Players say whether they're coming and what they'd like to play, until answers close | PREF-1 to PREF-5, and the rest of SCH-3 |

Each part is its own pull request. Lineups come in milestone 6, together with starting a new season (TEAM-8) and marking a game "not played" (SCH-5). Emails come in milestone 7.

## Decided by the owner

On 2026-12-30:

- **Each part goes live when it's merged.** After part 1 the team sees the schedule, and after part 2 players can answer. Until milestone 6, the captain sees everyone's choices and decides the positions.
- **The whole team sees three lists,** "Coming", "Not coming" and "No answer yet", so that teammates can remind each other. The spec only says that every member sees who is attending.
- **A captain enters one game at a time.** After each one, "Add another game" starts with the date a week later and the same time and location.
- **The form for an answer starts with what the player chose last time on this team.** They still have to press "Save" for each game, so nobody is counted as coming by accident.
- A cancelled game can't be brought back. The captain adds it again, and players answer again.
- A new or moved game has to start in the future, and at most 2 years ahead. A change that keeps the day and time isn't checked for this.
- A team can have at most 50 games that haven't started, counting cancelled ones. As with the limit on teams, it keeps a mistake or a script from filling the free database.
- A team can have at most 500 games in total, with past and cancelled ones. Otherwise a script could keep adding games that start right away, which no longer count towards the 50.
- The schedule and the roster are separate tabs on the team's page, so that each can be looked at without the other. Everything for managing the team is on a page of its own, behind "Manage team" at the bottom of the roster, for captains and players.
- A location has at most 100 characters, an opponent 40 and notes 500.

## What people see

### The team: `/account/teams/[teamId]`

- **Two tabs, "Schedule" and "Roster",** are under the time zone and the notes about an incomplete or full team. Only one of them shows at a time.
  - The page opens on "Schedule" once the team has games. Before that it opens on "Roster", because a new team first needs its players.
  - A tap switches at once, without loading the page.
  - The address keeps the choice, as `?tab=schedule` or `?tab=roster`, so that reloading and "Refresh" stay on the same tab. Anything else there is ignored. Switching adds nothing to the browser's history, so Back leaves the page.
  - The tabs never move, so they work right away and don't start the pause for double taps.
  - Both are links, side by side also at 360 pixels, and work with Tab and Enter. The chosen one stands out by more than its color.
- **"Roster"** has "Players (7)" with "Refresh", and the names with "Captain" and "You". There are no buttons beside the names. At the bottom, everyone has the button "Manage team", which opens the page below.
- **Coming back with the browser's Back or Forward** can show a page as the browser kept it. Every account page then loads the current state by itself, and keeps what was typed in an open form. If that fails, the page stays as it was, without a message.
- **"Schedule"** lists the games that haven't started, the next one first: "Thu, Jan 14, 7:00 PM", the location, and "vs. Night Owls" if there's an opponent. Each one opens the game. A cancelled game stays in its place, marked "Cancelled".
- From part 2, each game also shows the reader's own answer: "You're coming", "You're not coming", or "You haven't answered". It also shows how many are coming.
- **"Past games"** is closed at first, and lists the games that have started, the latest first.
- All times are in the team's time zone, which the page names. A year is only shown if it isn't the current one: "Thu, Jan 14, 2027, 7:00 PM".
- Without games it says "No games yet." The captain also has the button "Add a game", above the list, so that a long season doesn't push it out of sight.

### Managing the team: `/account/teams/[teamId]/manage`

This page has the heading "Manage team", a link with the team's name that goes back to the roster, and the notes about an incomplete or full team. Everything on it works as in [running-a-team.md](running-a-team.md). Only its place is new.

- **The captain sees,** in this order: "Invite players" with the invite link and "Reset invite link", "Players" with everyone else on the team and "Manage" beside each name, "Change team", and "Delete team" with the sentence about making someone else the captain first.
- **A player sees** "Leave team".
- After handing over, the page shows what a player sees. After changing the team, the new name is there. Leaving or deleting the team goes to `/account`, as before.
- Anyone outside the team sees "This team isn't available", as on the team's page.

### Adding and changing a game

`/account/teams/[teamId]/games/new` has "Date", "Start time", "Location", "Opponent (optional)" and "Notes (optional)". The button is "Add game". From part 2, it says under the time: "Answers close at 8:00 AM that day, or 2 hours before a game that starts earlier than 10:00 AM."

Only the captain gets this form. A player sees "Only the captain can add games.", and anyone else sees what they would see on the team's page.

After saving, the captain is on the page of the new game, which has the button "Add another game". It opens the same form with `?after=` and the ID of that game, and leaves the opponent and the notes empty. If the date a week later has passed too, the date starts empty.

"Change game" shows the same form on the game's page, with "Save" and "Cancel".

| Problem | Message |
|---|---|
| No date, or not a real one | "Choose a date." beside the field |
| No time | "Choose a start time." beside the field |
| The start has passed | "This has already passed. Choose a time in the future." beside the date |
| More than 2 years ahead | "Choose a date within the next 2 years." beside the date |
| No location, or only spaces or punctuation | "Enter a location." beside the field |
| An opponent of only punctuation | "Enter a name with a letter or number, or leave this empty." beside the field |
| A control character, which nobody can type by accident | "This has a character that can't be saved. Type it again." beside the field |
| Something too long | "Use at most 100 characters." beside the field, with 40 or 500 for the others |
| 50 games that haven't started | "This team already has 50 games coming up, counting cancelled ones, and that's the most it can have." |
| 500 games in total | "This team has 500 games, which is the most it can have." |
| The game has started since | "This game has started, so it can't be changed anymore." |
| The game was cancelled since | "This game was cancelled, so it can't be changed anymore." |
| Someone changed the game since the form was opened | "This game has changed since you opened it, so nothing was saved. Press "Cancel" to see how it is now." |
| The same in "Change team" | "This team has changed since you opened it, so nothing was saved. Press "Cancel" to see how it is now." |
| "Add game" again after a lost answer, but the game was added and changed since | "This game was already added, and has changed since. Nothing was saved. Check the team's games." The last two words open the schedule in a new tab |
| No answer after "Add game" | "We got no answer. The game may have been added. Trying again here is safe. Before you start over, check the team's games." |

After the messages about a game or team that has changed, started or was cancelled, "Cancel" always loads the page again.

### The game: `/account/teams/[teamId]/games/[gameId]`

- **Everyone on the team sees** the date, time, location, opponent and notes. The time zone is only named until the game starts, because the team can have another one later.
- **From part 2,** they also see when answers close, such as "Answers close Thu, Jan 14, 8:00 AM." After that: "Answers are closed." Until milestone 6 it adds "Your captain decides who plays where." A game that is cancelled or has started shows none of this. Part 1 says nothing about answers, because nobody can answer yet.
- **The captain also has** "Change game" and "Cancel game", until the game starts or is cancelled.
- **"Cancel game"** asks: "Cancel this game? It stays on the schedule, marked as cancelled. This can't be undone." Then "Yes, cancel it" or "Keep the game".
- **Moving it to another day** when someone has answered asks first: "Moving this game to another day clears all 6 answers, and everyone has to answer again." Then "Yes, move it" or "Go back". Changing only the time, location, opponent or notes keeps the answers.
- **Anyone else sees** "This game isn't available", whether it exists or not.

### Answering, in part 2

On the game's page, until answers close:

- "Are you coming?" with "I'm coming" and "I can't come".
- With "I'm coming", the form shows "First choice" and "Second choice" in the same words as pickup, with "Fill (any position)". With Fill as the first choice, there is no second.
- On a team with more than 7 players there is also "I'm willing to be a sub", with a note that only games with 8 or more players have subs.
- Under it: "Your teammates see whether you're coming. Only your captain sees your choices."
- After saving, the page shows the answer and the button "Change my answer".

Below that are the lists of names. **The captain also sees** the choices of everyone who is coming, and who is willing to be a sub.

A game that is cancelled, has started or no longer takes answers has no form. It still shows the reader their own answer.

## Rules

- **When answers close (LOCK-1):** at 8:00 AM on the day of the game, or 2 hours before the start if it starts before 10:00 AM. If that has already come when a game is added or moved, it's 2 hours before the start. If that has passed too, answers are closed from the beginning. A game at 1:00 AM therefore closes at 11:00 PM the evening before.
- **The database decides (PREF-4).** It refuses an answer from the closing time on, by its own clock, whatever the page shows. The page then says "Answers for this game are closed." and shows the last saved answer.
- **Moving a game (SCH-3):** another day clears the answers and sets a new closing time, also when answers were already closed. Another time on the same day keeps the answers. It sets a new closing time only if answers haven't closed yet.
- **Changing the team's time zone (TEAM-6):** games that haven't started keep their clock time, so 7:00 PM stays 7:00 PM. The rest is as for a new time on the same day. Once there are games, "Change team" says under the time zone: "Games that haven't started keep their clock time." A game can count as started because of this. Games that have started don't change.
- **Daylight saving:** the database works with the clock time in the team's place. A time that is skipped when the clocks change counts as an hour later, but shows as the captain entered it. A time that happens twice counts as the second one. "2 hours before" are always two real hours.
- **Once a game has started or is cancelled,** the captain can't change it. A cancelled game that hasn't started still keeps its clock time when the time zone changes, like the others. Past games keep showing the time they were played at.
- **An answer belongs to the day it was given for.** If the game has moved to another day since the page was opened, nothing is saved, and the page shows the new day. Otherwise someone could say yes to a day they never saw.
- **No answer means not coming (PREF-1).** Someone who said they can't come has no choices stored for that game.
- **Growing past 7 players:** whoever answered before that counts as not willing to be a sub, until they change their answer.
- **Leaving the team,** being removed or deleting the account also deletes that person's answers. Coming back starts without any.
- **Handing over** the captain role also hands over the view of everyone's choices.
- **Answering for someone else** isn't possible before answers close. After that, the captain can change who is coming, in milestone 6 (LOCK-6).
- **Nobody is told** about new, moved or cancelled games until the emails in milestone 7. Until then the captain tells the team, and can share the address of a game, which only opens for the team.
- **Saving from an old page** never undoes a newer change without a word. The forms for changing a game or a team send along what they started with. If the saved game or team is different by now, nothing is saved, unless it already is what the form asks for, as when someone tries again after a lost answer. After a lost answer, the form also sends along what it tried to save before, and that counts as known too. So someone who then types something else can save it. Adding a game follows the same rule: if the game is already there and someone has changed it since, trying again changes nothing. If the game has started or was cancelled, the form says that instead. A new time zone alone doesn't count as a change to a game, because its clock time stays the same. The website reads it and then saves, so two saves within the same fraction of a second can still undo each other, as in pickup.
- **If an answer from the server gets lost,** trying again is always safe. A game's form has its own ID, so the same game is never added twice.
- Forms, questions and double taps work as in teams.md and running-a-team.md.
- **Pickup** doesn't change, and has no link to games.

## Storage

One migration for each part, with row level security and no grants on the tables.

| Table | Columns |
|---|---|
| `games` | `id`, `team_id`, `day`, `start_time` (as on the clock), `starts_at` and `answers_close_at` (the exact moments), `location`, `opponent`, `notes`, `cancelled_at`, `created_at` |
| `game_answers` | `game_id`, `team_id`, `user_id`, `is_coming`, `first_choice`, `second_choice`, `willing_to_sub`, `answered_at`. One for each player and game |

- Deleting a team deletes its games and answers. Once there are games, the warning says "This permanently deletes Falcons for all 7 players, with its games. It can't be undone."
- An answer can only belong to someone on the game's team, and goes when they leave.
- The database enforces the rules for choices, as in pickup.
- Milestone 6 adds the lineups, seasons and miss points, and keeps what it needs for past games itself.

## Functions

Only signed-in users can run these. Each finds the person from their session. Anyone outside the team gets the same answer as for a game that doesn't exist. There is one exception: someone who knows a game's ID and leads another team can find out from `save_game` whether that game still exists, but nothing about it. Names in JSON are as below.

### Part 1

| Function | What it does |
|---|---|
| `get_games(p_team_id uuid)` | Gives back a list of the team's games by start: `{ id, day, startTime, startsAt, answersCloseAt, location, opponent, isCancelled, hasStarted }`, or null for anyone outside the team |
| `get_game(p_game_id uuid)` | Gives back `{ id, teamId, teamName, timeZone, isCaptain, day, startTime, startsAt, answersCloseAt, areAnswersClosed, location, opponent, notes, isCancelled, hasStarted }`, or null |
| `save_game(p_team_id uuid, p_game_id uuid, p_day date, p_start_time time, p_location text, p_opponent text, p_notes text)` | Adds the game with this ID, or changes it if the team has it. Gives back nothing. Captain only |
| `cancel_game(p_game_id uuid)` | Cancels a game. Captain only. Cancelling it twice changes nothing |
| `save_team(p_team_id, p_name, p_time_zone)` | As before, and also works out the times of the games that haven't started when the time zone changes |
| `answers_close_at(p_day date, p_start_time time, p_time_zone text, p_now timestamptz)` | The rule in LOCK-1, as an exact moment. Nobody can run it from outside |

- `day` is like `2027-01-14` and `startTime` like `19:00`, both as on the clock in the team's place. The moments are in UTC.
- An empty opponent or empty notes become null. Spaces around all three are removed. Notes can have several lines. Apart from that, no control characters are allowed, and a location or opponent needs a letter or number. A start time is from 00:00 to 23:59, and seconds are cut off.
- Refusals, checked in this order: `not_signed_in`, `no_profile`, `team_unavailable` (`save_game`) or `game_unavailable` (`cancel_game`, or an ID that belongs to another team), `game_started`, `game_cancelled`, `invalid_game`, `start_in_past`, `start_too_far`, `schedule_full` (500 in total) and `too_many_games` (50 that haven't started). Whoever isn't the captain gets the "unavailable" one.
- Both limits only apply to adding a game, and also hold when several games are added at the same moment.

### Part 2

| Function | What it does |
|---|---|
| `get_games` | Also gives your own answer and the number of players coming |
| `get_game` | Also gives your answer and the lists of names. The choices of others are included only for the captain |
| `save_game` | Refuses to clear answers with `clears_answers`, unless the captain has confirmed it |
| `save_answer(p_game_id, p_day, …)` | Saves your own answer, for the day you saw. Refuses with `answers_closed`, `day_changed` or `invalid_answer` as well |

## Tests

- **Database:** every function as the captain, a player, someone outside the team, someone without a profile, and a visitor who isn't signed in. No player gets anyone else's choices, sub answer or account ID.
- **Closing times:** each case of LOCK-1, one second before and at the closing time, and the days when the clocks change. Moving a game and changing the time zone, before and after answers close.
- **At the same moment:** an answer while the captain moves or cancels the game, or while the player is removed.
- **Browser:** a captain enters a few games, two players answer, and an outsider sees nothing. Moving, cancelling, lost answers, two tabs and double taps. A phone set to another time zone than the team. Phone width, light and dark.

## Going live

For each part, the new migration is loaded into the hosted database before the pull request is merged, with the owner's approval, and all database tests run there. The site that is live keeps working with the new migration.
