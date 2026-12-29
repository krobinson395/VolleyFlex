# Matching rules

These rules decide who plays where. They apply to 5 to 14 attending players per team.

## Lineup places

| Attending | Setter | Outside | Middle | Opposite | Libero | Subs |
|---|---|---|---|---|---|---|
| 5 | 1 | 2 | 2 | – | – | 0 |
| 6 | 1 | 2 | 2 | 1 | – | 0 |
| 7 | 1 | 2 | 2 | 1 | 1 | 0 |
| 8 to 14 | 1 | 2 | 2 | 1 | 1 | attending minus 7 |

- **M-1** Every starting place must be filled, and every attending player gets exactly one place.
- **M-2** Each team can have at most 3 subs at Outside, 3 at Middle, 1 at Opposite and 1 at Libero. Setter never has a sub.

## How a result counts

| Result | Counts as | Miss points after the game |
|---|---|---|
| Got their first choice | First choice | Reset to 0 |
| Got their second choice | Top two | +1 |
| Second choice was Fill, and got anything but their first choice | Top two | +1 |
| Got neither choice | Outside top two | +3 |
| Chose Fill alone | Top two | No change |
| Did not attend, or the game was cancelled or had no lineup | – | No change |

- **M-3** A first or second choice counts the same whether the player is a starter or a sub.
- **M-4** Miss points and sub appearances belong to a player on one team, and do not carry over between teams. A sub appearance is counted at game start for each player who is a sub in the final lineup. Both reset to 0 when the captain starts a new season.
- **M-5** A choice that isn't in the day's lineup, such as Libero with 6 players, is replaced before matching:
  - If it was the second choice, it becomes Fill.
  - If it was the first choice, the second choice moves up to first, and Fill becomes the second. Getting the moved-up choice leaves miss points unchanged. Anything else adds 1.
  - If no specific position is left, the player counts as Fill alone.

## Priority

**M-6** A player's priority is:

`1 + miss points + 4 if they are willing to be a sub and more than 7 players are attending`

## Choosing the lineup

**M-7** Compare all valid lineups using these steps in order. A later step only breaks ties left by the earlier ones.

1. Fewest players outside their top two.
2. Lowest total priority among players outside their top two, so people who missed out recently are protected.
3. Highest score, where the score is the total priority of players who get their first choice, minus 4 for each sub who did not volunteer. Players who chose Fill alone add nothing.
4. Lowest total of past sub appearances among the chosen subs, so the job is shared.
5. Subs spread evenly: the lowest total, across positions, of the number of subs squared divided by the number of starting places.
6. A random pick seeded by the game's ID.

**M-8** The same inputs always give the same lineup. Re-running changes nothing unless attendance, choices or history changed.

**M-9** The result must be the true best lineup under M-7, not an approximation. This is an assignment problem, so it can be solved exactly and quickly. Take care with number size: folding all the steps into one ordinary JavaScript number would lose precision.

**M-10** If a team has two games on one day, match them in start order. The second uses the miss points and sub appearances expected from the first. LOCK-12 in [SPEC.md](SPEC.md) covers later changes to the first game.

### Why these rules

**The penalty of 4 in step 3** matches the sub bonus in M-6. Across 3,711 random groups, volunteering never cost a player their first choice, and neither did extra miss points. An earlier version always filled sub places from volunteers first. It kept one volunteer who wanted Setter out of that position for a whole simulated season.

The cost is that a non-volunteer is sometimes subbed although enough volunteers are attending.

**The sub limits in M-2** stop a popular position from filling up with people who barely play. They cost some first choices on large teams:

| Attending | Volunteers who got their first choice | Others who got their first choice | Games where a non-volunteer was subbed despite enough volunteers |
|---|---|---|---|
| 8 | 89% (89% without limits) | 67% (67%) | 7% (7%) |
| 10 | 88% (90%) | 67% (69%) | 11% (10%) |
| 12 | 86% (91%) | 67% (72%) | 27% (20%) |
| 14 | 80% (90%) | 65% (75%) | 47% (28%) |

