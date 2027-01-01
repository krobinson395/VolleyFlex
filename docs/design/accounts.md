# Accounts

How accounts are built. What they must do is in [SPEC.md](../SPEC.md): ACC, TEAM and QUAL. This page covers signing in and what every account page shares. Teams are in [teams.md](teams.md), their games are in [schedule.md](schedule.md), and deleting an account is in [deleting-an-account.md](deleting-an-account.md).

| Step | Requirements |
|---|---|
| 1. Sign-in | ACC-1 (Google), ACC-2, ACC-5 |
| 2. Teams and invites | ACC-3, TEAM-1, TEAM-3, TEAM-4, TEAM-6, TEAM-7 |
| 3. Running a team | TEAM-2, TEAM-5, TEAM-9 |
| 4. Deleting an account | ACC-4, and removing sign-ups that were never finished |

The emailed sign-in link in ACC-1 comes later, together with the other emails, after the launch.

## Settings

Accounts are on only when the server has `ACCOUNTS_ON` set to `true` as well as `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. Otherwise every page below is a 404, and nothing links to it. When they are on, the home page has the button "Dashboard" (see below).

They have been on for the live site since 2026-12-31 (UTC). On 2026-12-30 the owner decided that the privacy policy stays as it is, and that no terms of use, or links to them, are added, because the site is mostly for friends and family. If accounts are ever switched off again, sign-ups and Google also have to go off in the hosted Supabase project, so that nobody can create an account around the site. New projects start with sign-ups and email passwords on.

## The dashboard: `/account`

The owner asked for this on 2026-12-31. The page was called "Your account" before, which didn't make clear that it leads to the teams. It is the landing page for everything about teams, and later parts can add to it.

- **On the home page,** "Dashboard" is the main button. Pickup comes second: under a thin line it says "Just playing today? You don't need an account.", with "Start a pickup session" below it, which looks like a link. The owner asked for this on 2026-12-31 and approved a mockup, because teams are what the site is mainly for. While accounts are off, "Start a pickup session" is the main button, and there is no line or question.
- **Someone who isn't signed in** signs in on this page first. Google leads them back to it. New people then give their name here, as before.
- **The page has this order:** the heading "Dashboard", an invite that is waiting, "Your teams" with "Create a team", and at the very bottom, under a thin line, the small link "Your account". Like the other links there, it ignores taps for half a second after something on the page closes.
- **Each team shows its next game,** under its name, number of players and "Captain": "Next game", the start as a link to the game's page, the location, "vs. Night Owls" if there's an opponent, and the reader's own answer, "You're coming", "You're not coming" or "You haven't answered". It is the first game that hasn't started and isn't cancelled, in the time zone of that team. If the person's teams don't all have the same time zone, each next game also says which one it is, as on the page of a game: "Time zone: …". Without one it says "No games coming up". The owner approved a mockup of this.
- **Without a team,** it says "You're not on a team yet. Create one, or open the invite link from your captain." and "Create a team" is the page's main button, filled like "Dashboard" on the home page. With teams, it is outlined, right under the list.
- **Every other account page** has the link "Dashboard" at the top, where "Your account" was. Links that said "Open your account" now say "Open your dashboard".

## Your account: `/account/profile`

The owner asked for this page on 2026-12-31. It's the part of the site that people need the least, so it isn't on the dashboard anymore.

- It has the heading "Your account", the name with "Change name", "Sign out" and "Delete account". They look and work as they did on the dashboard.
- **After "Sign out", or after deleting the account,** the page stays open and shows what someone sees who isn't signed in: the same text and Google button as on the dashboard. After deleting, it says "Your account is deleted." above that. Google leads back to the dashboard.
- **Someone who hasn't chosen a name yet** does that on the dashboard, where "Sign out" is below the form. They don't have the link "Your account" yet. If they open the page anyway, it says "To see your account, first finish signing up.", with a link to the dashboard, as on "Create a team". "Sign out" isn't on it then, because the dashboard has it.
- **If Supabase doesn't answer,** the page says so and still has "Sign out", like the dashboard. The dashboard leaves out the link "Your account" then.

## Pickup stays separate

The owner wants pickup to work without an account, always (PICK-1, PICK-2).

- Starting, joining and hosting a pickup session never asks anyone to sign in, and works the same whether accounts are on or off.
- Someone who is signed in uses pickup like everyone else. Their name isn't filled in, and nothing links their pickup entry to their account.
- Pickup pages never read, renew or change the sign-in session, and browsers don't even send it there: its cookies belong to `/account` only. So every page that needs an account has an address that starts with `/account`. If signing in breaks, pickup keeps working.
- Accounts get their own tables and functions. The pickup ones don't change.

## Signing in

Google sign-in uses Supabase's standard way, with `@supabase/ssr` and `@supabase/supabase-js`. All of it runs on the server. The browser never gets the database's key, and there is no Supabase code in the pages.

1. `/account` says "An account is for teams that play a season together. You don't need one for pickup." Below that is "Sign in with Google", in the look that Google requires. Under it: "Google will show an address that ends in supabase.co. That's the service we use for signing in."
2. The button asks Supabase for Google's address and sends the browser there. We ask Google only for the name, email address and profile that sign-in needs, and to always let people choose an account, because phones and computers are shared.
3. Google sends the person back through Supabase to `/account/callback`, which exchanges the one-time code for a session and opens `/account`.
4. If they cancel, or the code is wrong, old or from another browser, they are back on `/account` with "You're not signed in. Please try again." Someone who is already signed in, for example after pressing Back, just sees their dashboard.

`/account/callback` always goes to `/account`, and never to an address from the link, so that nobody can use it to send people to another site.

## The session

- It is kept in cookies for `/account` only, that scripts can't read (`HttpOnly`), that are only sent over HTTPS on the live site (`Secure`), and that other sites can't use to act as the person (`SameSite=Lax`).
- `src/proxy.ts` renews it when needed, only for account pages. Pickup pages never read or change it.
- The server checks the session's signature on every request with `getClaims`, and the database checks it again. `getSession` alone is never trusted.
- Account pages are never cached (`private, no-store`).
- If Supabase doesn't answer within 5 seconds, the page says so, with the same message as pickup, and the person stays signed in. The same goes for answers that say nothing about the session: too many requests (429), a wrong key (401), a used-up plan (402) and every error from 500 up. Supabase's own code would keep trying for much longer, or sign people out. The same limit holds for coming back from Google, saving a name and signing out. Signing out always removes the session from this device, also when Supabase doesn't answer.
- It lasts until the person signs out, which is Supabase's rule on the free plan. "Sign out" ends it on this device only.

- The page and the callback also check for themselves that accounts are on, in case `src/proxy.ts` ever misses them.
- For half a second after the name form closes, "Sign out" doesn't react, because it moves to where "Save" was and a double tap would hit it.
- Without scripts, the page says "Turn on JavaScript to use this page."
- "Dashboard" on the home page opens like a normal link, so that the browser shows that it's loading.

## The profile

After the first sign-in, `/account` asks for a display name and the tick "I'm 18 or older". Nothing else works until both are saved, apart from "Sign out", which is always there. The name starts empty: we don't fill in the name from Google, because teammates will see it. Later, "Your account" shows the name, lets the person change it without ticking again, and has "Sign out". If the session has ended before a form is sent, the form says "You're not signed in anymore. Sign in again, then save." with a link, and keeps what was typed. A form only saves for the account it was opened for. If someone else has signed in since, nothing is saved, and it says "Someone else has signed in since you opened this page, so nothing was saved." with a link "Open your dashboard".

The rules for a name are the same as in pickup: 1 to 40 characters after trimming, no control characters, and at least one letter or number.

Table `profiles`: `user_id` (the account in `auth.users`, and deleted with it), `display_name`, `confirmed_adult_at`, `created_at`. Google's name, picture and email address aren't copied into it. Supabase keeps them in `auth.users`, which no visitor and no other user can read.

As in pickup, the table has row level security and no grants. Signed-in users can only run these functions, which find the person from their session and never from an argument. Visitors who aren't signed in can run neither.

| Function | What it does |
|---|---|
| `get_my_profile()` | Gives back your own display name as plain text, or null if you haven't finished signing up |
| `save_my_profile(p_display_name, p_is_adult)` | Creates or changes your own profile. `p_is_adult` has to be true only when there is no profile yet. Refuses with `not_adult`, `invalid_name` or `not_signed_in` |

## Tests

Automated tests can't use a real Google account, so:

- The local database has sign-in turned on, with made-up users that only tests create.
- Browser tests get a session for such a user and put it in the browser's cookies. They check everything after signing in, and that the button leads to the right address with the right details.
- The main pickup story runs signed out with accounts on. No pickup table points to an account, which a database test checks.
- The way back from Google is tested with a code that is used twice, or in another browser than the one that asked.
- The owner tried the real Google button on phones, right after accounts went live.

## Good to know

- Supabase limits sign-ins and renewals to 150 every 5 minutes for each internet address. Because signing in runs on our server, everyone shares its address. That's plenty for fewer than 100 people.
- Someone could use up that limit on purpose. Then nobody can sign in for a few minutes, but nobody is signed out and pickup keeps working. That's acceptable for a site of this size.
- After signing out, a copied session can still work for up to an hour. If Supabase doesn't answer, signing out only removes it from the device.
- Google deletes sign-in keys that nobody has used for six months, after an email to the owner 30 days before.
- The free plan has no backups. The owner decided on 2027-01-01 to launch without copies (see [launch.md](launch.md)).

## Settings for going live

What the live site needs. The owner enters all keys, in the dashboards only. On 2026-12-31 all database tests passed on the hosted database. The Supabase settings for sign-in, addresses and sessions were compared with this list, except for the old shared secret. The owner set up that one, Google Cloud and Vercel.

| Where | Setting |
|---|---|
| Supabase, database | The migrations are loaded, and `npx supabase test db --remote` passes. The Data API exposes only `public` |
| Supabase, sign-in | Google is the only way to sign in. Email, phone, anonymous and all others are off, and so is linking accounts by hand. "Confirm email" is on, in case email is ever used. New sign-ups are on |
| Supabase, addresses | The site URL is `https://volley-flex.vercel.app`. The only redirect URL is `https://volley-flex.vercel.app/account/callback`, without wildcards |
| Supabase, sessions | Refresh tokens rotate and reuse is detected, with an interval of 10 seconds. Access tokens last 1 hour. Tokens are signed with an ES256 key, and the old shared secret is revoked |
| Google Cloud | The only redirect URI is the callback that Supabase shows. Scopes are `openid`, `email` and `profile`. The app is published |
| Vercel | `ACCOUNTS_ON` is `true`, and `SUPABASE_PUBLISHABLE_KEY` holds the publishable key, never a secret one. Both for Production only |

Still to do: sign out once on Vercel with a session that is over an hour old, and reload. Then do the same with deleting an account. Vercel puts the cookies of the proxy and the page together itself, and only there can we see that signing out wins. If it doesn't, signing out needs an address that the proxy skips.

Never run `supabase config push`. It would send the settings for local tests to the hosted project, such as passwords and a made-up Google key.
