-- Teams and invites, in docs/design/teams.md: who can create, see, join and change a
-- team (ACC-3, TEAM-1, TEAM-3, TEAM-4, TEAM-6, TEAM-7, QUAL-3). Two people at the same
-- moment need two connections, so that is in accounts-teams.spec.ts.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- As if lineups are switched off, because the roster has more in it when they're on.
update public.lock_settings set site_address = null;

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
  -- Only a query has a result to keep.
  if query ~* '^\s*select\M' then execute query into result; else execute query; end if;
  perform set_config('role', owner_role, true);
  return result;
exception when others then
  return 'ERROR ' || sqlerrm;
end $$;

-- As the database's owner, so that a missing table is a failed test and doesn't stop
-- the others.
create function pg_temp.as_owner(query text) returns text language sql as $$
  select pg_temp.visit(query, current_user::text)
$$;

-- Runs one of the functions for a signed-in user. Gives back 'ok' if it has no result.
create function pg_temp.run(account uuid, call text) returns text language sql as $$
  select case when result = '' then 'ok' else result end
  from pg_temp.visit('select public.' || call, 'authenticated', account) result
$$;

-- Named arguments, because that is how the API passes them.
create function pg_temp.create_team(account uuid, name text, zone text default 'America/Denver')
returns text language sql as $$
  select pg_temp.run(account, format('create_team(p_name => %L, p_time_zone => %L)', name, zone))
$$;
create function pg_temp.save_team(account uuid, team text, name text, zone text default 'America/Denver')
returns text language sql as $$
  select pg_temp.run(account, format(
    'save_team(p_team_id => %L, p_name => %L, p_time_zone => %L)', team, name, zone
  ))
$$;
create function pg_temp.reset_invite(account uuid, team text) returns text language sql as $$
  select pg_temp.run(account, format('reset_invite(p_team_id => %L)', team))
$$;

-- The three that give back JSON. An error becomes {"error": "ERROR ..."}, and a key
-- without a value counts as missing.
create function pg_temp.look(account uuid, call text) returns jsonb language sql as $$
  select case when result like 'ERROR%' then jsonb_build_object('error', result)
    else jsonb_strip_nulls(result::jsonb) end
  from pg_temp.run(account, call) result
$$;
create function pg_temp.team(account uuid, team text) returns jsonb language sql as $$
  select pg_temp.look(account, format('get_team(p_team_id => %L)', team))
$$;
create function pg_temp.invite(account uuid, code text) returns jsonb language sql as $$
  select pg_temp.look(account, format('get_invite(p_code => %L)', code))
$$;
create function pg_temp.my_teams(account uuid) returns jsonb language sql as $$
  select case jsonb_typeof(result) when 'array' then result else jsonb_build_array(result) end
  from pg_temp.look(account, 'get_my_teams()') result
$$;

-- The clock stands still inside a test and players are listed in joining order, so this
-- first makes everyone who joined before a minute older.
create function pg_temp.join_team(account uuid, code text) returns text language plpgsql as $$
begin
  perform pg_temp.as_owner(
    'update public.team_members set joined_at = joined_at - interval ''1 minute'''
  );
  return pg_temp.run(account, format('join_team(p_code => %L)', code));
end $$;

-- Such as 'Aster (captain), Bramble (you)'.
create function pg_temp.players(team jsonb) returns text language sql as $$
  select string_agg(
    player ->> 'name'
      || case when (player ->> 'isCaptain')::boolean then ' (captain)' else '' end
      || case when (player ->> 'isYou')::boolean then ' (you)' else '' end,
    ', ' order by place
  )
  from jsonb_array_elements(team -> 'players') with ordinality players (player, place)
$$;

create function pg_temp.new_account(name text default null) returns uuid language plpgsql as $$
declare
  account uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values (account, account || '@example.com');
  if name is not null then
    insert into public.profiles (user_id, display_name, confirmed_adult_at) values (account, name, now());
  end if;
  return account;
end $$;

