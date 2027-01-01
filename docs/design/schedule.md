# Schedule and answers

How milestone 5 is built: SCH-1 to SCH-4, PREF-1 to PREF-5, the rest of TEAM-6 and LOCK-1 in [SPEC.md](../SPEC.md). It adds to [teams.md](teams.md) and [running-a-team.md](running-a-team.md), whose rules still apply.

| Part | What it adds | Requirements |
|---|---|---|
| 1. Schedule | The captain adds, changes, moves and cancels games, and the team sees them | SCH-1, SCH-2, SCH-4, TEAM-6, LOCK-1, and SCH-3 without answers |
| 2. Answers | Players say whether they're coming and what they'd like to play, until answers close | PREF-1 to PREF-5, and the rest of SCH-3 |

Each part is its own pull request. Lineups come in milestone 6, together with starting a new season (TEAM-8) and marking a game "not played" (SCH-5). Emails come after the launch.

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

On 2026-12-31:

- **"Location" suggests places the team has played before,** so that the captain doesn't have to type them again.
- **The page of a game has a button that leads back to the team.** The team's name was already a link, but that wasn't clear enough.

## What people see

### The team: `/account/teams/[teamId]`

- **Two tabs, "Schedule" and "Roster",** are under the time zone and the notes about an incomplete or full team. Only one of them shows at a time.
  - The page opens on "Schedule" once the team has games. Before that it opens on "Roster", because a new team first needs its players.
  - A tap switches at once, without loading the page.
  - The address keeps the choice, as `?tab=schedule` or `?tab=roster`, so that reloading and "Refresh" stay on the same tab. Anything else there is ignored. Switching adds nothing to the browser's history, so Back leaves the page.
  - The tabs never move, so they work right away and don't start the pause for double taps.
  - Both are links, side by side also at 360 pixels, and work with Tab and Enter. The chosen one stands out by more than its color.
- **While the team is incomplete,** the captain has the button "Invite players" under that note. It opens "Manage team", where the invite link is at the top. Players don't have it, and it isn't on "Manage team" itself.
- **"Roster"** has "Players (7)" with "Refresh", and the names with "Captain" and "You". There are no buttons beside the names. At the bottom, everyone has the button "Manage team", which opens the page below.
- **Coming back with the browser's Back or Forward** can show a page as the browser kept it. Every account page then loads the current state by itself, also after a visit to the home page, and keeps what was typed in an open form. If that fails, the page stays as it was, without a message.
- **"Schedule"** lists the games that haven't started, the next one first: "Thu, Jan 14, 7:00 PM", the location, and "vs. Night Owls" if there's an opponent. Each one opens the game. A cancelled game stays in its place, marked "Cancelled".
- From part 2, each game also shows the reader's own answer: "You're coming", "You're not coming", or "You haven't answered". It also shows how many are coming, such as "5 coming" or "0 coming". Cancelled and past games show neither.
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

`/account/teams/[teamId]/games/new` has "Date", "Start time", "Location", "Opponent (optional)" and "Notes (optional)". The button is "Add game". It also has "Generate lineup", with the text about when that is (see [locking.md](locking.md)).

Only the captain gets this form. A player sees "Only the captain can add games.", and anyone else sees what they would see on the team's page.

After saving, the captain is on the page of the new game, which has the button "Add another game". It opens the same form with `?after=` and the ID of that game, and leaves the opponent and the notes empty. If the date a week later has passed too, the date starts empty.

"Change game" shows the same form on the game's page, with "Save" and "Cancel".

**While typing a location,** both forms suggest the locations of this team's games, also past and cancelled ones: "No P" suggests "No Panic Gym". Each place is there once, starting with the one of the latest game. If it was written with different capitals, the spelling of the latest game counts. Anything else can still be typed. The browser shows the suggestions itself (a `datalist`), so they look a little different on each phone. If the list of games can't be loaded, the page says so as usual.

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
- **From part 2, the page has this order,** from a mockup the owner approved: the details, "Back to team", when answers close, the reader's own answer or the form, the lists of names, and at the bottom the captain's "Change game" and "Cancel game". For the captain, "Add another game" is beside "Back to team", so that entering a season doesn't take scrolling past all the names.
- **Under the details, everyone has the button "Back to team",** which opens the team's page on "Schedule", also when the game is cancelled or over.
- **From part 2,** they also see when answers close, as "The lineup is generated Thu, Jan 14, 8:00 AM. You can answer until then." What it says after that is in [lineups.md](lineups.md). A game that is cancelled or has started shows none of this. Part 1 says nothing about answers, because nobody can answer yet.
- **The captain also has** "Change game" and "Cancel game", until the game starts or is cancelled.
- **"Cancel game"** asks: "Cancel this game? It stays on the schedule, marked as cancelled. This can't be undone." Then "Yes, cancel it" or "Keep the game".
- **Moving it to another day** when someone has answered asks first: "Moving this game to another day clears all 6 answers, and everyone has to answer again." Then "Yes, move it" or "Go back". Changing only the time, location, opponent or notes keeps the answers. With one answer it says "clears the 1 answer", and with two "clears both answers". "Go back" leads to the form with everything that was typed.
- **Anyone else sees** "This game isn't available", whether it exists or not.

