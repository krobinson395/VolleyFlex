-- Deleting an account, in docs/design/deleting-an-account.md: who can delete one, that
-- nothing about the person is left, and that everyone else's data is the same (ACC-4,
-- QUAL-3). Two things at the same moment need two connections, so that is in
-- accounts-deleting.spec.ts.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- The first three helpers are the same as in accounts_running_a_team.test.sql.

-- Runs a query the way the API does: with the role and account from the session.
-- Gives back its result, or 'ERROR' and the message.
create function pg_temp.visit(query text, as_role text, account uuid default null)
returns text language plpgsql as $$
declare
  owner_role text := current_setting('role');
  result text;
begin
  perform set_config(
    'request.jwt.claims',
    jsonb_strip_nulls(jsonb_build_object('role', as_role, 'sub', account))::text,
    true
  );
  perform set_config('role', as_role, true);
  execute query into result;
  perform set_config('role', owner_role, true);
  return result;
exception when others then
  return 'ERROR ' || sqlerrm;
end $$;

-- Runs one of the functions for a signed-in user. Gives back 'ok' if it has no result.
create function pg_temp.run(account uuid, call text) returns text language sql as $$
  select case when result = '' then 'ok' else result end
  from pg_temp.visit('select public.' || call, 'authenticated', account) result
$$;
create function pg_temp.create_team(account uuid, name text) returns text language sql as $$
  select pg_temp.run(
    account, format('create_team(p_name => %L, p_time_zone => ''America/Denver'')', name)
  )
$$;

-- The same as the owner of the database, for the function that only the owner can run.
create function pg_temp.delete_account(person uuid) returns text language sql as $$
  select coalesce(nullif(pg_temp.visit(
    format('select public.delete_account(p_user_id => %L)', person), current_user::text
  ), ''), 'ok')
$$;

-- Makes an account with everything that Supabase stores when someone signs in with
-- Google. With a display name, signing up is finished.
create function pg_temp.sign_up(
  email text, name text default null,
  signed_in timestamptz default now(), created timestamptz default now()
) returns uuid language plpgsql as $$
declare
  account uuid := gen_random_uuid();
  session uuid := gen_random_uuid();
  google jsonb := jsonb_build_object('email', email, 'full_name', 'Google ' || email, 'sub', 'google-' || account);
  entry jsonb := jsonb_build_object('actor_id', account, 'actor_name', 'Google ' || email, 'actor_username', email);
begin
  insert into auth.users (id, email, raw_user_meta_data, last_sign_in_at, created_at)
  values (account, email, google, signed_in, created);
  insert into auth.identities (user_id, provider, provider_id, identity_data)
  values (account, 'google', 'google-' || account, google);
  insert into auth.sessions (id, user_id) values (session, account);
  insert into auth.refresh_tokens (token, user_id, session_id) values ('token-' || account, account, session);
  insert into auth.flow_state
    (id, user_id, provider_type, authentication_method, auth_code, code_challenge, provider_access_token)
  values (gen_random_uuid(), account, 'google', 'oauth', 'code-' || account, 'challenge', 'google-token');
  insert into auth.audit_log_entries (id, payload, created_at) select gen_random_uuid(), payload, created
  from unnest(array[
    entry || '{"action": "user_signedup", "log_type": "team", "traits": {"provider": "google"}}',
    entry || '{"action": "token_refreshed", "log_type": "token"}',
    -- From before they changed their address at Google.
    entry || jsonb_build_object('action', 'login', 'actor_username', 'old-' || email),
    -- What someone did to the account in the dashboard.
    jsonb_build_object(
      'action', 'user_modified', 'actor_id', '00000000-0000-0000-0000-000000000000',
      'actor_username', 'service_role', 'traits', jsonb_build_object('user_id', account, 'user_email', email)
    )
  ]) payload;
  if name is not null then
    insert into public.profiles (user_id, display_name, confirmed_adult_at, created_at)
    values (account, name, created, created);
  end if;
  return account;
end $$;

-- Every row of every table about accounts, Supabase's own too.
create function pg_temp.everything() returns table (place text, content text) language plpgsql as $$
declare
  place regclass;
begin
  for place in
    select oid from pg_class
    where relnamespace in ('auth'::regnamespace, 'public'::regnamespace) and relkind = 'r'
  loop
    return query execute format('select %L, to_jsonb(one)::text from %s one', place, place);
  end loop;
end $$;

create temp table people (id uuid, email text);
create function pg_temp.is_about(content text, persons uuid[]) returns boolean language sql as $$
  select exists (
    select from people where id = any (persons)
      and (position(id::text in content) > 0 or position(to_json(email)::text in content) > 0)
  )
$$;

create temp table before (place text, content text);
create function pg_temp.remember() returns void language sql as $$
  truncate before;
  insert into before select * from pg_temp.everything();
