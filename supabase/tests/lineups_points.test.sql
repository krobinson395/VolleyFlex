-- Results, miss points and sub appearances (LOCK-9, LOCK-12, M-3 to M-5, M-10, PREF-5). See
-- "Miss points" and "Rules" in docs/design/lineups.md, and "How a result counts" in
-- docs/MATCHING.md. The database works them out by itself, so they are compared with what the
-- matching engine gives: the two long texts below. That they really come from the engine is checked
-- by tests/unit/matching/database-results.test.ts, which needs no database.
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

create function pg_temp.player_id(team text, account uuid) returns uuid language sql as $$
  select player_id from public.team_members where team_id::text = team and user_id = account
$$;
create function pg_temp.leave(account uuid, team text) returns text language sql as $$
  select pg_temp.run(account, format('leave_team(p_team_id => %L)', team))
$$;
-- The numbers in the roster that someone gets to see, such as 'Aster 0 0, Bramble 3 2': first
-- the miss points, then the sub appearances.
create function pg_temp.roster(account uuid, team text) returns text language sql as $$
  select coalesce(string_agg(
    concat_ws(' ', one ->> 'name', coalesce(one ->> 'missPoints', 'null'), coalesce(one ->> 'subAppearances', 'null')), ', ' order by number
  ), 'nobody''s')
  from pg_temp.look(account, format('get_team(p_team_id => %L)', team)) look
  cross join lateral pg_temp.items(look -> 'players')
  where one ? 'missPoints' or one ? 'subAppearances'
$$;
-- Someone's own, such as '3 2'.
create function pg_temp.own(account uuid, team text) returns text language sql as $$
  select substr(numbers, strpos(numbers, ' ') + 1) from pg_temp.roster(account, team) numbers
$$;
-- The same as the matching gets them for a game that is due.
create function pg_temp.expected(game text, name text) returns text language sql as $$
  select coalesce(found ->> 'error', (
    select concat_ws(' ', one ->> 'missPoints', one ->> 'subAppearances')
    from pg_temp.items(found -> 'players')
    join public.team_members m on m.player_id::text = one ->> 'id' join public.profiles p using (user_id) where p.display_name = name
  ), 'not there')
  from pg_temp.fetch(pg_temp.new_key(), game) found
$$;

-- When the numbers are there. Elsewhere in this file the job is switched on.

select pg_temp.new_account('Aster') as on_captain, pg_temp.new_account('Bramble') as on_player \gset
select pg_temp.new_team(:'on_captain') as ravens \gset
select pg_temp.add(:'ravens', :'on_player', 1), pg_temp.set_address(null) \g /dev/null
select is(
  pg_temp.roster(:'on_captain', :'ravens') || ', ' || pg_temp.roster(:'on_player', :'ravens'), 'nobody''s, nobody''s',
  'LOCK-9 PREF-5: while the job is switched off and the team has no lineup, neither the captain nor a player gets any numbers'
);
select is(
  pg_temp.set_address('https://nowhere.invalid') || ', ' || pg_temp.roster(:'on_captain', :'ravens') || ' / ' || pg_temp.roster(:'on_player', :'ravens'),
  'set, Aster 0 0, Bramble 0 0 / Bramble 0 0', 'LOCK-9 PREF-5: once it''s switched on, they are there, also before the first lineup'
);
select pg_temp.set_address(null), pg_temp.add(:'ravens', pg_temp.new_account('Filler ' || number), 1 + number) from generate_series(1, 3) number \g /dev/null
select pg_temp.due_game(:'ravens') as raven_game \gset
select pg_temp.answered(:'raven_game', user_id) from public.team_members where team_id::text = :'ravens' \g /dev/null
select is(
  pg_temp.roster(:'on_player', :'ravens') || ', ' || pg_temp.lock(:'raven_game') || ', ' || pg_temp.roster(:'on_player', :'ravens')
    || ' / ' || pg_temp.roster(:'on_captain', :'ravens'),
  'nobody''s, ok, Bramble 0 0 / Aster 0 0, Bramble 0 0, Filler 1 0 0, Filler 2 0 0, Filler 3 0 0',
  'LOCK-9 PREF-5: a team with a lineup has them, even when the job is switched off'
);
select pg_temp.new_team(:'on_captain') as rooks \gset
select is(
  pg_temp.roster(:'on_captain', :'rooks'), 'nobody''s', 'LOCK-9: the lineup of another team makes no difference, even with the same captain'
);
select pg_temp.set_address('https://nowhere.invalid') \g /dev/null