-- Tries a change as the database's owner, whom no function stops, and always takes it
-- back. The rules can wait until the end of a transaction, so this makes them check now.
create function pg_temp.try_change(change text) returns text language plpgsql as $$
begin
  execute change;
  set constraints all immediate;
  raise exception 'allowed';
exception when others then
  return sqlerrm;
end $$;

select no_plan();

select
  pg_temp.new_account('Aster') as aster, pg_temp.new_account('Bramble') as bramble,
  pg_temp.new_account('Clover') as clover, pg_temp.new_account('Dahlia') as dahlia,
  pg_temp.new_account() as unnamed
\gset
select gen_random_uuid() as nowhere \gset

-- The tables

select is(
  (select relrowsecurity from pg_class where oid = to_regclass('public.' || name)), true,
  format('QUAL-3: the table %s has row level security', name)
)
from unnest(array['teams', 'team_members']) name;

-- Creating a team

select pg_temp.create_team(:'aster', '  Falcons ') as falcons \gset
select matches(
  :'falcons'::text, '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$',
  'TEAM-1: a signed-in user can create a team, and gets its ID back'
);
select pg_temp.team(:'aster', :'falcons') ->> 'inviteCode' as code \gset
\if :{?code}
\else
  \set code missing
\endif
select is(
  pg_temp.team(:'aster', :'falcons') - 'id' - 'inviteCode',
  '{"name": "Falcons", "timeZone": "America/Denver", "isCaptain": true, "lineupTime": {"when": "day", "time": "08:00"},
    "players": [{"name": "Aster", "isCaptain": true, "isYou": true}]}',
  'TEAM-1 TEAM-6 LOCK-1: they are its captain and first player, and it has the name and time zone they gave, and 8:00 AM that day'
);
select matches(
  :'code'::text, '^[A-Za-z0-9_-]{20,}$',
  'TEAM-4: the captain gets an invite code that fits in a link and can''t be guessed'
);

-- The invite

select is(
  pg_temp.invite(:'bramble', :'code'),
  '{"teamName": "Falcons", "captainName": "Aster", "isFull": false}',
  'TEAM-7: with the invite code, someone sees the names of the team and its captain, and not its ID'
);
select is(pg_temp.team(:'bramble', :'falcons'), null, 'TEAM-7: looking at an invite doesn''t join');

select is(pg_temp.join_team(:'bramble', :'code'), :'falcons', 'TEAM-4: joining gives back the team''s ID');
select is(pg_temp.join_team(:'clover', :'code'), :'falcons', 'TEAM-4: the same code works for the next person');
select is(
  pg_temp.team(:'bramble', :'falcons') - 'id' - 'lineupTime',
  '{"name": "Falcons", "timeZone": "America/Denver", "isCaptain": false, "players": [
    {"name": "Aster", "isCaptain": true, "isYou": false},
    {"name": "Bramble", "isCaptain": false, "isYou": true},
    {"name": "Clover", "isCaptain": false, "isYou": false}]}',
  'TEAM-4 TEAM-7: a player sees everyone in the order they joined, and not the invite code'
);
select is(
  pg_temp.invite(:'bramble', :'code') ->> 'teamId', :'falcons',
  'TEAM-4: the invite tells someone who is on the team already which one it is'
);
select is(
  pg_temp.invite(:'dahlia', :'code'),
  '{"teamName": "Falcons", "captainName": "Aster", "isFull": false}',
  'TEAM-7: the invite holds nothing about the other players'
);

select pg_temp.as_owner('select jsonb_agg(to_jsonb(m) order by m.user_id) from public.team_members m') as before \gset
select is(
  pg_temp.run(account, format('join_team(p_code => %L)', :'code')), :'falcons',
  format('TEAM-4: joining again as the %s gives back the team''s ID', who)
)
from (values (:'aster'::uuid, 'captain'), (:'bramble', 'player')) people (account, who);
select is(
  pg_temp.as_owner('select jsonb_agg(to_jsonb(m) order by m.user_id) from public.team_members m'),
  :'before', 'TEAM-4: joining again changes nothing'
);

-- Codes that lead nowhere

