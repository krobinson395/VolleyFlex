-- What the dashboard gets about someone's teams: the next game of each, with their own answer.
-- See get_my_teams in docs/design/schedule.md. The rest of it is in accounts_teams.test.sql.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- The first helpers are the same as in schedule.test.sql.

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

create function pg_temp.new_team(captain uuid, name text) returns text language sql as $$
  select pg_temp.run(captain, format('create_team(p_name => %L, p_time_zone => ''America/Denver'')', name))
$$;

-- Null stays, because an extra key without a value would be one too many.
create function pg_temp.my_teams(account uuid) returns jsonb language sql as $$
  select case when result like 'ERROR%' then jsonb_build_object('error', result) else result::jsonb end
  from pg_temp.run(account, 'get_my_teams()') result
$$;
create function pg_temp.next_game(account uuid, team text) returns jsonb language sql as $$
  select one -> 'nextGame' from jsonb_array_elements(pg_temp.my_teams(account)) one where one ->> 'id' = team
$$;
create function pg_temp.join_team(team text, account uuid) returns void language sql as $$
  insert into public.team_members (team_id, user_id) values (team::uuid, account)
$$;
create function pg_temp.save(
  account uuid, team text, game text, day date, start_time time default '19:00', location text default 'Main gym',
  opponent text default null
) returns text language sql as $$
  select pg_temp.run(account, format(
    'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => %L, p_location => %L, '
      'p_opponent => %L, p_notes => ''Bring both shirts.'')',
    team, game, day, start_time, location, opponent
  ))
$$;
create function pg_temp.answer(account uuid, game text, day date, is_coming boolean) returns text language sql as $$
  select pg_temp.run(account, format(
    'save_answer(p_game_id => %L, p_day => %L, p_is_coming => %L, p_first_choice => %L, p_second_choice => null, '
      'p_willing_to_sub => false)', game, day, is_coming, case when is_coming then 'fill' end
  ))
$$;

select no_plan();
select pg_temp.new_account('Aster') as aster, pg_temp.new_account('Bramble') as bramble,
  pg_temp.new_account('Clover') as clover, pg_temp.new_account('Dahlia') as dahlia,
  gen_random_uuid() as past, gen_random_uuid() as starting, gen_random_uuid() as called_off,
  gen_random_uuid() as later, gen_random_uuid() as elsewhere
\gset
select pg_temp.new_team(:'aster', 'Falcons') as falcons, pg_temp.new_team(:'dahlia', 'Herons') as herons \gset
select pg_temp.join_team(:'falcons', :'bramble'), pg_temp.join_team(:'falcons', :'clover'),
  pg_temp.join_team(:'herons', :'bramble') \g /dev/null
-- Each other zone has another clock, and the clocks never change in Honolulu.
update public.teams set time_zone = 'Pacific/Honolulu' where id = :'herons';

select is(
  pg_temp.my_teams(:'aster'),
  jsonb_build_array(jsonb_build_object(
    'id', :'falcons'::text, 'name', 'Falcons', 'playerCount', 3, 'isCaptain', true, 'timeZone', 'America/Denver', 'nextGame', null
  )),
  'ACC-3 SCH-2: a team without games has no next game'
);

-- Games that are over, start right now or are cancelled come first.
select pg_temp.save(:'aster', :'falcons', :'past', current_date + 2), pg_temp.save(:'aster', :'falcons', :'starting', current_date + 3),
  pg_temp.save(:'aster', :'falcons', :'called_off', current_date + 4) \g /dev/null
update public.games set starts_at = now() - interval '1 minute' where id = :'past';
update public.games set starts_at = now() where id = :'starting';
select pg_temp.run(:'aster', format('cancel_game(p_game_id => %L)', :'called_off')) \g /dev/null
select is(
  pg_temp.next_game(:'bramble', :'falcons'), 'null',
  'SCH-2 SCH-4: a game that is over, starts right now or is cancelled is never the next one'
);

-- Four at the same moment. The one with the highest ID was added first.
create temp table same_time as
  select id, row_number() over (order by id desc) as place from (select gen_random_uuid() as id from generate_series(1, 4)) ids;
select id as first, (select id from same_time where place = 2) as second from same_time where place = 1 \gset
select pg_temp.save(:'aster', :'falcons', :'later', current_date + 9) \g /dev/null
select pg_temp.save(:'aster', :'falcons', id::text, current_date + 6, '19:05', 'Gym ' || place, case when place = 1 then 'Night Owls' end)
from same_time \g /dev/null
update public.games g set created_at = now() + place * interval '1 second' from same_time s where s.id = g.id;
select pg_temp.save(:'dahlia', :'herons', :'elsewhere', current_date + 5, '06:30', 'Side gym') \g /dev/null

