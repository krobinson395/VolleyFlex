-- How a game locks: asking the site, the key, which game comes first, and what is saved
-- (LOCK-1 to LOCK-5, M-1, M-2). See "How a game locks on time" in docs/design/lineups.md. Who
-- sees the lineup is in lineups.test.sql, and miss points are in lineups_points.test.sql. Two
-- things at the same moment need two connections, so that is in lineups-locking.spec.ts.
--
-- Everything here is rolled back. The job in the database and the one that sends requests only
-- see what was committed, so nothing is ever sent.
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

-- Makes a team in which this many are coming to a game that is due, and some others aren't.
create function pg_temp.crowd(coming integer, others integer default 0) returns text language plpgsql as $$
declare
  captain uuid := pg_temp.new_account('Player 01');
  team text := pg_temp.new_team(captain);
  game text := pg_temp.due_game(team);
  account uuid := captain;
begin
  for number in 1..greatest(coming, 1) + others loop
    if number > 1 then
      account := pg_temp.new_account('Player ' || to_char(number, 'FM00'));
      perform pg_temp.add(team, account, number);
    end if;
    if number <= coming then
      perform pg_temp.answered(game, account);
    end if;
  end loop;
  return game;
end $$;
create function pg_temp.team_of(game text) returns text language sql as $$
  select team_id::text from public.games where id::text = game
$$;
create function pg_temp.captain_of(game text) returns uuid language sql as $$
  select captain_id from public.teams where id::text = pg_temp.team_of(game)
$$;

-- Asking the site (LOCK-2)

-- There is never such a name, and nothing is sent anyway, because all of this is undone.
\set address https://nowhere.invalid
create function pg_temp.ask() returns text language sql as $$
  select coalesce(nullif(pg_temp.as_owner('select public.ask_for_lineups()'), ''), 'ok')
$$;
create function pg_temp.asked() returns text language sql as $$
  select pg_temp.as_owner('select count(*) from net.http_request_queue where url like ''https://nowhere.invalid/%''')
$$;
create function pg_temp.count_keys() returns text language sql as $$
  select pg_temp.as_owner('select count(*) from public.lock_keys')
$$;
select pg_temp.carry_out('delete from public.lock_keys') \g /dev/null

select is(
  pg_temp.set_address(null) || ', ' || pg_temp.ask() || ', ' || pg_temp.asked() || ', ' || pg_temp.count_keys(),
  'set, ok, 0, 0', 'LOCK-2: without an address and without a due game, the job does nothing'
);
select is(
  pg_temp.set_address(:'address') || ', ' || pg_temp.ask() || ', ' || pg_temp.asked() || ', ' || pg_temp.count_keys(),
  'set, ok, 0, 0', 'LOCK-2: without a due game, the job does nothing'
);
select pg_temp.crowd(5, 1) as game \gset
select is(
  pg_temp.set_address(null) || ', ' || pg_temp.ask() || ', ' || pg_temp.asked() || ', ' || pg_temp.count_keys(),
  'set, ok, 0, 0', 'LOCK-2: with a due game but without an address, the job does nothing'
);
select matches(
  pg_temp.set_address(address) || ', ' || pg_temp.ask() || ', ' || pg_temp.count_keys(),
  '^ERROR .* violates check constraint .*, ok, 0$', format('LOCK-2: %s is refused as the address', what)
)
from (values
  -- Someone who empties the field in Supabase's table editor may leave an empty text.
  ('', 'an empty text'), (' ', 'a space'), ('null', 'the word null'), ('nowhere.invalid', 'a name alone'), ('https://', 'an address without a name'),
  ('https://nowhere.invalid/', 'an address with a slash'), ('https://nowhere.invalid/api/lock-games', 'the whole address'),
  ('https://nowhere.invalid?site=1', 'an address with a question mark'), ('https://nowhere.invalid#top', 'an address with a hash'),
  ('https://someone@nowhere.invalid', 'an address with a user'), (' https://nowhere.invalid', 'an address after a space'),
  ('https://nowhere.invalid ', 'an address before a space'), (E'https://nowhere.invalid\n', 'an address before a new line'),
  (E'https://nowhere.invalid\nhttps://nowhere.invalid', 'two addresses'), ('ftp://nowhere.invalid', 'another kind of address'),
  ('javascript:nowhere.invalid', 'a script')
) mistakes (address, what);
select is(
  pg_temp.as_owner('select count(*) from public.lock_settings'), '1', 'LOCK-2: the only row for the address is there from the start'
);

-- Each of these alone is a reason to leave a game alone.
create function pg_temp.asks_when(game text, change text) returns text language plpgsql as $$
declare
  result text;
begin
  begin
    execute format('update public.games set %s where id = %L', change, game);
    result := pg_temp.ask() || ', ' || pg_temp.asked();
    raise exception 'undo';
  exception when others then
    if sqlerrm <> 'undo' then
      return 'ERROR ' || sqlerrm;
    end if;
  end;
  return result;
