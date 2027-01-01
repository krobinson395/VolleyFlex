-- Lineups: who sees what (LOCK-4, LOCK-5, PREF-5, TEAM-7), open places and "Former player"
-- (LOCK-11, ACC-4), and what moving, cancelling and a new time zone do to a locked game (SCH-3,
-- SCH-4, TEAM-6). See docs/design/lineups.md. How a game locks is in lineups_locking.test.sql,
-- and miss points are in lineups_points.test.sql.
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
-- An error becomes {"error": "ERROR ..."}. Keys without a value stay.
create function pg_temp.look(account uuid, call text) returns jsonb language sql as $$
  select case when result like 'ERROR%' then jsonb_build_object('error', result) else result::jsonb end
  from pg_temp.run(account, call) result
$$;
create function pg_temp.game(account uuid, game text) returns jsonb language sql as $$
  select pg_temp.look(account, format('get_game(p_game_id => %L)', game))
$$;

-- What is in a list, or nothing if it isn't one.
create function pg_temp.items(list jsonb) returns table (one jsonb, number bigint) language sql as $$
  select * from jsonb_array_elements(case jsonb_typeof(list) when 'array' then list else '[]' end) with ordinality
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

create function pg_temp.new_team(captain uuid) returns text language sql as $$
  select pg_temp.run(captain, 'create_team(p_name => ''Falcons'', p_time_zone => ''America/Denver'')')
$$;
-- Adds a player. The roster goes by when they joined.
create function pg_temp.add(team text, account uuid, place integer) returns void language sql as $$
  insert into public.team_members (team_id, user_id, joined_at)
  values (team::uuid, account, now() + make_interval(secs => place))
$$;

-- As the database's owner, so that a missing table or column is a failed test and doesn't
-- stop the others.
create function pg_temp.as_owner(query text) returns text language sql as $$
  select pg_temp.visit(query, current_user::text)
$$;

-- The same for something that gives back nothing, such as adding a row.
create function pg_temp.carry_out(statement text) returns text language plpgsql as $$
begin
  execute statement;
  return 'ok';
exception when others then
  return 'ERROR ' || sqlerrm;
end $$;

-- What the site does at lock

-- A key as ask_for_lineups() makes one. The database only has its hash.
create function pg_temp.new_key(lasts interval default '5 minutes') returns text language plpgsql as $$
declare
  key text := gen_random_uuid()::text;
begin
  perform pg_temp.carry_out(format(
    'insert into public.lock_keys (key_hash, expires_at) values (%L, now() + %L::interval)',
    encode(sha256(convert_to(key, 'UTF8')), 'hex'), lasts
  ));
  return key;
end $$;
-- The site isn't signed in, and passes named arguments.
create function pg_temp.due(key text) returns jsonb language sql as $$
  select case when result like 'ERROR%' then jsonb_build_object('error', result) else result::jsonb end
  from pg_temp.visit(format('select public.get_due_game(p_key => %L)', key), 'anon') result
$$;
create function pg_temp.save_lineup(key text, game text, stamp text, placements jsonb) returns text language sql as $$
  select case when result = '' then 'ok' else coalesce(result, 'null') end
  from pg_temp.visit(format(
    'select public.save_locked_lineup(p_key => %L, p_game_id => %L, p_stamp => %L, p_placements => %L)',
    key, game, stamp, placements
  ), 'anon') result
$$;
-- Asks for due games until it is this one. Null if it never is.
create function pg_temp.fetch(key text, game text) returns jsonb language plpgsql as $$
declare
  found jsonb;
begin
  for attempt in 1..60 loop
    found := pg_temp.due(key);
    if found is null or found ? 'error' or found ->> 'id' = game then
      return found;
    end if;
  end loop;
  return null;
end $$;

-- The table "Lineup places" and the limits in M-2, in docs/MATCHING.md.
create temp table places (place integer, "position" text, starters integer, max_subs integer, min_players integer);
insert into places values
  (1, 'setter', 1, 0, 5), (2, 'outside', 2, 3, 5), (3, 'middle', 2, 3, 5), (4, 'opposite', 1, 1, 6), (5, 'libero', 1, 1, 7);
grant select on places to public;

-- A lineup for everyone who is coming. The plan says where some of them play, such as
-- 'Aster setter, Bramble outside sub'. The others fill the places that are left, by name.
create function pg_temp.fit(players jsonb, plan text default '') returns jsonb language plpgsql as $$
declare
  size integer := jsonb_array_length(players);
  result jsonb := '[]';
  taken uuid[] := '{}';
  item record;
begin
  for item in
    select m.player_id, words[2] as "position", coalesce(words[3], '') = 'sub' as is_sub
    from regexp_split_to_table(plan, ', ') part
    cross join lateral (select string_to_array(part, ' ')) split (words)
    join public.profiles p on p.display_name = words[1]
    join public.team_members m on m.user_id = p.user_id
    where players @> jsonb_build_array(jsonb_build_object('id', m.player_id))
  loop
    result := result || jsonb_build_object('playerId', item.player_id, 'position', item."position", 'isSub', item.is_sub);
    taken := taken || item.player_id;
  end loop;
  for item in
    with planned as (
      select one ->> 'position' as "position", (one ->> 'isSub')::boolean as is_sub, count(*) as number
      from jsonb_array_elements(result) one group by 1, 2
    ), open as (
      select l.is_sub, l.place, n, l."position", row_number() over (order by l.is_sub, n, l.place) as turn
      from (
        select place, "position", false as is_sub, starters as number from places where min_players <= size
        union all select place, "position", true, max_subs from places
      ) l
      cross join lateral generate_series(1, l.number - coalesce(
        (select number from planned p where p."position" = l."position" and p.is_sub = l.is_sub), 0
      )::integer) n
    ), others as (
      select m.player_id, row_number() over (order by p.display_name, m.player_id) as turn
      from jsonb_array_elements(players) one
      join public.team_members m on m.player_id = (one ->> 'id')::uuid
      join public.profiles p on p.user_id = m.user_id
      where m.player_id <> all (taken)
    )
    select others.player_id, open."position", open.is_sub from others join open using (turn)
  loop
    result := result || jsonb_build_object('playerId', item.player_id, 'position', item."position", 'isSub', item.is_sub);
  end loop;
  return result;