### Answering, in part 2

On the game's page, until answers close:

- "Are you coming?" with "I'm coming" and "I can't come".
- With "I'm coming", the form shows "First choice" and "Second choice" in the same words as pickup, with "Fill (any position)". With Fill as the first choice, there is no second.
- On a team with more than 7 players there is also "I'm willing to be a sub", with a note that only games with 8 or more players have subs.
- Under it: "Your teammates see whether you're coming. Only your captain sees your choices."
- After saving, the page shows the answer and the button "Change my answer".

The form is there right away for someone who hasn't answered. "Change my answer" opens it, with "Cancel" beside "Save".

- For a new answer, "Are you coming?" starts without a choice. The positions and "I'm willing to be a sub" only show with "I'm coming", and start with what this player chose last time they were coming to a game of this team.
- When changing an answer, the form starts with that answer. After "I can't come", the positions start as for a new one.
- The note about subs says "There are only subs in a game with 8 or more players."
- A saved answer reads "You're coming" with "Setter, then Fill (any position)" and, on a team with more than 7 players, "Willing to be a sub" if they are. Or it reads "You're not coming".

| Problem | Message |
|---|---|
| Neither "I'm coming" nor "I can't come" | "Choose whether you're coming." beside the question |
| No first choice, no second choice, or the same one twice | The same as in pickup, beside the field |
| Answers have closed since | "It's too late to answer for this game." The page shows the last saved answer, without a form, and the message stays |
| The game has moved to another day since | "This game has moved to another day, so nothing was saved. Check the new day, then answer again." The page shows the new day, and the form keeps what was chosen. Saving again is for the new day. See "If the page itself changes to another day" under "Rules" |
| The game was cancelled since, or the player isn't on the team anymore | No message of its own. The page shows how things are now |

Below that are the lists of names, in the order of the roster, with "You" beside the reader's own: "Coming (5)", "Not coming (2)" and "No answer yet (1)". The last one is called "No answer" once answers are closed or the game is cancelled. "Coming" is always there, and is "Coming (0)" with "Nobody yet." without anyone. The other two only show if someone is in them. **The captain also sees** the choices of everyone who is coming, under each name, and "Willing to be a sub" on a team with more than 7 players.

A game that is cancelled, has started or no longer takes answers has no form. It still shows the reader their own answer, or "You didn't answer".

## Rules

- **When answers close (LOCK-1):** at the time that the team or the game has set (see [locking.md](locking.md)). A team starts with 8:00 AM on the day of the game, or 2 hours before the start if it starts before 10:00 AM. The rest of this is for that time. If that has already come when a game is added or moved, it's 2 hours before the start. If that has passed too, answers are closed from the beginning. A game at 1:00 AM therefore closes at 11:00 PM the evening before.
- **The database decides (PREF-4).** It refuses an answer from the closing time on, by its own clock, whatever the page shows. If the answer had to wait for another change to the team, the time after waiting counts. The page then says "It's too late to answer for this game." and shows the last saved answer.
- **Moving a game (SCH-3):** another day clears the answers and sets a new closing time, also when answers were already closed. Another time on the same day keeps the answers. It sets a new closing time only if answers haven't closed yet.
- **Changing the team's time zone (TEAM-6):** games that haven't started keep their clock time, so 7:00 PM stays 7:00 PM. The rest is as for a new time on the same day. Once there are games, "Change team" says under the time zone: "Games that haven't started keep their clock time." A game can count as started because of this. Games that have started don't change.
- **Daylight saving:** the database works with the clock time in the team's place. A time that is skipped when the clocks change counts as an hour later, but shows as the captain entered it. A time that happens twice counts as the second one. "2 hours before" are always two real hours.
- **Once a game has started or is cancelled,** the captain can't change it. A cancelled game that hasn't started still keeps its clock time when the time zone changes, like the others. Past games keep showing the time they were played at.
- **An answer belongs to the day it was given for.** The form always sends the day that the page shows. If the game has moved to another day by then, nothing is saved, and the page shows the new day. Otherwise someone could say yes to a day they never saw.
- **If the page itself changes to another day,** for example after pressing Back or after the captain moved the game there, a form that nobody has touched just goes on with the new day. If something was already chosen, or "Change my answer" was open, the form keeps it and shows the message "This game has moved to another day, …" right away. "Save" then works for the new day at once. This holds each time the day changes.
- **No answer means not coming (PREF-1).** Someone who said they can't come has no choices stored for that game.
- **Growing past 7 players:** whoever answered before that counts as not willing to be a sub, until they change their answer. An answer that is saved while the team has 7 players or fewer never says otherwise, even if the form still showed the question. Someone who said yes on a bigger team still counts as willing if the team shrinks and grows again.
- **After a lost answer,** "Cancel" loads the page again, so that it shows what was really saved.
- **Two devices:** a player's last saved answer counts. Only they can change it, so there is no check for newer changes as in the captain's forms.
- **Leaving the team,** being removed or deleting the account also deletes that person's answers. Coming back starts without any.
- **Handing over** the captain role also hands over the view of everyone's choices.
- **Answering for someone else** isn't possible before answers close. After that, the captain can change who is coming, in milestone 6 (LOCK-6).
- **Nobody is told** about new, moved or cancelled games until there are emails, after the launch. Until then the captain tells the team, and can share the address of a game, which only opens for the team.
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

