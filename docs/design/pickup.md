# Pickup mode design

How pickup is built. [SPEC.md](../SPEC.md) says what it must do, and wins if they disagree. This covers starting, sharing and joining a session, then [making teams](#making-teams), [host tools](#host-tools) and [deleting closed sessions](#deleting-closed-sessions). Where a later section changes something described earlier, the later one is right.

## Who can do what

Pickup has no accounts, so everything depends on three secrets:

| Secret | Who has it | What it allows |
|---|---|---|
| Join code | Anyone with the join link | See names, and join |
| Host token | Anyone with the host link | See everything about the session, make teams, add, change and remove players, and close the session to new players |
| Device token | The device that joined, in a cookie | See, change and remove that one entry |

- All three are random and can't be guessed. The database stores only a SHA-256 hash of the host and device tokens.
- Visitors can't read or write the tables at all: row level security is on, with no policies and no grants. The only way in is the functions below, which check the secret themselves. They are `security definer` with an empty `search_path`.
- The browser never talks to the database. The Next.js server calls the functions over HTTP, so no new package is needed.

## Tables

`pickup_sessions`: `id`, `join_code` (unique), `host_token_hash` (unique), `created_at`, `closes_at` (7 days after `created_at`).

`pickup_players`: `id`, `session_id` (deleted with its session), `device_token_hash` (null for players the host adds later; unique within a session), `name`, `first_choice`, `second_choice`, `willing_to_sub`, `confirmed_adult_at`, `created_at`.

Choices are `setter`, `outside`, `middle`, `opposite`, `libero` or `fill`, under the same rules as the matching engine: `fill` as a first choice has no second choice, any other first choice needs one, and the two must differ. The tables enforce this too.

A name is 1 to 40 characters after trimming, with no control characters (U+0000 to U+001F and U+007F to U+009F). It must contain at least one letter or number in any language, so it can't look blank. Two players may have the same name.

## Functions

Visitors (`anon`) can run exactly these. A session that doesn't exist and one that has closed look the same.

| Function | Returns |
|---|---|
| `create_pickup_session()` | JSON `{ joinCode, hostToken }` |
| `get_pickup_session(p_join_code text, p_device_token text default null)` | JSON `{ closesAt, isFull, players: [{ name }], me }`, or null. `me` is `{ name, firstChoice, secondChoice, willingToSub }` for this device's entry, or null |
| `get_pickup_session_as_host(p_host_token text)` | JSON `{ joinCode, closesAt, isFull, players: [{ name, firstChoice, secondChoice, willingToSub }] }`, or null |
| `save_pickup_entry(p_join_code text, p_device_token text, p_name text, p_first_choice text, p_second_choice text, p_willing_to_sub boolean, p_is_adult boolean)` | Nothing. Adds this device's entry, or changes it if there is one |
| `remove_pickup_entry(p_join_code text, p_device_token text)` | Nothing, including when there is no entry |

- Players are listed in the order they joined.
- When saving or removing fails, the function raises an error whose message is exactly one of: `session_unavailable`, `session_full`, `not_adult`, `invalid_entry`. When saving, a device token that is missing or shorter than 32 characters is an `invalid_entry`, and so is a missing answer about being a sub. When removing, such a token simply matches no entry.
- A session holds 42 players. The limit must hold when several people join at the same moment. Someone already in a full session can still change their entry.

## Pages

| Page | What it does |
|---|---|
| `/` | Has a "Start a pickup session" button that creates a session and opens the host page |
| `/pickup/host/[hostToken]` | Heading "Your pickup session". Shows the join link and the host link, each with a copy button, a warning to keep the host link private and saved, when the session closes, and every player with their choices |
| `/pickup/[joinCode]` | Heading "Join this pickup session" with the form. After joining, the heading is "You're in", with that player's entry and buttons to change or remove it. Always lists the names of everyone who has joined |

Labels, so tests and screens agree:

- **Join form:** "Your name", "First choice", "Second choice", "I'm willing to be a sub", "I'm 18 or older", and a "Join" button. When changing an entry, the button is "Save changes".
- **Changing an entry:** the form is filled in with the current entry. It doesn't ask about age again, because the player confirmed it when joining, and the server passes that confirmation on.
- **Entry buttons:** "Change my entry" and "Remove my entry". Removing asks for confirmation with a "Yes, remove me" button.
- **Host page fields:** "Join link" and "Host link", with "Copy join link" and "Copy host link" buttons.
- **While joining or saving:** the button says "Joining…" or "Saving…".
- **Choices:** the five position names and "Fill (any position)". With Fill as the first choice, "Second choice" is hidden.

Rules for the pages:

- The closing time is shown in the visitor's own time zone, with the zone named, because a pickup session has no team or venue to take one from.
- A link that is wrong or closed shows "This session isn't available" with a 404 status.
- A full session shows "This session is full" instead of the form.
- Problems with the form are explained next to the field, and nothing the person typed is lost.
- If the session fills up or closes while someone is filling in the form, they are told as soon as the page is brought up to date, or when they press "Join", whichever comes first. The list of players is brought up to date so that it agrees.
- When the connection fails, the message says: "We got no answer, so that may not have worked. Check your connection and try again. If it keeps happening, reload the page. That clears anything you've typed." It doesn't say that it failed, because the request may have worked.
- If someone is changing an entry that has been removed, they are told it was removed, when they save or when the page is brought up to date, whichever comes first, and the form asks about age again so they can rejoin.
- The host page says "Copied" only beside the link copied last, because pasting the host link into a group chat would share it with everyone. "Copy join link" is the main button. The page suggests a way to save the host link, and tells hosts who are playing too to open the join link.
- The join form says, before the button: "Everyone with the link can see your name and, once positions are assigned, your team, your position and whether you're a sub. Only the host can see your choices." Beside the question about being a sub, it says that only teams of 8 or more have subs. After joining, the page says to open the same link on the same device to make changes, and when the session closes.
- Everything still fits at 360 pixels wide with text at twice the normal size.
- A name can't draw over anything around it, however many accent marks it has.
- The device token is created on the server when someone joins, one per session, in a cookie that scripts can't read. It lasts until the session closes.
- Joining takes two requests, so that a lost reply can't leave an entry nobody can change. The first checks the form and sets the cookie, without saving. The second saves the entry, and only ever uses the token the browser sent back. If the browser doesn't send it back, the person is told that joining needs cookies, and nothing is saved.
- Other sites can't show any of our pages in a frame.
- `/pickup/*` pages are never cached or indexed by search engines, and send no referrer, because their addresses contain secrets. The home page sends no referrer either: the browser can keep its policy when it moves on to the host page.

## Settings

The server reads `SUPABASE_URL`, and `SUPABASE_PUBLISHABLE_KEY` if it is set (the local database doesn't need one). Neither is sent to the browser.

If `SUPABASE_URL` is missing, pickup is off: the home page shows "Coming soon" as it does today, and `/pickup/*` pages return 404. In Vercel, set both for Production only. Otherwise private copies of the site use the live database.

## Making teams

Covers PICK-4, PICK-5 and the finished teams in PICK-7. Where this section changes an answer or page described above, this section is right.

### Engine

`src/matching/teams.ts` holds the pickup rules M-11 to M-14, with no website or database code. It shares its scoring with `matchLineup`.

- `teamCounts(playerCount)` gives `{ min, max, suggested }`, or null with fewer than 5 players. A team needs 5 to 14 players, so 5 to 9 players can only make one team, and 15 or more need at least two.
- `teamSizes(playerCount, teamCount)` gives the sizes, largest first.
- `matchTeams(players, teamCount, seed)` gives `{ playerId, position, isSub, team }` for each player, in the order given, with teams numbered from 1. For one team it gives the same places as `matchLineup`. An impossible number of teams is a `RangeError`.
- `hasOtherResult(players, teamCount)` says whether a different seed can give a different result. With one team that means another lineup ties under steps 1 to 5 of M-7. With several teams it is always true, because players can be dealt differently. It must be exact, not a guess from trying some seeds.
- `isSameResult(a, b)` says whether the same people play together in the same places, whatever the team numbers and the order of the lists.

How the rules apply to several teams at once:

- **Choices (M-5):** a position counts as in the day's lineup if any team has it. With 13 players in two teams, only the team of 7 has a Libero, and a Libero choice stands.
- **Subs (M-2):** only teams with more than 7 players have subs, and each has exactly the number its size needs. The limits for each position apply to each team.
- **Spread (M-7, step 5):** counts subs and starting places across all teams. Dealing then puts subs at the same position on different teams as evenly as possible, which the limits always allow.

### Storage

`pickup_players` gains `team` (1 to 8), `position` and `is_sub`, which are all set or all null. `pickup_sessions` gains `entries_version`, which goes up whenever a player joins, leaves, or changes their choices or sub answer, and `teams_version`, the version the teams were made from. Changing only a name changes neither.

This goes in a new migration, because the first one is already merged.

### Functions

`placement` is `{ team, position, isSub }`, or null for someone who isn't on a team. `teamsStatus` is `"current"`, `"outdated"` when `entries_version` has moved on, or null when nobody is on a team.

| Function | Change |
|---|---|
| `get_pickup_session` | Adds `teamsStatus`, and `placement` to each player and to `me` |
| `get_pickup_session_as_host` | Adds `teamsStatus`, `entriesVersion`, and `placement` to each player |
| `save_pickup_teams(p_host_token text, p_entries_version integer, p_placements jsonb)` | New. Returns nothing. `p_placements` is a list of `{ team, position, isSub }` in joining order, one for every player. Replaces any earlier teams |

`save_pickup_teams` raises exactly one of `session_unavailable`, `players_changed` when the version is missing or no longer matches, or `invalid_teams` when the list has the wrong length, a missing or unknown value, or fewer than 5 or more than 14 players on any team, or skips a team number. It locks the session row, so that nobody can join or change an entry between the check and the save.

The server reads the session, runs the engine with a new random seed, and saves. If the players changed in between, it starts again, for 3 tries in all. After that it says "The players keep changing. Please try again."

If the group has changed so that the chosen number of teams is no longer possible, nothing is saved. The page is brought up to date and says "That number of teams isn't possible anymore. Choose again." If only one team is possible now, it says "Only one team is possible now." instead. If fewer than 5 players are left, it shows the message for that instead. These messages go away once they no longer fit the group.

### Re-running

- If another result is possible, re-running with the same players and number of teams always shows a different one. It tries new seeds until it does, and compares them with `isSameResult`.
- If not, and the teams are current, nothing is saved, and the page says "This is already the best lineup for everyone's choices."
- If the teams are outdated, the new result is always saved, even if it comes out the same, so that they count as current again.

### After the teams are made

- Teams stay as they were made until the host runs it again.
- Someone who removes their entry disappears from their team, because their name is deleted. Someone who joins later is listed as not placed yet.
- Places that nobody has anymore are shown as "Open". Every team needs a Setter, 2 Outsides and 2 Middles, a team with a Libero or subs also needs an Opposite, and a team with subs also needs a Libero.
- When the teams are outdated, the host page says "The players have changed since. Reshuffle to include everyone.", or only the first sentence while there are fewer than 5 players. The join page says "The players have changed since these teams were made." For one team, it says "this lineup was made".

### Host page

A section with the heading "Make teams", or "Assign positions" when only one team is possible, comes before the player list.

- **Fewer than 5 players:** "You need at least 5 players. 2 more to go." There is no button.
- **5 to 9 players:** "One team of 7." There is nothing to choose.
- **10 or more:** a dropdown labelled "Number of teams", from the fewest to the most possible, starting at the current number of teams if there are any and it is still possible, or else the suggested number. The host's own pick stays until they assign positions or it stops being possible. After that the dropdown starts again, so an old pick never comes back. Each choice shows its sizes, such as "1 team of 13", "2 teams of 5" or "2 teams of 7 and 6". Each size is named once, largest first.
- **Button:** "Assign positions" the first time, and "Reshuffle" after that. While waiting it says "Assigning…", in the same way as the join form's button.
- The page says that everyone with the join link can see the result. After assigning, it says "Tell everyone to open the join link again to see where they play." and, on the next line, "Show or tell anyone without a phone."
- If the session has closed when the host presses the button, the page changes to "This session isn't available".

### Showing the result

The host page and the join page show the same thing, above the list of players:

- One team has the heading "Your lineup" on the host page and "Lineup" on the join page, and nothing on either page mentions teams in the plural, a team number or opponents. The only exceptions are the "Make teams" heading and the "Number of teams" dropdown, which only appear when several teams are possible.
- Several teams have the headings "Team 1", "Team 2" and so on.
- Each team lists its players by position, in the order Setter, Outside, Middle, Opposite, Libero, then its subs under "Subs", with their positions.
- People who joined later are listed under "Not placed yet".
- A player who has joined also sees their own place at the top, such as "You're playing Setter", "You're on Team 2, playing Setter" or "You're on Team 2, as a sub at Middle". For one team, a sub sees "You're a sub at Middle".
- On the join page, the plain list of names is only shown until there are teams. The host page keeps its list, because it shows everyone's choices.

A player who has joined always sees at the top how things stand:

- **Nothing assigned yet:** "The host will assign positions. Come back to this page to see yours."
- **Placed, and outdated:** their place, followed by "The players have changed since, so this may change."
- **Joined after the teams were made:** "You don't have a place yet. The host needs to reshuffle."

### Keeping pages up to date

The host page and the join page fetch the latest players and teams:

- whenever someone comes back to the page, by unlocking their phone, switching back to the tab, or pressing the browser's Back button;
- when they press "Refresh", which is beside the number of players on both pages, and beside the message on the host page while there are fewer than 5 players. The page says "Up to date" beside the button when it's done.

They don't update by themselves while someone is looking at them. Content that changes on its own needs a way to pause it under WCAG 2.2.2, and it would cost a request every few seconds for every open page.

Updating never takes anything away from the person: a form someone has started stays with everything typed, even if the session fills up, the host's pick in the dropdown stays while it is possible, and keyboard focus doesn't move. It doesn't run while a form is being sent. If it fails because there is no connection, the page stays as it is, and only a pressed "Refresh" says so. "Up to date" never shows after an update that failed, and every press of "Refresh" gets an answer.

### Weak signal

Next.js sends the requests of server actions one at a time, and never gives up on one. Without a time limit, one request that never gets an answer blocks every button on the page, with no message.

- **A time limit.** The site gives up on a request for a server action after 20 seconds without a complete answer. Joining can send two requests, and each has its own 20 seconds. Giving up is treated like a lost connection: the page says so where it already does, the button works again, and everything typed stays. The request may still have worked, so the rules for lost replies apply.
- **Buttons don't wait for an update.** When someone sends a form or presses another button while an update is running, the site gives up on the update at once and sends theirs. Nothing is lost, because an update only reads. The update runs again once theirs is answered, because an answer such as "Enter a name." doesn't bring the page up to date. If "Refresh" was pressed, that second update answers it.
- **Coming back to the page** also gives up on a running update, and starts a new one. Otherwise someone who comes back with a good signal would wait for a request from when it was bad, and see old players after it fails.
- **"Refresh" is the exception.** Pressed while an update is running, it doesn't start another. The running one answers it, as before.
- **Every update is a server action.** The pages never use `router.refresh()`, which has no time limit, and leaves the page for the browser's own error when it fails. "Cancel" after the session has closed doesn't wait for anything.
- **Starting a session** opens the host page like a normal link, so that the browser takes over once the session exists: it shows that the page is loading, and offers to try again if that fails, at the right address. If the home page is still there 20 seconds later, for example because someone stopped the loading, the button works again, and the page says "Your session is ready." with the link "Open your session".
- **A message goes when it's no longer true.** The one beside "Assign positions" goes as soon as the page shows other teams than when the button was pressed, like the one for closing to new players. Otherwise a host would reshuffle a lineup that players have already seen.
- **Tapping again and again** never sends a second request by accident. After "Assign positions", "Reshuffle", "Close to new players" or "Open to new players" has been answered, presses on it do nothing until half a second has passed without one. For "Assign positions" and "Reshuffle" that also applies after the site gave up, because the teams may have been made. It looks disabled for that time, like "Yes, remove".
- **An update nobody asked for fails silently**, also after the time limit. Only a pressed "Refresh" says that it didn't work.
- **Slow, but working:** 5 seconds after it was pressed, a button that is still waiting shows "Still trying. Your signal may be weak." near it, in bold. The message goes when the answer comes or the site gives up. It applies to every button that sends something, including "Start a pickup session" on the home page and "Refresh".
- An answer that arrives after the site gave up changes nothing on the page.
- **The database gets less time than that:** 5 seconds for each call, and no action needs more than three in a row, unless players change while teams are being made. So a slow database is reported as a database problem, and not as a bad connection.

The limit is set in `src/pickup/time-limit.ts`, and applied in `src/instrumentation-client.ts`, which Next.js runs before the page starts. It only touches requests for server actions. It uses `setTimeout`, so that tests can move the clock. Loading a page isn't covered, because the browser shows that itself.

## Host tools

Covers PICK-3, and the parts of PICK-8 about the host making changes for someone.

"Closed" already means that a session's 7 days are over. So when the host closes a session to new players, this document and the pages say "closed to new players", and never just "closed".

### What the host can do

- **Add a player**, up to the limit of 42, after confirming that the person is 18 or older. This also works while the session is closed to new players.
- **Change any player's** name, choices or sub answer, whoever entered them. Age isn't asked again.
- **Remove any player**, after confirming.
- **Close the session to new players, and open it again.** Everyone who has joined can still change or remove their own entry.

People the host adds have no device, so only the host can change their entry. If they also join on their own phone they are listed twice, and the host can remove one. A removed player can join again, unless the session is closed to new players.

If two people change the same entry, each save only replaces what that person changed: the name, the choices (both together) or the sub answer. The server compares the form with what it showed when it was opened, and keeps the latest saved answer for the rest. So correcting a name never brings back old choices. If both changed the same thing, the last one to save wins. The server reads the entry and then saves it, so two saves within the same fraction of a second can still undo each other.

### Storage

A new migration adds:

- `pickup_players.player_id`: a random UUID, unique within a session, which tells the host's functions which player is meant. The table's own `id` counts players across every session, so it is never sent to anyone.
- `pickup_sessions.is_open`: true until the host closes the session to new players.
- An index on `pickup_sessions.closes_at`, for deleting.

### Functions

| Function | Returns |
|---|---|
| `get_pickup_session` | Adds `isOpen`. Never includes a player ID |
| `get_pickup_session_as_host` | Adds `isOpen`, and `id` (the `player_id`) to each player |
| `save_pickup_entry` | Raises `not_open` when someone new joins a session that is closed to new players. This comes before `session_full` |
| `add_pickup_player(p_host_token text, p_player_id uuid, p_name text, p_first_choice text, p_second_choice text, p_willing_to_sub boolean, p_is_adult boolean)` | New. Nothing |
| `change_pickup_player(p_host_token text, p_player_id uuid, p_name text, p_first_choice text, p_second_choice text, p_willing_to_sub boolean)` | New. Nothing |
| `remove_pickup_player(p_host_token text, p_player_id uuid)` | New. Nothing, including when there is no such player |
| `set_pickup_open(p_host_token text, p_is_open boolean)` | New. Nothing |

- Each one checks the host token, and only ever touches players in that session. A player ID from another session behaves like one that doesn't exist.
- They raise `session_unavailable`, `session_full` (adding), `not_adult` (adding), `player_gone` (changing someone who isn't there) or `invalid_entry` (anything missing or not allowed), and nothing else. A missing host token is `session_unavailable`, like a wrong one. A missing player ID is `invalid_entry`, also when removing.
- The browser picks the ID for a new player, once for each form it fills in. So if the reply is lost and the host presses "Add player" again, that changes the player just added instead of adding them twice. A different name always counts as a different person and gets a new ID, also after a lost reply, so that nobody is ever replaced without a word. Correcting a name just then can list someone twice, which the host can see and put right. One "18 or older" tick is only ever used for one person. It is cleared whenever someone has been added, even if the host has started typing the next name. If the form was sent, wasn't clearly refused, and the list hasn't shown that player, pressing "Add player" with a different name sends nothing: it clears the tick and asks for it again. For the first second after someone has been added, the tick can't be set, so that a double tap on "Add player" can't tick it for the next person. As soon as the list on the page shows a player with the form's ID, the form is done with that ID: it says "Marlowe added." and empties if nothing was typed since, or else keeps what was typed and picks a new ID, so that the next person never replaces the last one.
- They lock the session row before touching a player, and do slow work such as hashing before taking the lock, like the functions before them.
- `entries_version` follows the same rule as before: adding, removing, and changing choices or the sub answer raise it. Changing only a name, or opening and closing to new players, doesn't.

### Host page

**Closing to new players** is under the join link:

- While open: "Players can join with this link." and the button "Close to new players".
- While closed: "Closed to new players. You can still add people yourself." and the button "Open to new players".
- A message that it didn't work goes as soon as the page shows that it did, so that trying again never undoes it.
- After the 7 days, pressing it keeps the forms that are open and says that the session isn't available, as the forms do.

"If you're playing too, open it yourself to join" is a link that opens the join page in a new tab. The text about the host link says that anyone who has it can see everyone's choices, and change or remove players. While there are fewer than 5 players, the page says "Press Refresh to see who has joined."

**Adding** is above the list of players:

- The button "Add a player" opens a form with the same fields as the join form, except that the labels say "Name" instead of "Your name", "Willing to be a sub" and "They're 18 or older". The buttons are "Add player" and "Cancel".
- After adding, the form says "Marlowe added." and is empty and ready for the next person, with focus on the name. The message goes if that player is removed. While the form is empty after adding someone, "Cancel" says "Done".
- The form says that people the host adds can't change their entry themselves, and to check with them first.
- With 42 players there is no "Add a player" button. The page says "This session is full." When the host adds the last player, the form goes, "Marlowe added." stays beside that message, and focus moves there. If someone else takes the last place, a form the host has started stays with everything typed, and says that the session is full.
- Problems are explained as on the join form, but about someone else: "Enter a name." and "Tick this box to confirm they're 18 or older."

**Changing and removing:**

- Each player in the list has a "Change" button. It opens the form in their place, with "Save changes", "Cancel" and "Remove player".
- "Remove player" asks "Remove Marlowe?", shows their choices, and has the buttons "Yes, remove" and "Keep player". Afterwards the page says "Marlowe removed." under the "Players" heading.
- For the first half second, "Yes, remove" and the join page's "Yes, remove me" look disabled and do nothing, and a press in that time starts the half second again. So does a tap on the "18 or older" box just after a player was added. Otherwise a double tap on the button before can remove someone unseen, because the page moves as the form closes.
- If the host types while a change is being saved, the form stays open with what they typed.
- When the teams are outdated and there are at least 5 players, "The lineup is out of date." or "The teams are out of date." shows under the "Players" heading too, because the message beside the lineup can be off the screen.
- If the player has gone in the meantime, the page says "Marlowe isn't in this session anymore." Nothing is saved, what the host typed stays until they press "Cancel", and there is no "Remove player" button.
- If the session's 7 days are over, "Cancel" on any of these forms leads to "This session isn't available", as on the join page.

While waiting, the buttons say "Adding…", "Saving…", "Removing…", "Closing…" or "Opening…". Several forms can be open at once, and "Keeping pages up to date" applies to each: updating never closes one, loses anything typed or moves focus.

### Join page

- **Closed to new players:** someone who hasn't joined sees the heading "This session is closed to new players" and "If you'd like to play, ask the host to add you.", with the names or teams as usual. This is shown even if the session is also full. If they had started the form, they are told in the same way as when a session fills up, and what they typed stays.
- **Removed by the host:** if an open page finds that the player's entry has gone, and they didn't remove it on that page, it says "Your entry has been removed. If that's a mistake, ask the host." under the page's heading, before the form or the message that the session is full or closed to new players. It takes the place of the opening words "Your entry has been removed." used elsewhere, so they never show twice. It stays until they join again or leave the page.
- **"Keep my entry"** leads to "This session isn't available" if the session turns out to have closed, as "Cancel" already does.

## Deleting closed sessions

Covers the last part of PICK-6: everything in a session is deleted within a day of its 7 days ending.

- `delete_closed_pickup_sessions()` deletes sessions whose `closes_at` has passed, with their players, and returns nothing. It takes the 5,000 that closed first, and skips any that another run is deleting. So a huge backlog can't run into the database's time limit, be undone, and fail the same way every time. On a local database, 5,000 full sessions took 0.15 seconds, and the limit for visitors is 3 seconds. Visitors may run it, because it can only delete what nobody can open anymore, and it reveals nothing about what it deleted.
- `GET /api/delete-closed-sessions` runs it. It answers 204 when it worked, 500 when it didn't, and 404 while pickup is off. It is never cached. It needs no secret, for the same reason.
- `vercel.json` has four daily jobs that call it, six hours apart. On Vercel's free plan each job may run only once a day, at any time within its hour, and a run can be missed and isn't repeated. With four, a session is normally gone within 7 hours, and still within a day if two runs in a row are missed.
- These requests should also keep a free Supabase project from being paused, which happens after a week with little activity. That has to be checked once pickup is live.
- Vercel only runs the jobs for the live site, never for previews.

If the Vercel jobs stop without anyone noticing, sessions stay longer than the privacy policy says. So a job on GitHub, `.github/workflows/delete-closed-sessions.yml`, also calls the address on the live site, https://volley-flex.vercel.app, once a day, at a quiet minute of the hour. The owner chose once a day, because the site is for fewer than 100 people who use it now and then:

- It fails unless the answer is 204, after a few tries some time apart. GitHub then emails the owner. That covers a site or database that is down. It can't show that the Vercel jobs have stopped, because it deletes the sessions itself and succeeds. Sessions could then be deleted slightly later than a day after closing, if GitHub starts its job late.
- It runs only while the repository variable `PICKUP_IS_LIVE` is `true`, which it has been since pickup went live. It can also be started by hand.
- It needs no secrets, no permissions and no copy of the code.
- GitHub turns scheduled jobs off after 60 days without activity in a public repository. The Vercel jobs carry on then. The owner checks now and then that both still run.

Switching pickup off also stops the deletion and hides the privacy policy. So before switching it off for good, delete the remaining sessions in Supabase, and set `PICKUP_IS_LIVE` to `false`.

## Limits

Without limits, one person could quickly fill the free database, or change an entry nonstop so that the host's teams are always outdated before they're saved.

| Limit | Where | What happens beyond it |
|---|---|---|
| 200 new sessions an hour, for the whole site | `create_pickup_session` refuses with `too_many_sessions` | "Too many sessions are being started right now. Try again in an hour." |
| 60 entries saved a minute in one session, by its players | `save_pickup_entry` refuses with `too_many_changes` | "Lots of changes are coming in right now. Wait a minute and try again." Everything typed stays |
| 300 requests a minute from one internet address, without the page's own files | A Vercel firewall rule, set up by the owner | Vercel answers 429, and the page says that it got no answer |

- The message about changes is in the form whose button was pressed, where other problems with saving are. The one about sessions is under the button on the home page.
- 60 a minute is enough for 42 players who all join in the same minute, with room for corrections. Joining and changing both count, also when nothing is different. A refused entry doesn't count.
- **The host is never limited**, so they can always add, change and remove players, close the session and assign positions. Removing your own entry is never refused either.
- The database keeps a count for each session, with the time it started, and no information about who made the changes. The hour's sessions are counted from `closes_at`, which has an index, so it needs nothing new.
- The limit on new sessions is in the table `pickup_settings`, in the column `max_new_sessions_per_hour`. The migration fills in its only row with 200, and the table can't hold a second one. If the row is missing, the limit is 200, so that deleting it by accident doesn't remove the limit. Row level security is on, and visitors have no access to it. `supabase/seed.sql` raises the limit, because the browser tests start hundreds of sessions. That file is only used for local databases, never for the hosted one. On the hosted one, the owner can change the limit in the Supabase dashboard if it ever gets in the way.
- The limit on new sessions makes filling the database slow, not impossible: a script that never stops could still get close to the free 500 MB in about a week. So the owner keeps an eye on its size.
- Someone can use up the 200 on purpose, and then nobody can start a session until the hour has passed. Sessions that exist keep working.
- Someone with a join link can use up that session's 60 a minute, which keeps other players from joining or changing their entry. The host can still add players and assign positions.
- Two sessions started at the same moment can both be let in, so the hour can end slightly above the limit. That's fine, because it only has to stop a flood.
- People at a gym can share one internet address, so that limit is generous. The rule leaves out paths that start with `/_next/`, because opening one page loads about ten of those files, and a large group could reach 300 just by opening the site. It is in Vercel because the site would otherwise have to store addresses.

## Privacy policy page

`/privacy` shows the privacy policy, with the heading "Privacy policy". The page itself is the only copy of the text.

- It's there only while pickup is on. Otherwise it's a 404, like a page that doesn't exist.
- The join form links to it, beside the text about who can see what. The form where the host adds someone, and the home page, link to it too. From a form it opens in a new tab, so that nothing typed is lost.
- Search engines may index it, it can be read without scripts, and it links back to the home page.

## The links on a new host page

The join and host links are in the page from the start, with the address the page was asked for, so that they can be read and copied by hand on a slow connection. Once the page's scripts run, the browser fills in the address it really uses. The "Copy" buttons work from then on, and look disabled before that.
