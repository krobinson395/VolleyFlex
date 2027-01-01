-- Running a team, in docs/design/running-a-team.md: who can leave a team, remove a
-- player, hand over the captain role and delete the team (TEAM-2, TEAM-5, TEAM-9,
-- QUAL-3). Two people at the same moment need two connections, so that is in
-- accounts-running-a-team.spec.ts.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- As if lineups are switched off, because the roster has more in it when they're on.
update public.lock_settings set site_address = null;

-- The first helpers are the same as in accounts_teams.test.sql.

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

-- An error becomes {"error": "ERROR ..."}, and a key without a value counts as missing.
create function pg_temp.look(account uuid, call text) returns jsonb language sql as $$
  select case when result like 'ERROR%' then jsonb_build_object('error', result)
    else jsonb_strip_nulls(result::jsonb) end
  from pg_temp.run(account, call) result
$$;
create function pg_temp.team(account uuid, team text) returns jsonb language sql as $$
  select pg_temp.look(account, format('get_team(p_team_id => %L)', team))
$$;

create function pg_temp.create_team(account uuid, name text) returns text language sql as $$
  select pg_temp.run(
    account, format('create_team(p_name => %L, p_time_zone => ''America/Denver'')', name)
  )
$$;

-- The clock stands still inside a test and players are listed in joining order, so this
-- first makes everyone who joined before a minute older.
create function pg_temp.join_team(account uuid, code text) returns text language plpgsql as $$
begin
  update public.team_members set joined_at = joined_at - interval '1 minute';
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

-- The new functions. Named arguments, because that is how the API passes them.
create function pg_temp.leave(account uuid, team text) returns text language sql as $$
  select pg_temp.run(account, format('leave_team(p_team_id => %L)', team))
$$;
create function pg_temp.remove(account uuid, team text, player text) returns text language sql as $$
  select pg_temp.run(account, format('remove_player(p_team_id => %L, p_player_id => %L)', team, player))
$$;
create function pg_temp.hand_over(account uuid, team text, player text) returns text language sql as $$
  select pg_temp.run(account, format('hand_over_team(p_team_id => %L, p_player_id => %L)', team, player))
$$;
create function pg_temp.delete_team(account uuid, team text) returns text language sql as $$
  select pg_temp.run(account, format('delete_team(p_team_id => %L)', team))
$$;

-- The ID that the captain gets for a player. If there is none, a text that says so, so
-- that it can't pass for a missing argument.
create function pg_temp.player(captain uuid, team text, name text) returns text language sql as $$
  select coalesce(
    (
      select player ->> 'id' from jsonb_array_elements(pg_temp.team(captain, team) -> 'players') player
      where player ->> 'name' = name
    ),
    'no ID for ' || name
  )
$$;

-- Everything that is stored about teams, or all teams but one, and about people.
create function pg_temp.stored(but_not text default null) returns jsonb language sql as $$
  select jsonb_build_array(
    (select jsonb_agg(to_jsonb(t) order by t.id) from public.teams t where t.id::text is distinct from but_not),
    (
      select jsonb_agg(to_jsonb(m) order by m.team_id, m.user_id)
      from public.team_members m where m.team_id::text is distinct from but_not
    ),
    (select jsonb_agg(to_jsonb(p) order by p.user_id) from public.profiles p),
    (select jsonb_agg(u.id order by u.id) from auth.users u)
  )
$$;

select no_plan();

select
  pg_temp.new_account('Aster') as aster, pg_temp.new_account('Bramble') as bramble,
  pg_temp.new_account('Clover') as clover, pg_temp.new_account('Dahlia') as dahlia,
  pg_temp.new_account() as unnamed, gen_random_uuid() as nowhere
\gset
select pg_temp.create_team(:'aster', 'Falcons') as falcons, pg_temp.create_team(:'dahlia', 'Herons') as herons \gset
select
  pg_temp.team(:'aster', :'falcons') ->> 'inviteCode' as code,
  pg_temp.team(:'dahlia', :'herons') ->> 'inviteCode' as herons_code
\gset
select pg_temp.join_team(:'bramble', :'code') \g /dev/null
select pg_temp.join_team(:'clover', :'code') \g /dev/null
select pg_temp.join_team(:'bramble', :'herons_code') \g /dev/null

-- The IDs that tell the captain's functions which player is meant