-- Every result (M-3, M-5)

-- For each number of players and each position there is one letter for each choice. They go by
-- the first choice and then the second one, in the order of the positions, with Fill last.
create temp table choices as
  select row_number() over (order by a.place, b.place) as turn, a."position" as first, nullif(b."position", '-') as second
  from (select place, "position" from places union all values (6, 'fill')) a
  join (select place, "position" from places union all values (6, 'fill'), (7, '-')) b
    on case a."position" when 'fill' then b."position" = '-' else b."position" not in ('-', a."position") end;
create temp table engine_results as
  select words[1]::integer as size, words[2] as "position", c.first, c.second, case substr(words[3], c.turn::integer, 1)
    when 'f' then 'first_choice' when 'm' then 'moved_up_choice' when 's' then 'second_choice' when 'n' then 'neither_choice' when 'a' then 'fill_alone'
  end as result
  from regexp_split_to_table(btrim($results$
5 setter fffffsnssssnsssmssaamssaaa
5 outside snsssfffffnsssssmsaasmsaaa
5 middle nssssnssssfffffssmaassmaaa
6 setter fffffsnnsssnnsssnnssmsssaa
6 outside snnssfffffnsnssnsnsssmssaa
6 middle nsnssnsnssfffffnnsssssmsaa
6 opposite nnsssnnsssnnsssfffffsssmaa
7 setter fffffsnnnssnnnssnnnssnnnsa
7 outside snnnsfffffnsnnsnsnnsnsnnsa
7 middle nsnnsnsnnsfffffnnsnsnnsnsa
7 opposite nnsnsnnsnsnnsnsfffffnnnssa
7 libero nnnssnnnssnnnssnnnssfffffa
8 setter fffffsnnnssnnnssnnnssnnnsa
8 outside snnnsfffffnsnnsnsnnsnsnnsa
8 middle nsnnsnsnnsfffffnnsnsnnsnsa
8 opposite nnsnsnnsnsnnsnsfffffnnnssa
8 libero nnnssnnnssnnnssnnnssfffffa
9 setter fffffsnnnssnnnssnnnssnnnsa
9 outside snnnsfffffnsnnsnsnnsnsnnsa
9 middle nsnnsnsnnsfffffnnsnsnnsnsa
9 opposite nnsnsnnsnsnnsnsfffffnnnssa
9 libero nnnssnnnssnnnssnnnssfffffa
10 setter fffffsnnnssnnnssnnnssnnnsa
10 outside snnnsfffffnsnnsnsnnsnsnnsa
10 middle nsnnsnsnnsfffffnnsnsnnsnsa
10 opposite nnsnsnnsnsnnsnsfffffnnnssa
10 libero nnnssnnnssnnnssnnnssfffffa
11 setter fffffsnnnssnnnssnnnssnnnsa
11 outside snnnsfffffnsnnsnsnnsnsnnsa
11 middle nsnnsnsnnsfffffnnsnsnnsnsa
11 opposite nnsnsnnsnsnnsnsfffffnnnssa
11 libero nnnssnnnssnnnssnnnssfffffa
12 setter fffffsnnnssnnnssnnnssnnnsa
12 outside snnnsfffffnsnnsnsnnsnsnnsa
12 middle nsnnsnsnnsfffffnnsnsnnsnsa
12 opposite nnsnsnnsnsnnsnsfffffnnnssa
12 libero nnnssnnnssnnnssnnnssfffffa
13 setter fffffsnnnssnnnssnnnssnnnsa
13 outside snnnsfffffnsnnsnsnnsnsnnsa
13 middle nsnnsnsnnsfffffnnsnsnnsnsa
13 opposite nnsnsnnsnsnnsnsfffffnnnssa
13 libero nnnssnnnssnnnssnnnssfffffa
14 setter fffffsnnnssnnnssnnnssnnnsa
14 outside snnnsfffffnsnnsnsnnsnsnnsa
14 middle nsnnsnsnnsfffffnnsnsnnsnsa
14 opposite nnsnsnnsnsnnsnsfffffnnnssa
14 libero nnnssnnnssnnnssnnnssfffffa
$results$, E'\n'), E'\n') line
  cross join lateral (select string_to_array(line, ' ')) split (words)
  cross join choices c;