end $$;

-- Locks a game as the site does, with this plan. No places means "no lineup".
create function pg_temp.lock(game text, plan text default '') returns text language plpgsql as $$
declare
  key text := pg_temp.new_key();
  found jsonb := pg_temp.fetch(key, game);
begin
  if found is null or found ? 'error' then
    return coalesce(found ->> 'error', 'not due');
  end if;
  return pg_temp.save_lineup(key, game, found ->> 'stamp', case
    when jsonb_array_length(found -> 'players') < 5 then '[]' else pg_temp.fit(found -> 'players', plan)
  end);
end $$;

-- A game whose answers closed just now, as if it was added long ago.
create function pg_temp.due_game(team text, start interval default '2 hours') returns text language plpgsql as $$
declare
  game uuid := gen_random_uuid();
begin
  insert into public.games (id, team_id, day, start_time, starts_at, answers_close_at, location)
  select game, id, ((now() + start) at time zone time_zone)::date, ((now() + start) at time zone time_zone)::time,
    now() + start, now(), 'Main gym'
  from public.teams where id::text = team;
  return game::text;
end $$;
create function pg_temp.start_in(game text, start interval) returns text language sql as $$
  update public.games set starts_at = now() + start, answers_close_at = least(answers_close_at, now() + start)
  where id::text = game returning 'waited'
$$;
-- What someone answered before that. Without a first choice, they aren't coming.
create function pg_temp.answered(
  game text, account uuid, first text default 'fill', second text default null, willing boolean default false
) returns void language sql as $$
  insert into public.game_answers (game_id, team_id, user_id, is_coming, first_choice, second_choice, willing_to_sub)
  select id, team_id, account, first is not null, first, second, willing from public.games where id::text = game
$$;

-- What is stored about a game's lineup. If there are no such tables, it is never the same.
create function pg_temp.stored(game text) returns text language sql as $$
  select case when result like 'ERROR%' then result || random() else result end
  from pg_temp.as_owner(format(
    'select (select coalesce(jsonb_agg(to_jsonb(l)), ''[]'') from public.lineups l where game_id = %1$L)::text
       || (select coalesce(jsonb_agg(to_jsonb(p) order by to_jsonb(p)::text), ''[]'') from public.lineup_players p where game_id = %1$L)',
    game
  )) result
$$;
-- The same for a game that has no lineup, and no stored "no lineup".
create function pg_temp.has_none(game text) returns boolean language sql as $$
  select pg_temp.stored(game) = '[][]'
$$;

-- Such as 'setter Aster, outside Bramble (you), outside Open, sub outside Clover', with
-- 'nobody' for a place without a name that isn't open. In the order that the database gives.
create function pg_temp.lineup(account uuid, game text) returns text language sql as $$
  select case
    when look ? 'error' then look ->> 'error'
    when not look ? 'lineup' then 'not there'
    when jsonb_typeof(look -> 'lineup') = 'null' then 'none'
    else (
      select string_agg(
        concat_ws(
          ' ', case when (one ->> 'isSub')::boolean then 'sub' end, one ->> 'position',
          coalesce(one ->> 'name', case when (one ->> 'isOpen')::boolean then 'Open' else 'nobody' end),
          case when (one ->> 'isYou')::boolean then '(you)' end
        ), ', ' order by number
      )
      from pg_temp.items(look -> 'lineup')
    )
  end
  from pg_temp.game(account, game) look
$$;
-- The names in one of the lists, such as 'Aster, Bramble'.
create function pg_temp.names(account uuid, game text, list text) returns text language sql as $$
  select coalesce(string_agg(coalesce(one ->> 'name', 'nobody'), ', ' order by number), 'nobody at all')
  from pg_temp.game(account, game) look
  cross join lateral pg_temp.items(look -> list)
$$;
-- What the page gets to know about whether there is a lineup, from each place that has it.
create function pg_temp.state(account uuid, game text) returns text language sql as $$
  select concat_ws(
    ', ', coalesce(look ->> 'error', case when look ? 'lineupState' then coalesce(look ->> 'lineupState', 'null') else 'not there' end),
    (
      select case when one ? 'lineupState' then coalesce(one ->> 'lineupState', 'null') else 'not there' end
      from pg_temp.items(pg_temp.look(account, format('get_games(p_team_id => %L)', look ->> 'teamId')))
      where one ->> 'id' = game
    )
  )
  from pg_temp.game(account, game) look
$$;
-- Without an address, the job is switched off. Both are only for this test.
create function pg_temp.set_address(address text) returns text language sql as $$
  select coalesce(pg_temp.as_owner(format('update public.lock_settings set site_address = %L returning ''set''', address)), 'no row')
$$;

-- So that no other due game gets in between, such as one that a browser test left.
update public.games set cancelled_at = now()
where cancelled_at is null and starts_at > now() and answers_close_at <= now() + interval '10 minutes';

select no_plan();

create function pg_temp.games(account uuid, team text) returns jsonb language sql as $$
  select pg_temp.look(account, format('get_games(p_team_id => %L)', team))
$$;
create function pg_temp.next_game(account uuid) returns jsonb language sql as $$
  select pg_temp.look(account, 'get_my_teams()') -> 0 -> 'nextGame'
$$;
create function pg_temp.leave(account uuid, team text) returns text language sql as $$
  select pg_temp.run(account, format('leave_team(p_team_id => %L)', team))
$$;
create function pg_temp.player_id(team text, account uuid) returns uuid language sql as $$
  select player_id from public.team_members where team_id::text = team and user_id = account