select is(
  (
    select jsonb_agg(coalesce(
      player ->> 'id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$', false
    ) order by place)
    from jsonb_array_elements(pg_temp.team(:'aster', :'falcons') -> 'players') with ordinality players (player, place)
  ),
  '[false, true, true]', 'TEAM-5: the captain gets an ID for every other player, and none for themselves'
);
select is(
  pg_temp.team(:'bramble', :'falcons') -> 'players',
  '[{"name": "Aster", "isCaptain": true, "isYou": false},
    {"name": "Bramble", "isCaptain": false, "isYou": true},
    {"name": "Clover", "isCaptain": false, "isYou": false}]',
  'QUAL-3: a player gets no IDs'
);
select is(pg_temp.team(:'dahlia', :'falcons'), null, 'TEAM-7: someone outside the team still gets nothing');
select ok(
  outputs like '%Bramble%' and outputs not like '%@%' and not exists (
    select from auth.users where position(id::text in outputs) > 0
  ),
  'ACC-5: no ID says anything about the account'
)
from concat(pg_temp.team(:'aster', :'falcons'), pg_temp.team(:'dahlia', :'herons')) outputs;

select
  pg_temp.player(:'aster', :'falcons', 'Bramble') as bramble_id,
  pg_temp.player(:'aster', :'falcons', 'Clover') as clover_id,
  pg_temp.player(:'dahlia', :'herons', 'Bramble') as elsewhere_id
\gset
select isnt(:'elsewhere_id'::text, :'bramble_id', 'ACC-5: someone has another ID on each team');

-- Leaving, and coming back

select is(pg_temp.leave(:'aster', :'falcons'), 'ERROR is_captain', 'TEAM-2: the captain can''t leave');
select pg_temp.stored() -> 0 as teams_before \gset
select is(pg_temp.leave(:'bramble', :'falcons'), 'ok', 'TEAM-5: a player can leave');
select is(pg_temp.team(:'bramble', :'falcons'), null, 'TEAM-7: someone who left doesn''t see the team anymore');
select is(
  (select jsonb_agg(team ->> 'name') from jsonb_array_elements(pg_temp.look(:'bramble', 'get_my_teams()')) team),
  '["Herons"]', 'ACC-3 TEAM-5: they are still on their other team'
);
select is(
  pg_temp.players(pg_temp.team(:'aster', :'falcons')), 'Aster (captain) (you), Clover',
  'TEAM-5: the others are still on the team'
);
select is(pg_temp.stored() -> 0, :'teams_before'::jsonb, 'TEAM-5: leaving doesn''t change the team or its invite code');
select is(pg_temp.leave(:'bramble', :'falcons'), 'ERROR team_unavailable', 'TEAM-5: nobody can leave twice');
select is(pg_temp.join_team(:'bramble', :'code'), :'falcons', 'TEAM-5: someone who left can come back with the same link');
select is(
  pg_temp.players(pg_temp.team(:'aster', :'falcons')), 'Aster (captain) (you), Clover, Bramble',
  'TEAM-5: they are at the end of the list then'
);
select isnt(
  pg_temp.player(:'aster', :'falcons', 'Bramble'), :'bramble_id', 'TEAM-5: they have a new ID then'
);

-- IDs that mean nobody on the team, and people who can't do any of this

-- As the database's owner, so that a missing column is a failed test and doesn't stop
-- the others.
select pg_temp.visit(
  format('select player_id from public.team_members where team_id = %L and user_id = %L', :'falcons', :'aster'),
  current_user::text
) as own_id \gset
select pg_temp.stored() as before \gset
select matches(
  pg_temp.remove(:'aster', :'falcons', player) || ', ' || pg_temp.hand_over(:'aster', :'falcons', player),
  -- Either is true for the captain's own ID, which nobody is told.
  case what when 'the captain''s own ID'
    then '^ERROR (is_captain|player_unavailable), ERROR (is_captain|player_unavailable)$'
    else '^ERROR player_unavailable, ERROR player_unavailable$' end,
  format('TEAM-2 TEAM-5: %s doesn''t remove anyone or make anyone the captain', what)
)
from (values
  (:'elsewhere_id', 'the ID of someone''s place on another team'),
  (:'bramble_id', 'the old ID of someone who left and came back'),
  (:'nowhere', 'a made-up ID'),
  (:'bramble', 'an account ID'),
  (:'own_id', 'the captain''s own ID'),
  (null, 'a missing ID')
) ids (player, what);

