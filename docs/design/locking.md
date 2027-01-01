# When lineups are generated

**Status: approved.** The owner approved the screens, this design and the changes to the spec on 2026-12-31. Part 3a is built. Until part 3b is live, every game locks at the fixed time in [schedule.md](schedule.md).

Part 3 of milestone 6. It adds to [lineups.md](lineups.md) and [schedule.md](schedule.md), whose rules still apply. It needs "Change lineup" (part 2), because that lets the site make and publish a lineup for the captain.

| Part | What it adds |
|---|---|
| 3a. Generate now | The captain generates a game's lineup right away, and can undo that |
| 3b. Times | The team has a default time for generating lineups, and a single game can have its own |

Each is its own pull request. 3a comes first and works with today's fixed time.

## Changes to the spec

Now in [SPEC.md](../SPEC.md):

- **LOCK-1** becomes: "A game locks at the time its team has set: at a full hour on the day of the game or the day before, or 1 to 24 hours before the start. A team starts with 8:00 AM on the day of the game. The captain can set another time for a single game. If the set time is less than 2 hours before the start, the game locks 2 hours before the start, unless the captain chose 1 hour before. If the time has already passed when a game is added or changed, or when the team's time or time zone changes, it locks 2 hours before the start instead. If that has passed too, it locks at once with the answers it has, and the captain can set the lineup by hand."
- **LOCK-14** (new): "While answers are open and at least 5 players are coming, the captain can lock a game right away. The lineup is made and published as at the normal time."
- **LOCK-15** (new): "The captain can undo this until the time the game would have locked anyway. That removes the lineup and opens answers again. Nobody's answer is lost."
- **LOCK-16** (new): "Changing a time never changes a game that has locked."

Everything else about locking stays: who sees what, miss points, and what happens when someone leaves.

## What people see

Players see nothing new. The time on a game's page is the real one for that game, and the lineup can come earlier than that.

### Generate now, in part 3a

**"Generate lineup now"** is on the page of a game, under "The lineup is generated Sat, Jan 16, 8:00 AM. You can answer until then." Only the captain has it, and only while answers are open. It asks:

> Generate the lineup now? Your team sees it right away, and players can't change their answers anymore.
>
> 8 players are coming. 2 haven't answered, and count as not coming.
>
> You can undo this until Sat, Jan 16, 8:00 AM.

- The buttons are "Yes, generate it" and "Go back".
- With 1 player without an answer it says "1 hasn't answered, and counts as not coming." With none, that sentence isn't there.
- **With fewer than 5 players coming** it only says "Only 4 players are coming, and it takes 5." with "Go back". The other wordings are as in "Change lineup".
- Afterwards the page shows the lineup, as if the time had come.

**"Undo lineup"** is beside "Change lineup" after that, until the time in the question. It asks:

> Undo this lineup? Your team won't see it anymore, and changes you made to it are lost.
>
> Everyone's answers stay as they are. Players can change them until Sat, Jan 16, 8:00 AM, when a new lineup is generated.

- The buttons are "Yes, undo it" and "Go back". Afterwards the page is as it was before.
- **If there is no lineup to see,** because the captain published without one or it isn't there yet, the button is there too. The question then starts with "Undo this?" and leaves out the rest of the first paragraph.
- **Once the normal time has come,** the button goes. "Change lineup" stays until the start.

| Problem | Message |
|---|---|
| Too few players are coming by now | "Only 4 players are coming by now, and it takes 5. Nothing was generated." |
| The game has moved to another day since the page was opened | "This game has moved to another day, so nothing was generated. Check the new day first." |
| The lineup has changed since, for example in another tab | "This lineup has changed since you opened it, so nothing was undone. Press "Go back" to see how it is now." |
| It's too late to undo | "It's too late to undo this lineup. You can still change it until the game starts." |
| No answer from the server | "We got no answer. It may have worked. Trying again is safe." |
| The game has started or was cancelled, or someone else is the captain by now | The page shows how things are now |

### Times, in part 3b

**"Change team"** has a new field "Generate lineup": "On the day of the game", "The day before" or "Hours before the start". Beside the first two is "At", with every full hour from 5:00 AM to 11:00 PM. Beside the last is "How long before", with 1, 2, 3, 4, 6, 12 and 24 hours. Under it:

> If a game starts too early for this, its lineup is generated 2 hours before the start. Lineups that are there already don't change.

"Create a team" doesn't ask. A new team starts with 8:00 AM on the day of the game.

**"Add a game" and "Change game"** have the same field, which starts with "As usual for the team". Under it is what that means for this game, and it follows each change:

| Case | Text |
|---|---|
| Normal | "The lineup for this game is generated Fri, Jan 15, 8:00 PM. Players can answer until then." |
| The game starts too early for it, or the time has passed | "That time doesn't work for this game, so its lineup is generated Sat, Jan 16, 5:00 PM. Players can answer until then." |
| Not even 2 hours before the start is left | "There's no time left for answers, so the lineup is generated as soon as you save." |
| The game has locked already | "This game has its lineup already. The time only counts if you undo that or move the game to another day." |
| No date or start time yet, or a start that has passed | Nothing |

With "1 hour", that time counts as long as it hasn't passed, also with less than 2 hours to go. The sentence for a game that has locked is for its saved day, also if it ended without a lineup.

It takes the place of the sentence about 8:00 AM under "Start time".

## Rules