select is(
  pg_temp.my_teams(:'bramble') @> jsonb_build_array(expected) and jsonb_array_length(pg_temp.my_teams(:'bramble')) = 2, true,
  format('ACC-3 SCH-2 TEAM-6: someone on two teams sees exactly the next game of %s, on its own clock', expected ->> 'name')
)
from (values
  (jsonb_build_object(
    'id', :'falcons'::text, 'name', 'Falcons', 'playerCount', 3, 'isCaptain', false, 'timeZone', 'America/Denver',
    'nextGame', jsonb_build_object(
      'id', :'first'::text, 'day', current_date + 6, 'startTime', '19:05', 'location', 'Gym 1', 'opponent', 'Night Owls', 'isComing', null,
      'lineupState', null, 'myPlace', null
    )
  )),
  (jsonb_build_object(
    'id', :'herons'::text, 'name', 'Herons', 'playerCount', 2, 'isCaptain', false, 'timeZone', 'Pacific/Honolulu',
    'nextGame', jsonb_build_object(
      'id', :'elsewhere'::text, 'day', current_date + 5, 'startTime', '06:30', 'location', 'Side gym', 'opponent', null, 'isComing', null,
      'lineupState', null, 'myPlace', null
    )
  ))
) teams (expected);
-- "Contains" would allow more keys.
select is(
  (select string_agg(distinct key, ', ' order by key) from jsonb_array_elements(pg_temp.my_teams(:'bramble')) team, jsonb_object_keys(team) key)
    || ' / ' || (select string_agg(key, ', ' order by key) from jsonb_object_keys(pg_temp.next_game(:'bramble', :'falcons')) key),
  'id, isCaptain, name, nextGame, playerCount, timeZone / day, id, isComing, lineupState, location, myPlace, opponent, startTime',
  'ACC-5 PREF-5: a team and its next game have exactly these parts'
);
select is(
  pg_temp.next_game(:'bramble', :'falcons') ->> 'id',
  (
    select game ->> 'id' from jsonb_array_elements(pg_temp.run(:'bramble', format('get_games(p_team_id => %L)', :'falcons'))::jsonb)
      with ordinality games (game, place)
    where not (game ->> 'isCancelled')::boolean and not (game ->> 'hasStarted')::boolean order by place limit 1
  ),
  'SCH-2: with several games at the same moment, it is the one that the schedule has first'
);

-- The reader's own answer, and nobody else's

select is(
  pg_temp.answer(:'bramble', :'first', current_date + 6, true) || ', ' || pg_temp.answer(:'clover', :'first', current_date + 6, false)
    || ', ' || pg_temp.answer(:'bramble', :'elsewhere', current_date + 5, false),
  'ok, ok, ok', 'PREF-1: two players answer'
);
select is(
  pg_temp.next_game(account, team),
  case team when :'falcons' then jsonb_build_object(
    'id', :'first'::text, 'day', current_date + 6, 'startTime', '19:05', 'location', 'Gym 1', 'opponent', 'Night Owls', 'isComing', answer,
    'lineupState', null, 'myPlace', null
  ) else jsonb_build_object(
    'id', :'elsewhere'::text, 'day', current_date + 5, 'startTime', '06:30', 'location', 'Side gym', 'opponent', null, 'isComing', answer,
    'lineupState', null, 'myPlace', null
  ) end,
  format('PREF-1 PREF-5: %s only gets their own answer', who)
)
from (values
  (:'bramble'::uuid, :'falcons', true, 'someone who is coming'),
  (:'clover', :'falcons', false, 'someone who isn''t'),
  (:'aster', :'falcons', null, 'the captain, who hasn''t answered,'),
  (:'bramble', :'herons', false, 'someone who answered for another team'),
  (:'dahlia', :'herons', null, 'the other captain')
) people (account, team, answer, who);
select pg_temp.run(:'aster', format('cancel_game(p_game_id => %L)', :'first')) \g /dev/null
select is(
  pg_temp.next_game(:'bramble', :'falcons') - array['location', 'opponent'],
  jsonb_build_object('id', :'second'::text, 'day', current_date + 6, 'startTime', '19:05', 'isComing', null, 'lineupState', null, 'myPlace', null),
  'SCH-4 PREF-1: when it is cancelled, the one after it is next, without the answer for the first one'
);

-- Only for the team

select is(
  pg_temp.my_teams(:'dahlia') -> 0 ->> 'id' || ' ' || jsonb_array_length(pg_temp.my_teams(:'dahlia')), :'herons' || ' 1',
  'TEAM-7: someone who isn''t on a team doesn''t see its games'
);
select is(
  pg_temp.run(:'aster', format(
    'remove_player(p_team_id => %L, p_player_id => %L)', :'falcons',
    (select player_id from public.team_members where team_id = :'falcons' and user_id = :'clover')
  )) || ' ' || pg_temp.my_teams(:'clover'),
  'ok []', 'TEAM-5 TEAM-7: neither does someone who was removed'
);

select * from finish();
rollback;