end $$;
select pg_temp.set_address(:'address') \g /dev/null
select is(pg_temp.asks_when(:'game', change), 'ok, ' || requests, format('LOCK-1 LOCK-2: %s', what))
from (values
  ('answers_close_at = now()', 1, 'exactly when answers close, the job asks for a lineup'),
  ('answers_close_at = now() - interval ''1 second''', 1, 'and a second later'),
  ('answers_close_at = clock_timestamp() + interval ''1 second''', 0, 'but not a second before'),
  ('cancelled_at = now()', 0, 'not for a cancelled game'),
  ('starts_at = now()', 0, 'not for a game that starts right now'),
  ('starts_at = now() - interval ''1 minute''', 0, 'not for a game that has started'),
  ('starts_at = clock_timestamp() + interval ''2 seconds''', 1, 'but for one that is about to start')
) games (change, requests, what);

select pg_temp.crowd(3) as second_game \gset
select is(
  pg_temp.ask() || ', ' || pg_temp.asked() || ', ' || pg_temp.count_keys(), 'ok, 1, 1',
  'LOCK-2: with two due games, the job sends one request and stores one key'
);
create function pg_temp.request(number integer) returns jsonb language sql as $$
  select case when result like 'ERROR%' then jsonb_build_object('error', result) else result::jsonb end
  from pg_temp.as_owner(format(
    'select jsonb_build_object(''method'', method, ''url'', url, ''type'', headers, ''body'', convert_from(body, ''UTF8'')::jsonb, ''wait'', timeout_milliseconds)
     from net.http_request_queue where url like ''https://nowhere.invalid/%%'' order by id offset %s limit 1', number - 1
  )) result
