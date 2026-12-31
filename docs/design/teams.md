# Teams and invites

How step 2 of [accounts](accounts.md) is built: ACC-3, TEAM-1, TEAM-3, TEAM-4, TEAM-6 and TEAM-7 in [SPEC.md](../SPEC.md).

After this step, someone can create a team, share an invite link, and see who has joined. Leaving, removing a player, handing over the captain role and deleting a team are step 3, in [running-a-team.md](running-a-team.md). Games come in milestone 5.

## Decided by the owner

On 2026-12-30:

- One person can lead at most 10 teams (TEAM-1). It keeps a script or a mistake from filling the free database. Playing on teams stays unlimited (ACC-3).
- Someone with the invite link sees the team's name and the captain's name before joining, once they're signed in. The other players show after joining (TEAM-7).
- Two players on a team can have the same name, as in pickup.
- Every team has a name, which the captain can change. The spec doesn't mention one.

## What people see

Every address starts with `/account`, because that is the only place the sign-in cookies go. As before, these pages are never cached or indexed, send no referrer, and are a 404 while accounts are off.

### The dashboard: `/account`

Once the name is saved, it first lists "Your teams", above the name and "Sign out", each with its number of players and "Captain" where that fits, and has the button "Create a team". Without a team it says: "You're not on a team yet. Create one, or open the invite link from your captain."

### Create a team: `/account/teams/new`

"Team name" and "Time zone", and the button "Create team", which opens the new team. The time zone starts as the one the phone or computer is set to. The list has the US zones first and then all others, with the note "All game times will use this." If the device is set to something that isn't on the list, such as UTC, it starts with "Choose a time zone".

Someone who isn't signed in, or has no name yet, gets a link to `/account` instead. Someone who leads 10 teams is told: "You already lead 10 teams, and that's the most one person can lead."

If the answer gets lost, the team may have been created. So the message is then: "We got no answer. Your team may have been created. Check "Your teams" before you try again.", with a link to `/account`.

### The team: `/account/teams/[teamId]`

Since there are games, this page has the tabs "Schedule" and "Roster", and the invite link and "Change team" are on a page of their own, behind "Manage team". See [schedule.md](schedule.md).

- **Everyone on the team sees** the name, the time zone, and the players in the order they joined, with "Captain" beside the captain and "You" beside the reader's own name. Below 5 players it says "This team is incomplete. It needs 2 more players." (or "1 more player") At 14 it says "This team is full." Beside the number of players is the link "Refresh", which loads the page again, because the page doesn't update by itself.
- **The captain also sees** the invite link with "Copy invite link", and the note "Anyone with this link can see your name and join, until the team has 14 players or you reset the link."
- **"Reset invite link"** asks first: "The old link will stop working. Everyone who has joined stays on the team." Then "Yes, reset it" or "Keep it". If the answer gets lost, the page can't know which link works. It then hides the link and says "The link may have been reset. Reload this page to see the one that works.", where "Reload this page" is a link.
- **"Change team"** changes the name and time zone. Once there are games, changing the time zone also follows the rest of TEAM-6.
- **Anyone else sees** "This team isn't available", whether it exists or not. Someone who isn't signed in also sees "If you're on this team, sign in." with a link to `/account`.

### The invite: `/account/join/[code]`

| Who opens it | What they see |
|---|---|
| Not signed in | "You're invited to a team", with the Google button, and the note "If Google won't let you sign in here, open this link in Safari or Chrome." Google refuses the browsers inside some apps |
| Signed in, but no name yet | The form for the name and age, and then the invite |
| Signed in | "Join Falcons?", "Captain: Juniper", "Your teammates will see your name, Marlowe.", and the button "Join team" |
| Already on the team | "You're already on this team", with a link to it |
| Team is full | "Falcons", "Captain: Juniper", and "This team is full. It already has 14 players." |
| Old or wrong link | "This invite link doesn't work. Ask your captain for a new one." |