select is(
  coalesce(pg_temp.invite(:'dahlia', wrong)::text, 'null') || ', ' || pg_temp.run(
    :'dahlia', format('join_team(p_code => %L)', wrong)
  ),
  'null, ERROR invite_unavailable',
  format('TEAM-4: %s is no invite code', what)
)
from (values
  (null, 'nothing'),
  ('', 'an empty text'),
  ('no-such-code', 'a made-up code'),
  (:'falcons', 'the team''s ID'),
  (:'code' || ' ', 'the code with a space after it'),
  (repeat('q', 100000), 'a huge text')
) codes (wrong, what);

-- Changing a team, and who can't

select pg_temp.create_team(:'dahlia', 'Falcons', 'Asia/Kolkata') as others \gset
select pg_temp.team(:'dahlia', :'others') as others_before \gset
select isnt(
  pg_temp.team(:'dahlia', :'others') ->> 'inviteCode', :'code', 'TEAM-4: every team has a code of its own'
);
select is(
  pg_temp.save_team(:'aster', :'falcons', ' Night Owls ', 'Europe/London'), 'ok',
  'TEAM-6: the captain can change the name and time zone'
);
select is(
  pg_temp.team(:'aster', :'falcons') - 'id' - 'players',
  jsonb_build_object(
    'name', 'Night Owls', 'timeZone', 'Europe/London', 'isCaptain', true, 'inviteCode', :'code'::text,
    'lineupTime', '{"when": "day", "time": "08:00"}'::jsonb
  ),
  'TEAM-6: the new name and time zone are stored, and the invite code stays'
);

select is(
  pg_temp.save_team(account, team, 'Taken Over') || ', ' || pg_temp.reset_invite(account, team),
  'ERROR team_unavailable, ERROR team_unavailable',
  format('TEAM-4 TEAM-6: %s can''t change a team or reset its link', what)
)
from (values
  (:'bramble'::uuid, :'falcons', 'a player who isn''t the captain'),
  (:'dahlia', :'falcons', 'the captain of another team'),
  (:'aster', :'nowhere', 'someone with a made-up ID'),
  (:'aster', null, 'someone without an ID')
) attempts (account, team, what);
select ok(
  pg_temp.team(:'dahlia', team) is null, format('TEAM-7: someone outside the team gets nothing for %s', what)
)
from (values
  (:'falcons', 'a real team'), (:'nowhere', 'a made-up ID'), (null, 'a missing ID')
) teams (team, what);

-- Resetting the link

select is(pg_temp.reset_invite(:'aster', :'falcons'), 'ok', 'TEAM-4: the captain can reset the link');
select coalesce(pg_temp.team(:'aster', :'falcons') ->> 'inviteCode', 'missing') as new_code \gset
select matches(
  :'new_code'::text, '^(?!' || :'code' || '$)[A-Za-z0-9_-]{20,}$', 'TEAM-4: a reset gives a new code'
);
select is(
  coalesce(pg_temp.invite(account, :'code')::text, 'null'), 'null',
  format('TEAM-4: after a reset the old code shows nothing to %s', who)
)
from (values (:'dahlia'::uuid, 'someone new'), (:'bramble', 'a player')) people (account, who);
select is(
  pg_temp.join_team(:'dahlia', :'code'), 'ERROR invite_unavailable', 'TEAM-4: after a reset nobody can join with the old code'
);
select is(
  pg_temp.players(pg_temp.team(:'aster', :'falcons')), 'Aster (captain) (you), Bramble, Clover',
  'TEAM-4: after a reset everyone is still on the team'
);
select is(pg_temp.team(:'dahlia', :'others'), :'others_before'::jsonb, 'TEAM-4 TEAM-6: other teams stay as they were');
select is(pg_temp.join_team(:'dahlia', :'new_code'), :'falcons', 'TEAM-4: the new code works');

-- Several teams, and names