create temp table calls (call text);
insert into calls values
  (format('leave_team(p_team_id => %L)', :'falcons')),
  (format('remove_player(p_team_id => %L, p_player_id => %L)', :'falcons', :'clover_id')),
  (format('hand_over_team(p_team_id => %L, p_player_id => %L)', :'falcons', :'clover_id')),
  (format('delete_team(p_team_id => %L)', :'falcons'));

select is(
  pg_temp.run(account, call), 'ERROR team_unavailable',
  format('TEAM-2 TEAM-5 TEAM-9 QUAL-3: %s is refused by %s', who, split_part(call, '(', 1))
)
from calls
cross join (values
  (:'bramble'::uuid, 'a player who isn''t the captain'),
  (:'dahlia', 'the captain of another team')
) people (account, who)
-- A player can leave.
where not (account = :'bramble' and call like 'leave_team%');
select is(
  pg_temp.leave(:'aster', team) || ', ' || pg_temp.remove(:'aster', team, :'clover_id') || ', '
    || pg_temp.hand_over(:'aster', team, :'clover_id') || ', ' || pg_temp.delete_team(:'aster', team),
  'ERROR team_unavailable, ERROR team_unavailable, ERROR team_unavailable, ERROR team_unavailable',
  format('TEAM-2 TEAM-5 TEAM-9: %s is no team', what)
)
from (values (:'nowhere', 'a made-up ID'), (null, 'a missing ID')) teams (team, what);
select matches(
  pg_temp.run(:'unnamed', call), '^ERROR (team_unavailable|no_profile)$',
  format('ACC-2: without a profile, %s is refused', split_part(call, '(', 1))
)
from calls;
select is(
  pg_temp.run(null, call), 'ERROR not_signed_in',
  format('QUAL-3: a session without an account is refused by %s', split_part(call, '(', 1))
)
from calls;
select is(
  pg_temp.visit('select public.' || call, 'anon'),
  'ERROR permission denied for function ' || split_part(call, '(', 1),
  format('QUAL-3: visitors can''t run %s', split_part(call, '(', 1))
)
from calls;
select is(
  pg_temp.stored(), :'before'::jsonb,
  'TEAM-2 TEAM-5 TEAM-9: none of them changed anything, and the invite code is the same too'
);

-- Handing over

select is(pg_temp.hand_over(:'aster', :'falcons', :'clover_id'), 'ok', 'TEAM-2: the captain can hand the role to a player');
select is(
  pg_temp.team(:'aster', :'falcons') - 'id' - 'timeZone' - 'lineupTime',
  '{"name": "Falcons", "isCaptain": false, "players": [
    {"name": "Aster", "isCaptain": false, "isYou": true},
    {"name": "Clover", "isCaptain": true, "isYou": false},
    {"name": "Bramble", "isCaptain": false, "isYou": false}]}',
  'TEAM-2: the old captain is a player then, in the same place, without the invite code and IDs'
);
select is(
  pg_temp.team(:'clover', :'falcons') ->> 'inviteCode', :'code',
  'TEAM-2 TEAM-4: the new captain gets the invite code, which is still the same'
);
select pg_temp.player(:'clover', :'falcons', 'Bramble') as bramble_id \gset
select pg_temp.stored() as before \gset
select is(
  pg_temp.run(:'aster', call), 'ERROR team_unavailable',
  format('TEAM-2 QUAL-3: right after handing over, the old captain is refused by %s', split_part(call, '(', 1))
)
from (values
  (format('remove_player(p_team_id => %L, p_player_id => %L)', :'falcons', :'bramble_id')),
  (format('hand_over_team(p_team_id => %L, p_player_id => %L)', :'falcons', :'bramble_id')),
  (format('delete_team(p_team_id => %L)', :'falcons')),
  (format('save_team(p_team_id => %L, p_name => ''Fen'', p_time_zone => ''America/Denver'')', :'falcons')),
  (format('reset_invite(p_team_id => %L)', :'falcons'))
) refused (call);
select is(pg_temp.leave(:'clover', :'falcons'), 'ERROR is_captain', 'TEAM-2: the new captain can''t leave');
select is(pg_temp.stored(), :'before'::jsonb, 'TEAM-2: none of them changed anything');
select is(
  pg_temp.hand_over(:'clover', :'falcons', pg_temp.player(:'clover', :'falcons', 'Aster')), 'ok',
  'TEAM-2: the new captain can hand the role back'
);
select is(
  pg_temp.players(pg_temp.team(:'aster', :'falcons')), 'Aster (captain) (you), Clover, Bramble',
  'TEAM-2: there is one captain, whoever it is'
);