-- One team plays 26 games of each size. From one game to the next, everyone moves on to the next
-- choice, so that each place is there with each choice. Each game is undone, so that nobody has
-- an earlier one.
create function pg_temp.play_every_choice(captain uuid, team text, size integer) returns table (
  "position" text, is_sub boolean, first text, second text, result text
) language plpgsql as $$
declare
  game text;
  lineup jsonb;
begin
  for shift in 0..25 loop
    begin
      game := pg_temp.due_game(team);
      perform pg_temp.answered(game, m.user_id, c.first, c.second, false)
      from (select user_id, row_number() over (order by joined_at) as turn from public.team_members where team_id::text = team) m
      join choices c on c.turn = (m.turn + shift) % 26 + 1
      where m.turn <= size;
      if pg_temp.lock(game) <> 'ok' then
        raise exception 'not locked';
      end if;
      lineup := pg_temp.game(captain, game) -> 'lineup';
      raise exception 'undo';
    exception when others then
      if sqlerrm <> 'undo' then
        lineup := '[]';
      end if;
    end;
    return query select one ->> 'position', (one ->> 'isSub')::boolean, one ->> 'firstChoice', one ->> 'secondChoice', one ->> 'result'
      from pg_temp.items(lineup);
  end loop;
end $$;
select pg_temp.new_account('Player 01') as captain \gset
select pg_temp.new_team(:'captain') as big \gset
select pg_temp.add(:'big', pg_temp.new_account('Player ' || to_char(number, 'FM00')), number) from generate_series(2, 14) number \g /dev/null
create temp table played as
  select size, p.* from generate_series(5, 14) size cross join lateral pg_temp.play_every_choice(:'captain', :'big', size) p;
select is(
  (
    select concat(
      count(distinct (e.first, e.second, e."position")) filter (where p.size is not null), ' of ', count(distinct (e.first, e.second, e."position")), ' tried',
      string_agg(distinct format('; %s then %s, at %s: %s instead of %s', e.first, e.second, e."position", p.result, e.result), '')
        filter (where p.size is not null and p.result is distinct from e.result)
    )
    from engine_results e
    left join played p on p.size = e.size and p."position" = e."position" and p.first = e.first and p.second is not distinct from e.second
    where e.size = number
  ),
  format('%1$s of %1$s tried', 26 * (select count(*) from places where min_players <= number)),
  format('M-3 M-5: with %s players, the result is the same as the engine''s for every choice and position', number)
)
from generate_series(5, 14) number;
select is(
  (select string_agg("position", ', ' order by place) from places where exists (select from played p where p."position" = places."position" and is_sub)),
  'outside, middle, opposite, libero', 'M-3: that was also tried for subs, at each position that can have one'
);

-- A season, compared with the engine's own numbers (LOCK-9, M-10)

