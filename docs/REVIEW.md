# Spec review, 2026-12-29

The reviewer found 15 gaps. The wording and ordering ones were fixed straight away. The 13 below changed how the app behaves. **The owner accepted all 13 recommended answers on 2026-12-29**, plus R-14 from a second review, and they are now in the spec.

This file records why. If it differs from [SPEC.md](SPEC.md) or [MATCHING.md](MATCHING.md), those are right.

## Matching rules

All three problems were reproduced in the prototype.

**R-1. Volunteering to sub can block a player from Setter all season** (M-7)
Hal wants Setter, then Outside, and is the only volunteer. He was made the Outside sub in all 12 games of a simulated season, whatever his miss points. Without volunteering he played Setter in 6 of the 12.
*Decision:* merge steps 3 and 4 into one score: the total priority of players who get their first choice, minus 4 for each sub who did not volunteer.

| 2,500 simulated 8-player games | Old rule | New rule |
|---|---|---|
| Volunteering costs a player their first choice | 2% | 0% |
| Volunteers who got their first choice | 84% | 86% |
| Other players who got their first choice | 64% | 64% |
| Non-volunteer subbed, though a volunteer was attending | 4% | 10% |

**R-2. Choosing a position that isn't in the lineup gives an unfair advantage** (M-5, M-7)
With 6 players there is no Libero. A player who picks Setter then Libero always beats one who picks Setter then Fill, even one with 10 miss points.
*Decision:* treat a choice that isn't in the lineup as Fill. If it was the first choice, the second choice moves up, and getting it leaves miss points unchanged.

**R-3. Nothing limits subs at one position** (M-2)
With 14 players, nine who want Outside all get it and share 2 places, while the other five play the whole match.
*Decision:* at most 3 subs at Outside, 3 at Middle, 1 at Opposite and 1 at Libero. This still fits 14 players. Simulated after the decision: the limits make no difference at 8 players, but at 14 they lower first choices by about 10 percentage points. MATCHING.md has the figures.

**R-4. Sharing sub duty is only partly defined** (M-7)
You approved "volunteers first, then whoever has subbed least". The spec puts first choices between those two, so someone whose position never has a sub never takes a turn. It also doesn't say when sub appearances are counted, or whether scores reset.
*Decision:* keep first choices ahead of sub history. Count sub appearances per team, at game start. Miss points and sub appearances reset when the captain starts a new season. Spread subs by keeping the number per starting place as even as possible.

## Games and lineups

**R-5. Games added or moved after their lock time** (SCH-1, SCH-3, LOCK-1)
A game added at 9 AM for 7 PM the same day would lock at once with nobody attending.
*Decision:* if the normal lock time has passed, lock 2 hours before the start. If that has passed too, the captain sets the lineup by hand. Moving a game to another day clears its answers. Changing only the time keeps them.

**R-6. Moving or cancelling a game after it starts** (SCH-3, SCH-4, LOCK-9)
Miss points have already been applied, so a rained-out game could count, or count twice.
*Decision:* a game cannot be moved or cancelled once it starts. The captain can mark it "not played", which undoes its points, until the first game on a later day locks.

**R-7. Changes to who is playing after lock** (LOCK-6, LOCK-7, TEAM-5, ACC-4)
*Decision:* a player added by the captain counts as Fill unless the captain enters choices. If a player leaves, their place is shown as open and the captain is emailed. Re-running replaces manual changes, after a warning.

**R-8. Two games on one day** (M-10)
If the first game's lineup changes after both have locked, the second was built on old points.
*Decision:* warn the captain and offer to re-run the second game. Don't change it automatically.

**R-9. Changing a team's time zone** (TEAM-6)
*Decision:* games keep their clock time, so 7 PM stays 7 PM.

## Privacy and access

**R-10. Pickup has no access rules** (PICK)
*Decision:* anyone with the join link can see names and the finished teams. Position choices are visible only to that player and the host. A player can edit or remove only their own entry, from the device they joined on, with one entry per device. The host can edit anyone and close the session to new players. Joining includes confirming the player is 18 or older.

**R-11. The privacy rules disagree** (PREF-5, LOCK-8)
The sample reason reveals what teammates chose, which PREF-5 keeps private.
*Decision:* choices, miss points and sub volunteering stay visible only to that player and the captain, including after lock. Reasons never mention other players, for example "Second choice: your first choice was full".

**R-12. Captains leaving, and removed members rejoining** (TEAM-2, TEAM-4, TEAM-5, ACC-4)
*Decision:* a captain must hand over or delete the team before deleting their account. Removing a member resets the invite link.

## Emails

**R-13. Missing emails, and too many** (NOTE-2)
Nobody is told when a game is moved or cancelled, but every small lineup edit emails everyone.
*Decision:* email the team when a game is moved or cancelled. The captain's lineup edits stay private until they press Publish, which sends one email.

## Added after a second review

**R-14. Attendance falling below 5 after lock** (LOCK-5, LOCK-7, LOCK-9)
No lineup is valid for 4 players, so the old one would stay up and still change everyone's points.
*Decision:* the captain can publish "no lineup", and nobody's points or sub appearances change.

## Already fixed

- Email, domain and privacy policy steps moved ahead of the milestones that need them (ROADMAP)
- Access rules now start with pickup, the first milestone that stores names (ROADMAP)
- The two-games-a-day rule moved from milestone 2 to milestone 6 (ROADMAP)
- Answers are refused from the lock time itself, not when the job runs (PREF-4)
- A pickup session can start empty and needs 5 players to make teams (PICK-6)
- Pickup teams are solved together, then players are dealt out at random (M-12, M-13)
- Example 5 lists every player's choices, so a test can repeat it