$$;
create function pg_temp.remove(captain uuid, team text, account uuid) returns text language sql as $$
  select pg_temp.run(captain, format('remove_player(p_team_id => %L, p_player_id => %L)', team, pg_temp.player_id(team, account)))
$$;
create function pg_temp.cancel(captain uuid, game text) returns text language sql as $$
  select pg_temp.run(captain, format('cancel_game(p_game_id => %L)', game))
$$;
-- Leaves out `p_clears_answers` when `clears` is null, as the site did before there were answers.
create function pg_temp.save(
  captain uuid, team text, game text, day date, start_time time, clears boolean default null
) returns text language sql as $$
  select pg_temp.run(captain, format(
    'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => %L, p_location => ''Main gym'', '
      'p_opponent => null, p_notes => null%s)', team, game, day, start_time, ', p_clears_answers => ' || clears::text
  ))
$$;
create function pg_temp.save_zone(captain uuid, team text, zone text) returns text language sql as $$
  select pg_temp.run(captain, format('save_team(p_team_id => %L, p_name => ''Falcons'', p_time_zone => %L)', team, zone))
$$;
-- What the lineup adds to a game.
create function pg_temp.added(account uuid, game text) returns jsonb language sql as $$
  select case when look is null or look ? 'error' then look else jsonb_build_object(
    'lineupState', look -> 'lineupState', 'myPlace', look -> 'myPlace', 'coming', look -> 'coming',
    'notComing', look -> 'notComing', 'noAnswer', look -> 'noAnswer', 'lineup', look -> 'lineup'
  ) end
  from pg_temp.game(account, game) look
$$;

select
  pg_temp.new_account('Aster') as aster, pg_temp.new_account('Bramble') as bramble, pg_temp.new_account('Clover') as clover,
  pg_temp.new_account('Dahlia') as dahlia, pg_temp.new_account('Elder') as elder, pg_temp.new_account('Fern') as fern,
  pg_temp.new_account('Gorse') as gorse, pg_temp.new_account('Heather') as heather, pg_temp.new_account('Iris') as iris,
  pg_temp.new_account('Juniper') as juniper, pg_temp.new_account('Kale') as kale, pg_temp.new_account() as unnamed
\gset
select pg_temp.new_team(:'aster') as falcons, pg_temp.new_team(:'kale') as herons \gset
select pg_temp.add(:'falcons', account, place)
from (values
  (:'bramble'::uuid, 1), (:'clover', 2), (:'dahlia', 3), (:'elder', 4), (:'fern', 5), (:'gorse', 6), (:'heather', 7), (:'iris', 8), (:'juniper', 9)
) people (account, place) \g /dev/null
-- Eight are coming, Iris isn't, and Juniper didn't answer.
create function pg_temp.new_game(
  team text, start interval, aster uuid, bramble uuid, clover uuid, dahlia uuid, elder uuid, fern uuid, gorse uuid, heather uuid, iris uuid
) returns text language plpgsql as $$
declare
  game text := pg_temp.due_game(team, start);
begin
  perform pg_temp.answered(game, account, first, second, willing)
  from (values
    (aster, 'setter', 'fill', false), (bramble, 'outside', 'middle', false), (clover, 'outside', 'middle', true),
    (dahlia, 'setter', 'outside', false), (elder, 'fill', null, false), (fern, 'setter', 'outside', true),
    (gorse, 'libero', 'fill', false), (heather, 'opposite', 'libero', false), (iris, null, null, false)
  ) answers (account, first, second, willing);
  return game;
end $$;
\set people :'aster', :'bramble', :'clover', :'dahlia', :'elder', :'fern', :'gorse', :'heather', :'iris'
\set plan '\'Aster setter, Bramble outside, Clover outside sub, Dahlia outside, Elder middle, Fern middle, Gorse opposite, Heather libero\''
select pg_temp.new_game(:'falcons', '2 hours', :people) as game \gset

-- Before there is a lineup

select pg_temp.set_address(null) \g /dev/null
create function pg_temp.states(account uuid, game text, changes text) returns text language plpgsql as $$
declare
  result text;
begin
  execute format('update public.games set %s where id = %L', changes, game);
  perform pg_temp.set_address(null);
  result := pg_temp.state(account, game);
  perform pg_temp.set_address('https://nowhere.invalid');
  result := result || ' / ' || pg_temp.state(account, game) || ' / ' || pg_temp.lineup(account, game)
    || ' / ' || coalesce(pg_temp.game(account, game) ->> 'myPlace', 'no place');
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(
  pg_temp.states(account, :'game', changes), states || ' / none / no place',
  format('LOCK-2 LOCK-4: what %s learns about the lineup %s, with the job switched off and then on', who, what)
)
from (values (:'aster'::uuid, 'the captain'), (:'bramble', 'a player')) people (account, who)
cross join (values
  ('answers_close_at = clock_timestamp() + interval ''1 second''', 'a second before answers close', 'null, null / null, null'),
  ('answers_close_at = now()', 'when answers close', 'off, off / waiting, waiting'),
  ('answers_close_at = now() - interval ''1 day''', 'a day later', 'off, off / waiting, waiting'),
  ('starts_at = now()', 'when it starts without one', 'null, null / null, null'),
  ('cancelled_at = now()', 'of a cancelled game', 'null, null / null, null')
) moments (changes, what, states);
select is(
  pg_temp.names(:'bramble', :'game', 'coming') || ' / ' || pg_temp.names(:'bramble', :'game', 'notComing') || ' / ' || pg_temp.names(:'bramble', :'game', 'noAnswer'),
  'Aster, Bramble, Clover, Dahlia, Elder, Fern, Gorse, Heather / Iris / Juniper', 'PREF-5: until then, the three lists stay as they were'
);
select is(
  (select string_agg(coalesce(pg_temp.next_game(:'bramble') ->> 'lineupState', 'null') || ' ' || coalesce(pg_temp.next_game(:'bramble') ->> 'myPlace', 'no place'), ', ')
   from (values (null), ('https://nowhere.invalid')) addresses (address) where pg_temp.set_address(address) = 'set'),
  'off no place, waiting no place', 'LOCK-2: the dashboard learns it too'
);
select pg_temp.set_address(null) \g /dev/null