select is(
  (select jsonb_agg(team order by team ->> 'name') from jsonb_array_elements(pg_temp.my_teams(:'dahlia')) team),
  jsonb_build_array(
    jsonb_build_object('id', :'others'::text, 'name', 'Falcons', 'playerCount', 1, 'isCaptain', true, 'timeZone', 'Asia/Kolkata'),
    jsonb_build_object('id', :'falcons'::text, 'name', 'Night Owls', 'playerCount', 4, 'isCaptain', false, 'timeZone', 'Europe/London')
  ),
  'ACC-3: someone can lead one team and play on another, and sees both'
);
select pg_temp.run(:'bramble', 'save_my_profile(p_display_name => ''Aster'', p_is_adult => true)') \g /dev/null
select is(
  pg_temp.players(pg_temp.team(:'dahlia', :'falcons')), 'Aster (captain), Aster, Clover, Dahlia (you)',
  'TEAM-7: a team shows the names people have now, also when two are the same'
);
select ok(
  outputs like '%Night Owls%' and outputs not like '%@%' and not exists (
    select from auth.users where position(id::text in outputs) > 0
  ),
  'ACC-5: nobody gets an email address or an account ID'
)
from concat(
  pg_temp.team(:'aster', :'falcons'), pg_temp.team(:'bramble', :'falcons'), pg_temp.my_teams(:'dahlia'),
  pg_temp.invite(:'dahlia', :'new_code'), pg_temp.invite(pg_temp.new_account('Fern'), :'new_code')
) outputs;

-- Names and time zones. The rules for a name are the same as in accounts_profiles.test.sql.

select pg_temp.team(:'dahlia', :'others') as others_before \gset
select is(
  pg_temp.create_team(:'dahlia', name, zone) || ', ' || pg_temp.save_team(:'dahlia', :'others', name, zone),
  format('ERROR %1$s, ERROR %1$s', error),
  format('%s cannot be %s', case error when 'invalid_name' then 'TEAM-1: a name' else 'TEAM-6: a time zone' end, what)
)
from (
  select name, 'America/Denver', 'invalid_name', what
  from (values
    (null, 'missing'),
    ('   ', 'only spaces'),
    (repeat('q', 41), '41 characters'),
    (E'Night\nOwls', 'split by a new line'),
    (E'Night\u0085Owls', 'hiding a C1 control character'),
    (E'\u200b\u200b', 'only invisible characters'),
    ('...', 'only punctuation')
  ) names (name, what)
  union all
  select 'Falcons', zone, 'invalid_time_zone', what
  from (values
    (null, 'missing'),
    ('', 'empty'),
    ('Mars/Olympus', 'made up'),
    ('America/Nowhere', 'a place that doesn''t exist'),
    ('Denver', 'only part of a name'),
    ('-07:00', 'an offset'),
    ('UTC+7', 'an offset from UTC'),
    ('<-07>7', 'an offset the way Postgres writes it'),
    ('UTC', 'UTC'),
    ('Etc/GMT+7', 'an offset that is written like a place'),
    ('MST', 'an abbreviation'),
    ('posix/America/Denver', 'a name that only the database knows')
  ) zones (zone, what)
) attempts (name, zone, error, what);
select is(pg_temp.team(:'dahlia', :'others'), :'others_before'::jsonb, 'TEAM-6: a refused change leaves the team as it was');
select is(jsonb_array_length(pg_temp.my_teams(:'dahlia')), 2, 'TEAM-1: a refused team isn''t created');

select is(
  pg_temp.save_team(:'dahlia', :'others', name, zone) || ': '
    || (pg_temp.team(:'dahlia', :'others') ->> 'name') || ', '
    || (pg_temp.team(:'dahlia', :'others') ->> 'timeZone'),
  format('ok: %s, %s', name, zone),
  format('TEAM-1 TEAM-6: %s in %s is allowed', what, zone)
)
from (values
  (repeat('é', 40), 'a name of 40 accented characters', 'America/Phoenix'),
  ('7', 'a number', 'Pacific/Honolulu'),
  ('<b>花</b> & "Co"', 'a name with HTML and other alphabets', 'America/Argentina/Buenos_Aires'),
  -- Browsers still use the old name for this one.
  ('Falcons', 'a name that another team had', 'Asia/Calcutta')
) names (name, what, zone);

-- Without a profile, an account or a session