-- Removing a player

select pg_temp.stored(:'falcons') as others_before \gset
select is(
  pg_temp.remove(:'aster', :'falcons', pg_temp.player(:'aster', :'falcons', 'Bramble')), 'ok',
  'TEAM-5: the captain can remove a player'
);
select is(
  pg_temp.players(pg_temp.team(:'aster', :'falcons')), 'Aster (captain) (you), Clover', 'TEAM-5: only that player is gone'
);
select is(pg_temp.team(:'bramble', :'falcons'), null, 'TEAM-5 TEAM-7: a removed player doesn''t see the team anymore');
select coalesce(pg_temp.team(:'aster', :'falcons') ->> 'inviteCode', 'missing') as new_code \gset
select matches(
  :'new_code'::text, '^(?!' || :'code' || '$)[A-Za-z0-9_-]{20,}$', 'TEAM-5: removing a player gives a new invite code'
);
select is(
  coalesce(pg_temp.look(:'bramble', format('get_invite(p_code => %L)', :'code'))::text, 'null')
    || ', ' || pg_temp.join_team(:'bramble', :'code'),
  'null, ERROR invite_unavailable', 'TEAM-5: a removed player can''t come back with the old link'
);
select is(
  pg_temp.stored(:'falcons') - 1, :'others_before'::jsonb - 1, 'TEAM-5: other teams, names and accounts stay as they were'
);
select is(pg_temp.join_team(:'bramble', :'new_code'), :'falcons', 'TEAM-5: a removed player can come back with the new link');

-- Someone who leads 10 teams

select pg_temp.create_team(:'dahlia', 'Team ' || number) from generate_series(2, 10) number \g /dev/null
select pg_temp.join_team(:'dahlia', :'new_code') \g /dev/null
select pg_temp.player(:'aster', :'falcons', 'Dahlia') as dahlia_id \gset
select pg_temp.stored() as before \gset
select is(
  pg_temp.hand_over(:'aster', :'falcons', :'dahlia_id'), 'ERROR too_many_teams',
  'TEAM-1 TEAM-2: someone who leads 10 teams can''t be made captain of another'
);
select is(pg_temp.stored(), :'before'::jsonb, 'TEAM-1 TEAM-2: the captain stays the same then');
select is(
  pg_temp.delete_team(:'dahlia', (select id::text from public.teams where captain_id = :'dahlia' and name = 'Team 10')),
  'ok', 'TEAM-9: a captain can delete a team that they are alone on'
);
select is(
  pg_temp.hand_over(:'aster', :'falcons', :'dahlia_id'), 'ok',
  'TEAM-1 TEAM-2: someone who leads 9 teams can be made captain of a 10th'
);
select is(
  pg_temp.create_team(:'dahlia', 'Team 11'), 'ERROR too_many_teams', 'TEAM-1: a team that was handed over counts'
);

-- Deleting a team

select pg_temp.stored(:'falcons') as others_before \gset
select is(pg_temp.delete_team(:'dahlia', :'falcons'), 'ok', 'TEAM-9: the captain can delete a team with other players');
select is(
  pg_temp.stored(), :'others_before'::jsonb,
  'TEAM-9: the team and who was on it are gone, and other teams, names and accounts stay as they were'
);
select is(
  coalesce(pg_temp.team(account, :'falcons')::text, 'null'), 'null', format('TEAM-9: a deleted team is gone for its %s', who)
)
from (values (:'dahlia'::uuid, 'captain'), (:'aster', 'players')) people (account, who);
select is(
  coalesce(pg_temp.look(:'aster', format('get_invite(p_code => %L)', :'new_code'))::text, 'null')
    || ', ' || pg_temp.join_team(:'aster', :'new_code'),
  'null, ERROR invite_unavailable', 'TEAM-9: the invite link of a deleted team doesn''t work'
);
select is(pg_temp.delete_team(:'dahlia', :'falcons'), 'ERROR team_unavailable', 'TEAM-9: nobody can delete a team twice');

select * from finish();
rollback;