$$;
-- What is different since then, apart from everything about these people being gone.
-- Names only the tables, because this also runs on the hosted database.
create function pg_temp.differences(persons uuid[] default '{}') returns text language sql as $$
  with expected as (
    select * from before where not pg_temp.is_about(content, persons)
  ), found as (
    select * from pg_temp.everything()
  ), all_differences as (
    select 'missing from ' || place as what from (select * from expected except all select * from found) missing
    union all
    select 'too many in ' || place from (select * from found except all select * from expected) too_many
  )
  select coalesce(string_agg(what, ', ' order by what), 'none')
  from (select count(*) || ' ' || what as what from all_differences group by all_differences.what) counted
$$;

-- What one of the functions says when it deletes this person, and what else it changed.
create function pg_temp.try_deleting(person uuid, by_owner boolean) returns text language plpgsql as $$
declare
  answer text;
begin
  perform pg_temp.remember();
  answer := case when by_owner then pg_temp.delete_account(person)
    else pg_temp.run(person, 'delete_my_account()') end;
  return answer || ', other differences: ' || pg_temp.differences(array[person]);
end $$;

select no_plan();

select
  pg_temp.sign_up('aster@example.com', 'Aster') as aster,
  pg_temp.sign_up('fen_1@example.com', 'Fen') as fen,
  pg_temp.sign_up('clover@example.com', 'Clover') as clover,
  pg_temp.sign_up('dahlia@example.com') as dahlia,
  pg_temp.sign_up('gorse@example.com', 'Gorse') as gorse,
  pg_temp.sign_up('heather@example.com', 'Heather') as heather,
  pg_temp.sign_up('iris@example.com') as iris,
  -- Easily taken for Fen's address, and with the same name on the team.
  pg_temp.sign_up('stefen_1@example.com', 'Fen') as stefen,
  pg_temp.sign_up('fenx1@example.com', 'Fen') as fenx,
  gen_random_uuid() as nobody
\gset
insert into people select id, email from auth.users;
select pg_temp.create_team(:'aster', 'Falcons') as falcons, pg_temp.create_team(:'stefen', 'Herons') as herons \gset
insert into public.team_members (team_id, user_id) values
  (:'falcons', :'fen'), (:'falcons', :'gorse'), (:'falcons', :'stefen'), (:'falcons', :'fenx'),
  (:'herons', :'fen'), (:'herons', :'aster');
select invite_code as code from public.teams where id = :'falcons' \gset

-- Who is refused

select pg_temp.remember() \g /dev/null
select is(
  pg_temp.visit(call, as_role, case as_role when 'authenticated' then :'fen'::uuid end),
  'ERROR permission denied for function ' || substring(call from 'public\.(\w+)'),
  format('QUAL-3: %s can''t run %s', who, substring(call from 'public\.(\w+)'))
)
from (values
  ('anon', 'visitors', 'select public.delete_my_account()'),
  ('anon', 'visitors', format('select public.delete_account(p_user_id => %L)', :'fen')),
  ('authenticated', 'signed-in users', format('select public.delete_account(p_user_id => %L)', :'fen')),
  ('service_role', 'the site''s secret key', format('select public.delete_account(p_user_id => %L)', :'fen'))
) refused (as_role, who, call);
select is(
  pg_temp.run(null, 'delete_my_account()'), 'ERROR not_signed_in', 'QUAL-3: a session without an account deletes nothing'
);
select is(
  pg_temp.run(:'aster', 'delete_my_account()'), 'ERROR is_captain',
  'ACC-4 TEAM-2: a captain can''t delete their account'
);
select is(
  pg_temp.delete_account(:'aster'), 'ERROR is_captain', 'ACC-4 TEAM-2: the owner can''t delete a captain''s account either'
);
select is(pg_temp.differences(), 'none', 'ACC-4: none of them changed anything');

-- Deleting

select is(
  (select string_agg(distinct place, ', ' order by place) from before where pg_temp.is_about(content, array[:'fen']::uuid[])),
  'auth.audit_log_entries, auth.flow_state, auth.identities, auth.refresh_tokens, auth.sessions, auth.users, profiles, team_members',
  'ACC-4: before that, each of these tables has something about a player'
);
select is(
  pg_temp.try_deleting(person, by_owner), 'ok, other differences: none',
  format(
    'ACC-4 QUAL-3: %s %s, nothing about them is left, and everyone else''s data is the same', who,
    case when by_owner then 'can be deleted by the owner' else 'can delete their account' end
  )
)
from (values
  (:'fen'::uuid, false, 'a player on two teams'),
  (:'clover', false, 'someone without a team'),
  (:'dahlia', false, 'someone without a profile'),
  (:'gorse', true, 'a player'),
  (:'heather', true, 'someone without a team'),
  (:'iris', true, 'someone without a profile')
) people (person, by_owner, who);
select is(
  pg_temp.try_deleting(person, by_owner), 'ok, other differences: none', format('ACC-4: deleting %s does nothing', what)
)
from (values
  (:'fen'::uuid, false, 'your account again'),
  (:'fen', true, 'an account again as the owner'),
  (:'nobody', true, 'an account that never existed')
) again (person, by_owner, what);