select matches(
  pg_temp.run(:'unnamed', call), '^ERROR ' || refusal || '$',
  format('ACC-2: without a profile, %s is refused', split_part(call, '(', 1))
)
from (values
  ('create_team(p_name => ''Falcons'', p_time_zone => ''America/Denver'')', 'no_profile'),
  (format('join_team(p_code => %L)', :'new_code'), 'no_profile'),
  -- "Nothing else works until both are saved", in docs/design/accounts.md.
  (format('get_invite(p_code => %L)', :'new_code'), 'no_profile'),
  (format('save_team(p_team_id => %L, p_name => ''Fen'', p_time_zone => ''America/Denver'')', :'falcons'),
    '(team_unavailable|no_profile)'),
  (format('reset_invite(p_team_id => %L)', :'falcons'), '(team_unavailable|no_profile)')
) calls (call, refusal);
select ok(
  coalesce(pg_temp.run(:'unnamed', call), 'null') in ('null', '[]', 'ERROR no_profile'),
  format('ACC-2: without a profile, %s gives nothing', split_part(call, '(', 1))
)
from unnest(array[format('get_team(p_team_id => %L)', :'falcons'), 'get_my_teams()']) call;

create temp table calls (call text, is_reading boolean);
insert into calls values
  ('create_team(p_name => ''Falcons'', p_time_zone => ''America/Denver'')', false),
  (format('join_team(p_code => %L)', :'new_code'), false),
  (format('save_team(p_team_id => %L, p_name => ''Fen'', p_time_zone => ''America/Denver'')', :'falcons'), false),
  (format('reset_invite(p_team_id => %L)', :'falcons'), false),
  (format('get_invite(p_code => %L)', :'new_code'), true),
  (format('get_team(p_team_id => %L)', :'falcons'), true),
  ('get_my_teams()', true);
select is(
  pg_temp.visit('select public.' || call, 'anon'),
  'ERROR permission denied for function ' || split_part(call, '(', 1),
  format('QUAL-3: visitors can''t run %s', split_part(call, '(', 1))
)
from calls;
select ok(
  coalesce(pg_temp.run(null, call), 'null') = any (
    array['ERROR not_signed_in'] || case when is_reading then array['null', '[]'] end
  ),
  format('QUAL-3: a session without an account gets nothing from %s', split_part(call, '(', 1))
)
from calls;

-- Straight to the tables, as visitors and as the captain.
select is(
  pg_temp.visit(query, role, case role when 'authenticated' then :'aster'::uuid end),
  'ERROR permission denied for table ' || name,
  format('QUAL-3: %s can''t %s %s', role, split_part(query, ' ', 1), name)
)
from unnest(array['anon', 'authenticated']) role
cross join unnest(array['teams', 'team_members']) name
cross join unnest(array[
  format('select count(*) from public.%s', name),
  format('insert into public.%s default values', name),
  case name when 'teams' then 'update public.teams set name = ''Fen'''
    else 'update public.team_members set joined_at = now()' end,
  format('delete from public.%s', name)
]) query;
select is(
  pg_temp.players(pg_temp.team(:'aster', :'falcons')), 'Aster (captain) (you), Aster, Clover, Dahlia',
  'QUAL-3: none of them changed the team'
);

-- 14 players

select pg_temp.join_team(pg_temp.new_account('Player ' || number), :'new_code')
from generate_series(5, 13) number \g /dev/null
select is(
  pg_temp.invite(:'bramble', :'new_code') ->> 'isFull', 'false', 'TEAM-3: a team with 13 players isn''t full'
);
select is(
  pg_temp.join_team(pg_temp.new_account('Player 14'), :'new_code'), :'falcons', 'TEAM-3: a 14th player can join'
);
select pg_temp.new_account('Late') as late \gset
select is(pg_temp.join_team(:'late', :'new_code'), 'ERROR team_full', 'TEAM-3: a 15th player can''t join');
select is(
  pg_temp.invite(:'late', :'new_code'),
  '{"teamName": "Night Owls", "captainName": "Aster", "isFull": true}',
  'TEAM-3: the invite says that the team is full'
);
select is(
  pg_temp.join_team(:'bramble', :'new_code'), :'falcons',
  'TEAM-3: someone on a full team who joins again gets its ID, and not that it is full'
);
select is(
  jsonb_array_length(pg_temp.team(:'aster', :'falcons') -> 'players'), 14, 'TEAM-3: the full team has 14 players'
);

