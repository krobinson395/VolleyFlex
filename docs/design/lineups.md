# Lineups

How milestone 6 is built: LOCK-1 to LOCK-13, M-10, TEAM-8 and SCH-5 in [SPEC.md](../SPEC.md) and [MATCHING.md](../MATCHING.md), and the parts of ACC-4, SCH-3, SCH-4 and TEAM-6 that involve lineups. It adds to [schedule.md](schedule.md), whose rules still apply.

| Part | What it adds | Requirements |
|---|---|---|
| 1. Lineup at lock | When answers close, the lineup is made and the team sees it. Miss points and sub counts carry over to the next game | LOCK-1 to LOCK-5, LOCK-8, LOCK-9, M-10, and the open places in LOCK-11 |
| 2. Captain's changes | The captain changes who plays where, works the lineup out again, and publishes | LOCK-6, LOCK-7, LOCK-10 to LOCK-13 |
| 3. Locking when the captain wants | A button that locks a game right away, and changing when games lock. See [locking.md](locking.md) | LOCK-1, LOCK-14 to LOCK-16 |
| Later | Marking a game as not played. Starting a new season isn't planned for now | SCH-5, TEAM-8 |

Each part is its own pull request. Emails come after the launch. Until then, every warning to the captain is on the page of the game.

## Decided by the owner

On 2026-12-31:

- **Seasons aren't a priority.** A captain can make a new team for a new season. Locking a game with a button and changing when games lock come first. The time has a default for the whole team, which the captain can override for a single game. Both build on part 2, which lets the site make and publish a lineup for the captain.
- **We stay on Supabase's free plan.** Its scheduled jobs can check for due games every minute. A free project is paused after a week without enough activity, and Supabase says that a few requests a day are normally enough to prevent it. The site's daily jobs make such requests, though we've only seen the one on GitHub run, not yet those on Vercel. Supabase also sends an email about a week before pausing. While paused, nothing works, including pickup, until the owner presses "Resume project". The paid plan costs $25 a month, or about $35 if the owner's other project is in the same organization. It never pauses, and adds daily backups. We can switch at any time without changing the site.
- **Automatic lineups go live after part 2, not part 1.** Otherwise a lineup would appear that the captain can't correct when someone falls ill. Part 1 can still be merged, with the job switched off.
- **The pages talk about the lineup, not about answers closing,** because that was too vague. For example: "The lineup is generated Thu, Jan 14, 8:00 AM. You can answer until then." Only these documents and the code still say that answers close.
- **Changes the captain hasn't published exist only on their open page.** Closing or reloading the page drops them. Keeping them in the database would need a second copy of every lineup, for changes that take a minute or two.
- **"Not played" can't be undone,** like cancelling a game. It asks first.
- **The lock job runs every minute,** not every 5 minutes as the spec said before. If one try fails, there is still time for others within the 5 minutes of LOCK-2. An alarm for each game would also work, but one that is missed never comes back, a failed one needs a repeated check anyway, and each change to a game would have to change its alarm.
- **The captain is only warned about a later game when points or sub counts have really changed** (LOCK-12), not after every change to an earlier game. This also covers a new season that starts while a game is locked.

## What people see

### The game, once answers are closed

The page keeps its order. The lineup takes the place of "Coming", and "You're playing Outside" takes the place of the reader's answer.

