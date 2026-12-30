# Pickup mode design

How pickup is built. [SPEC.md](../SPEC.md) says what it must do, and wins if they disagree. This covers starting, sharing and joining a session, and then [making teams](#making-teams). Host tools and deletion come later.

## Who can do what

Pickup has no accounts, so everything depends on three secrets:

| Secret | Who has it | What it allows |
|---|---|---|
| Join code | Anyone with the join link | See names, and join |
| Host token | Anyone with the host link | See everything about the session |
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
- When the connection fails, the message says to check it and try again. It suggests reloading only if that keeps happening while online, and warns that reloading clears anything typed.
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

If `SUPABASE_URL` is missing, pickup is off: the home page shows "Coming soon" as it does today, and `/pickup/*` pages return 404. The live site stays this way until the roadmap's conditions for pickup are met.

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
- The page says that everyone with the join link can see the result. After assigning, it says "Tell everyone to open the join link again to see where they play."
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
