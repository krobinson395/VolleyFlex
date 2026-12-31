# Deleting an account

How step 4 of [accounts](accounts.md) is built: ACC-4 in [SPEC.md](../SPEC.md), and removing sign-ups that were never finished. The rules in [teams.md](teams.md) and [running-a-team.md](running-a-team.md) still apply.

## Decided by the owner

On 2026-12-30:

- Deleting an account is confirmed by typing the word "delete", as for a team. It can't be undone, and there are no backups.
- Someone can sign in with Google and never choose a name or confirm their age. We then hold their Google name and email address for nothing, so such a sign-up is deleted once they haven't signed in for a day. The job runs once a day, so it's usually gone within two days, and later if Vercel misses a run. If they come back later, they just start again.

The spec already decides the rest: a captain must first hand over or delete each team they lead.

## What people see

At the bottom of `/account`, below the name and "Sign out", is the button "Delete account".

**Someone who leads no team** gets a form in its place:

- The warning "This permanently deletes your account and your name, and takes you off your 2 teams. It can't be undone." With one team it says "off your team", and without a team that part is left out.
- The field "Type "delete" to confirm", which works as it does for a team.
- The buttons "Delete account" and "Keep my account".

Afterwards they are signed out, and `/account` says "Your account is deleted." above the button for signing in.

**A captain** gets this instead, with a link to each team and the button "Close": "You lead these teams. Make someone else the captain or delete the team first, and then you can delete your account." With one team it starts with "You lead this team."

**Someone who hasn't chosen a name yet** has no such button. Their sign-up is deleted by itself.

## Rules

- **What goes:** the account at Supabase with the Google name, picture and email address, the display name, the age confirmation, their places on teams, every session on every device, and their entries in Supabase's sign-in log. That log holds the Google name and email address, and deleting an account in the usual way leaves them there.
- **What stays:** the teams they were on, without them. The invite links stay the same, because leaving a team doesn't reset them either.
- **Nobody is told,** as when someone leaves a team.
- **Signing in again** with the same Google account makes a new, empty account.
- **Other devices** can't see or change anything from then on. Opening `/account` there shows the page for signing in, also while the old session would still count, for up to an hour.
- **If things have changed** since the page was opened, for example because someone made them a captain, nothing is deleted, and what a captain sees takes the place of the form, which says why. Being on more or fewer teams than the warning says changes nothing, as long as they lead none.
- **If the answer gets lost,** trying again is safe, and "Keep my account" loads the page again.
- **If the session is gone** when the form is sent, the account can be gone too, for example after a lost answer or from another tab. So the form says "You're not signed in anymore. If you deleted your account, it's gone. If not, sign in again, then delete it." with a link. If someone else is signed in, it ends with "so nothing was deleted."
- **An invite that is waiting** on `/account` is put away too, as when signing out.
- The form only acts for the account it was opened for, and repeated taps never send it or press what appears next.
- **Pickup** isn't touched. Its entries have no link to an account, and are deleted with their session.
- **Past lineups** will show "Former player". They come in milestone 6, which has to store them so that they don't stop an account from being deleted.

## Functions

A new migration adds these, and no tables. It also makes `get_my_profile()` refuse with `not_signed_in` when the account is gone, so that it can be told apart from a sign-up that isn't finished.

| Function | Who can run it | What it does |
|---|---|---|
| `delete_my_account()` | Signed-in users | Deletes your own account. Refuses with `is_captain` or `not_signed_in`. Does nothing if the account is already gone. Also works without a profile |
| `delete_unfinished_sign_ups()` | Everyone | Deletes accounts without a profile whose last sign-in is over a day ago, at most 100 at a time. Says nothing about what it deleted |
| `delete_account(p_user_id)` | Only the owner, in the Supabase dashboard | What the other two use. Also for someone who asks by email because they can't sign in anymore. Refuses captains too |

- The functions find the person from their session, never from an argument, so nobody can delete someone else.
- **When someone asks by email,** the owner first writes to the address that is stored with that account, and deletes it only after an answer from there. Anyone can pretend to be someone else in an email. `delete_account` also says nothing if the ID is wrong, so check afterwards that the account is gone.
- No secret key is needed. Supabase's own way of deleting accounts needs one that gets around every access rule, and the site would have to hold it.
- The database keeps refusing to delete an account that is still on a team in any other way, for example in the dashboard. So a team can't lose its captain by accident.
- Deleting locks the profile first. `hand_over_team` already locks the new captain's profile, and now also refuses with `player_unavailable` if it's gone. So nobody can become a captain while their account is being deleted.
- Someone who finishes signing up at the same moment as the daily job isn't deleted.

## The daily job

`GET /api/delete-unfinished-sign-ups` runs the second function. One daily job in `vercel.json` calls it. Like the address for closed pickup sessions, it needs no secret, because it only deletes what is due. It answers 204 when it worked, 500 when it didn't, and 404 while accounts are off.

It is separate from pickup's, so that neither can stop the other. It has no backup job on GitHub: if it fails for a day, the next one catches up. Before switching accounts off for good, run `delete_unfinished_sign_ups()` in the dashboard, because the address doesn't answer then.

## Checked on the hosted database

Supabase's documentation doesn't say whether the hosted database lets functions like these delete accounts and entries in the sign-in log. On 2026-12-30 we looked at its rights without changing or reading anyone's data. They are the same as on the local database, and everything that belongs to an account there is deleted with it, apart from the log and `auth.flow_state`, which holds sign-ins that are under way. The functions delete those two themselves.

## Tests

- **Database:** each function as a captain, a player, someone without a team, someone without a profile, and a visitor who isn't signed in. Nothing about the person is left in any table, including Supabase's own, and everyone else's data is the same. Unfinished sign-ups just under and over a day old. At the same moment: being made captain, joining a team, being removed, and finishing signing up.
- **Browser:** a player deletes their account, their team no longer lists them, and signing in again starts from nothing. A captain is sent to their teams first, and can delete the account after handing over. A second device, lost answers and repeated taps. Phone width, light and dark.
- **On the hosted database, before accounts go live:** the database tests, as for every migration.