- Opening the link never joins by itself. That always takes the button, so that link previews and other sites can't add anyone.
- Google always sends people back to `/account`. So that they don't have to find the link again, pressing the Google button on an invite keeps its code in a cookie for an hour. It is for `/account` only, and scripts can't read it. `/account` then shows the invite at the top, with "Join team" and "Not now". Until they have a name, it says above the form: "After this, you can join the team you were invited to." Joining with that link, "Not now" and signing out remove the cookie. "Not now" also works when the cookie is already gone. Like the session cookies, it is only sent over HTTPS on the live site. If the link has been reset since, `/account` says so in the words of the last row above, with "Not now".

## Rules

- **Team name:** the same rules as a player's name. Two teams can have the same name.
- **Players:** the captain counts as one. The limit of 14 holds when several people join at the same moment.
- **Joining twice** changes nothing.
- **Invite link:** it can't be guessed, and works until it is reset. Only the captain can see it. It is stored readable, so that the captain can copy it again. All it allows is joining.
- **Time zone:** only real place names such as `America/Denver`, never a fixed offset, so that daylight saving is right.
- **Forms:** as with the name, they only save for the account they were opened for, say so if the session has ended, and keep what was typed. Buttons such as "Join team" follow the same rule, in words that fit them.
- **Double taps:** a button that appears where another was just pressed ignores presses for half a second, and looks disabled for that time. So do links that look like buttons, such as "Create a team" and "Add another game". That goes for "Change team" and "Change name" after their form closes, by tap or with Enter, and for "Not now" when "Join team" goes away.
- **Pickup** doesn't change, and has no link to teams.

## Storage

A new migration adds two tables, with row level security and no grants.

| Table | Columns |
|---|---|
| `teams` | `id` (random UUID), `name`, `time_zone`, `captain_id`, `invite_code` (unique), `created_at` |
| `team_members` | `team_id`, `user_id`, `joined_at`. Each person is on a team at most once |

- A team always has exactly one captain, who is always one of its players. The database enforces both.
- Only someone with a finished profile can be a member.
- The name of a player comes from `profiles`, so there is one name for all their teams.
- Until step 4, the database refuses to delete an account that is on a team.

## Functions

Only signed-in users can run these. Each finds the person from their session, and never from an argument. Nobody else gets a new permission.

| Function | What it does |
|---|---|
| `create_team(p_name, p_time_zone)` | Creates a team with you as its captain, and gives back its ID |
| `get_my_teams()` | Lists your teams: ID, name, number of players, whether you're the captain, and since there are answers also the time zone and the next game (see "Part 2" in [schedule.md](schedule.md)) |
| `get_team(p_team_id)` | Gives back the team and its players' names, with who is the captain and which one is you, or null if you're not on it. The invite code is included only for the captain |
| `get_invite(p_code)` | Gives back the team's name, the captain's name and whether it's full, or null if the code is wrong. Refuses without a finished profile. Includes the team's ID only if you're on it |
| `join_team(p_code)` | Adds you, and gives back the team's ID |
| `save_team(p_team_id, p_name, p_time_zone)` | Changes the name and time zone. Captain only |
| `reset_invite(p_team_id)` | Replaces the code. Captain only |

Refusals: `not_signed_in`, `no_profile`, `invalid_name`, `invalid_time_zone`, `too_many_teams`, `invite_unavailable`, `team_full`, and `team_unavailable`, which someone outside the team and a player who isn't the captain both get.

`get_team` never includes email addresses or account IDs (ACC-5).

## Tests

- **Database:** every function as the captain, a player, someone outside the team, someone without a profile, and a visitor who isn't signed in. An old code after a reset, the 14th and 15th player at the same moment, and the limit on teams.
- **Browser:** two people share a team, and a third can't see it. The whole way from an invite through signing in and choosing a name to the team. Every row of the invite table, phone width, light and dark.
- **By hand, on the live site:** open an invite from a chat app on an iPhone and an Android phone, and join with the real Google button.