- **Until the lineup is there,** the page says "The lineup is being generated. It will be here in a few minutes." with the link "Refresh". While the job is switched off, it says "Your captain makes the lineup for this game."
- **The reader's own place** comes first: "You're playing Outside", "You're a sub at Outside" or "You're not playing", with the reason under it. For "You're not playing" that is "You said you can't come." or "You didn't answer before the lineup was generated."
- **These sentences** go once there is a lineup, or no lineup.
- **"Lineup"** looks as in pickup: the positions with the names, then "Subs". Everyone on the team sees it.
- **"Not coming (3)"** lists everyone else on the team, because no answer counts as not coming.
- **The captain also sees** each player's choices under the name, as before, and under them "Got first choice", "Got second choice" or "Got neither choice". For Fill alone there is nothing to add. A second choice that counted as the first (M-5) says "Got second choice, which counted as first".
- **With fewer than 5 players** it says "No lineup. Only 4 players are coming, and it takes 5.", with their names under "Coming (4)". After the start there is no "Not coming" here either. With 1 it says "Only 1 player is coming", and without anyone "No lineup. Nobody is coming, and it takes 5.", without the list. Once the game has started it says "were", "was" and "Nobody was coming". The reader then sees their own answer as before, not a place.
- **An open place** shows "Open" in the lineup. The captain also reads: "Someone in this lineup has left the team. Fill the open place, or work the lineup out again." In part 1 only the first sentence is there, because the captain can't change anything yet. Once the game has started, the sentence goes, because nothing can be done about it anymore.
- **A cancelled game** shows no lineup. A past game keeps its lineup, without "Not coming".
- A past game from before there were lineups looks as it does now.

On the team's schedule and the dashboard, "You're coming" becomes "You're playing Outside", "You're a sub at Outside", "You're not playing" or "No lineup". The schedule still says how many are coming. As before, cancelled and past games show neither.

### The reason for a place

Only the player and the captain see it. It never mentions anyone else's choices or points (LOCK-8).

| What happened | Reason |
|---|---|
| First choice | "This is your first choice." |
| Second choice | "Second choice: your first choice was full." |
| Second choice was Fill | "Your first choice was full, and you chose Fill as your second." |
| Neither choice | "Both of your choices were full. You have a better chance next time." |
| Fill alone | "You chose Fill, so you can play anywhere." |
| The first choice isn't in the lineup that day (M-5), and they got the second | "There's no Libero with 6 players, so your second choice counted as your first." |
| The second choice isn't in it, and they didn't get the first | "Your first choice was full. There's no Libero with 6 players, so your second choice counted as Fill." |
| The first choice isn't in it, and they didn't get the second either | "There's no Libero with 6 players, and your second choice was full." |
| Neither choice is in it, or only Fill is left | "There's no Libero with 6 players, so you counted as Fill." With 5 players and both missing: "There's no Opposite or Libero with 5 players, so you counted as Fill." |
| The captain chose the place, and it isn't the first choice, also if the second choice counted as the first | "Your captain chose this place for you." |
| The captain added the player without choices | "Your captain added you to this game." This goes before the one above |

"With 6 players" counts every place in the lineup, also open ones. A sub also reads "There are more than 7 players, so some share a position.", and after that "You offered to be a sub." if they did.

### Miss points

The "Roster" tab shows the reader's own numbers beside their name, such as "3 miss points, sub 2 times", "1 miss point, sub 1 time" or "0 miss points, never a sub". The captain sees them for everyone. Under the list it says: "Miss points go up when you don't get your first choice, and make it more likely next time. Once you get it, they go back to 0." They count the games that have started this season. While the job is switched off, a team without any lineup sees neither the numbers nor the text.

**If the captain changed who is coming,** the reason says so. Someone who had said they're coming reads "Your captain marked you as not coming." under "You're not playing". Without a lineup, this or "Your captain added you to this game." takes the place of their own answer until the game starts.

### Changing the lineup, in part 2

The captain has the button "Change lineup" from the moment answers close until the game starts. It is under the lineup, or under "Coming" without one. It opens a form, which takes the place of the lineup and the lists of names while it's open.