-- Once it is there (LOCK-4, PREF-5). Whole answers are compared, so that anything extra fails.

-- What the design says about each, in the order of the lineup.
create temp table seats (turn integer, joined integer, name text, "position" text, is_sub boolean, result text, first text, second text, willing boolean);
insert into seats values
  (1, 0, 'Aster', 'setter', false, 'first_choice', 'setter', 'fill', false),
  (2, 1, 'Bramble', 'outside', false, 'first_choice', 'outside', 'middle', false),
  (3, 3, 'Dahlia', 'outside', false, 'second_choice', 'setter', 'outside', false),
  (5, 4, 'Elder', 'middle', false, 'fill_alone', 'fill', null, false),
  (6, 5, 'Fern', 'middle', false, 'neither_choice', 'setter', 'outside', true),
  (7, 6, 'Gorse', 'opposite', false, 'second_choice', 'libero', 'fill', false),
  (8, 7, 'Heather', 'libero', false, 'second_choice', 'opposite', 'libero', false),
  (4, 2, 'Clover', 'outside', true, 'first_choice', 'outside', 'middle', true);
create function pg_temp.expected(reader text, is_captain boolean) returns jsonb language sql as $$
  with items as (
    select *, jsonb_build_object('name', name, 'isYou', name = reader) as player,
      jsonb_build_object('firstChoice', first, 'secondChoice', second, 'willingToSub', willing) as choices,
      jsonb_build_object('position', "position", 'isSub', is_sub) as seat, jsonb_build_object('result', result) as outcome
    from seats
  )
  select jsonb_build_object(
    'lineupState', 'published',
    -- The last two are about what the captain changed, in change_lineup.test.sql.
    'myPlace', (select seat || choices || outcome || '{"isAdded": false, "isPlaceChosen": false}' from items where name = reader),
    'lineup', jsonb_agg(
      player || seat || '{"isOpen": false}' || case when is_captain then choices || outcome else '{}' end order by turn
    ),
    'coming', jsonb_agg(player || case when is_captain then choices else '{}' end order by joined),
    'notComing', jsonb_build_array(
      jsonb_build_object('name', 'Iris', 'isYou', reader = 'Iris'), jsonb_build_object('name', 'Juniper', 'isYou', reader = 'Juniper')
    ),
    'noAnswer', '[]'::jsonb
  ) from items