-- A session can outlast its account by up to an hour.
select matches(
  coalesce(pg_temp.run(:'fen', call), 'nothing'), answer,
  format('ACC-4 QUAL-3: a session whose account is gone gets nothing from %s', split_part(call, '(', 1))
)
from (values
  ('get_my_profile()', '^ERROR not_signed_in$'),
  ('get_my_teams()', '^\[\]$'),
  (format('get_team(p_team_id => %L)', :'falcons'), '^nothing$'),
  (format('get_invite(p_code => %L)', :'code'), '^ERROR (no_profile|not_signed_in)$'),
  (format('join_team(p_code => %L)', :'code'), '^ERROR (no_profile|not_signed_in)$'),
  ('create_team(p_name => ''Owls'', p_time_zone => ''America/Denver'')', '^ERROR (no_profile|not_signed_in)$'),
  ('save_my_profile(p_display_name => ''Fen'', p_is_adult => true)', '^ERROR not_signed_in$')
) calls (call, answer);
select is(pg_temp.differences(), 'none', 'ACC-4 QUAL-3: such a session changes nothing');

select pg_temp.run(:'aster', format('delete_team(p_team_id => %L)', :'falcons')) \g /dev/null
select is(
  pg_temp.try_deleting(:'aster', false), 'ok, other differences: none',
  'ACC-4 TEAM-9: a captain can delete their account after deleting the only team they lead'
);

-- Sign-ups that were never finished

-- Any that were due before this test would look like differences.
select pg_temp.visit('select public.delete_unfinished_sign_ups()', 'anon') \g /dev/null
create temp table sign_ups as
select place, is_due, what, pg_temp.sign_up('sign-up-' || place || '@example.com', name, signed_in, created) as id
from (values
  (1, true, 'an unfinished one, last signed in just over a day ago', null, now() - interval '24:01', now() - interval '30 days'),
  (2, false, 'an unfinished one, last signed in just under a day ago', null, now() - interval '23:59', now() - interval '30 days'),
  (3, true, 'one that never signed in, created just over a day ago', null, null, now() - interval '24:01'),
  (4, false, 'one that never signed in, created just under a day ago', null, null, now() - interval '23:59'),
  (5, false, 'a finished one, last signed in years ago', 'Bramble', now() - interval '3 years', now() - interval '4 years'),
  (6, false, 'a finished one that never signed in', 'Juniper', null, now() - interval '4 years')
) sign_ups (place, is_due, what, name, signed_in, created);
insert into people select id, 'sign-up-' || place || '@example.com' from sign_ups;
select pg_temp.remember() \g /dev/null

select is(
  pg_temp.visit('select public.delete_unfinished_sign_ups()', 'anon'), '',
  'ACC-4: anyone can start deleting unfinished sign-ups, and it says nothing about them'
);
select is(
  exists (select from auth.users where auth.users.id = sign_ups.id), not is_due,
  format('ACC-4: among the sign-ups, %s is %s', what, case when is_due then 'deleted' else 'kept' end)
)
from sign_ups order by place;
select is(
  pg_temp.differences(array(select id from sign_ups where is_due)), 'none',
  'ACC-4: nothing about the deleted ones is left, and everyone else''s data is the same'
);
select pg_temp.remember() \g /dev/null
select is(
  pg_temp.run(:'stefen', 'delete_unfinished_sign_ups()') || ', differences: ' || pg_temp.differences(),
  'ok, differences: none', 'ACC-4: a signed-in user can start it too, and doing it again does nothing'
);

insert into auth.users (id, email, created_at)
select gen_random_uuid(), 'many-' || number || '@example.com', now() - interval '2 days' from generate_series(1, 103) number;
create function pg_temp.many_after_a_run() returns bigint language sql as $$
  select pg_temp.visit('select public.delete_unfinished_sign_ups()', 'anon');
  select count(*) from auth.users where email like 'many-%';
$$;
select is(pg_temp.many_after_a_run(), 3::bigint, 'ACC-4: one run deletes at most 100 sign-ups');
select is(pg_temp.many_after_a_run(), 0::bigint, 'ACC-4: the next run deletes the rest');
select is(pg_temp.differences(), 'none', 'ACC-4: everyone else''s data is still the same');

select * from finish();
rollback;