create temp table season as
  select words[1]::integer as game, words[2] as name, words[3] as first, nullif(words[4], '-') as second, words[5]::boolean as willing,
    words[6] as "position", words[7]::boolean as is_sub, words[8] as result, words[9]::integer as points_before, words[10]::integer as subs_before,
    words[11]::integer as points_after, words[12]::integer as subs_after
  from regexp_split_to_table(btrim($season$
1 P01 outside libero true outside true first_choice 0 0 0 1
1 P02 middle libero false middle false first_choice 0 0 0 0
1 P03 outside libero false libero false second_choice 0 0 1 0
1 P04 outside setter false middle true neither_choice 0 0 3 1
1 P05 outside libero false libero true second_choice 0 0 1 1
1 P06 outside libero false outside false first_choice 0 0 0 0
1 P07 libero opposite true opposite true second_choice 0 0 1 1
1 P08 outside setter false outside true first_choice 0 0 0 1
1 P09 outside setter false outside false first_choice 0 0 0 0
1 P10 outside middle false middle false second_choice 0 0 1 0
1 P11 outside setter true outside true first_choice 0 0 0 1
1 P12 outside setter false setter false second_choice 0 0 1 0
1 P13 outside fill false opposite false second_choice 0 0 1 0
1 P14 fill - false middle true fill_alone 0 0 0 1
2 P04 outside setter false outside false first_choice 3 1 0 1
2 P05 outside libero false outside false first_choice 1 1 0 1
2 P07 libero opposite true opposite false moved_up_choice 1 1 1 1
2 P10 outside middle false middle false second_choice 1 0 2 0
2 P11 outside setter true setter false second_choice 0 1 1 1
2 P14 fill - false middle false fill_alone 0 1 0 1
3 P01 outside libero true outside true first_choice 0 1 0 2
3 P02 middle libero false middle false first_choice 0 0 0 0
3 P03 outside libero false outside true first_choice 1 0 0 1
3 P04 outside setter false opposite false neither_choice 0 1 3 1
3 P05 outside libero false libero false second_choice 0 1 1 1
3 P06 outside libero false libero true second_choice 0 0 1 1
3 P07 libero opposite true opposite true second_choice 1 1 2 2
3 P08 outside setter false setter false second_choice 0 1 1 1
3 P09 outside setter false outside false first_choice 0 0 0 0
3 P10 outside middle false middle false second_choice 2 0 3 0
3 P11 outside setter true outside true first_choice 1 1 0 2
3 P12 outside setter false outside false first_choice 1 0 0 0
4 P02 middle libero false middle false first_choice 0 0 0 0
4 P03 outside libero false libero false second_choice 0 1 1 1
4 P04 outside setter false outside true first_choice 3 1 0 2
4 P05 outside libero false outside false first_choice 1 1 0 1
4 P06 outside libero false outside false first_choice 1 1 0 1
4 P08 outside setter false setter false second_choice 1 1 2 1
4 P10 outside middle false middle false second_choice 3 0 4 0
4 P11 outside setter true outside true first_choice 0 2 0 3
4 P13 outside fill false opposite false second_choice 1 0 2 0
5 P05 outside libero false middle false second_choice 0 1 1 1
5 P07 libero opposite true middle false fill_alone 2 2 2 2
5 P08 outside setter false outside false first_choice 2 1 0 1
5 P12 outside setter false setter false second_choice 0 0 1 0
5 P13 outside fill false outside false first_choice 2 0 0 0
6 P01 outside libero true outside true first_choice 0 2 0 3
6 P02 middle libero false middle false first_choice 0 0 0 0
6 P03 outside libero false outside false first_choice 1 1 0 1
6 P05 outside libero false libero true second_choice 1 1 2 2
6 P06 outside libero false libero false second_choice 0 1 1 1
6 P07 libero opposite true opposite true second_choice 2 2 3 3
6 P08 outside setter false outside false first_choice 0 1 0 1
6 P09 outside setter false setter false second_choice 0 0 1 0
6 P10 outside middle false middle true second_choice 4 0 5 1
6 P11 outside setter true outside true first_choice 0 3 0 4
6 P12 outside setter false outside true first_choice 1 0 0 1
6 P13 outside fill false opposite false second_choice 0 0 1 0
6 P14 fill - false middle false fill_alone 0 1 0 1
7 P01 outside libero true outside true first_choice 0 3 0 4
7 P04 outside setter false setter false second_choice 0 2 1 2
7 P05 outside libero false outside false first_choice 2 2 0 2
7 P06 outside libero false libero false second_choice 1 1 2 1
7 P08 outside setter false middle false neither_choice 0 1 3 1
7 P10 outside middle false middle false second_choice 5 1 6 1
7 P11 outside setter true outside false first_choice 0 4 0 4
7 P14 fill - false opposite false fill_alone 0 1 0 1
8 P01 outside libero true outside true first_choice 0 4 0 5
8 P02 middle libero false middle false first_choice 0 0 0 0
8 P03 outside libero false libero false second_choice 0 1 1 1
8 P04 outside setter false outside false first_choice 1 2 0 2
8 P06 outside libero false outside false first_choice 2 1 0 1
8 P07 libero opposite true libero true first_choice 3 3 0 4
8 P10 outside middle false outside true first_choice 6 1 0 2
8 P12 outside setter false setter false second_choice 0 1 1 1
8 P13 outside fill false middle false second_choice 1 0 2 0
8 P14 fill - false opposite false fill_alone 0 1 0 1
$season$, E'\n'), E'\n') line
  cross join lateral (select string_to_array(line, ' ')) split (words);
