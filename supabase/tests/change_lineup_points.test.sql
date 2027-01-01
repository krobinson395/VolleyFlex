-- What a lineup that the captain changed does to miss points and sub counts, when they have changed
-- since a lineup was made, and how the job and the captain leave each other's lineups alone (LOCK-3,
-- LOCK-6, LOCK-9, LOCK-10, LOCK-12, LOCK-13, M-3 to M-5, M-10). See "Part 2" in
-- docs/design/lineups.md. What can be published is in change_lineup.test.sql.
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


-- What the captain's form does (part 2)

create function pg_temp.player_id(team text, account uuid) returns uuid language sql as $$
  select player_id from public.team_members where team_id::text = team and user_id = account
$$;
create function pg_temp.leave(account uuid, team text) returns text language sql as $$
  select pg_temp.run(account, format('leave_team(p_team_id => %L)', team))
$$;
create function pg_temp.cancel(captain uuid, game text) returns text language sql as $$
  select pg_temp.run(captain, format('cancel_game(p_game_id => %L)', game))
$$;
-- What the form starts with. Null if the database gives nothing.
create function pg_temp.draft(account uuid, game text) returns jsonb language sql as $$
  select pg_temp.look(account, format('get_lineup_draft(p_game_id => %L)', game))
$$;
create function pg_temp.publish(account uuid, game text, version text, players jsonb) returns text language sql as $$
  select coalesce(pg_temp.run(account, format('publish_lineup(p_game_id => %L, p_version => %L, p_players => %L)', game, version, players)), 'null')
$$;
-- The players to publish, from a draft and a plan such as 'Aster setter, Bramble outside sub chosen,
-- Iris middle first=middle second=setter'. Only who is in the plan is coming. Without a lineup,
-- each has '-' for a place. The numbers are those that the lineup was made with, or with 'new' the
-- current ones, as after "Work it out again".
create function pg_temp.entries(draft jsonb, plan text) returns jsonb language sql as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'playerId', player ->> 'id', 'position', nullif(words[2], '-'), 'isSub', 'sub' = any (words), 'isPlaceChosen', 'chosen' = any (words),
      'firstChoice', substring(part from 'first=(\w+)'), 'secondChoice', substring(part from 'second=(\w+)')
    ) || case when 'new' = any (words) or jsonb_typeof(player -> 'madeWith') is distinct from 'object'
      then jsonb_build_object('missPoints', player -> 'missPoints', 'subAppearances', player -> 'subAppearances')
      else player -> 'madeWith' end
    order by turn
  ), '[]')
  from regexp_split_to_table(nullif(plan, ''), ', ') with ordinality parts (part, turn)
  cross join lateral (select string_to_array(part, ' ')) split (words)
  left join lateral (select one as player from pg_temp.items(draft -> 'players') where one ->> 'name' = words[1]) players on true
$$;
-- Opens the form, makes this plan, and publishes it.
create function pg_temp.change(captain uuid, game text, plan text) returns text language sql as $$
  select pg_temp.publish(captain, game, draft ->> 'version', pg_temp.entries(draft, plan)) from pg_temp.draft(captain, game) draft
$$;
-- The same from the places that `fit` gives.
create function pg_temp.dress(placements jsonb, draft jsonb) returns jsonb language sql as $$
  select coalesce(jsonb_agg(
    place.one || jsonb_build_object(
      'isPlaceChosen', false, 'firstChoice', null, 'secondChoice', null,
      'missPoints', player.one -> 'missPoints', 'subAppearances', player.one -> 'subAppearances'
    ) order by place.number
  ), '[]')
  from pg_temp.items(placements) place left join pg_temp.items(draft -> 'players') player on player.one ->> 'id' = place.one ->> 'playerId'
$$;
create function pg_temp.version_of(game text) returns text language sql as $$
  select coalesce(pg_temp.as_owner(format('select version from public.lineups where game_id = %L', game)), 'none')