- **Generating by hand is the same as the normal time coming early.** Answers close at that moment, and the lineup is made the same way and published at once. So reasons, miss points and "Change lineup" need nothing new.
- **It works while automatic lineups are switched off,** because the captain asks for it.
- **Undoing and generating again gives the same lineup** if nobody has changed an answer and no numbers have changed (M-8). So nobody can keep trying until they like the result.
- **Undoing removes only what the captain did after answers closed:** the lineup, its changes, and who was added or marked as not coming. Nobody's answer is removed.
- **Two games on one day (M-10):** the captain can generate the later one first. It then uses the numbers known at that moment. If the earlier game's lineup changes them, the captain sees the note about changed miss points, as now. Undoing an earlier game's lineup can do the same.
- **A game has its own time only if the captain sets one.** All others follow the team, also when the default changes later. A game with its own time keeps it when it moves to another day, counted from the new day.
- **Changing a time** moves the closing time of every game it applies to that is still open and hasn't started or been cancelled. Locked games keep their lineup (LOCK-16).
- **After "Generate lineup now", changes to the game still count for undoing.** A new time, start or time zone moves the moment until which it can be undone. If that moment has passed by then, it can't be undone anymore, also after another change that would make it later. Another day clears the answers and the lineup, as before, and answers are open again.
- **Hours before the start are real hours,** also in a night when the clocks change. Full hours are on the clock in the team's time zone.
- **The database decides,** by its own clock. If an answer and "Generate lineup now" arrive together, one comes first, and the lineup always fits the answers that were saved.
- **Old pages** never undo something newer. Generating sends along the day that the page showed, and undoing sends the version of the lineup. The forms for a team and a game also compare the new fields. A new default of the team doesn't count as a change to its games.
- **Double taps and keyboard** work as for the other questions.
- **Emails** about a lineup that was generated early or undone are settled in milestone 7.

## How it works

**Generating** takes two steps, and the site does both in one server action:

1. `close_answers` closes answers. From here on, nobody's answer can change.
2. The site reads the draft, runs the engine and publishes the lineup, as "Work it out" and "Publish" do in part 2.

If someone leaves between the steps, the site tries the second one again, 3 times in all. If fewer than 5 players are left by then, it publishes that there's no lineup, as at the normal time. If there is a lineup already, made by the job or by an earlier try, the site leaves it as it is, and that counts as done. If it still fails, answers are closed without a lineup. That is the same as at the normal time: the job makes it within a minute, or while it's switched off, the captain uses "Change lineup". The captain can also undo. So there is no state that only the developer can repair.

**Undoing** is one step in the database, which locks the team's row first like everything else. If the job or a second tab is saving a lineup at that moment, one of them comes first. A lineup that comes second isn't saved, because answers are open by then.

## Storage

| Table | New columns | Part |
|---|---|---|
| `games` | `would_close_at`: when answers would have closed, if the captain generated the lineup early. Null otherwise | 3a |
| `teams` | `lineup_when` (`day`, `day_before` or `hours_before`), `lineup_time`, `lineup_hours` | 3b |
| `games` | The same three. All null means "as usual for the team" | 3b |

A check makes sure that there is a time for the first two and hours for the last, and never both.

`answers_close_at` stays the exact moment that counts everywhere, so nothing that reads it has to change.

## Functions

Signed-in users can run these, and they only work for the captain.

| Function | Part | What it does |
|---|---|---|
| `close_answers(p_game_id uuid, p_day date)` | 3a | Closes answers now and keeps the old time in `would_close_at`. Does nothing if answers are closed already |
| `reopen_answers(p_game_id uuid, p_version uuid)` | 3a | Removes the lineup and opens answers until `would_close_at`. Does nothing if answers are open. `lock_tries` starts at 0 again |
| `save_team`, `save_game` | 3b | Also take the time. Without it, nothing about the time changes, so the site that is live keeps working while the migration is loaded first. For a game, `team` means "as usual for the team". A time that LOCK-1 doesn't allow is `invalid_lineup_time` for a team and `invalid_game` for a game |

- **Refusals of `close_answers`,** in this order: `game_unavailable`, `game_cancelled`, `game_started`, `day_changed`, `too_few_players`. It does nothing for a game that is closed already, which is checked before `too_few_players`. How many are coming is in the error's detail, as for `clears_answers`.
- **Refusals of `reopen_answers`,** in this order: `game_unavailable`, `game_cancelled`, `game_started`, `too_late`, `lineup_changed`. `too_late` is also for a game that closed at its normal time.
- **`get_game`** gives the captain `undoUntil`, the moment until which the lineup can be undone, or null. From 3b it also gives `lineupTime` (the game's own, or null) and `teamLineupTime`, as `{ when, time, hours }`. `get_team` gives the captain `lineupTime`. Each has all three keys, such as `{ "when": "day", "time": "08:00", "hours": null }`.
- **The rule for the closing time** stays in one function in the database. The text under the field needs it in the browser too, and a test compares the two for many games, also around the nights when the clocks change.
- Both new functions are added to the list in `access_rules.test.sql`.

## Tests

- **Database:** both functions as captain, former captain, player, outsider, someone without a profile and a visitor. Every refusal and its order. One second before, at and after the time until which it can be undone.
- **Times:** every choice with early, normal and late starts, times that have passed, both nights when the clocks change, moving a game, a new time zone, a new default with and without games of their own, and locked games that must not change. Existing teams keep exactly the closing times they have now.
- **At the same moment:** generating against an answer, someone leaving, an account being deleted, moving, cancelling, the job, and a second press. Undoing against the job, publishing and an answer.
- **Failing halfway:** answers are closed but the lineup fails, with the job on and off.
- **Browser,** only a few: generate, players see it, undo, a player changes an answer, generate again. An old page, a lost answer, and the new screens at phone width in light and dark. The rest is in the database and unit tests.

## Going live

For each part, the migration is loaded into the live database before the merge, with the owner's approval, as before. Loading it changes no game: every team starts with the time that is fixed today.