select pg_temp.new_account('P01') as p01 \gset
select pg_temp.new_team(:'p01') as herons \gset
select pg_temp.add(:'herons', pg_temp.new_account('P' || to_char(number, 'FM00')), number) from generate_series(2, 14) number \g /dev/null
-- All of them are later today, and none has started when the next one locks.
create temp table season_games as
  select number, pg_temp.due_game(:'herons', number * interval '1 minute') as id from generate_series(1, (select max(game) from season)) number;
select pg_temp.answered(g.id, m.user_id, s.first, s.second, s.willing)
from season s join season_games g on g.number = s.game
join public.profiles p on p.display_name = s.name join public.team_members m on m.user_id = p.user_id and m.team_id = :'herons' \g /dev/null

-- Locks a game with the engine's lineup. Gives back what the engine would have got.
create function pg_temp.lock_in_season(which integer) returns text language plpgsql as $$
declare
  key text := pg_temp.new_key();
  found jsonb := pg_temp.fetch(key, (select id from season_games where number = which));
  got text;
begin
  select string_agg(concat_ws(' ', p.display_name, one ->> 'firstChoice', one ->> 'secondChoice', one ->> 'willingToSub', one ->> 'missPoints', one ->> 'subAppearances'), ', ' order by p.display_name)
  into got
  from pg_temp.items(found -> 'players')
  join public.team_members m on m.player_id::text = one ->> 'id' join public.profiles p using (user_id);
  return coalesce(found ->> 'error', got, 'not due') || ': ' || pg_temp.save_lineup(key, found ->> 'id', found ->> 'stamp', pg_temp.fit(
    found -> 'players', (select string_agg(concat_ws(' ', name, "position", case when is_sub then 'sub' end), ', ') from season where game = which)
  ));
end $$;
select is(
  pg_temp.lock_in_season(g.number),
  (
    select string_agg(concat_ws(' ', name, first, second, willing::text, points_before, subs_before), ', ' order by name) || ': ok'
    from season where game = g.number
  ),
  format('LOCK-9 M-10: before game %s of the day, the matching gets the numbers that are expected after the earlier ones', g.number)
)
from season_games g order by g.number;
select is(
  (
    select string_agg(concat_ws(' ', one ->> 'name', one ->> 'result'), ', ' order by one ->> 'name')
    from pg_temp.items(pg_temp.game(:'p01', g.id) -> 'lineup')
  ),
  (select string_agg(concat_ws(' ', name, result), ', ' order by name) from season where game = g.number),
  format('M-3 M-5: in game %s, everyone''s result is the engine''s', g.number)
)
from season_games g order by g.number;
-- The numbers after this many games, for everyone on the team.
create function pg_temp.season_after(games integer) returns text language sql as $$
  select string_agg(concat_ws(' ', name, coalesce(points_after, 0), coalesce(subs_after, 0)), ', ' order by name)
  from (select distinct name from season) names
  left join lateral (
    select points_after, subs_after from season s where s.name = names.name and s.game <= games order by s.game desc limit 1
  ) last on true
$$;
select is(
  pg_temp.roster(:'p01', :'herons'), pg_temp.season_after(0), 'LOCK-9: as long as no game has started, everyone still has 0 of both'
);
create function pg_temp.start_in_season(captain uuid, team text, which integer) returns text language plpgsql as $$
begin
  perform pg_temp.start_in((select id from season_games where number = which), (which - 100) * interval '1 minute');
  return pg_temp.roster(captain, team);
end $$;
select is(
  pg_temp.start_in_season(:'p01', :'herons', g.number), pg_temp.season_after(g.number),
  format('LOCK-9: once game %s starts, everyone has the engine''s numbers, without anything running', g.number)
)
from season_games g order by g.number;

-- One player's season, step by step, by the table in docs/MATCHING.md

select pg_temp.new_account('Aster') as aster, pg_temp.new_account('Bramble') as bramble \gset
select pg_temp.new_team(:'aster') as falcons, pg_temp.new_team(:'aster') as crows \gset
select pg_temp.add(:'falcons', :'bramble', 1), pg_temp.add(:'crows', :'bramble', 1) \g /dev/null
create temp table fillers as select number, pg_temp.new_account('Filler ' || number) as id from generate_series(1, 8) number;
select pg_temp.add(team, id, 1 + number) from fillers cross join (values (:'falcons'), (:'crows')) teams (team) \g /dev/null