-- 10 teams

create temp table led as
select number, pg_temp.create_team(:'clover', 'Team ' || number) as team from generate_series(1, 11) number;
select is(
  (select string_agg(number || ' ' || team, ', ') from led where team like 'ERROR%'), '11 ERROR too_many_teams',
  'TEAM-1: someone who also plays on another team can lead 10 teams, and not 11'
);
select is(
  jsonb_array_length(pg_temp.my_teams(:'clover')), 11, 'TEAM-1: the refused team isn''t there'
);
select is(
  (
    select count(*) from led where pg_temp.join_team(
      :'late', pg_temp.team(:'clover', team) ->> 'inviteCode'
    ) = team
  ),
  10::bigint, 'ACC-3: someone can play on 10 teams of others'
);
select isnt(
  left(pg_temp.create_team(:'late', 'Team 11'), 5), 'ERROR', 'ACC-3 TEAM-1: and still lead one of their own'
);
select is(
  pg_temp.join_team(:'clover', pg_temp.team(:'dahlia', :'others') ->> 'inviteCode'), :'others',
  'ACC-3: someone who leads 10 teams can still join another'
);

-- What the tables themselves refuse. :late is in "Team 11", and not in "others".

select is(
  pg_temp.try_change(format(change, :'others', :'late')), 'allowed',
  'TEAM-1: the tables take a team together with its captain as a player'
)
from (values ($$
  with team as (
    insert into public.teams (id, name, time_zone, captain_id, invite_code)
    select gen_random_uuid(), name, time_zone, '%2$s', reverse(invite_code)
    from public.teams where id = '%1$s'
    returning id, captain_id
  )
  insert into public.team_members (team_id, user_id, joined_at) select id, captain_id, now() from team
$$)) changes (change);
select matches(
  pg_temp.try_change(format(change, :'others', :'late', :'unnamed')),
  '^(?!.*does not exist).*(violates|captain|profile)',
  format('TEAM-1 QUAL-3: the tables refuse %s', what)
)
from (values
  ($$
    insert into public.teams (id, name, time_zone, captain_id, invite_code)
    select gen_random_uuid(), name, time_zone, '%2$s', reverse(invite_code)
    from public.teams where id = '%1$s'
  $$, 'a new team whose captain isn''t a player'),
  ('update public.teams set captain_id = null where id = ''%1$s''', 'a team without a captain'),
  ('update public.teams set captain_id = ''%2$s'' where id = ''%1$s''', 'a captain who isn''t on the team'),
  ('delete from public.team_members m using public.teams t
    where t.id = ''%1$s'' and m.team_id = t.id and m.user_id = t.captain_id', 'a captain leaving the team'),
  ('insert into public.team_members (team_id, user_id, joined_at) values (''%1$s'', ''%3$s'', now())',
    'a player without a profile'),
  ('insert into public.team_members (team_id, user_id, joined_at)
    select team_id, user_id, now() from public.team_members where team_id = ''%1$s'' limit 1',
    'the same player twice')
) changes (change, what);

-- Only the functions in accounts_deleting.test.sql can do this, so that a team can't lose
-- its captain by accident.
select matches(
  pg_temp.try_change(format('delete from auth.users where id = %L', account)), 'violates',
  format('TEAM-1 ACC-4: the account of a %s can''t be deleted directly', who)
)
from (values (:'dahlia'::uuid, 'captain'), (:'bramble', 'player')) people (account, who);

select is_empty(
  $$
    select conrelid::regclass, confrelid::regclass
    from pg_constraint
    where contype = 'f' and conrelid::regclass::text ~ '^(public\.)?team'
      and confrelid::regclass::text ~ 'pickup_'
  $$,
  'PICK-1: no team table points to pickup'
);

select * from finish();
rollback;