- Deleting a team deletes its games and answers. Once there are games, the warning says "This permanently deletes Falcons for all 7 players, with its games and lineups. It can't be undone."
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
| `answers_close_at(p_day date, p_start_time time, p_time_zone text, p_now timestamptz, …)` | The rule in LOCK-1, as an exact moment. Nobody can run it from outside. It also takes the lineup time, as do `save_game` and `save_team` (see [locking.md](locking.md)) |

- `day` is like `2027-01-14` and `startTime` like `19:00`, both as on the clock in the team's place. The moments are in UTC.
- An empty opponent or empty notes become null. Spaces around all three are removed. Notes can have several lines. Apart from that, no control characters are allowed, and a location or opponent needs a letter or number. A start time is from 00:00 to 23:59, and seconds are cut off.
- Refusals, checked in this order: `not_signed_in`, `no_profile`, `team_unavailable` (`save_game`) or `game_unavailable` (`cancel_game`, or an ID that belongs to another team), `game_started`, `game_cancelled`, `invalid_game`, `start_in_past`, `start_too_far`, `schedule_full` (500 in total) and `too_many_games` (50 that haven't started). Whoever isn't the captain gets the "unavailable" one.
- Both limits only apply to adding a game, and also hold when several games are added at the same moment.

### Part 2

| Function | What it does |
|---|---|
| `get_games` | Each game also has `isComing` (your own answer: true, false or null) and `comingCount` |
| `get_my_teams` | Each team also has `timeZone` and `nextGame`: `{ id, day, startTime, location, opponent, isComing }` for its first game that hasn't started and isn't cancelled, or null. `isComing` is your own answer, as in `get_games` |
| `get_game` | Also gives `playerCount`, `myAnswer`, `lastChoices`, `coming`, `notComing` and `noAnswer`, as below |
| `save_game(…, p_clears_answers boolean default false)` | Refuses to move a game that has answers to another day with `clears_answers`, unless the last argument is true. This comes after all other refusals. Without that argument it works as in part 1, for the site that is live while the migration is loaded |
| `save_answer(p_game_id uuid, p_day date, p_is_coming boolean, p_first_choice text, p_second_choice text, p_willing_to_sub boolean)` | Saves your own answer, for the day you saw. Gives back nothing |

- `myAnswer` is `{ isComing, firstChoice, secondChoice, willingToSub }`, or null without an answer.
- `lastChoices` is `{ firstChoice, secondChoice, willingToSub }` from your latest answer to a game of this team that says you're coming, or null.
- `coming`, `notComing` and `noAnswer` are lists of `{ name, isYou }` in the order of the roster. For the captain, everyone in `coming` also has `firstChoice`, `secondChoice` and `willingToSub`. For a player those are left out, also for themselves. No list has anything that tells which account is meant.
- Choices are `setter`, `outside`, `middle`, `opposite`, `libero` or `fill`, as in pickup. Someone who isn't coming has null, null and false, whatever was sent.
- `p_willing_to_sub` is ignored and stored as false on a team with 7 players or fewer. On a bigger team it can't be null. `get_game` gives back what is stored, and the pages leave it out on a small team.
- Refusals of `save_answer`, checked in this order: `not_signed_in`, `no_profile`, `game_unavailable`, `game_cancelled`, `answers_closed`, `day_changed` and `invalid_answer`. A game that has started has closed answers.
- An answer and a change to the game, the team or its players take turns, by locking the team's row first. Deleting an account still never waits for that row.

## Tests

- **Database:** every function as the captain, a player, someone outside the team, someone without a profile, and a visitor who isn't signed in. No player gets anyone else's choices, sub answer or account ID.
- **Closing times:** each case of LOCK-1, one second before and at the closing time, and the days when the clocks change. Moving a game and changing the time zone, before and after answers close.
- **At the same moment:** an answer while the captain moves or cancels the game, or while the player is removed.
- **Browser:** a captain enters a few games, two players answer, and an outsider sees nothing. Moving, cancelling, lost answers, two tabs and double taps. A phone set to another time zone than the team. Phone width, light and dark.

## Going live

For each part, the new migration is loaded into the hosted database before the pull request is merged, with the owner's approval, and all database tests run there. The site that is live keeps working with the new migration.