-- A game that is due, with Bramble and enough others who can play anywhere.
create function pg_temp.with_bramble(
  team text, start interval, first text, second text, size integer default 8
) returns text language plpgsql as $$
declare
  game text := pg_temp.due_game(team, start);
begin
  if first <> '-' then
    perform pg_temp.answered(game, (select user_id from public.team_members join public.profiles using (user_id) where team_id::text = team and display_name = 'Bramble'), first, second);
  end if;
  perform pg_temp.answered(game, id) from fillers where number < size;
  return game;
end $$;

create temp table steps (step integer, first text, second text, seat text, size integer, numbers text, what text);
insert into steps values
  (1, 'setter', 'middle', 'outside sub', 8, '3 1', 'neither choice, as a sub, adds 3'),
  (2, 'setter', 'middle', 'middle', 8, '4 1', 'the second choice adds 1'),
  (3, 'setter', 'middle', 'libero', 8, '7 1', 'neither choice, as a starter, adds 3'),
  (4, 'setter', 'middle', 'setter', 8, '0 1', 'the first choice, as a starter, resets them to 0'),
  (5, 'outside', 'middle', 'middle sub', 8, '1 2', 'the second choice, as a sub, adds 1'),
  (6, 'outside', 'fill', 'libero', 8, '2 2', 'Fill as the second choice adds 1'),
  (7, 'setter', 'libero', 'outside', 8, '5 2', 'neither choice adds 3 more'),
  (8, 'fill', null, 'opposite sub', 8, '5 3', 'Fill alone changes no miss points, but still counts as a sub'),
  (9, 'middle', 'setter', 'middle sub', 8, '0 4', 'the first choice, as a sub, resets them to 0 too'),
  (10, 'middle', 'setter', 'opposite', 8, '3 4', 'they add up again after that'),
  (11, 'libero', 'setter', 'setter', 6, '3 4', 'with 6 players, the second choice counts as the first one, and changes nothing'),
  (12, 'libero', 'setter', 'middle', 6, '4 4', 'and anything else adds 1'),
  (13, 'setter', 'libero', 'opposite', 6, '5 4', 'with 6 players, Libero as the second choice becomes Fill'),
  (14, 'opposite', 'libero', 'middle', 5, '5 4', 'with 5 players, neither choice is in the lineup'),
  (15, '-', null, '', 8, '5 4', 'not coming changes nothing'),
  (16, 'setter', 'middle', '', 4, '5 4', 'a game without a lineup changes nothing'),
  (17, 'libero', 'fill', 'libero', 9, '0 4', 'the first choice resets them again');
create temp table story as
  select s.*, pg_temp.with_bramble(:'falcons', step * interval '1 minute', first, second, size) as game from steps s order by step;
select is(
  coalesce(lag(numbers) over (order by step), '0 0') || ', ok',
  case first when '-' then coalesce(lag(numbers) over (order by step), '0 0') else pg_temp.expected(game, 'Bramble') end || ', '
    || pg_temp.lock(game, case seat when '' then '' else 'Bramble ' || seat end),
  format('LOCK-9 M-10: before game %s, the matching gets the numbers so far', step)
)
from story order by step;
create function pg_temp.start_step(which integer, reader uuid, team text) returns text language plpgsql as $$
begin
  perform pg_temp.start_in((select game from story where step = which), (which - 100) * interval '1 minute');
  return pg_temp.own(reader, team);
end $$;
select is(pg_temp.start_step(step, :'bramble', :'falcons'), numbers, format('LOCK-9 M-3 M-5: %s. %s', step, what))
from story order by step;

-- Who sees them (PREF-5)