- **The players are in two groups,** "Coming (8)" and "Not coming (1)", which also has everyone who didn't answer.
- **Under "Coming", each player has a list of places:** the positions there are with that many players, with 8 or more also "Outside (sub)", "Middle (sub)", "Opposite (sub)" and "Libero (sub)", then "No place yet", and at the end "Not coming", which moves them to the other group. Their choices are under the name. Players are in the order they joined. With fewer than 5, the list is the one for 5.
- **Under "Not coming", each player has the button "Add".** It moves them to the end of "Coming" with "No place yet". Only players on the team are there. Someone else has to join with the invite link first. A player who had answered that they're coming gets their own choices back, without the box below.
- **With 7 players or fewer there are no subs,** so whoever was a sub goes to "No place yet", and the captain gives them another place or works it out again. The same happens with Libero below 7 and Opposite below 6, also when the form opens after someone has left.
- **Above it is what's needed,** and it follows each change: "7 players are coming: 1 Setter, 2 Outside, 2 Middle, 1 Opposite and 1 Libero." With 9 it ends with "1 Libero and 2 subs." What doesn't fit is said there too, each on its own line: first "Middle needs 1 more player." or "Outside has 1 player too many." in the order of the positions, then "Outside has 1 sub too many.", and then "Rowan has no place yet.", "Rowan and Blake have no place yet." or "Rowan, Blake and Sam have no place yet." With fewer than 5 players it only says "Only 4 players are coming, and it takes 5.", "Only 1 player is coming, and it takes 5." or "Nobody is coming, and it takes 5."
- **A player who is added** also gets a box right under their own field, with the heading "Blake's choices", the note "You added Blake. Choose what they'd like to play, or leave Fill.", and "First choice" and "Second choice". The first starts with Fill, which has no second. Both work as in an answer. The box is also there when the form opens, for someone the captain added before. Setting them to "Not coming" and adding them again keeps what was chosen. The choices of players who answered themselves can't be changed, so nobody else has such a box.
- **"Work it out again"** runs the matching with everyone who is coming, and fills in the form. If the captain has changed places by hand, it asks first: "This replaces the places you chose." Then "Yes, replace them" or "Go back". It asks whenever someone who is coming has a place that the captain chose, also in an earlier change. If no place is different, it says "The lineup stays the same, because nothing has changed.", or "The lineup stays the same, also with the new miss points." if those are different. While there is no lineup to start from, the button is "Work it out". With fewer than 5 players it isn't there.
- **"Publish"** shows the lineup to the team, and the form closes. It can always be pressed, but only publishes once every place fits. With fewer than 5 players, the button is "Publish without a lineup".
- **While "Work it out again" or "Publish" waits for an answer,** nothing in the form can be changed, so nothing gets lost. Everything looks disabled until the answer is there.
- **"Cancel"** drops the changes. Above the buttons it says "Your team sees nothing until you publish."

| Problem | Message |
|---|---|
| Something doesn't fit | "This lineup isn't complete yet." with what is missing |
| The lineup has changed since the form was opened, for example because someone left | "This lineup has changed since you opened it, so nothing was published. Press "Cancel" to see how it is now." |
| The game has started, or was cancelled | The same as for "Change game" |
| No answer after "Publish" | "We got no answer. The lineup may have been published. Trying again is safe." |
| No answer after "Work it out again" | The same as for other forms. What is in the form stays |
| Second choice missing, or the same as the first | The same as in an answer, in the box |
| Signed out, or someone else has signed in | The same as for other forms |

**If an earlier game changes the numbers,** the captain sees this on each later game that has a lineup and hasn't started: "Miss points have changed since this lineup was made. You can work it out again." Nothing changes by itself. The note goes once a lineup with the new numbers is published, or the game starts.

**If the lineup is late,** for example because the site was down, "Change lineup" is there anyway. So the captain can always make one, and the job then leaves the game alone.

### Seasons and games that weren't played, for later

- **"Start a new season"** is on "Manage team", above "Delete team". It asks: "Start a new season? Everyone's miss points and sub counts go back to 0. Past games stay on the schedule. This can't be undone." Then "Yes, start it" or "Cancel".
- **"Not played"** is at the bottom of a game that has started, for the captain. It asks: "Mark this game as not played? It won't count for anyone's miss points or sub counts. This can't be undone." Then "Yes, mark it" or "Go back". The button goes once answers close for the first game on a later day.
- The game then shows "Not played" on its page and under "Past games", and keeps its lineup.

## Rules

