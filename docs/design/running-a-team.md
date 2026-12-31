# Running a team

How step 3 of [accounts](accounts.md) is built: TEAM-2, TEAM-5 and TEAM-9 in [SPEC.md](../SPEC.md). It adds to [teams.md](teams.md), whose rules still apply.

After this step, a player can leave a team, and a captain can remove a player, hand over the captain role and delete the team.

## Decided by the owner

On 2026-12-30:

- The new captain doesn't have to accept the role. It changes at once, and they can hand it back.
- Deleting a team is confirmed by typing the word "delete", because it can't be undone and there are no backups.

## What people see

Everything is on the page behind "Manage team", `/account/teams/[teamId]/manage` (see [schedule.md](schedule.md)). It was on the team's page until there were games.

### Every player except the captain

"Leave team" is at the bottom. It asks: "Leave Falcons? You won't see the team anymore. To come back, you need an invite link." Then "Yes, leave" or "Stay". After leaving, they are on `/account`, where the team is no longer listed.

### The captain

Beside each other player is the button "Manage", at the right edge, so that the buttons line up. It opens two choices and "Cancel", so that nothing happens with one tap. "Cancel", there or in the question that follows, closes it all.

| Button | Asks | Then |
|---|---|---|
| "Make captain" | "Make Marlowe the captain? You stay on the team as a player, and only the new captain can change this back." | "Yes, hand over" or "Cancel" |
| "Remove from team" | "Remove Marlowe? They won't see the team anymore. The invite link is reset too, so they can't come back with the old one." | "Yes, remove" or "Cancel" |

At the bottom is "Delete team", under a line about leaving:

- With other players: "To leave the team, make someone else the captain first."
- Alone: "You're the only player. To leave, delete the team."

"Delete team" opens the warning "This permanently deletes Falcons for all 7 players, with its games and lineups. It can't be undone.", the field "Type "delete" to confirm", and the buttons "Delete team" and "Keep the team". Until there are games, the warning leaves them out, and a captain alone sees no number of players. Capital letters and spaces around the word don't matter. Anything else gives "Type the word "delete"." beside the field. Afterwards the captain is on `/account`.

## Rules

- **One captain, always.** The captain can't leave or be removed. The database enforces it, also when two things happen at the same moment, such as handing over to someone who is just leaving.
- **Handing over** is refused if the other person already leads 10 teams: "Marlowe already leads 10 teams, and that's the most one person can lead." The invite link stays the same. The new captain can reset it.
- **Removing** resets the invite link in the same step (TEAM-5). Someone who was removed can come back only if they get the new link.
- **Leaving** doesn't reset the link, so someone who left can come back with it. Coming back puts them at the end of the list.
- **Deleting** removes the team and who was on it for good. Accounts and names stay. The invite link stops working.
- **If things have changed** since the page was opened, for example because the player has left or someone else is the captain now, nothing happens except that the page shows how things are now.
- **If the answer gets lost,** trying again is always safe. If leaving or deleting had worked the first time, trying again opens `/account` as well. After a lost answer to "Yes, remove", the page hides the invite link, as after a reset, because it may have changed. "Cancel", "Stay", "Keep it" and "Keep the team" then load the page again, because it may be out of date.
- Questions, forms and buttons follow the rules in teams.md: they only act for the account they were opened for, and tapping the same spot again and again never answers a question or presses the next button. A press that comes too soon starts the half second of waiting again, as in pickup. What opens never scrolls the page at once, because that could put "Yes" where someone just tapped. If a part of it is off the screen, the page scrolls to it when the half second is over, and the buttons then wait for another half second. On `/account`, that goes for "Create a team" and the links to teams too.
- **Nobody is told.** The spec has no email for any of this. A player who was removed no longer sees the team, and the captain is marked in the list of players.
- Lineups with an open place (LOCK-11) come in milestone 6.

## Storage and functions

A new migration adds `team_members.player_id`, a random ID that tells the functions which player is meant, as in pickup. It is new each time someone joins, only the captain gets it, and it says nothing about the account. Deleting a team also deletes its rows in `team_members`.

Only signed-in users can run these.

| Function | What it does |
|---|---|
| `get_team(p_team_id)` | Now also gives the captain the `id` of each other player |
| `leave_team(p_team_id)` | Takes you off the team. Refuses the captain with `is_captain` |
| `remove_player(p_team_id, p_player_id)` | Takes a player off the team and replaces the invite code. Captain only |
| `hand_over_team(p_team_id, p_player_id)` | Makes that player the captain. Captain only |
| `delete_team(p_team_id)` | Deletes the team. Captain only |

Refusals: `not_signed_in`, `no_profile`, `team_unavailable` as before, and `is_captain`, `player_unavailable` and `too_many_teams`.

## Tests

- **Database:** every function as the captain, a player, someone outside the team, someone without a profile, and a visitor who isn't signed in. The old code after removing. At the same moment: handing over while that player leaves or is removed, and joining while the team is deleted.
- **Browser:** a captain hands over, and the old captain then leaves. A removed player no longer sees the team and can't use the old link. Deleting takes the word, and only that team goes. Two tabs, lost answers and double taps. Phone width, light and dark.