select is(
  pg_temp.roster(:'aster', :'falcons'),
  'Aster 0 0, Bramble 0 4, Filler 1 0 ' || (select string_agg(subs, ', Filler ' order by number) from (
    select number, case number when 1 then '' else number || ' 0 ' end || count(*) filter (where (one ->> 'isSub')::boolean) as subs
    from fillers left join lateral (
      select one from story cross join lateral pg_temp.items(coalesce(nullif(pg_temp.game(:'aster', game) -> 'lineup', 'null'), '[]'))
      where one ->> 'name' = 'Filler ' || fillers.number
    ) places on true
    group by number
  ) counted),
  'LOCK-9 PREF-5: the captain sees everyone''s numbers'
);
select is(pg_temp.roster(:'bramble', :'falcons'), 'Bramble 0 4', 'PREF-5: a player only gets their own, and nobody else has a number at all');
select is(
  (
    select string_agg(distinct keys, ' / ' order by keys) from (
      select (select string_agg(key, ', ' order by key) from jsonb_object_keys(one) key) as keys
      from pg_temp.items(pg_temp.look(account, format('get_team(p_team_id => %L)', :'falcons')) -> 'players')
    ) players
  ),
  parts, format('PREF-5 ACC-5: the players that %s gets have exactly these parts', who)
)
from (values
  (:'aster'::uuid, 'the captain', 'id, isCaptain, isYou, missPoints, name, subAppearances'),
  (:'bramble', 'a player', 'id, isCaptain, isYou, missPoints, name, subAppearances / id, isCaptain, isYou, name')
) people (account, who, parts);
select is(
  coalesce(pg_temp.look(account, format('get_team(p_team_id => %L)', :'falcons'))::text, 'null'), 'null', format('PREF-5 TEAM-7: %s gets nothing', who)
)
from (values (:'p01'::uuid, 'the captain of another team'), (pg_temp.new_account(), 'someone without a profile')) people (account, who);

-- What doesn't count, and in which order (M-4, M-10, SCH-3, SCH-4). The team "Crows" starts at 0.

create temp table marks (name text primary key, game text);
-- Adds a game that is due, with a name for this test. Locks it if there is a place for Bramble.
create function pg_temp.crows(team text, start interval, name text, seat text, first text default 'setter', second text default 'libero') returns text
language plpgsql as $$
declare
  game text := pg_temp.with_bramble(team, start, first, second);
begin
  insert into marks values (name, game);
  return case when seat is null then 'due' else pg_temp.lock(game, 'Bramble ' || seat) end;
end $$;
create function pg_temp.mark(which text) returns text language sql as $$ select game from marks where name = which $$;
select is(
  pg_temp.own(:'bramble', :'crows') || ', ' || pg_temp.crows(:'crows', '3 hours', 'late', 'outside') || ', ' || pg_temp.crows(:'crows', '1 hour', 'early', null)
    || ', ' || pg_temp.expected(pg_temp.mark('early'), 'Bramble'),
  '0 0, ok, due, 0 0', 'M-4 M-10: another team''s games don''t count, and neither does a later game that already has a lineup'
);
select is(
  pg_temp.crows(:'crows', '4 hours', 'last', null) || ', ' || pg_temp.expected(pg_temp.mark('last'), 'Bramble'),
  'due, 3 0', 'M-10: once an earlier game has been fetched 5 times, a later one is matched without it. An earlier one with a lineup counts before it starts'
);
select is(
  pg_temp.lock(pg_temp.mark('early'), 'Bramble setter') || ', ' || pg_temp.expected(pg_temp.mark('last'), 'Bramble') || ', '
    || pg_temp.start_in(pg_temp.mark('early'), '3 hours 30 minutes') || ', ' || pg_temp.expected(pg_temp.mark('last'), 'Bramble'),
  'ok, 3 0, waited, 0 0', 'M-10 SCH-3: points go by the order in which the games start, also after one gets another time that day'
);
select is(
  pg_temp.start_in(pg_temp.mark('early'), '1 hour') || ', '
    || pg_temp.run(:'aster', format('cancel_game(p_game_id => %L)', pg_temp.mark('late'))) || ', ' || pg_temp.expected(pg_temp.mark('last'), 'Bramble'),
  'waited, ok, 0 0', 'SCH-4 M-10: a game that is cancelled after it got a lineup doesn''t count anymore'
);
select is(
  pg_temp.start_in(pg_temp.mark('early'), '-1 hour') || ', ' || pg_temp.start_in(pg_temp.mark('late'), '-30 minutes') || ', ' || pg_temp.own(:'bramble', :'crows'),
  'waited, waited, 0 0', 'SCH-4: neither does it once it would have started'
);
-- Two games at the same moment go by when they were added.
select is(
  pg_temp.crows(:'crows', '2 hours', 'second', 'middle sub') || ', ' || pg_temp.crows(:'crows', '2 hours', 'first', null), 'ok, due', 'M-10: two games start at the same moment'
);
update public.games set created_at = now() - interval '1 day' where id::text = pg_temp.mark('first');
select is(
  pg_temp.expected(pg_temp.mark('first'), 'Bramble') || ', ' || pg_temp.lock(pg_temp.mark('first'), 'Bramble setter') || ', ' || pg_temp.expected(pg_temp.mark('last'), 'Bramble'),
  '0 0, ok, 3 1', 'M-10: then the one that was added first counts as the earlier one, as in the schedule'
);
select is(
  pg_temp.crows(:'crows', '6 hours', 'twin one', 'outside sub') || ', ' || pg_temp.crows(:'crows', '6 hours', 'twin two', null), 'ok, due',
  'M-10: two more start at the same moment, and the first one has its lineup'
);
update public.games set created_at = now() + interval '1 hour' where id::text = pg_temp.mark('twin two');
select is(
  pg_temp.expected(pg_temp.mark('twin two'), 'Bramble'), '6 2', 'M-10: the one that was added later counts the other one, although neither starts earlier'
);
select is(
  pg_temp.own(:'bramble', :'crows') || ', ' || pg_temp.start_in(pg_temp.mark('second'), '0') || ', ' || pg_temp.own(:'bramble', :'crows'),
  '0 0, waited, 3 1', 'LOCK-9: a game counts from the moment it starts, and not before'
);
-- Someone who was in a lineup that was moved to another day.
select is(
  pg_temp.crows(:'crows', '3 hours', 'moved', 'outside sub') || ', ' || pg_temp.expected(pg_temp.mark('last'), 'Bramble') || ', '
    || pg_temp.run(:'aster', format(
      'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => ''19:00'', p_location => ''Gym'', p_opponent => null, p_notes => null, p_clears_answers => true)',
      :'crows', pg_temp.mark('moved'), current_date + 30
    )) || ', ' || pg_temp.expected(pg_temp.mark('last'), 'Bramble'),
  'ok, 3 2, ok, 0 1', 'SCH-3 LOCK-9: a game that moves to another day doesn''t count until it gets a new lineup'
);