$$;
select is(
  pg_temp.request(1) #- '{type}' #- '{body,key}',
  jsonb_build_object('method', 'POST', 'url', :'address' || '/api/lock-games', 'body', '{}'::jsonb, 'wait', 30000),
  'LOCK-2: it is a POST to the right address with nothing but a key, and waits up to 30 seconds'
);
select matches(
  lower(pg_temp.request(1) ->> 'type'), '"content-type": "application/json"', 'LOCK-2: it says that the body is JSON'
);
select ok(
  char_length(pg_temp.request(1) #>> '{body,key}') >= 32, 'LOCK-2: the key is too long to guess'
);
select is(
  pg_temp.as_owner('select key_hash || '' '' || (expires_at - now() between ''5 minutes'' and ''6 minutes'') from public.lock_keys'),
  encode(sha256(convert_to(pg_temp.request(1) #>> '{body,key}', 'UTF8')), 'hex') || ' true',
  'LOCK-2: the database keeps only the SHA-256 of the key, for 5 minutes'
);
select is(
  pg_temp.ask() || ', ' || pg_temp.asked() || ', ' || pg_temp.count_keys() || ', '
    || (pg_temp.request(1) #>> '{body,key}' = pg_temp.request(2) #>> '{body,key}'),
  'ok, 2, 2, false', 'LOCK-2: a minute later the games are still due, so it asks again, with a new key'
);
select is(
  (
    select count(*)::integer from generate_series(1, 2) number
    where pg_temp.due(pg_temp.request(number) #>> '{body,key}') ->> 'id' in (:'game', :'second_game')
  ),
  2, 'LOCK-2: both keys work'
);
select is(
  pg_temp.as_owner('with old as (update public.lock_keys set expires_at = now() - interval ''1 second'' returning 1) select count(*) from old')
    || ', ' || pg_temp.ask() || ', ' || pg_temp.count_keys(),
  '2, ok, 1', 'LOCK-2: keys that are over are deleted on the way'
);
select is(
  pg_temp.lock(:'game') || ', ' || pg_temp.lock(:'second_game') || ', ' || pg_temp.asked() || ', ' || pg_temp.ask() || ', ' || pg_temp.asked(),
  'ok, ok, 3, ok, 3', 'LOCK-2 LOCK-3: once each game has a lineup or a stored "no lineup", the job has nothing to do'
);
select is(
  pg_temp.visit('select public.ask_for_lineups()', as_role), 'ERROR permission denied for function ask_for_lineups',
  format('QUAL-3: %s can''t start the job', who)
)
from (values ('anon', 'visitors'), ('authenticated', 'signed-in users')) roles (as_role, who);

-- The two jobs in the database

select is(
  pg_temp.as_owner(
    'select string_agg(schedule || '' '' || active, '', '') from cron.job
     where jobname = ''ask-for-lineups'' and command ~ ''ask_for_lineups\(\)'''
  ),
  '* * * * * true', 'LOCK-2: a job asks for lineups every minute'
);
select matches(
  pg_temp.as_owner('select string_agg(schedule || '' '' || active, '', '') from cron.job where jobname = ''delete-job-log'''),
  '^[0-5]?\d ([01]?\d|2[0-3]) \* \* \* true$', 'LOCK-2: another one runs once a day'
);
select pg_temp.carry_out(
  'insert into cron.job_run_details (jobid, runid, username, status, start_time, end_time) values
    (1, 9000000000000001, ''postgres'', ''succeeded'', now() - interval ''49 hours'', now() - interval ''49 hours''),
    (1, 9000000000000002, ''postgres'', ''failed'', now() - interval ''49 hours'', now() - interval ''49 hours''),
    (1, 9000000000000003, ''postgres'', ''succeeded'', now() - interval ''47 hours'', now() - interval ''47 hours''),
    (1, 9000000000000004, ''postgres'', ''running'', now(), null)'
) \g /dev/null
select pg_temp.carry_out(pg_temp.as_owner('select command from cron.job where jobname = ''delete-job-log''')) \g /dev/null
select is(
  pg_temp.as_owner('select string_agg(right(runid::text, 1), '', '' order by runid) from cron.job_run_details where runid > 9000000000000000'),
  '3, 4', 'LOCK-2: it deletes what the jobs logged more than 2 days ago, and nothing newer'
);

-- The key

select pg_temp.crowd(6, 2) as game, pg_temp.new_key() as key \gset
create temp table keys (key text, what text);
insert into keys values
  (null, 'no key'), ('', 'an empty key'), (gen_random_uuid()::text, 'a made-up key'), (upper(:'key'), 'a key in capitals'),
  (:'key' || ' ', 'a key with a space'), (encode(sha256(convert_to(:'key', 'UTF8')), 'hex'), 'the hash of a key'),
  (pg_temp.new_key('-1 second'), 'a key that is over');
select is(
  pg_temp.due(key) ->> 'error' || ', ' || pg_temp.save_lineup(key, :'game', 'wrong too', '"wrong too"'), 'ERROR key_invalid, ERROR key_invalid',
  format('LOCK-2 QUAL-3: %s opens nothing', what)
)
from keys;
select is(
  pg_temp.visit('select public.' || call, 'authenticated', pg_temp.captain_of(:'game')), 'ERROR key_invalid',
  format('QUAL-3: being the captain doesn''t help without a key: %s', split_part(call, '(', 1))
)
from (values
  ('get_due_game(p_key => ''mine'')'),
  ('save_locked_lineup(p_key => ''mine'', p_game_id => gen_random_uuid(), p_stamp => '''', p_placements => ''[]'')')
) calls (call);

-- What the site gets

select coalesce(pg_temp.fetch(:'key', :'game'), '{}') as found \gset
select is(
  (select string_agg(key, ', ' order by key) from jsonb_object_keys(:'found'::jsonb) key) || ' / '
    || (select string_agg(distinct key, ', ' order by key) from pg_temp.items(:'found'::jsonb -> 'players'), jsonb_object_keys(one) key),
  'id, players, stamp / firstChoice, id, missPoints, secondChoice, subAppearances, willingToSub',
  'PREF-5 ACC-5: the site gets exactly these parts of a due game'
);
select is(
  (select string_agg(m.player_id::text, ', ' order by m.player_id) from public.team_members m
   join public.game_answers a using (team_id, user_id) where a.game_id::text = :'game' and a.is_coming),
  (select string_agg(one ->> 'id', ', ' order by one ->> 'id') from pg_temp.items(:'found'::jsonb -> 'players')),
  'LOCK-4: everyone who is coming is in it, and nobody else'
);
select is(
  (
    select count(*)::integer from public.team_members m
    where m.team_id::text = pg_temp.team_of(:'game') and position(m.user_id::text in :'found') > 0
  ),
  0, 'ACC-5: it has no ID of an account'
);
select unalike(:'found'::text, '%' || word || '%', format('ACC-5: it says nothing about "%s"', word))
from (values ('Player'), ('Falcons'), ('Main gym'), ('@example.com')) words (word);
select is(
  pg_temp.save_lineup(:'key', :'game', :'found'::jsonb ->> 'stamp', pg_temp.fit(:'found'::jsonb -> 'players')) || ', '
    || coalesce(pg_temp.fetch(:'key', :'game')::text, 'null'),
  'ok, null', 'LOCK-2 LOCK-4: saving works with the same key, and gives back nothing. Then no game is due anymore'
);

-- Choices, and whether they are willing to be a sub.
select pg_temp.new_account('Aster') as aster, pg_temp.new_account('Bramble') as bramble, pg_temp.new_account('Clover') as clover \gset
select pg_temp.new_team(:'aster') as falcons \gset
select pg_temp.add(:'falcons', :'bramble', 1), pg_temp.add(:'falcons', :'clover', 2) \g /dev/null
select pg_temp.due_game(:'falcons') as game \gset
select pg_temp.answered(:'game', :'aster'), pg_temp.answered(:'game', :'bramble', 'setter', 'libero', true),
  pg_temp.answered(:'game', :'clover', null) \g /dev/null
select is(
  (
    select jsonb_object_agg(p.display_name, one - 'id')
    from pg_temp.items(pg_temp.fetch(pg_temp.new_key(), :'game') -> 'players')
    join public.team_members m on m.player_id::text = one ->> 'id' join public.profiles p using (user_id)
  ),
  '{
    "Aster": {"firstChoice": "fill", "secondChoice": null, "willingToSub": false, "missPoints": 0, "subAppearances": 0},
    "Bramble": {"firstChoice": "setter", "secondChoice": "libero", "willingToSub": true, "missPoints": 0, "subAppearances": 0}
  }',
  'LOCK-4 PREF-2 PREF-3: it has what each of them chose'
);
select pg_temp.lock(:'game') \g /dev/null

-- Which game comes first (LOCK-2, M-10)

create temp table queue (name text, game text);
insert into queue
select name, pg_temp.due_game(pg_temp.new_team(pg_temp.new_account('Captain of ' || name)), start)
from (values ('late', interval '3 hours'), ('early', '1 hour'), ('added second', '2 hours'), ('added first', '2 hours')) games (name, start);
update public.games g set created_at = now() - case q.name when 'added first' then interval '2 days' else '1 day' end
from queue q where q.game = g.id::text;
create function pg_temp.next_due(key text, times integer) returns text language plpgsql as $$
declare
  names text[] := '{}';
  found jsonb;
begin
  for turn in 1..times loop
    found := pg_temp.due(key);
    names := names || coalesce((select name from queue where game = found ->> 'id'), 'none');
  end loop;
  return array_to_string(names, ', ');
end $$;
select pg_temp.new_key() as key \gset
select pg_temp.due(key) from keys \g /dev/null
-- Teams take turns. The oldest one comes first, whenever its game starts.
create function pg_temp.age_team(game text, days integer) returns text language sql as $$
  update public.teams set created_at = now() - make_interval(days => days) where id = (select team_id from public.games where id::text = game)
  returning name
$$;
select pg_temp.age_team(game, case name when 'late' then 14 when 'added second' then 13 when 'early' then 12 else 11 end) from queue \g /dev/null
select is(
  pg_temp.next_due(:'key', 8),
  'late, added second, early, added first, late, added second, early, added first',
  'LOCK-2: teams take turns, and those without a turn go by their age. A game that comes back waits for the other teams'
);
select is(
  pg_temp.as_owner('select string_agg(distinct lock_tries::text, '', '') from public.games where id::text in (select game from queue)'),
  '2', 'LOCK-2: each time counts as a try, but not a call with a wrong key'
);
insert into queue select 'new', pg_temp.due_game(pg_temp.new_team(pg_temp.new_account('Captain of new')), '5 hours');
select pg_temp.age_team(game, 10) from queue where name = 'new' \g /dev/null
select is(
  pg_temp.next_due(:'key', 6), 'new, late, added second, early, added first, new',
  'LOCK-2: a team without a turn gets one, but not a second one because its game has fewer tries'
);
update public.games g set cancelled_at = now() from queue q where q.game = g.id::text and q.name in ('added first', 'new');
update public.games g set starts_at = now() from queue q where q.game = g.id::text and q.name = 'added second';
update public.games g set answers_close_at = clock_timestamp() + interval '1 minute' from queue q where q.game = g.id::text and q.name = 'late';
select is(
  pg_temp.next_due(:'key', 3), 'early, early, early', 'LOCK-1 SCH-4: a game that was cancelled, has started or still takes answers isn''t due'
);
select is(
  pg_temp.lock((select game from queue where name = 'early')) || ', ' || pg_temp.next_due(:'key', 1), 'ok, none',
  'LOCK-3: neither is one that has a stored "no lineup"'
);

-- A team with very many games gets no more turns than one with a single game. All games of the
-- queue so far are over.
delete from queue;
select pg_temp.new_team(pg_temp.new_account('Captain of many')) as many \gset
insert into queue select 'many', pg_temp.due_game(:'many', make_interval(mins => 60 + number)) from generate_series(1, 55) number;
insert into queue select 'one', pg_temp.due_game(pg_temp.new_team(pg_temp.new_account('Captain of one')), '9 hours');
select pg_temp.age_team(game, case name when 'many' then 12 else 11 end) from queue \g /dev/null
select is(
  pg_temp.next_due(:'key', 6), 'many, one, many, one, many, one', 'LOCK-2: a team with 55 due games doesn''t delay another team''s game'
);
update public.games g set cancelled_at = now() from queue q where q.game = g.id::text;

-- Moving a game to another day and back gives its team no extra turn, although its tries are
-- back at 0.
delete from queue;
select pg_temp.new_account('Captain of moving') as mover \gset
select pg_temp.new_team(:'mover') as moving \gset
insert into queue values ('moving', pg_temp.due_game(:'moving', '1 hour')),
  ('other', pg_temp.due_game(pg_temp.new_team(pg_temp.new_account('Captain of still')), '9 hours'));
select pg_temp.age_team(game, case name when 'moving' then 12 else 11 end) from queue \g /dev/null
-- Back on the first day, its answers have closed again.
create function pg_temp.away_and_back(captain uuid, team text) returns text language plpgsql as $$
declare
  old public.games := (select g from public.games g where g.id::text = (select game from queue where name = 'moving'));
  result text := pg_temp.run(captain, format(
    'save_game(%L, %L, %L, %L, ''Main gym'', null, null, true)', team, old.id, old.day + 5, old.start_time));
begin
  update public.games set (day, start_time, starts_at, answers_close_at) = (old.day, old.start_time, old.starts_at, old.answers_close_at)
  where id = old.id;
  return concat_ws(' ', result, (select lock_tries from public.games where id = old.id));
end $$;
create function pg_temp.keep_moving(key text, captain uuid, team text, times integer) returns text language plpgsql as $$
declare
  result text[] := '{}';
begin
  for turn in 1..times loop
    result := result || pg_temp.next_due(key, 1) || pg_temp.away_and_back(captain, team);
  end loop;
  return array_to_string(result, ', ');
end $$;
select is(
  pg_temp.keep_moving(:'key', :'mover', :'moving', 4), 'moving, ok 0, other, ok 0, moving, ok 0, other, ok 0',
  'LOCK-2 SCH-3: a team that keeps moving its game away and back doesn''t delay another team''s game'
);
update public.games g set cancelled_at = now() from queue q where q.game = g.id::text;

-- A team's later game waits for its earlier one, until that has been fetched 5 times (M-10). The
-- games of other teams never wait.
delete from queue;
select pg_temp.new_team(pg_temp.new_account('Captain of two')) as pair \gset
insert into queue values ('second', pg_temp.due_game(:'pair', '2 hours')), ('first', pg_temp.due_game(:'pair', '1 hour')),
  ('other', pg_temp.due_game(pg_temp.new_team(pg_temp.new_account('Captain of another')), '3 hours'));
select pg_temp.age_team(game, case name when 'other' then 11 else 12 end) from queue \g /dev/null
create function pg_temp.next_due_when(key text, times integer, name text, change text) returns text language plpgsql as $$
declare
  result text;
begin
  execute format('update public.games set %s where id = (select game::uuid from queue where name = %L)', change, name);
  result := pg_temp.next_due(key, times);
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(
  pg_temp.next_due_when(:'key', 3, 'first', change), order_then, format('M-10 LOCK-2: %s', what)
)
from (values
  ('lock_tries = 3', 'second waits', 'first, other, first'),
  ('cancelled_at = now()', 'second doesn''t wait', 'second, other, second'),
  ('starts_at = now()', 'second doesn''t wait', 'second, other, second'),
  ('starts_at = now() + interval ''150 minutes''', 'first waits', 'second, other, second'),
  ('starts_at = now() + interval ''2 hours'', created_at = now() - interval ''1 day''', 'second waits', 'first, other, first'),
  ('starts_at = now() + interval ''2 hours'', created_at = now() + interval ''1 day''', 'first waits', 'second, other, second')
) moments (change, outcome, order_then)
cross join lateral (values (format('with "%s" for the first game, the %s', change, outcome))) texts (what);
-- From then on, the team's turns have to reach the second one too, whichever of the two comes first.
select is(
  pg_temp.next_due_when(:'key', 2, 'first', 'lock_tries = 4') || ' / '
    || (pg_temp.next_due_when(:'key', 4, 'first', 'lock_tries = 5') ~ 'second'),
  'first, other / true', 'M-10 LOCK-2: with 4 tries for the first game the second waits, and with 5 it gets a turn'
);
select is(
  pg_temp.next_due(:'key', 10) || ' / ' || (pg_temp.next_due(:'key', 4) ~ 'second'),
  'first, other, first, other, first, other, first, other, first, other / true',
  'M-10 LOCK-2: a later game waits until its team''s earlier one has been fetched 5 times. Meanwhile, other teams get their turn'
);
update public.games set lock_tries = 0 where id::text in (select game from queue);
update public.games g set cancelled_at = now() from queue q where q.game = g.id::text and q.name = 'other';
select is(
  pg_temp.next_due(:'key', 1) || ', ' || pg_temp.lock((select game from queue where name = 'first')) || ', ' || pg_temp.next_due(:'key', 1),
  'first, ok, second', 'M-10 LOCK-3: once the earlier one has locked, the later one is next'
);
update public.games g set cancelled_at = now() from queue q where q.game = g.id::text;

-- What can be saved, for every number of players (M-1, M-2, LOCK-5)

-- Tries to save something and undoes it.
create function pg_temp.try_out(key text, game text, stamp text, placements jsonb) returns text language plpgsql as $$
declare
  result text;
begin
  result := pg_temp.save_lineup(key, game, stamp, placements);
  if result = 'ok' and pg_temp.has_none(game) then
    result := 'ok, but nothing is stored';
  end if;
  raise exception 'undo';
exception when others then
  return result;
end $$;
-- Tries every mistake in a lineup for this many players. Gives back the ones that weren't refused.
create function pg_temp.mistakes(size integer) returns text language plpgsql as $$
declare
  game text := pg_temp.crowd(size, 1);
  key text := pg_temp.new_key();
  found jsonb := pg_temp.fetch(key, game);
  good jsonb;
  absent uuid := (
    select player_id from public.team_members m where team_id::text = pg_temp.team_of(game)
      and not exists (select from public.game_answers a where a.game_id::text = game and a.user_id = m.user_id)
  );
  result text;
begin
  if found is null or found ? 'error' then
    return coalesce(found ->> 'error', 'not due');
  end if;
  good := pg_temp.fit(found -> 'players');
  with one as (
    select number::integer - 1 as i, item, item ->> 'position' as "position", (item ->> 'isSub')::boolean as is_sub
    from jsonb_array_elements(good) with ordinality list (item, number)
  ), tries (what, placements) as (
    values ('no places at all', '[]'::jsonb), ('no list', '{}'), ('nothing', null), ('a text', '"setter"'), ('a list of texts', '["setter"]')
    union all select format('without number %s', i), good - i from one
    union all select format('number %s twice', i), good || item from one
    union all select format('number %s instead of the one after', i),
      jsonb_set(good, array[((i + 1) % size)::text, 'playerId'], item -> 'playerId') from one
    union all select 'a stranger', jsonb_set(good, '{0,playerId}', to_jsonb(gen_random_uuid()))
    union all select 'someone who isn''t coming', jsonb_set(good, '{0,playerId}', to_jsonb(absent))
    union all select 'someone who isn''t coming besides', good || jsonb_set(good -> 0, '{playerId}', to_jsonb(absent))
    union all select 'no player', good #- '{0,playerId}'
    union all select format('one too few at %s and one too many at %s', one."position", places."position"),
      jsonb_set(good, array[i::text, 'position'], to_jsonb(places."position"))
    from one join places on places."position" <> one."position" where not is_sub
    union all select format('a starter at %s who is a sub', "position"), jsonb_set(good, array[i::text, 'isSub'], 'true') from one where not is_sub
    union all select format('a sub at %s who is a starter', "position"), jsonb_set(good, array[i::text, 'isSub'], 'false') from one where is_sub
    union all select format('the position %s', wrong), jsonb_set(good, '{0,position}', wrong)
    from (values ('"fill"'::jsonb), ('"bench"'), ('"Setter"'), ('""'), ('null')) positions (wrong)
    union all select 'no position', good #- '{0,position}'
    union all select 'not saying who is a sub', good #- '{0,isSub}'
    union all select 'null for who is a sub', jsonb_set(good, '{0,isSub}', 'null')
  )
  select string_agg(what || ': ' || answer, '; ') into result
  from tries cross join lateral pg_temp.try_out(key, game, found ->> 'stamp', placements) answer
  where answer <> 'ERROR lineup_invalid';
  return concat_ws(', ', result, case when pg_temp.has_none(game) then 'nothing is stored' else 'something is stored' end,
    pg_temp.save_lineup(key, game, found ->> 'stamp', good));
end $$;
select is(
  pg_temp.mistakes(size), 'nothing is stored, ok',
  format('M-1 LOCK-4: for %s players, no mistake is saved, and then the right lineup is', size)
)
from generate_series(5, 14) size;

-- Every way to spread the subs. Gives back the ones with the wrong outcome.
create function pg_temp.spreads(size integer) returns text language plpgsql as $$
declare
  game text := pg_temp.crowd(size);
  key text := pg_temp.new_key();
  found jsonb := pg_temp.fetch(key, game);
  starters jsonb;
  subs jsonb;
  result text;
begin
  if found is null or found ? 'error' then
    return coalesce(found ->> 'error', 'not due');
  end if;
  select jsonb_agg(one) filter (where not (one ->> 'isSub')::boolean), jsonb_agg(one -> 'playerId') filter (where (one ->> 'isSub')::boolean)
  into starters, subs from jsonb_array_elements(pg_temp.fit(found -> 'players')) one;
  with spreads as (
    select s, o, m, p, size - 7 - s - o - m - p as l
    from generate_series(0, size - 7) s, generate_series(0, size - 7) o, generate_series(0, size - 7) m, generate_series(0, size - 7) p
    where s + o + m + p <= size - 7
  )
  select concat(count(*) filter (where answer = 'ok'), ' can be saved', string_agg(
    format('; %s subs at Setter, %s Outside, %s Middle, %s Opposite, %s Libero: %s', s, o, m, p, l, answer), ''
  ) filter (where answer <> case when s = 0 and o <= 3 and m <= 3 and p <= 1 and l <= 1 then 'ok' else 'ERROR lineup_invalid' end))
  into result
  from spreads
  cross join lateral (
    select starters || jsonb_agg(jsonb_build_object('playerId', subs -> (n - 1), 'isSub', true, 'position', case
      when n <= s then 'setter' when n <= s + o then 'outside' when n <= s + o + m then 'middle' when n <= s + o + m + p then 'opposite' else 'libero'
    end)) as placements
    from generate_series(1, size - 7) n
  ) made
  cross join lateral pg_temp.try_out(key, game, found ->> 'stamp', placements) answer;
  return result;
end $$;
select is(
  pg_temp.spreads(size), format('%s can be saved', ways),
  format('M-2: with %s players, subs can be spread in %s ways, with at most 3 at Outside and Middle, 1 at Opposite and Libero, and none at Setter', size, ways)
)
from (values (8, 4), (9, 8), (10, 12), (11, 14), (12, 12), (13, 8), (14, 4)) sizes (size, ways);

-- Fewer than 5 (LOCK-5)

create function pg_temp.too_few(size integer) returns text language plpgsql as $$
declare
  game text := pg_temp.crowd(size, 6 - size);
  key text := pg_temp.new_key();
  found jsonb := pg_temp.fetch(key, game);
  one jsonb := jsonb_build_object('playerId', found #>> '{players,0,id}', 'position', 'setter', 'isSub', false);
begin
  return concat_ws(
    ', ', coalesce(found ->> 'error', jsonb_array_length(found -> 'players') || ' players'),
    pg_temp.save_lineup(key, game, found ->> 'stamp', jsonb_build_array(one)),
    pg_temp.save_lineup(key, game, found ->> 'stamp', null),
    pg_temp.save_lineup(key, game, found ->> 'stamp', '[]'), pg_temp.state(pg_temp.captain_of(game), game),
    pg_temp.lineup(pg_temp.captain_of(game), game)
  );
end $$;
select is(
  pg_temp.too_few(size), format('%s players, ERROR lineup_invalid, ERROR lineup_invalid, ok, none, none, none', size),
  format('LOCK-5: with %s players there is no lineup, and only that can be saved', size)
)
from generate_series(0, 4) size;

-- Saving twice (LOCK-3)

create function pg_temp.save_twice(size integer) returns text language plpgsql as $$
declare
  game text := pg_temp.crowd(size, 1);
  key text := pg_temp.new_key();
  found jsonb := pg_temp.fetch(key, game);
  before text;
  good jsonb := '[]';
  turned jsonb := '[]';
begin
  if size >= 5 then
    good := pg_temp.fit(found -> 'players');
    -- The same places, but everyone has the next one's.
    select jsonb_agg(one || jsonb_build_object('playerId', good -> (number::integer % size) -> 'playerId')) into turned
    from jsonb_array_elements(good) with ordinality list (one, number);
  end if;
  perform pg_temp.save_lineup(key, game, found ->> 'stamp', good);
  before := pg_temp.stored(game);
  return concat_ws(
    ', ', pg_temp.save_lineup(key, game, found ->> 'stamp', good), pg_temp.save_lineup(key, game, found ->> 'stamp', turned),
    pg_temp.save_lineup(pg_temp.new_key(), game, 'another stamp', '"nonsense"'), (pg_temp.stored(game) = before)::text,
    coalesce(pg_temp.fetch(key, game) ->> 'id', 'not due')
  );
end $$;
select is(
  pg_temp.save_twice(size), 'ok, ok, ok, true, not due',
  format('LOCK-3: with %s players, saving again, even something else, does nothing and is no error', size)
)
from (values (4), (5), (9)) sizes (size);

-- What happens between fetching and saving (LOCK-1, LOCK-4, LOCK-11)

create function pg_temp.meanwhile(change text) returns text language plpgsql as $$
declare
  game text := pg_temp.crowd(9, 1);
  team text := pg_temp.team_of(game);
  captain uuid := pg_temp.captain_of(game);
  last_one uuid := (select user_id from public.team_members join public.profiles using (user_id) where team_id::text = team and display_name = 'Player 09');
  earlier text := pg_temp.due_game(team, '1 hour');
  key text := pg_temp.new_key();
  found jsonb;
  outcome text;
begin
  -- An earlier game on the same day, in which someone gets neither choice.
  insert into public.game_answers (game_id, team_id, user_id, is_coming, first_choice, second_choice, willing_to_sub)
  select earlier::uuid, team_id, user_id, true, 'setter', 'libero', false from public.game_answers where game_id::text = game;
  perform pg_temp.lock(earlier);
  found := pg_temp.fetch(key, game);
  outcome := case change
    when 'nothing' then 'ok'
    when 'someone else asks' then (select 'ok' from pg_temp.fetch(pg_temp.new_key(), game))
    when 'someone joins' then (select 'ok' from pg_temp.add(team, pg_temp.new_account('Late'), 99))
    when 'someone who isn''t coming leaves' then pg_temp.run(
      (select user_id from public.team_members join public.profiles using (user_id) where team_id::text = team and display_name = 'Player 10'),
      format('leave_team(p_team_id => %L)', team)
    )
    when 'the earlier game starts' then (select 'ok' from pg_temp.start_in(earlier, '0'))
    when 'the captain changes the location' then (
      select pg_temp.run(captain, format(
        'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => %L, p_location => ''Gym'', p_opponent => null, p_notes => null)',
        team, game, day, start_time
      )) from public.games where id::text = game
    )
    when 'someone leaves' then pg_temp.run(last_one, format('leave_team(p_team_id => %L)', team))
    when 'someone is removed' then pg_temp.run(captain, format(
      'remove_player(p_team_id => %L, p_player_id => %L)', team, (select player_id from public.team_members where team_id::text = team and user_id = last_one)
    ))
    when 'someone deletes their account' then pg_temp.run(last_one, 'delete_my_account()')
    when 'an answer gets in just before' then
      pg_temp.as_owner(format('update public.game_answers set willing_to_sub = true where game_id = %L and user_id = %L returning ''ok''', game, last_one))
    when 'the earlier game is cancelled' then pg_temp.run(captain, format('cancel_game(p_game_id => %L)', earlier))
    when 'the game is cancelled' then pg_temp.run(captain, format('cancel_game(p_game_id => %L)', game))
    when 'the game starts' then (select 'ok' from pg_temp.start_in(game, '0'))
    when 'the game moves to another day' then pg_temp.run(captain, format(
      'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => ''19:00'', p_location => ''Gym'', p_opponent => null, p_notes => null, '
        'p_clears_answers => true)', team, game, current_date + 30
    ))
    when 'the team is deleted' then pg_temp.run(captain, format('delete_team(p_team_id => %L)', team))
  end;
  return concat_ws(
    ', ', outcome, pg_temp.save_lineup(key, game, found ->> 'stamp', pg_temp.fit(found -> 'players')),
    case when pg_temp.has_none(game) then 'nothing is stored' else 'stored' end,
    -- What the next try finds.
    case when pg_temp.has_none(game) then coalesce(jsonb_array_length(pg_temp.fetch(key, game) -> 'players') || ' players', 'not due') end
  );
end $$;
select is(pg_temp.meanwhile(change), 'ok, ok, stored', format('LOCK-4: if %s meanwhile, the lineup is saved', change))
from (values ('nothing'), ('someone else asks'), ('someone joins'), ('someone who isn''t coming leaves'), ('the earlier game starts'), ('the captain changes the location')) changes (change);
select is(
  pg_temp.meanwhile(change), 'ok, ERROR lineup_changed, nothing is stored, ' || then_due,
  format('LOCK-4 LOCK-11: if %s meanwhile, nothing is saved', change)
)
from (values
  ('someone leaves', '8 players'), ('someone is removed', '8 players'), ('someone deletes their account', '8 players'),
  ('an answer gets in just before', '9 players'), ('the earlier game is cancelled', '9 players'),
  ('the game is cancelled', 'not due'), ('the game starts', 'not due'), ('the game moves to another day', 'not due'),
  ('the team is deleted', 'not due')
) changes (change, then_due);

select pg_temp.crowd(7) as game, pg_temp.new_key() as key \gset
select is(
  pg_temp.save_lineup(:'key', game, stamp, '"nonsense"'), 'ERROR lineup_changed',
  format('LOCK-4: lineup_changed comes before lineup_invalid, for %s', what)
)
from (values
  (:'game', 'made up', 'a made-up stamp'), (:'game', null, 'no stamp'), (gen_random_uuid()::text, 'made up', 'a made-up game'), (null, null, 'no game')
) mistakes (game, stamp, what);
select is(pg_temp.has_none(:'game'), true, 'LOCK-4: none of them saved anything');

-- The tables themselves

select is(
  pg_temp.visit(query, as_role, account), 'ERROR permission denied for table ' || place,
  format('PREF-5 QUAL-3: %s can''t touch %s: %s', who, place, split_part(query, ' ', 1))
)
from (values
  ('anon', null::uuid, 'visitors'), ('authenticated', pg_temp.captain_of(:'game'), 'the captain')
) roles (as_role, account, who)
cross join (values ('lineups'), ('lineup_players'), ('lock_settings'), ('lock_keys')) tables (place)
cross join lateral (values
  ('select 1 from public.' || place), ('insert into public.' || place || ' default values'), ('delete from public.' || place)
) queries (query);

select * from finish();
rollback;