These come from 2,000 simulated games per size, with 30% of players volunteering at 8 and 50% at larger sizes. Real teams will differ.

## Pickup mode

- **M-11** Split players into the chosen number of teams, with sizes as equal as possible. Each team needs 5 to 14 players and uses the table above for its size.
- **M-12** Fill the places on all teams in one calculation using M-7, with every player's miss points and past sub appearances set to 0. The sub limits apply to each team. The sub bonus applies if any team has more than 7 players.
- **M-13** After positions are decided, players are dealt to teams at random, keeping each team's lineup complete. Subs at the same position go to different teams where possible, but no one's position changes to achieve this. Re-running in pickup uses a new seed for both random ties and dealing, so the host can reshuffle.
- **M-14** Suggested number of teams: 1 for fewer than 10 players, 2 for 10 to 17, then one team per 6 players, rounded down.

## Worked examples

A prototype produced these results. For every example except the season, listing every lineup confirmed the best ones. Where several tie, the example says so, and tests should accept any of them.

Base group of 7, all with 0 miss points and nobody willing to sub:

| Player | First | Second |
|---|---|---|
| Ana | Outside | Middle |
| Ben | Outside | Opposite |
| Cam | Outside | Middle |
| Dee | Middle | Outside |
| Eli | Middle | Opposite |
| Fay | Setter | Libero |
| Gus | Libero | Fill |

**Example 1: the base group.** Ana and Cam get Outside, Ben gets Opposite, Dee and Eli get Middle, Fay gets Setter and Gus gets Libero. Six players get their first choice, and Ben gets his second.

**Example 2: Ben has 2 miss points.** Ben now gets Outside. Whether Ana or Cam gets the other Outside place is a random tie. The one who misses out plays Middle, and Eli moves to Opposite. Five players get their first choice, because Ben's priority of 3 outweighs the two others who move.

**Example 3: Hal joins, wants Middle then Outside, and is willing to sub.** Hal is the sub at Middle, and everyone else plays as in Example 1. Ben is the only player without his first choice.

**Example 4: Hal joins, wants Opposite then Outside, and nobody is willing to sub.** All 8 players get their first choice. Ana, Ben and Cam share Outside, and a random tie decides which of them is the sub.

**Example 5: a season.** Seven players make the same choices every game: Setter then Outside (two players), Setter then Middle, Outside then Middle, Middle then Outside, Opposite then Outside, and Libero then Middle. Over 9 games, each of the three who want Setter plays it 2 to 4 times. This held in all 200 simulated seasons. An exact 3-3-3 split is not guaranteed, because each lineup also weighs the other players' choices.

**Example 6: Hal joins, wants Setter then Outside, is willing to sub and has 1 miss point.** Hal gets Setter, Fay moves to Libero and Gus to Opposite. Ana, Ben and Cam share Outside, and a random tie decides which of them is the sub.

**Example 7: 6 players, so no Libero.** Xan wants Setter then Fill and has 1 miss point. Yui wants Setter then Libero. Ana and Cam want Outside then Middle, Dee wants Middle then Outside, and Eli wants Middle then Opposite. Xan gets Setter, and Yui, whose Libero choice became Fill, gets Opposite. Everyone else gets their first choice.

## Required checks

The engine's tests must cover:

- The worked examples
- Comparison with an exhaustive search of every lineup, for random groups of 5 to 8 players
- Comparison with a second, independently written exact method for random groups of 9 to 14 players, including groups that reach the sub limits, such as nine players wanting Outside
- Valid lineups for random groups of every size from 5 to 14
- Adding miss points to a player never costs them their first choice
- Volunteering to sub never costs a player their first choice
- Across at least 2,000 random 8-player games, with choices and volunteering assigned at random, volunteers get their first choice at least 10 percentage points more often than others
- The sub limits in M-2 and the replaced choices in M-5
- The same inputs always give the same lineup, whatever order the players are listed in
