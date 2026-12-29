# Pickup mode design

How pickup is built. [SPEC.md](../SPEC.md) says what it must do, and wins if they disagree. This covers the first part: starting, sharing and joining a session. Making teams, host tools and deletion come later.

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
- If the session fills up while someone is filling in the form, they are told, and the list of players is brought up to date so that it agrees.
- If someone saves changes to an entry that has been removed, they are told it was removed, and the form asks about age again so they can rejoin.
- The host page says "Copied" only beside the link copied last, because pasting the host link into a group chat would share it with everyone. "Copy join link" is the main button. The page suggests a way to save the host link, and tells hosts who are playing too to open the join link.
- The join form says, before the button, that everyone with the link can see the player's name and only the host can see their choices. After joining, the page says to open the same link on the same device to make changes, and when the session closes.
- Everything still fits at 360 pixels wide with text at twice the normal size.
- A name can't draw over anything around it, however many accent marks it has.
- The device token is created on the server when someone joins, one per session, in a cookie that scripts can't read. It lasts until the session closes.
- Joining takes two requests, so that a lost reply can't leave an entry nobody can change. The first checks the form and sets the cookie, without saving. The second saves the entry, and only ever uses the token the browser sent back. If the browser doesn't send it back, the person is told that joining needs cookies, and nothing is saved.
- Other sites can't show any of our pages in a frame.
- `/pickup/*` pages are never cached or indexed by search engines, and send no referrer, because their addresses contain secrets. The home page sends no referrer either: the browser can keep its policy when it moves on to the host page.

## Settings

The server reads `SUPABASE_URL`, and `SUPABASE_PUBLISHABLE_KEY` if it is set (the local database doesn't need one). Neither is sent to the browser.

If `SUPABASE_URL` is missing, pickup is off: the home page shows "Coming soon" as it does today, and `/pickup/*` pages return 404. The live site stays this way until the roadmap's conditions for pickup are met.