-- Leaving and coming back (LOCK-11)

select is(
  pg_temp.lock(pg_temp.mark('last'), 'Bramble outside') || ', ' || pg_temp.leave(:'bramble', :'crows') || ', ' || pg_temp.leave(:'bramble', :'falcons'),
  'ok, ok, ok', 'LOCK-11: Bramble leaves both teams, before the last game of the Crows'
);
select pg_temp.add(:'crows', :'bramble', 50), pg_temp.add(:'falcons', :'bramble', 50) \g /dev/null
select is(
  pg_temp.own(:'bramble', :'crows') || ', ' || pg_temp.own(:'bramble', :'falcons') || ', ' || pg_temp.start_in(pg_temp.mark('last'), '-1 second') || ', '
    || pg_temp.own(:'bramble', :'crows'),
  '3 1, 0 4, waited, 3 1', 'LOCK-11: whoever comes back in the same season keeps their numbers, but the place they lost doesn''t count'
);
select is(
  pg_temp.crows(:'crows', '5 hours', 'back', null) || ', ' || pg_temp.expected(pg_temp.mark('back'), 'Bramble'), 'due, 3 1',
  'LOCK-11: the matching gets the same ones'
);
select is(
  (select string_agg(one ->> 'result', ', ') from pg_temp.items(pg_temp.game(:'aster', pg_temp.mark('last')) -> 'lineup')),
  array_to_string(array_fill('fill_alone'::text, array[7]), ', '), 'LOCK-11: an open place doesn''t change what anyone else got'
);
select is(
  pg_temp.run(:'aster', format('hand_over_team(p_team_id => %L, p_player_id => %L)', :'falcons', pg_temp.player_id(:'falcons', :'bramble')))
    || ', ' || pg_temp.roster(:'aster', :'falcons') || ', ' || (pg_temp.roster(:'bramble', :'falcons') ~ '^Aster 0 0, Filler 1 0 \d, .*Bramble 0 4$'),
  'ok, Aster 0 0, true', 'TEAM-2 PREF-5: after handing over, only the new captain sees everyone''s numbers'
);
select is(
  pg_temp.run(:'aster', 'delete_my_account()'), 'ERROR is_captain', 'ACC-4: a captain can''t delete their account, also with lineups'
);

select * from finish();
rollback;