- **When a game locks (LOCK-1):** when its answers close, by the times in schedule.md. A game "has locked" when it has a lineup, or a stored "no lineup".
- **Only once (LOCK-3):** the job skips a game that has one. It never touches a game that is cancelled or has started. So if everything is down until the start, there is no lineup, and nobody's points change.
- **Two games on a day (M-10):** due games are matched in the order they start. Each uses the points expected after all earlier games that season, whether those have started or not.
- **Points are never stored as a running total.** The database adds them up from the published lineups each time. A game counts once it has started, unless it was cancelled, not played or had no lineup. That is why nothing has to run when a game starts (LOCK-9), nothing can count twice, and "not played" and new seasons need no recalculation.
- **A game belongs to the season that is current when it starts (TEAM-8).** A locked game that hasn't started yet counts for the new season, and gets the note about changed miss points where that matters.
- **"Not played" only changes its own season (SCH-5).** If a new season has started since, its numbers stay the same.
- **A place the captain chooses counts like any other.** Someone who gets neither choice gets 3 miss points, and someone added as Fill gets none.
- **Moving to another day (SCH-3)** also removes the lineup, and the question then says "clears all 6 answers and the lineup", "clears both answers and the lineup" or "clears the 1 answer and the lineup". If there are no answers left, it says "clears the lineup". A stored "no lineup" isn't mentioned. Another time on the same day, or another time zone, keeps the lineup, and answers stay closed even if the new time would close them later.
- **Leaving before the start (LOCK-11):** the place becomes "Open", also when the player is removed or deletes their account. Coming back doesn't fill it. This also holds when someone leaves or deletes their account at the very moment the lineup is saved. An open place doesn't change anyone else's points. To publish a change, the lineup has to fit the number of players who are left, so without a sub the places are those for one player fewer.
- **Leaving after the start:** the name stays in past lineups. Only deleting the account turns it into "Former player" (ACC-4). Someone who comes back in the same season keeps their numbers.
- **Joining after answers close:** the new player counts as not coming, and the captain can add them.
- **Handing over** also hands over "Change lineup" and the view of everyone's numbers.
- **Privacy (PREF-5):** choices, reasons, miss points and sub counts only leave the database for the player and the captain. Being a sub is visible in the lineup itself.
- **Old pages, lost answers and double taps** work as in schedule.md. Publishing the same lineup twice changes nothing.
- **Pickup** doesn't change.

## How a game locks on time

Vercel's free plan runs jobs only once a day, so the database keeps the time. The matching engine stays in the site.

1. Every minute, a job in the database (`pg_cron`) looks for games whose answers have closed and that have no lineup. Almost always there are none, and that's all it does.
2. If there are some, it makes a random key, stores only its hash, and sends the key to `POST /api/lock-games` on the site (`pg_net`).
3. The site uses the key to fetch the first due game, runs the engine, and saves the lineup. It repeats this until none are left, or until a game comes back that it already had in this call. If one game fails, it goes on with the others.
4. If anything fails, the game is still due a minute later. Teams take turns, so a team with a game that keeps failing, or with many games at once, hardly holds up the others. A team's later game waits for its earlier one (M-10), but only until that has been fetched 5 times, which is about 3 failed minutes. It's then matched without it, and the captain gets the note about changed miss points if that matters.

- **No new secret is needed** in Vercel or in the repository. The key works for 5 minutes, and only for due games. Without one, the address does nothing. What the site gets has no names and no account IDs.
- **The database checks everything it saves.** The number of players has to be right for each place (M-1, M-2), and if someone has left since the game was fetched, nothing is saved and the next try starts fresh.
- **The database works out who got which choice,** from the choices and the place. So nobody can send made-up results, not even a captain who goes around the site. This repeats a small part of the engine, and a test compares the two for every possible combination.
- **The site's address is a setting in the database.** Without it, the job does nothing. That is the switch for going live. It stays empty (null) on local databases, so tests never call the live site. It is only the start of an address, such as `https://example.com`, with `https://` or `http://` and a port if needed, and nothing after that. The database refuses anything else, also an empty text.
- A second daily job deletes the job's own log after 2 days. Nothing else does, and it would grow by 1,440 rows a day.