$$;
-- What the form shows, such as 'Aster setter, Bramble outside sub chosen, Clover - / Dahlia'. The
-- ones who aren't coming are behind the slash.
create function pg_temp.form(captain uuid, game text) returns text language sql as $$
  select coalesce(draft ->> 'error', (
    select concat(
      string_agg(concat_ws(
        ' ', one ->> 'name', coalesce(one #>> '{place,position}', '-'), case when (one #>> '{place,isSub}')::boolean then 'sub' end,
        case when (one ->> 'isPlaceChosen')::boolean then 'chosen' end
      ), ', ' order by number) filter (where (one ->> 'isComing')::boolean),
      ' / ', string_agg(one ->> 'name', ', ' order by number) filter (where not (one ->> 'isComing')::boolean)
    )
    from pg_temp.items(draft -> 'players')
  ), 'no form')
  from pg_temp.draft(captain, game) draft
$$;

select no_plan();

create temp table people as
  select name, place, pg_temp.new_account(name) as id
  from (values
    ('Aster', 0), ('Bramble', 1), ('Clover', 2), ('Dahlia', 3), ('Elder', 4), ('Fern', 5), ('Gorse', 6), ('Heather', 7), ('Iris', 8), ('Juniper', 9),
    ('Kale', 20)
  ) names (name, place);
create function pg_temp.account(who text) returns uuid language sql as $$ select id from people where name = who $$;
select pg_temp.account('Aster') as aster, pg_temp.account('Bramble') as bramble, pg_temp.account('Kale') as kale, pg_temp.new_account() as unnamed \gset
-- Aster is the captain. Kale leads another team.
select pg_temp.new_team(:'aster') as falcons, pg_temp.new_team(:'kale') as herons \gset
select pg_temp.add(:'falcons', id, place) from people where place between 1 and 9 order by place \g /dev/null
-- Eight are coming, Iris isn't, and Juniper didn't answer.
create temp table answers (place integer, name text, first text, second text, willing boolean);
insert into answers values
  (0, 'Aster', 'setter', 'fill', false), (1, 'Bramble', 'outside', 'middle', false), (2, 'Clover', 'outside', 'middle', true),
  (3, 'Dahlia', 'setter', 'outside', false), (4, 'Elder', 'fill', null, false), (5, 'Fern', 'setter', 'outside', true),
  (6, 'Gorse', 'libero', 'fill', false), (7, 'Heather', 'opposite', 'libero', false), (8, 'Iris', null, null, false);
create function pg_temp.new_game(team text, start interval default '2 hours') returns text language plpgsql as $$
declare
  game text := pg_temp.due_game(team, start);
begin
  perform pg_temp.answered(game, pg_temp.account(name), first, second, willing) from answers;
  return game;
end $$;

-- Something that is kept for later. A missing function then fails tests, and doesn't stop them.
create temp table kept (name text primary key, value jsonb);
create function pg_temp.keep(what text, something jsonb) returns text language sql as $$
  insert into kept values (what, something) on conflict (name) do update set value = excluded.value returning 'kept'
$$;
create function pg_temp.kept(what text) returns jsonb language sql as $$ select value from kept where name = what $$;

-- The numbers that the captain sees in the roster, such as 'Aster 0 0, Bramble 3 2': first the miss
-- points, then the sub appearances. Only those of players who have any.
create function pg_temp.numbers(captain uuid, team text) returns text language sql as $$
  select coalesce(string_agg(concat_ws(' ', one ->> 'name', one ->> 'missPoints', one ->> 'subAppearances'), ', ' order by number)
    filter (where one ->> 'missPoints' <> '0' or one ->> 'subAppearances' <> '0'), 'all 0')
  from pg_temp.look(captain, format('get_team(p_team_id => %L)', team)) look
  cross join lateral pg_temp.items(look -> 'players')
$$;
-- The numbers in the form, in the same way: the current ones, or those the lineup was made with.
create function pg_temp.form_numbers(captain uuid, game text, which text default 'now') returns text language sql as $$
  select coalesce(string_agg(concat_ws(' ', one ->> 'name', numbers ->> 'missPoints', numbers ->> 'subAppearances'), ', ' order by number)
    filter (where numbers ->> 'missPoints' <> '0' or numbers ->> 'subAppearances' <> '0'), case when count(numbers) > 0 then 'all 0' else 'none' end)
  from pg_temp.items(pg_temp.draft(captain, game) -> 'players')
  cross join lateral (select case when which = 'now' then one when jsonb_typeof(one -> 'madeWith') = 'object' then one -> 'madeWith' end) picked (numbers)
$$;
-- Whether the captain gets the note about changed miss points for each of these games.
create function pg_temp.notes(captain uuid, variadic games text[]) returns text language sql as $$
  select string_agg(coalesce(look ->> 'error', look ->> 'haveNumbersChanged', 'not there'), ', ' order by turn)
  from unnest(games) with ordinality list (game, turn) cross join lateral pg_temp.game(captain, game) look
$$;
-- Results: Dahlia, Gorse and Heather get their second choice, Fern gets neither, Elder has Fill
-- alone, and the others get their first. Clover is a sub.
\set plan '\'Aster setter, Bramble outside, Clover outside sub, Dahlia outside, Elder middle, Fern middle, Gorse opposite, Heather libero\''
-- Now Bramble and Fern get their second, and Dahlia gets neither.
\set other '\'Aster setter, Bramble middle chosen, Clover outside sub, Dahlia middle chosen, Elder outside chosen, Fern outside chosen, Gorse opposite, Heather libero\''
\set after_plan '\'Clover 0 1, Dahlia 1 0, Fern 3 0, Gorse 1 0, Heather 1 0\''
\set after_other '\'Bramble 1 0, Clover 0 1, Dahlia 3 0, Fern 1 0, Gorse 1 0, Heather 1 0\''
select pg_temp.set_address('https://nowhere.invalid') \g /dev/null

-- Every result (M-3, M-5). What locking stores is compared with the engine in lineups_points.test.sql,
-- so here it's enough that publishing the same places stores the same.

create temp table choices as
  select row_number() over (order by a.place, b.place) as turn, a."position" as first, nullif(b."position", '-') as second
  from (select place, "position" from places union all values (6, 'fill')) a
  join (select place, "position" from places union all values (6, 'fill'), (7, '-')) b
    on case a."position" when 'fill' then b."position" = '-' else b."position" not in ('-', a."position") end;
-- Plays 26 games in which everyone moves on to the next choice each time, and undoes each. The
-- choices are the players' own, or in the third way those of the captain for players who are added.
create function pg_temp.play_every_choice(captain uuid, team text, size integer, way text) returns setof text language plpgsql as $$
declare
  game text;
  players jsonb;
  outcome text;
  results text[];
begin
  for shift in 0..25 loop
    begin
      game := pg_temp.due_game(team);
      create temp table wishes on commit drop as
        select m.user_id, m.player_id, c.first, c.second
        from (select user_id, player_id, row_number() over (order by joined_at) as turn from public.team_members where team_id::text = team) m
        join choices c on c.turn = (m.turn + shift) % 26 + 1 where m.turn <= size;
      if way <> 'added' then
        perform pg_temp.answered(game, user_id, first, second, false) from wishes;
      end if;
      if way = 'locked' then
        outcome := pg_temp.lock(game);
      else
        select pg_temp.fit(jsonb_agg(jsonb_build_object('id', player_id))) into players from wishes;
        select jsonb_agg(one || jsonb_build_object('firstChoice', first, 'secondChoice', second) order by number) into players
        from pg_temp.items(pg_temp.dress(players, pg_temp.draft(captain, game))) join wishes on player_id::text = one ->> 'playerId';
        outcome := pg_temp.publish(captain, game, null, players);
      end if;
      select array_agg(concat_ws(
        ' ', shift, one ->> 'name', one ->> 'position', one ->> 'isSub', one ->> 'firstChoice', one ->> 'secondChoice', one ->> 'result'
      )) into results from pg_temp.items(pg_temp.game(captain, game) -> 'lineup');
      raise exception 'undo';
    exception when others then
      if sqlerrm <> 'undo' then
        outcome := sqlerrm;
      end if;
    end;
    if outcome <> 'ok' then
      return next shift || ' ' || way || ': ' || outcome;
    else
      return query select unnest(results);
    end if;
  end loop;
end $$;
select pg_temp.new_account('Player 01') as captain \gset
select pg_temp.new_team(:'captain') as big \gset
select pg_temp.add(:'big', pg_temp.new_account('Player ' || to_char(number, 'FM00')), number) from generate_series(2, 14) number \g /dev/null
create temp table results as
  select size, way, line from generate_series(5, 14) size cross join unnest(array['locked', 'published', 'added']) way
  cross join lateral pg_temp.play_every_choice(:'captain', :'big', size, way) line;
select is(
  (
    select count(*) || ' places' || coalesce(string_agg('; ' || line, '' order by line) filter (where not exists (
      select from results l where l.size = r.size and l.way = 'locked' and l.line = r.line
    )), '')
    from results r where r.size = number and r.way = each
  ),
  26 * number || ' places', format('M-3 M-5 LOCK-9: with %s players, a place that the captain publishes has the same result as at lock, for choices that %s', number, what)
)
from generate_series(5, 14) number, (values ('published', 'the players answered'), ('added', 'the captain entered')) ways (each, what);

-- Counted once (LOCK-9, LOCK-10). Each game starts a minute after the one before.

select pg_temp.new_game(:'falcons', '10 minutes') as game \gset
select is(
  concat_ws(
    ' / ', pg_temp.lock(:'game', :plan), pg_temp.change(:'aster', :'game', :other), pg_temp.change(:'aster', :'game', :plan),
    pg_temp.change(:'aster', :'game', :other), pg_temp.change(:'aster', :'game', :other), pg_temp.numbers(:'aster', :'falcons')
  ),
  'ok / ok / ok / ok / ok / all 0', 'LOCK-9 LOCK-10: changing a lineup a few times counts for nobody before the game starts'
);
select is(
  pg_temp.start_in(:'game', '-3 minutes') || ', ' || pg_temp.numbers(:'aster', :'falcons'), 'waited, ' || :after_other,
  'LOCK-9 LOCK-10: once it starts, only the last lineup counts, and only once'
);
select pg_temp.new_game(:'falcons', '10 minutes') as game \gset
select pg_temp.lock(:'game', :plan) \g /dev/null
select is(
  concat_ws(
    ' / ', pg_temp.change(:'aster', :'game', 'Aster -, Bramble -, Clover -, Dahlia -'), pg_temp.start_in(:'game', '-2 minutes'), pg_temp.numbers(:'aster', :'falcons'),
    pg_temp.state(:'aster', :'game')
  ),
  'ok / waited / ' || :after_other || ' / none, none', 'LOCK-13: a game for which the captain published "no lineup" counts for nobody'
);
select pg_temp.new_game(:'falcons', '10 minutes') as game \gset
select is(
  concat_ws(
    ' / ', pg_temp.lock(:'game', :plan), pg_temp.change(:'aster', :'game', 'Aster -'), pg_temp.change(
      :'aster', :'game',
      'Aster outside chosen, Bramble outside, Clover middle sub, Elder setter, Fern opposite, Gorse libero, Heather middle, Iris middle first=setter second=libero, Juniper opposite sub'
    ), pg_temp.start_in(:'game', '-1 minute'), pg_temp.numbers(:'aster', :'falcons')
  ),
  -- Aster (Setter, then Fill) gets the second choice, and Dahlia isn't in it. Bramble and Gorse get
  -- their first, and Clover (Outside, then Middle) the second. Fern and Heather get neither.
  'ok / ok / ok / waited / Aster 1 0, Clover 1 2, Dahlia 3 0, Fern 4 0, Heather 4 0, Iris 3 0, Juniper 0 1',
  'LOCK-13 LOCK-6 M-3: after "no lineup" and back, it counts once, by the added players'' choices too. Who was taken out keeps their numbers'
);
select is(
  pg_temp.visit('select count(*) from public.lineup_players where game_id = ' || quote_literal(:'game'), 'postgres'), '9', 'LOCK-10: nothing is left of the lineups from before'
);

-- Without the job (LOCK-9)

select pg_temp.new_team(:'aster') as jays \gset
select pg_temp.add(:'jays', id, place) from people where place between 1 and 9 order by place \g /dev/null
select pg_temp.set_address(null), pg_temp.new_game(:'jays', '10 minutes') as game \gset
select is(
  concat_ws(
    ' / ', pg_temp.numbers(:'aster', :'jays'), pg_temp.state(:'aster', :'game'), pg_temp.change(:'aster', :'game', :plan),
    pg_temp.state(:'bramble', :'game'), pg_temp.start_in(:'game', '-1 second'), pg_temp.numbers(:'aster', :'jays')
  ),
  'all 0 / off, off / ok / published, published / waited / ' || :after_plan,
  'LOCK-6 LOCK-9: while games don''t lock by themselves, a lineup that the captain made counts like any other'
);
select pg_temp.set_address('https://nowhere.invalid') \g /dev/null

-- The job leaves a game alone that the captain published (LOCK-3, LOCK-10)

select pg_temp.new_team(:'aster') as larks \gset
select pg_temp.add(:'larks', id, place) from people where place between 1 and 9 order by place \g /dev/null
create function pg_temp.after_captain(captain uuid, team text, captains text) returns text language plpgsql as $$
declare
  game text;
  key text;
  found jsonb;
  before text;
  result text;
begin
  game := pg_temp.new_game(team, '1 hour');
  key := pg_temp.new_key();
  found := pg_temp.fetch(key, game);
  result := pg_temp.change(captain, game, captains);
  before := pg_temp.stored(game);
  -- The job had fetched it before that. Saving isn't an error, so that it goes on with the others.
  result := concat_ws(', ', result, pg_temp.save_lineup(key, game, found ->> 'stamp', pg_temp.fit(found -> 'players')), (pg_temp.stored(game) = before)::text);
  result := concat_ws(', ', result, case when pg_temp.fetch(pg_temp.new_key(), game) is null then 'not due' else 'due again' end, (pg_temp.stored(game) = before)::text);
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(
  pg_temp.after_captain(:'aster', :'larks', plan), 'ok, ok, true, not due, true',
  format('LOCK-3 LOCK-10: the job leaves a game alone once the captain published %s, also if it had fetched that game before', what)
)
from (values (:plan, 'a lineup'), (:other, 'other places than the job would'), ('Aster -, Bramble -', '"no lineup"'), ('', '"no lineup" without anyone')) plans (plan, what);
select pg_temp.new_game(:'larks', '1 hour') as early, pg_temp.new_game(:'larks', '2 hours') as late \gset
select is(
  pg_temp.change(:'aster', :'early', :other) || ', ' || (
    select string_agg(concat_ws(' ', p.display_name, one ->> 'missPoints', one ->> 'subAppearances'), ', ' order by p.display_name)
      filter (where one ->> 'missPoints' <> '0' or one ->> 'subAppearances' <> '0')
    from pg_temp.fetch(pg_temp.new_key(), :'late') found cross join lateral pg_temp.items(found -> 'players')
    join public.team_members m on m.player_id::text = one ->> 'id' join public.profiles p using (user_id)
  ),
  'ok, ' || :after_other, 'M-10 LOCK-6: the job locks a later game with the numbers that are expected after the captain''s lineup'
);

-- When the numbers have changed (LOCK-12)

-- Three games for one team, of which the first two lock in turn. Gives back their IDs.
create function pg_temp.three_games(team text, first_plan text, second_plan text, second_start interval default '20 minutes') returns text[] language plpgsql as $$
declare
  games text[] := array[pg_temp.new_game(team, '10 minutes'), pg_temp.new_game(team, second_start), pg_temp.new_game(team, '30 days')];
begin
  if concat(pg_temp.lock(games[1], first_plan), pg_temp.lock(games[2], second_plan)) <> 'okok' then
    raise exception 'not locked';
  end if;
  return games;
end $$;
select pg_temp.new_team(:'aster') as owls \gset
select pg_temp.add(:'owls', id, place) from people where place between 1 and 9 order by place \g /dev/null
select games[1] as early, games[2] as late, games[3] as last from pg_temp.three_games(:'owls', :plan, :plan) games \gset
select is(
  concat_ws(' / ', pg_temp.notes(:'aster', :'early', :'late', :'last'), pg_temp.form_numbers(:'aster', :'late', 'then'), pg_temp.form_numbers(:'aster', :'late')),
  'false, false, false / ' || :after_plan || ' / ' || :after_plan, 'LOCK-12: as long as nothing changes, there is no note, and the form has the same numbers twice'
);
select is(
  concat_ws(
    ' / ', pg_temp.change(:'aster', :'early', :other), pg_temp.notes(:'aster', :'early', :'late', :'last'),
    pg_temp.form_numbers(:'aster', :'late', 'then'), pg_temp.form_numbers(:'aster', :'late')
  ),
  'ok / false, true, false / ' || :after_plan || ' / ' || :after_other,
  'LOCK-12: after changing the first game, the second one''s numbers are out of date. Its form has the old and the new ones'
);
select is(
  (pg_temp.game(:'bramble', :'late') ? 'haveNumbersChanged') || ', ' || (pg_temp.lineup(:'aster', :'late') like 'setter Aster%'), 'false, true',
  'LOCK-12 PREF-5: the other players don''t learn it, and the lineup itself stays'
);
select is(
  concat_ws(
    ' / ', pg_temp.change(:'aster', :'late', :plan), pg_temp.notes(:'aster', :'late'), pg_temp.change(:'aster', :'late', :other), pg_temp.notes(:'aster', :'late'),
    pg_temp.form_numbers(:'aster', :'late', 'then')
  ),
  'ok / true / ok / true / ' || :after_plan, 'LOCK-12: it stays when the captain publishes other places without working them out again'
);
select is(
  concat_ws(
    ' / ', pg_temp.change(:'aster', :'late', replace(:other, ',', ' new,') || ' new'), pg_temp.notes(:'aster', :'early', :'late'),
    pg_temp.form_numbers(:'aster', :'late', 'then')
  ),
  'ok / false, false / ' || :after_other, 'LOCK-12: it goes once the same places are published with the new numbers'
);
select is(
  concat_ws(
    ' / ', pg_temp.change(:'aster', :'early', :other), pg_temp.notes(:'aster', :'early', :'late'),
    pg_temp.change(:'aster', :'early', :plan), pg_temp.notes(:'aster', :'early', :'late')
  ),
  'ok / false, false / ok / false, true', 'LOCK-12: publishing the first game as it is changes nothing, and going back to its old lineup does'
);

-- Everything that can change them. Each has its own two games, and is undone.
create function pg_temp.after_change(captain uuid, team text, first_plan text, second_plan text, what text) returns text language plpgsql as $$
declare
  games text[];
  extra text;
  result text;
  outcome text := 'ok';
begin
  games := pg_temp.three_games(team, first_plan, second_plan);
  result := pg_temp.notes(captain, games[1], games[2]);
  case split_part(what, ': ', 1)
    when 'cancel' then outcome := pg_temp.cancel(captain, games[1]);
    when 'change' then outcome := pg_temp.change(captain, games[1], split_part(what, ': ', 2));
    when 'change second' then outcome := pg_temp.change(captain, games[2], split_part(what, ': ', 2));
    when 'move first' then perform pg_temp.start_in(games[1], split_part(what, ': ', 2)::interval);
    when 'move second' then perform pg_temp.start_in(games[2], split_part(what, ': ', 2)::interval);
    when 'start' then perform pg_temp.start_in(games[1], '-1 second');
    when 'other day' then outcome := pg_temp.run(captain, format(
      'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => ''19:00'', p_location => ''Main gym'', p_opponent => null, p_notes => null, p_clears_answers => true)',
      team, games[1], current_date + 40
    ));
    when 'add' then
      extra := pg_temp.new_game(team, '5 minutes');
      result := concat_ws(', ', result, pg_temp.notes(captain, games[1], games[2]));
      outcome := case split_part(what, ': ', 2) when 'lock' then pg_temp.lock(extra, first_plan) when 'none' then pg_temp.change(captain, extra, 'Aster -')
        else pg_temp.change(captain, extra, first_plan) end;
    when 'leave' then
      outcome := pg_temp.leave(pg_temp.account(split_part(what, ': ', 2)), team);
      if outcome = 'ok' then
        outcome := pg_temp.cancel(captain, games[1]);
      end if;
  end case;
  result := concat_ws(', ', result, outcome, pg_temp.notes(captain, games[1], games[2]));
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select pg_temp.new_team(:'aster') as wrens \gset
select pg_temp.add(:'wrens', id, place) from people where place between 1 and 9 order by place \g /dev/null
select is(
  pg_temp.after_change(:'aster', :'wrens', :plan, :plan, change), 'false, false, ' || outcome, format('LOCK-12: the note when %s', what)
)
from (values
  ('cancel', 'ok, false, true', 'the earlier game is cancelled'),
  ('other day', 'ok, false, true', 'the earlier game moves to another day'),
  ('move first: 25 minutes', 'ok, true, true', 'the earlier game moves and is now the later one'),
  ('move first: 15 minutes', 'ok, false, false', 'the earlier game moves, but is still the earlier one'),
  ('move second: 5 minutes', 'ok, true, true', 'the later game moves and is now the earlier one'),
  ('change: Aster -', 'ok, false, true', 'the earlier game now has no lineup'),
  ('change: ' || :other, 'ok, false, true', 'the earlier game now has other places'),
  ('change: ' || replace(:plan, 'Bramble outside, Clover outside sub', 'Bramble outside sub, Clover outside'), 'ok, false, true', 'only sub counts differ'),
  ('change: ' || replace(replace(:plan, 'Gorse opposite', 'Gorse middle chosen'), 'Elder middle', 'Elder opposite chosen'), 'ok, false, false',
    'the earlier game''s places differ, but nobody''s numbers do'),
  ('change: ' || :plan || ', Iris middle sub first=setter second=libero', 'ok, false, false', 'only the numbers of someone who isn''t in the later lineup differ'),
  ('change second: ' || :other, 'ok, false, false', 'only the later game has changed'),
  ('add: lock', 'false, false, ok, true, true', 'a game before both is added, as soon as it has a lineup'),
  ('add: publish', 'false, false, ok, true, true', 'a game before both is added and the captain makes its lineup'),
  ('add: none', 'false, false, ok, false, false', 'a game before both is added and has no lineup'),
  ('start', 'ok, false, false', 'the earlier game just starts')
) changes (change, outcome, what);

-- Only Fern doesn't get their first choice or Fill here.
create function pg_temp.only_five(captain uuid, team text, what text) returns text language plpgsql as $$
declare
  games text[];
  result text;
begin
  games := array[pg_temp.due_game(team, '10 minutes'), pg_temp.due_game(team, '20 minutes')];
  perform pg_temp.answered(game, pg_temp.account(name), first, second, willing)
  from answers, unnest(games) game where name in ('Aster', 'Bramble', 'Clover', 'Elder', 'Fern');
  result := pg_temp.lock(games[1], 'Aster setter, Bramble outside, Clover outside, Elder middle, Fern middle') || ', '
    || pg_temp.lock(games[2], 'Aster setter, Bramble outside, Clover outside, Elder middle, Fern middle');
  if what = 'leaves' then
    result := result || ', ' || pg_temp.leave(pg_temp.account('Fern'), team);
  elsif what = 'deletes' then
    result := result || ', ' || pg_temp.run(pg_temp.account('Fern'), 'delete_my_account()');
  else
    result := result || ', ok';
  end if;
  result := concat_ws(', ', result, pg_temp.cancel(captain, games[1]), pg_temp.notes(captain, games[2]));
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(pg_temp.only_five(:'aster', :'wrens', way), 'ok, ok, ok, ok, ' || outcome, format('LOCK-12 LOCK-11: if the one player whose numbers differ %s, the note is there: %s', what, outcome))
from (values ('stays', 'is still on the team', 'true'), ('leaves', 'has left', 'false'), ('deletes', 'has deleted their account', 'false')) ways (way, what, outcome);

-- When there is none
create function pg_temp.note_at(captain uuid, team text, other text, change text) returns text language plpgsql as $$
declare
  games text[];
  result text;
begin
  games := pg_temp.three_games(team, 'Aster setter', 'Aster setter', '1 day');
  result := pg_temp.change(captain, games[1], other) || ', ' || pg_temp.notes(captain, games[2]);
  if change like 'publish%' then
    result := result || ', ' || pg_temp.change(captain, games[2], 'Aster -');
  else
    execute format('update public.games set %s where id = %L', change, games[2]);
    result := result || ', ok';
  end if;
  result := result || ', ' || pg_temp.notes(captain, games[2]);
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(
  pg_temp.note_at(:'aster', :'wrens', :other, change), 'ok, true, ok, ' || outcome, format('LOCK-12: a game on the next day has the note too. And when %s: %s', what, outcome)
)
from (values
  ('starts_at = clock_timestamp() + interval ''1 minute''', 'it is about to start', 'true'), ('starts_at = now()', 'it starts', 'false'),
  ('cancelled_at = now()', 'it is cancelled', 'false'), ('publish no lineup', 'it has no lineup anymore', 'false')
) changes (change, what, outcome);

-- Another team's games make no difference (M-4). Everyone is on both teams.
select games[1] as early, games[2] as late from pg_temp.three_games(:'larks', :plan, :plan, '25 minutes') games \gset
select games[1] as elsewhere from pg_temp.three_games(:'wrens', :plan, :plan) games \gset
select is(
  pg_temp.change(:'aster', :'elsewhere', :other) || ', ' || pg_temp.notes(:'aster', :'late'), 'ok, false', 'LOCK-12 M-4: changing a game of another team with the same players doesn''t count'
);

select * from finish();
rollback;