$$;
select is(pg_temp.lock(:'game', :plan), 'ok', 'LOCK-4: the game gets its lineup');
select is(
  pg_temp.added(:'aster', :'game'), pg_temp.expected('Aster', true),
  'LOCK-4 LOCK-8 PREF-5: the captain sees the lineup, with what everyone chose and got'
);
select is(
  pg_temp.added(account, :'game'), pg_temp.expected(name, false),
  format('LOCK-4 LOCK-8 PREF-5: %s sees the lineup, and only their own choices and result', what)
)
from (values
  (:'bramble'::uuid, 'Bramble', 'a starter'), (:'clover', 'Clover', 'a sub'), (:'fern', 'Fern', 'someone who got neither choice'),
  (:'iris', 'Iris', 'someone who can''t come'), (:'juniper', 'Juniper', 'someone who didn''t answer')
) people (account, name, what);
select is(
  (
    select jsonb_agg(one - array[
      'id', 'day', 'startTime', 'startsAt', 'answersCloseAt', 'location', 'opponent', 'isCancelled', 'hasStarted'
    ]) from pg_temp.items(pg_temp.games(account, :'falcons'))
  ),
  jsonb_build_array(jsonb_build_object('lineupState', 'published', 'myPlace', place::jsonb, 'isComing', is_coming::jsonb, 'comingCount', 8)),
  format('LOCK-4 PREF-5: the list of games has just the place of %s', what)
)
from (values
  (:'aster'::uuid, 'the captain', '{"position": "setter", "isSub": false}', 'true'),
  (:'clover', 'a sub', '{"position": "outside", "isSub": true}', 'true'), (:'iris', 'someone who can''t come', 'null', 'false'),
  (:'juniper', 'someone who didn''t answer', 'null', 'null')
) people (account, what, place, is_coming);
select is(
  pg_temp.next_game(account) - array['id', 'day', 'startTime', 'location', 'opponent'],
  jsonb_build_object('lineupState', 'published', 'myPlace', place::jsonb, 'isComing', is_coming::jsonb),
  format('LOCK-4 PREF-5: the dashboard has just the place of %s', what)
)
from (values
  (:'bramble'::uuid, 'a starter', '{"position": "outside", "isSub": false}', 'true'), (:'clover', 'a sub', '{"position": "outside", "isSub": true}', 'true'),
  (:'juniper', 'someone who didn''t answer', 'null', 'null')
) people (account, what, place, is_coming);
select is(
  (
    select string_agg(distinct found[1], ', ')
    from regexp_matches(concat(
      pg_temp.game(account, :'game'), pg_temp.games(account, :'falcons'), pg_temp.look(account, 'get_my_teams()')
    ), '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'g') found
    where found[1] not in (:'falcons', :'game')
  ),
  null, format('PREF-5 ACC-5: %s gets no ID of anyone', who)
)
from (values (:'aster'::uuid, 'the captain'), (:'bramble', 'a player')) people (account, who);
select is(
  concat_ws(', ', coalesce(pg_temp.game(account, :'game')::text, 'null'), coalesce(pg_temp.games(account, :'falcons')::text, 'null'),
    position('outside' in pg_temp.look(account, 'get_my_teams()')::text)),
  'null, null, 0', format('TEAM-7 QUAL-3: %s sees nothing of it', who)
)
from (values (:'kale'::uuid, 'the captain of another team'), (:'unnamed', 'someone without a profile')) people (account, who);
select is(
  pg_temp.visit(format(call, :'game'), 'anon'), 'ERROR permission denied for function ' || split_part(split_part(call, '.', 2), '(', 1),
  format('TEAM-7 QUAL-3: a visitor can''t run %s', split_part(split_part(call, '.', 2), '(', 1))
)
from (values ('select public.get_game(%L)'), ('select public.get_games(%L)'), ('select public.get_team(%L)')) calls (call);

-- Clover joined before Dahlia, but is a sub.
select is(
  pg_temp.lineup(:'bramble', :'game'),
  'setter Aster, outside Bramble (you), outside Dahlia, sub outside Clover, middle Elder, middle Fern, opposite Gorse, libero Heather',
  'LOCK-4: the lineup goes by position, then has starters before subs, and then goes by when they joined'
);

-- No lineup (LOCK-5)

select pg_temp.due_game(:'falcons', '3 hours') as short \gset
select pg_temp.answered(:'short', :'aster', 'setter', 'fill'), pg_temp.answered(:'short', :'bramble'), pg_temp.answered(:'short', :'clover'),
  pg_temp.answered(:'short', :'dahlia'), pg_temp.answered(:'short', :'iris', null) \g /dev/null
select is(
  pg_temp.lock(:'short') || ' / ' || pg_temp.state(account, :'short') || ' / ' || pg_temp.lineup(account, :'short') || ' / '
    || coalesce(pg_temp.game(account, :'short') ->> 'myPlace', 'no place') || ' / ' || pg_temp.names(account, :'short', 'coming') || ' / '
    || pg_temp.names(account, :'short', 'notComing') || ' / ' || pg_temp.names(account, :'short', 'noAnswer'),
  outcome || ' / none, none / none / no place / Aster, Bramble, Clover, Dahlia / Elder, Fern, Gorse, Heather, Iris, Juniper / nobody at all',
  format('LOCK-5: with 4 players there is no lineup, and %s sees who is coming', who)
)
from (values (1, :'aster'::uuid, 'the captain', 'ok'), (2, :'bramble', 'a player', 'not due')) people (turn, account, who, outcome)
order by turn;

-- Open places (LOCK-11)

create function pg_temp.others(account uuid, game text) returns text language sql as $$
  select pg_temp.names(account, game, 'coming') || ' / ' || pg_temp.names(account, game, 'notComing') || ' / ' || (
    select one ->> 'comingCount' from pg_temp.items(pg_temp.games(account, pg_temp.game(account, game) ->> 'teamId')) where one ->> 'id' = game
  )
$$;
select is(
  pg_temp.leave(:'bramble', :'falcons') || ', ' || pg_temp.lineup(:'dahlia', :'game') || ' / ' || pg_temp.others(:'dahlia', :'game'),
  'ok, setter Aster, outside Dahlia (you), outside Open, sub outside Clover, middle Elder, middle Fern, opposite Gorse, libero Heather / '
    'Aster, Clover, Dahlia, Elder, Fern, Gorse, Heather / Iris, Juniper / 7',
  'LOCK-11 TEAM-5: when someone leaves before the start, their place is open, and nobody else''s changes'
);
select is(
  (select jsonb_agg(one) from pg_temp.items(pg_temp.added(account, :'game') -> 'lineup') where (one ->> 'isOpen')::boolean),
  '[{"name": null, "isYou": false, "isOpen": true, "position": "outside", "isSub": false}]',
  format('LOCK-11 PREF-5: for %s, nothing about who left is in an open place', who)
)
from (values (:'aster'::uuid, 'the captain'), (:'dahlia', 'a player')) people (account, who);
select is(
  pg_temp.remove(:'aster', :'falcons', :'clover') || ', ' || pg_temp.run(:'gorse', 'delete_my_account()') || ', '
    || pg_temp.lineup(:'dahlia', :'game') || ' / ' || pg_temp.others(:'dahlia', :'game') || ' / ' || pg_temp.state(:'dahlia', :'game'),
  'ok, ok, setter Aster, outside Dahlia (you), outside Open, sub outside Open, middle Elder, middle Fern, opposite Open, libero Heather / '
    'Aster, Dahlia, Elder, Fern, Heather / Iris, Juniper / 5 / published, published',
  'LOCK-11 TEAM-5 ACC-4: the same for a sub who is removed and someone who deletes their account'
);
select is(
  position(id in pg_temp.stored(:'game')), 0, format('ACC-4 LOCK-11: nothing stored in the lineup points to %s', what)
)
from (values (:'bramble', 'someone who left before the start'), (:'gorse', 'a deleted account')) people (id, what);
select is(
  pg_temp.names(:'aster', :'short', 'coming') || ' / ' || pg_temp.state(:'aster', :'short'), 'Aster, Dahlia / none, none',
  'LOCK-5 LOCK-11: without a lineup, people who left aren''t coming anymore'
);
select pg_temp.add(:'falcons', :'bramble', 20) \g /dev/null
select is(
  pg_temp.lineup(:'bramble', :'game') || ' / ' || coalesce(pg_temp.game(:'bramble', :'game') ->> 'myPlace', 'no place') || ' / ' || pg_temp.others(:'bramble', :'game'),
  'setter Aster, outside Dahlia, outside Open, sub outside Open, middle Elder, middle Fern, opposite Open, libero Heather / no place / '
    'Aster, Dahlia, Elder, Fern, Heather / Iris, Juniper, Bramble / 5',
  'LOCK-11: coming back doesn''t fill the place, and someone who joins after answers close isn''t coming'
);
select is(
  pg_temp.start_in(:'game', '-1 second') || ', ' || pg_temp.lineup(:'dahlia', :'game'),
  'waited, setter Aster, outside Dahlia (you), outside Open, sub outside Open, middle Elder, middle Fern, opposite Open, libero Heather',
  'LOCK-11 ACC-4: a place that was open at the start stays open'
);

-- After the start (ACC-4)

-- The design doesn't say in which order two people come who have both left the team.
create function pg_temp.in_any_order(lineup text) returns text language sql as $$
  select string_agg(part, ', ' order by part) from regexp_split_to_table(lineup, ', ') part
$$;

select is(
  pg_temp.leave(:'elder', :'falcons') || ', ' || pg_temp.lineup(:'dahlia', :'game'),
  'ok, setter Aster, outside Dahlia (you), outside Open, sub outside Open, middle Fern, middle Elder, opposite Open, libero Heather',
  'LOCK-11 TEAM-5: whoever leaves after the start keeps their place, after those who are still on the team'
);
select is(
  pg_temp.remove(:'aster', :'falcons', :'fern') || ', ' || pg_temp.in_any_order(pg_temp.lineup(:'dahlia', :'game')),
  'ok, ' || pg_temp.in_any_order(
    'setter Aster, outside Dahlia (you), outside Open, sub outside Open, middle Elder, middle Fern, opposite Open, libero Heather'
  ),
  'LOCK-11 TEAM-5: so does whoever is removed after the start'
);
select is(
  pg_temp.run(:'heather', 'delete_my_account()') || ', ' || pg_temp.run(:'elder', 'delete_my_account()') || ', '
    || pg_temp.in_any_order(pg_temp.lineup(:'dahlia', :'game')),
  'ok, ok, ' || pg_temp.in_any_order(
    'setter Aster, outside Dahlia (you), outside Open, sub outside Open, middle Fern, middle nobody, opposite Open, libero nobody'
  ),
  'ACC-4: a deleted account has no name in past lineups, also when they had left the team before'
);
select is(
  (select jsonb_agg(one) from pg_temp.items(pg_temp.added(account, :'game') -> 'lineup') where one ->> 'position' = 'libero'),
  '[{"name": null, "isYou": false, "isOpen": false, "position": "libero", "isSub": false}]',
  format('ACC-4 PREF-5: %s gets nothing else about a deleted account', who)
)
from (values (:'aster'::uuid, 'the captain'), (:'dahlia', 'a player')) people (account, who);
select is(
  position(id in pg_temp.stored(:'game')), 0, 'ACC-4: nothing stored in the lineup points to a deleted account'
)
from (values (:'heather'), (:'elder')) people (id);
select is(
  pg_temp.names(:'dahlia', :'game', 'coming') like '%Fern%' and pg_temp.state(:'dahlia', :'game') = 'published, published', true,
  'LOCK-4: a past game keeps its lineup'
);

-- Exactly at the start, the place isn't open anymore.
select pg_temp.new_team(:'aster') as crows,
  pg_temp.new_account('Lily') as lily, pg_temp.new_account('Moss') as moss, pg_temp.new_account('Nettle') as nettle,
  pg_temp.new_account('Olive') as olive, pg_temp.new_account('Poppy') as poppy, pg_temp.new_account('Quince') as quince \gset
select pg_temp.add(:'crows', account, place)
from (values (:'lily'::uuid, 1), (:'moss', 2), (:'nettle', 3), (:'olive', 4), (:'poppy', 5), (:'quince', 6)) people (account, place) \g /dev/null
create function pg_temp.five(team text, start interval, lily uuid, moss uuid, nettle uuid, olive uuid, poppy uuid) returns text language plpgsql as $$
declare
  game text := pg_temp.due_game(team, start);
begin
  perform pg_temp.answered(game, account, 'setter', 'fill') from unnest(array[lily, moss, nettle, olive, poppy]) account;
  return game;
end $$;
\set five :'lily', :'moss', :'nettle', :'olive', :'poppy'
\set five_plan '\'Lily setter, Moss outside, Nettle outside, Olive middle, Poppy middle\''
select pg_temp.five(:'crows', '1 hour', :five) as starting, pg_temp.five(:'crows', '2 hours', :five) as later \gset
select is(
  pg_temp.lock(:'starting', :five_plan) || ', ' || pg_temp.lock(:'later', :five_plan) || ', ' || pg_temp.start_in(:'starting', '0') || ', '
    || pg_temp.leave(:'moss', :'crows') || ', ' || pg_temp.lineup(:'lily', :'starting') || ' / ' || pg_temp.lineup(:'lily', :'later'),
  'ok, ok, waited, ok, setter Lily (you), outside Nettle, outside Moss, middle Olive, middle Poppy / '
    'setter Lily (you), outside Nettle, outside Open, middle Olive, middle Poppy',
  'LOCK-11: someone who leaves right at the start keeps their place in that game, and not in the next one'
);

-- Handing over (PREF-5)

select is(
  pg_temp.run(:'aster', format('hand_over_team(p_team_id => %L, p_player_id => %L)', :'crows', pg_temp.player_id(:'crows', :'lily'))) || ', '
    || (
      select string_agg(concat_ws(' ', who, coalesce((
        select string_agg(one ->> 'name', ' ' order by one ->> 'name') from pg_temp.items(pg_temp.game(account, :'later') -> 'lineup') where one ? 'result'
      ), 'nobody')), ', ' order by who)
      from (values (:'aster'::uuid, 'before:'), (:'lily', 'now:')) people (account, who)
    ),
  'ok, before: nobody, now: Lily Nettle Olive Poppy', 'TEAM-2 PREF-5: after handing over, only the new captain sees what everyone got'
);

-- Moving a game that is locked (SCH-3)

select current_date + 30 as day \gset
create function pg_temp.move_to(game text, new_day date) returns text language sql as $$
  update public.games set day = new_day, start_time = '19:00', starts_at = (new_day + time '19:00') at time zone 'America/Denver'
  where id::text = game returning 'moved'
$$;
select pg_temp.move_to(:'later', :'day') \g /dev/null
select pg_temp.stored(:'later') as before \gset
select is(
  pg_temp.save(:'lily', :'crows', :'later', :'day', start_time, clears) || ', ' || (pg_temp.stored(:'later') = :'before') || ', '
    || pg_temp.state(:'nettle', :'later') || ', ' || (pg_temp.game(:'nettle', :'later') ->> 'areAnswersClosed'),
  'ok, true, published, published, true', format('SCH-3: at %s on the same day, a locked game keeps its lineup and stays locked', start_time)
)
from (values (time '21:30', null::boolean), ('09:15', false), ('00:00', true), ('23:59', null)) times (start_time, clears);
select is(
  pg_temp.save_zone(:'lily', :'crows', zone) || ', ' || (pg_temp.stored(:'later') = :'before') || ', ' || pg_temp.state(:'nettle', :'later'),
  'ok, true, published, published', format('TEAM-6 SCH-3: so does a new time zone, %s', zone)
)
from (values (1, 'Asia/Tokyo'), (2, 'Pacific/Honolulu'), (3, 'America/Denver')) zones (turn, zone) order by turn;
select is(
  pg_temp.save(:'lily', :'crows', :'later', :'day'::date + 1, '19:00', clears) || ', ' || (pg_temp.stored(:'later') = :'before'),
  'ERROR clears_answers, true', 'SCH-3: another day is refused without the captain''s "yes", and keeps the lineup'
)
from (values (null::boolean), (false)) arguments (clears);
-- What the site needs for its question.
create function pg_temp.asked_about(captain uuid, team text, game text, new_day date) returns jsonb language plpgsql as $$
declare
  result text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', captain)::text, true);
  perform public.save_game(team::uuid, game::uuid, new_day, '19:00', 'Main gym', null, null);
  return '"moved"';
exception when others then
  get stacked diagnostics result = pg_exception_detail;
  return result;
end $$;
select is(
  pg_temp.asked_about(:'lily', :'crows', :'later', :'day'::date + 1), '{"answerCount": 4, "hasLineup": true}',
  'SCH-3: the refusal says how many answers there are, and that there is a lineup'
);
-- In part 2, the captain can add someone who never answered.
create function pg_temp.move_without_answers(captain uuid, team text, game text, new_day date) returns text language plpgsql as $$
declare
  result text;
begin
  delete from public.game_answers where game_id::text = game;
  result := pg_temp.save(captain, team, game, new_day, '19:00', false);
  raise exception 'undo';
exception when others then
  return result;
end $$;
select is(
  pg_temp.move_without_answers(:'lily', :'crows', :'later', :'day'::date + 1), 'ERROR clears_answers',
  'SCH-3: also when nobody in the lineup has an answer'
);
select is(
  pg_temp.save(account, :'crows', :'later', :'day'::date + 1, '19:00', true) || ', ' || (pg_temp.stored(:'later') = :'before'),
  'ERROR team_unavailable, true', format('SCH-2 QUAL-3: %s can''t clear a lineup', who)
)
from (values (:'aster'::uuid, 'a player'), (:'kale', 'the captain of another team')) people (account, who);
select is(
  pg_temp.save(:'lily', :'crows', :'later', :'day'::date + 1, '19:00', true) || ', ' || pg_temp.has_none(:'later') || ', '
    || pg_temp.state(:'nettle', :'later') || ', ' || pg_temp.lineup(:'nettle', :'later') || ', '
    || coalesce(pg_temp.game(:'nettle', :'later') ->> 'myPlace', 'no place') || ', ' || (pg_temp.game(:'nettle', :'later') ->> 'areAnswersClosed')
    || ', ' || pg_temp.names(:'nettle', :'later', 'coming') || ' / ' || pg_temp.names(:'nettle', :'later', 'noAnswer'),
  'ok, true, null, null, none, no place, false, nobody at all / Aster, Lily, Nettle, Olive, Poppy, Quince',
  'SCH-3: with it, another day removes the lineup and the answers, and takes answers again'
);
select is(
  pg_temp.fetch(pg_temp.new_key(), :'later'), null, 'SCH-3 LOCK-1: then it isn''t due until answers close on the new day'
);
select pg_temp.answered(:'later', account, 'middle', 'fill') from unnest(array[:'lily', :'nettle', :'olive', :'poppy', :'quince']::uuid[]) account \g /dev/null
update public.games set answers_close_at = now() where id = :'later';
select is(
  pg_temp.lock(:'later', 'Quince setter, Lily outside, Nettle outside') || ', ' || pg_temp.lineup(:'quince', :'later'),
  'ok, setter Quince (you), outside Lily, outside Nettle, middle Olive, middle Poppy', 'SCH-3 LOCK-3: when they do, it gets a new lineup'
);
-- Its tries for the old day don't count on the new one.
create function pg_temp.tries_after(captain uuid, team text, new_day date, start_time time) returns text language plpgsql as $$
declare
  game text := pg_temp.due_game(team, '3 hours');
  result text;
begin
  perform pg_temp.move_to(game, new_day);
  update public.games set lock_tries = 5 where id::text = game;
  result := pg_temp.save(captain, team, game, new_day, start_time, false);
  result := concat_ws(', ', result, (select lock_tries from public.games where id::text = game));
  result := concat_ws(', ', result, pg_temp.save(captain, team, game, new_day + 1, start_time, false));
  result := concat_ws(', ', result, (select lock_tries from public.games where id::text = game));
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(
  pg_temp.tries_after(:'lily', :'crows', :'day'::date + 5, '20:00'), 'ok, 5, ok, 0',
  'SCH-3 LOCK-2: another day sets the count of tries back to 0, and another time that day doesn''t'
);
-- A stored "no lineup" goes too.
select pg_temp.due_game(:'crows', '4 hours') as empty \gset
select is(
  pg_temp.lock(:'empty') || ', ' || pg_temp.state(:'nettle', :'empty') || ', '
    || pg_temp.save(:'lily', :'crows', :'empty', :'day', '19:00', false) || ', ' || pg_temp.state(:'nettle', :'empty') || ', ' || pg_temp.has_none(:'empty'),
  'ok, none, none, ok, null, null, true', 'SCH-3 LOCK-5: a game without a lineup or answers moves without a question, and is unlocked too'
);

-- The days when the clocks change in Denver: the second Sunday in March, and the first one in
-- November.
select day as spring from (
  select (first + (7 - extract(dow from first)::integer) % 7 + 7) as day
  from (values (date_trunc('year', now())::date), (date_trunc('year', now() + interval '1 year')::date)) years (new_year)
  cross join lateral (select (new_year + interval '2 months')::date as first) march
) days where day > current_date + 2 order by day limit 1 \gset
select day as autumn from (
  select first + (7 - extract(dow from first)::integer) % 7 as day
  from (values (date_trunc('year', now())::date), (date_trunc('year', now() + interval '1 year')::date)) years (new_year)
  cross join lateral (select (new_year + interval '10 months')::date as first) november
) days where day > current_date + 2 order by day limit 1 \gset
create function pg_temp.over_change(captain uuid, team text, new_day date, lily uuid, moss uuid, nettle uuid, olive uuid, poppy uuid)
returns text language plpgsql as $$
declare
  game text := pg_temp.five(team, '3 hours', lily, moss, nettle, olive, poppy);
  result text := pg_temp.lock(game);
  before text := pg_temp.stored(game);
begin
  perform pg_temp.move_to(game, new_day);
  return concat_ws(
    ', ', result, pg_temp.save(captain, team, game, new_day, '02:30'), (pg_temp.stored(game) = before)::text,
    pg_temp.save(captain, team, game, new_day, '01:30'), (pg_temp.stored(game) = before)::text,
    pg_temp.save(captain, team, game, new_day, '00:00'), (pg_temp.stored(game) = before)::text, pg_temp.state(captain, game),
    pg_temp.save(captain, team, game, new_day - 1, '23:59'), pg_temp.save(captain, team, game, new_day - 1, '23:59', true), pg_temp.has_none(game)::text
  );
end $$;
select pg_temp.add(:'crows', :'moss', 30) \g /dev/null
select is(
  pg_temp.over_change(:'lily', :'crows', day, :five),
  'ok, ok, true, ok, true, ok, true, published, published, ERROR clears_answers, ok, true',
  format('SCH-3 TEAM-6: on the day the clocks go %s, any time that day keeps the lineup, and a minute earlier is another day', what)
)
from (values (:'spring'::date, 'forward'), (:'autumn', 'back')) days (day, what);

-- A new time zone can close answers right away (LOCK-1). The game is then due, with the answers
-- it has. It is always 2 hours later in Panama than in Phoenix.
select date_trunc('minute', now()) + interval '3 hours' as start \gset
select pg_temp.five(:'crows', '3 hours', :five) as sooner \gset
select pg_temp.save_zone(:'lily', :'crows', 'America/Phoenix') \g /dev/null
update public.games set day = (:'start'::timestamptz at time zone 'America/Phoenix')::date,
  start_time = (:'start'::timestamptz at time zone 'America/Phoenix')::time, starts_at = :'start',
  answers_close_at = :'start'::timestamptz - interval '2 hours'
where id = :'sooner';
select is(
  coalesce(pg_temp.fetch(pg_temp.new_key(), :'sooner') ->> 'id', 'not due') || ', ' || pg_temp.save_zone(:'lily', :'crows', 'America/Panama')
    || ', ' || pg_temp.lock(:'sooner') || ', ' || pg_temp.state(:'nettle', :'sooner'),
  'not due, ok, ok, published, published', 'LOCK-1 TEAM-6: a new time zone can make a game due at once'
);
-- So can adding one less than 2 hours before the start.
select gen_random_uuid() as late, date_trunc('minute', now()) + interval '100 minutes' as start \gset
select is(
  pg_temp.save(:'lily', :'crows', :'late', (:'start'::timestamptz at time zone 'America/Panama')::date, (:'start'::timestamptz at time zone 'America/Panama')::time)
    || ', ' || pg_temp.lock(:'late') || ', ' || pg_temp.state(:'nettle', :'late') || ', ' || pg_temp.names(:'nettle', :'late', 'coming'),
  'ok, ok, none, none, nobody at all', 'LOCK-1 LOCK-5: a game that is added less than 2 hours before the start locks at once, with nobody coming'
);

-- Cancelling a game that is locked (SCH-4)

select is(
  pg_temp.cancel(:'lily', :'sooner') || ', ' || pg_temp.state(account, :'sooner') || ', ' || pg_temp.lineup(account, :'sooner') || ', '
    || coalesce(pg_temp.game(account, :'sooner') ->> 'myPlace', 'no place') || ', ' || coalesce((
      select one ->> 'myPlace' from pg_temp.items(pg_temp.games(account, :'crows')) where one ->> 'id' = :'sooner'
    ), 'no place'),
  'ok, null, null, none, no place, no place', format('SCH-4: once it is cancelled, %s sees no lineup', who)
)
from (values (:'lily'::uuid, 'the captain'), (:'nettle', 'a player')) people (account, who);

-- Deleting the team (TEAM-9)

select is(
  pg_temp.run(:'lily', format('delete_team(p_team_id => %L)', :'crows')) || ', ' || pg_temp.has_none(:'starting') || ', '
    || pg_temp.has_none(:'later') || ', ' || pg_temp.has_none(:'game'),
  'ok, true, true, false', 'TEAM-9: deleting a team deletes its lineups, and no other ones'
);

select * from finish();
rollback;