## Storage

Row level security and no grants on all tables, as before.

| Table | Columns |
|---|---|
| `lineups` | `game_id`, `team_id`, `version` (new each time it's published), `has_lineup`, `published_at`. One for each locked game, and it goes with the game |
| `lineup_players` | `game_id`, `user_id` (empty for an open place or a deleted account), `is_open`, the choices, `position`, `is_sub`, `is_added`, `is_place_chosen` (the last two by the captain), `result`, and the miss points and sub count that the matching used. One for each player who is coming |
| `lock_settings` | `site_address`, in its only row |
| `lock_keys` | `key_hash`, `expires_at` |
| `seasons`, for later | `team_id`, `started_at`. A team's first season has no row |

In part 1, `games` also gets `lock_tries` and `teams` gets `last_lock_try_at`. Later, `games` gets `not_played_at`.

## Functions

Names in JSON are as below. Whatever only the player or the captain may see is left out for everyone else, so the site never gets to decide.

### Part 1

| Function | Who can run it | What it does |
|---|---|---|
| `ask_for_lineups()` | Only the job | Steps 1 and 2 above |
| `get_due_game(p_key text)` | Everyone, but it needs the key | Gives back the next due game, `{ id, stamp, players }`, or null |
| `save_locked_lineup(p_key text, p_game_id uuid, p_stamp text, p_placements jsonb)` | Everyone, but it needs the key | Saves the lineup made at lock. Gives back nothing |
| `get_game`, `get_games`, `get_my_teams`, `get_team` | As before | Also give what is below |
| `save_game` | As before | Moving to another day also removes the lineup. `clears_answers` also refuses when there is a lineup with someone in it, and says how many answers there are and whether there is such a lineup, as `{ answerCount, hasLineup }` |

- **The job** `ask-for-lineups` runs `ask_for_lineups()` every minute. The job `delete-job-log` runs once a day.
- **The request** is `POST {site_address}/api/lock-games` with `{ "key": "…" }` as JSON, and waits up to 30 seconds. `key_hash` is the SHA-256 of the key as text, in lowercase hex. Keys that are over are deleted on the way.
- **`/api/lock-games`** answers 204 when it worked, also with nothing to do or when a game has changed since it was fetched, which the next minute takes care of. It answers 403 for a missing or wrong key, 500 when something failed, 404 while accounts are off, and 405 for anything but POST. It takes at most 50 games at once.
- **`players` in a due game** is everyone who is coming: `{ id, firstChoice, secondChoice, willingToSub, missPoints, subAppearances }`. `id` is `team_members.player_id`. With fewer than 5, the site saves an empty list of places, which means "no lineup".
- **`stamp`** stands for everything in `players`. If it isn't the same anymore when saving, or the game isn't due anymore, nothing is saved.
- **`p_placements`** is a list of `{ playerId, position, isSub }`, with every player exactly once.
- **Refusals,** checked in this order: `key_invalid`, `lineup_changed` and `lineup_invalid`. Saving for a game that already has a lineup, or a stored "no lineup", does nothing.
- **`get_due_game`** starts with the team whose last turn was the longest ago. For a team that never had one, the time it was created counts, so new teams join at the back. Within a team it goes by the order in the schedule, but games fetched 5 times or more go behind the team's others, the one fetched the fewest times first. If the game it picked is gone or no longer due at that moment, it picks again. Each time it gives back a game, that counts as the team's turn and as a try for the game. Moving games doesn't give a team its turn back. Moving a game to another day sets its tries back to 0. It leaves out a game while the same team has an earlier due one with fewer than 5 tries.
- **`lineup_changed`** is for any game that isn't due, also for one that doesn't exist.

What the other functions add:

- **`lineupState`** in `get_game`, `get_games` and `nextGame`: `"published"` or `"none"` once the game has locked, `"waiting"` while it is due, and `"off"` if it would be due but `site_address` is empty. Otherwise it is null: while answers are open, for a cancelled game, and for one that started without locking.
- **`myPlace`** in the same three: `{ position, isSub }` with a published lineup that you're in, or null. In `get_game` it also has `result`, `firstChoice`, `secondChoice` and `willingToSub`.
- **`lineup`** in `get_game`, with a published one, or null: a list of `{ name, isYou, isOpen, position, isSub }`, in the order of `setter`, `outside`, `middle`, `opposite`, `libero`, at each position first all starters, then all subs. In each of those: by when they joined, then people who have left the team by name, then deleted accounts, then open places. `name` is null for an open place and for a deleted account. For the captain, everyone with a name also has `result`, `firstChoice`, `secondChoice` and `willingToSub`.
- **`coming`, `notComing` and `noAnswer`** in `get_game`, once the game has locked: who is in it without open places, everyone else on the team, and nobody. `comingCount` in `get_games` then counts who is in it too.
- **`missPoints` and `subAppearances`** in `get_team`, for your own entry, and for the captain in everyone's. They are left out for everyone while `site_address` is empty and the team has no lineup yet. A stored "No lineup" counts as one here.
- **`result`** is `first_choice`, `moved_up_choice` (the second choice counted as the first, M-5), `second_choice`, `neither_choice` or `fill_alone`.

### Part 2

Signed-in users can run both, and they only work for the captain.

| Function | What it does |
|---|---|
| `get_lineup_draft(p_game_id uuid)` | What the form starts with, as `{ version, players }`. Null for anyone but the captain, while answers are open, and for a game that has started, was cancelled or doesn't exist |
| `publish_lineup(p_game_id uuid, p_version uuid, p_players jsonb)` | Checks and publishes a lineup, or "no lineup" with fewer than 5 players. Gives back nothing |

- **`version`** is the one of the stored lineup or "no lineup", and null while there is none.
- **`players`** in a draft is everyone on the team, by when they joined. No account IDs:
  - `id` (`team_members.player_id`), `name` and `isYou`
  - `isComing`: whether they are in the stored lineup or "no lineup", and before there is one, their answer. False without an answer
  - `place`: `{ position, isSub }`, or null. `isPlaceChosen`: whether the captain chose it
  - `answer`: `{ firstChoice, secondChoice, willingToSub }` if they answered that they're coming, or null
  - `addedChoices`: `{ firstChoice, secondChoice }` if the captain added them, or null
  - `missPoints` and `subAppearances`: expected before this game, as of now (M-10)
  - `madeWith`: `{ missPoints, subAppearances }` that the stored lineup was made with, or null if they aren't in it
- **`p_players`** has everyone who is coming, each exactly once: `{ playerId, position, isSub, isPlaceChosen, firstChoice, secondChoice, missPoints, subAppearances }`. With fewer than 5, `position` is null and `isSub` is false for everyone, and an empty list is fine.
  - **The choices** only count for someone who hasn't answered that they're coming. They follow the rules for an answer, or it's `lineup_invalid`. Then `is_added` is true, they aren't willing to be a sub, and a missing first choice is Fill. For everyone else the database takes their own answer, whatever is sent.
  - **The numbers** are the ones the places were worked out with: after "Work it out again" the new ones, otherwise those in `madeWith`, or the current ones for someone who wasn't in it. The database only stores them, to see later whether they have changed. They never change anyone's points. Whole numbers from 0 to 1,000,000.
  - **A list with more than 14 entries** is `lineup_invalid`. It's never read, so a huge one can't slow down the database.
- **Refusals,** checked in this order: `game_unavailable` (not the captain, or no such game), `game_cancelled`, `game_started`, `answers_open`, `lineup_changed` and `lineup_invalid`.
- **If exactly this is stored already,** it does nothing, whatever the version is. So trying again after a lost answer is safe. If the captain changes something first, and the lost one was published after all, it is refused with `lineup_changed`, unlike with the other forms. That is rare, and they can do it again after "Cancel". Otherwise, `lineup_changed` is for another version than the stored one, and for someone who isn't on the team anymore. `lineup_invalid` is for everything else that can't be a lineup for these players.
- **Someone who leaves** doesn't change the version. If they are in the captain's form, publishing is refused, and otherwise it isn't in the way.
- **Deleting an account** at the same moment works as with `save_locked_lineup`: this locks the team's row, then the profiles of everyone who is sent, and only then checks who is on the team.

What `get_game` adds:

- **`isAdded` and `isPlaceChosen`** in `myPlace`, for the reason.
- **`haveNumbersChanged`**, only for the captain: whether the numbers of anyone in the published lineup differ from those it was made with. False without a lineup, and once the game has started or was cancelled.

On the site:

- **"Work it out again"** is a server action. It reads the draft again, runs the engine for everyone who is coming, with the game's ID as the seed (M-8), and gives back the places and the numbers it used. If the version is different by now, or someone isn't on the team anymore, it says that the lineup has changed. If there is no draft anymore, the page shows how things are now, and the same goes for publishing with `game_unavailable`.
- `answers_open` happens when the game was moved to another day. It gets the same message as `lineup_changed`.
- **`isPlaceChosen`** is true for a place that isn't the one from when the form opened or was last worked out, or that was chosen by the captain before. Working it out sets it to false for everyone. Someone who isn't coming at that moment then counts as new when they are added again: any place is one that the captain chose, and their numbers are the current ones.
- The engine stays on the server, and `src/matching` stays free of website and database code.

### Later

| Function | What it does |
|---|---|
| `start_season(p_team_id)`, not planned for now | Starts a new season. Does nothing if no game has started in the current one |
| `mark_not_played(p_game_id)`, later | Marks a game that has started. Refuses with `game_not_started` and `too_late` |

Everything that changes a lineup locks the team's row first, as before. Deleting an account still never waits for that row.

## Tests

- **Database:** every function as the captain, a player, someone outside the team, someone without a profile and a visitor who isn't signed in. Wrong, old and missing keys. No player gets anyone else's choices, reason, points or account ID.
- **Lineups:** every size from 5 to 14 with one place too few, one too many and a player twice. The results in the database and the engine for every combination of choices, position and size.
- **Points:** a season of several games, compared with the engine's own numbers. Cancelled, not played, without a lineup, two games on one day, a new season on a game day, and someone who leaves and comes back.
- **Time:** one second before and at the lock, both days when the clocks change, and a game added too late for the normal lock.
- **At the same moment:** two runs of the job, the job and the captain, and someone leaving or deleting their account while a lineup is saved.
- **Browser:** players answer, the game locks without anyone acting, and each sees their own place and reason. The captain changes, works out again and publishes, and only then do players see it. Two tabs, lost answers and double taps. Phone width, light and dark.

## Going live

1. For each part, the new migration is loaded into the hosted database before the merge, with the owner's approval, and all database tests run there. It switches on the two extensions, which the hosted database offers but doesn't use yet.
2. After part 2 is live, the owner approves setting the site's address. From then on, games lock by themselves. Games that are already closed but haven't started get their lineup within a minute. Before that:
   - The API settings of the hosted database must not list the schemas `net` and `cron`. The requests that wait there contain the key, and the extension lets every database role read them. The owner checked this on 2026-12-31: only `public` is listed.
   - The address is the final one, with `https://` and without a redirect.

   After the first real lineup, the key must not be in any log, and no request may be left waiting.
3. The owner and a few friends try it with a real game that starts in about 3 hours, so that it locks an hour later.

To switch it off, the address is emptied. Captains can then still make lineups themselves.

## Sources

Read on 2026-12-31: Supabase on [pausing](https://supabase.com/docs/guides/platform/free-project-pausing), [prices](https://supabase.com/pricing), [scheduled jobs](https://supabase.com/docs/guides/cron) and [calling a site](https://supabase.com/docs/guides/database/extensions/pg_net), and Vercel on [its own jobs](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing).
