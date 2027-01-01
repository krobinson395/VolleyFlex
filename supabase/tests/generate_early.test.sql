-- The captain generates a lineup before its time, and undoes that (LOCK-14, LOCK-15, and LOCK-3,
-- LOCK-10, LOCK-12 and M-10 where they touch it). See "Part 3a" in docs/design/locking.md. Two things
-- at the same moment need two connections, so that is in generate-early-same-moment.spec.ts.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- Most of the helpers are the same as in change_lineup.test.sql.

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
create function pg_temp.version_of(game text) returns text language sql as $$
  select coalesce(pg_temp.as_owner(format('select version from public.lineups where game_id = %L', game)), 'none')
$$;

-- What the captain's two new buttons do (part 3a)

-- Time stands still in here, but the database may use a clock that goes on. So answers that closed
-- during this test did so when it began, as if a moment has gone by since.
create function pg_temp.close(account uuid, game text, day date) returns text language plpgsql as $$
declare
  result text := coalesce(pg_temp.run(account, format('close_answers(p_game_id => %L, p_day => %L)', game, day)), 'null');
begin
  update public.games set answers_close_at = now()
  where id::text = game and answers_close_at > now() and answers_close_at <= clock_timestamp();
  return result;
end $$;
create function pg_temp.undo(account uuid, game text, version text) returns text language sql as $$
  select coalesce(pg_temp.run(account, format('reopen_answers(p_game_id => %L, p_version => %L)', game, nullif(version, 'none'))), 'null')
$$;

-- All times below are in UTC, such as '2027-01-14 15:00:00'.
create function pg_temp.utc(moment timestamptz) returns text language sql as $$
  select to_char(moment at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS')
$$;
-- Such as 'closed, undo until 2027-01-14 15:00:00', or 'open until …, no undo'.
create function pg_temp.times(account uuid, game text) returns text language sql as $$
  select coalesce(look ->> 'error', concat(
    case when (look ->> 'areAnswersClosed')::boolean then 'closed' else 'open until ' || pg_temp.utc((look ->> 'answersCloseAt')::timestamptz) end,
    case when not look ? 'undoUntil' then '' when look ->> 'undoUntil' is null then ', no undo'
      else ', undo until ' || pg_temp.utc((look ->> 'undoUntil')::timestamptz) end
  ))
  from pg_temp.game(account, game) look
$$;
-- The row of a game, and everyone's answers for it, exactly as they are stored.
create function pg_temp.row_of(game text) returns text language sql as $$
  select to_jsonb(g)::text from public.games g where id::text = game
$$;
create function pg_temp.answers_for(game text) returns text language sql as $$
  select jsonb_agg(to_jsonb(a) order by user_id)::text from public.game_answers a where game_id::text = game
$$;
create function pg_temp.answer(account uuid, game text, day date, first text) returns text language sql as $$
  select pg_temp.run(account, format(
    'save_answer(p_game_id => %L, p_day => %L, p_is_coming => %L, p_first_choice => %L, p_second_choice => %L, p_willing_to_sub => false)',
    game, day, first is not null, first, case when first is not null then 'fill' end
  ))
$$;

select no_plan();

create temp table people as
  select name, place, pg_temp.new_account(name) as id
  from (values
    ('Aster', 0), ('Bramble', 1), ('Clover', 2), ('Dahlia', 3), ('Elder', 4), ('Fern', 5), ('Gorse', 6), ('Heather', 7), ('Iris', 8), ('Juniper', 9),
    ('Kale', 20)
  ) names (name, place);
create function pg_temp.account(who text) returns uuid language sql as $$ select id from people where name = who $$;
select pg_temp.account('Aster') as aster, pg_temp.account('Bramble') as bramble, pg_temp.account('Kale') as kale, pg_temp.new_account() as unnamed,
  current_date + 30 as day \gset
-- Aster is the captain. Kale leads another team. Eight are coming, Iris isn't, and Juniper didn't answer.
create temp table answers (place integer, name text, first text, second text, willing boolean);
insert into answers values
  (0, 'Aster', 'setter', 'fill', false), (1, 'Bramble', 'outside', 'middle', false), (2, 'Clover', 'outside', 'middle', true),
  (3, 'Dahlia', 'setter', 'outside', false), (4, 'Elder', 'fill', null, false), (5, 'Fern', 'setter', 'outside', true),
  (6, 'Gorse', 'libero', 'fill', false), (7, 'Heather', 'opposite', 'libero', false), (8, 'Iris', null, null, false);
create function pg_temp.full_team(captain uuid) returns text language plpgsql as $$
declare
  team text := pg_temp.new_team(captain);
begin
  perform pg_temp.add(team, id, place) from people where place between 1 and 9 order by place;
  return team;
end $$;
create function pg_temp.save(captain uuid, team text, game text, day date, start_time time, clears boolean default false) returns text language sql as $$
  select pg_temp.run(captain, format(
    'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => %L, p_location => ''Main gym'', p_opponent => null, '
      'p_notes => null, p_clears_answers => %L)', team, game, day, start_time, clears
  ))
$$;
create function pg_temp.save_zone(captain uuid, team text, zone text) returns text language sql as $$
  select pg_temp.run(captain, format('save_team(p_team_id => %L, p_name => ''Falcons'', p_time_zone => %L)', team, zone))
$$;
-- A game that still takes answers, until 8:00 AM that day.
create function pg_temp.open_game(captain uuid, team text, day date, start_time time default '19:00') returns text language plpgsql as $$
declare
  game uuid := gen_random_uuid();
begin
  perform pg_temp.save(captain, team, game::text, day, start_time);
  insert into public.game_answers (game_id, team_id, user_id, is_coming, first_choice, second_choice, willing_to_sub)
  select game, team::uuid, pg_temp.account(name), first is not null, first, second, willing from answers;
  return game::text;
end $$;
\set plan '\'Aster setter, Bramble outside, Clover outside sub, Dahlia outside, Elder middle, Fern middle, Gorse opposite, Heather libero\''
-- Without Bramble, and with Iris and Juniper, who were added.
\set other '\'Aster setter, Clover outside chosen, Dahlia outside, Elder middle, Fern middle, Gorse opposite, Heather libero, Iris middle sub first=middle second=setter, Juniper opposite sub\''
-- The same with a lineup that the captain generated early.
create function pg_temp.early_game(captain uuid, team text, day date, plan text, start_time time default '19:00') returns text language plpgsql as $$
declare
  game text := pg_temp.open_game(captain, team, day, start_time);
begin
  perform pg_temp.close(captain, game, day);
  perform pg_temp.change(captain, game, plan);
  return game;
end $$;

-- Something that is kept for later.
create temp table kept (name text primary key, value text);
create function pg_temp.keep(what text, something text) returns text language sql as $$
  insert into kept values (what, something) on conflict (name) do update set value = excluded.value returning 'kept'
$$;
create function pg_temp.kept(what text) returns text language sql as $$ select value from kept where name = what $$;

-- The whole way: generating, changing the lineup, undoing, and again

select pg_temp.full_team(:'aster') as falcons, pg_temp.new_team(:'kale') as herons, pg_temp.set_address(null),
  pg_temp.utc((:'day'::date + time '08:00') at time zone 'America/Denver') as eight \gset
select pg_temp.open_game(:'aster', :'falcons', :'day') as game, pg_temp.open_game(:'aster', :'falcons', :'day'::date + 7) as next_week \gset
-- Everything that the captain and a player get to see about it, on each page.
create function pg_temp.views(game text, team text) returns text language sql as $$
  select string_agg(concat_ws(' ', name, pg_temp.game(id, game), pg_temp.look(id, format('get_games(p_team_id => %L)', team)), pg_temp.look(id, 'get_my_teams()')), ' ' order by place)
  from people where name in ('Aster', 'Bramble')
$$;
select pg_temp.keep('row', pg_temp.row_of(:'game')), pg_temp.keep('views', pg_temp.views(:'game', :'falcons')),
  pg_temp.keep('answers', pg_temp.answers_for(:'game')), pg_temp.keep('next week', pg_temp.row_of(:'next_week') || pg_temp.answers_for(:'next_week')) \g /dev/null

select is(
  pg_temp.close(:'aster', :'game', :'day') || ', ' || pg_temp.times(:'aster', :'game') || ' / ' || pg_temp.times(:'bramble', :'game') || ' / ' || pg_temp.state(:'bramble', :'game'),
  'ok, closed, undo until ' || :'eight' || ' / closed / off, off',
  'LOCK-14 LOCK-15: the captain closes answers early, and only they learn until when it can be undone'
);
select is(
  (select string_agg(pg_temp.answer(id, :'game', :'day', first), ', ') from people join (values ('Aster', 'middle'), ('Bramble', null), ('Juniper', 'setter')) tries (name, first) using (name))
    || ', ' || (pg_temp.answers_for(:'game') = pg_temp.kept('answers')),
  'ERROR answers_closed, ERROR answers_closed, ERROR answers_closed, true', 'LOCK-14 PREF-4: from then on nobody can answer, not even the captain'
);
select pg_temp.keep('closed', pg_temp.row_of(:'game')) \g /dev/null
select is(
  pg_temp.close(:'aster', :'game', :'day') || ', ' || (pg_temp.row_of(:'game') = pg_temp.kept('closed')) || ', ' || pg_temp.times(:'aster', :'game'),
  'ok, true, closed, undo until ' || :'eight', 'LOCK-3 LOCK-14: a second time does nothing, and the time for undoing stays'
);
select is(
  pg_temp.change(:'aster', :'game', :plan) || ', ' || pg_temp.lineup(:'bramble', :'game') || ', ' || pg_temp.times(:'aster', :'game'),
  'ok, setter Aster, outside Bramble (you), outside Dahlia, sub outside Clover, middle Elder, middle Fern, opposite Gorse, libero Heather, closed, undo until ' || :'eight',
  'LOCK-14 LOCK-10: then the lineup can be published for the whole team, also while automatic lineups are off'
);
select pg_temp.keep('stored', pg_temp.stored(:'game')), pg_temp.keep('first version', pg_temp.version_of(:'game')) \g /dev/null
select is(
  pg_temp.close(:'aster', :'game', :'day') || ', ' || pg_temp.set_address('https://nowhere.invalid') || ', ' || pg_temp.lock(:'game') || ', '
    || (pg_temp.stored(:'game') = pg_temp.kept('stored')) || ', ' || pg_temp.times(:'aster', :'game'),
  'ok, set, not due, true, closed, undo until ' || :'eight', 'LOCK-3 LOCK-14: neither another press nor the job touches a lineup that is there'
);
select is(pg_temp.change(:'aster', :'game', :other), 'ok', 'LOCK-6 LOCK-14: the captain can change it, with two players added and one taken out');
select pg_temp.keep('stored', pg_temp.stored(:'game')) \g /dev/null
select is(
  pg_temp.undo(:'aster', :'game', version) || ', ' || (pg_temp.stored(:'game') = pg_temp.kept('stored')) || ', ' || pg_temp.times(:'aster', :'game'),
  'ERROR lineup_changed, true, closed, undo until ' || :'eight', format('LOCK-15: with %s, nothing is undone', what)
)
from (values (pg_temp.kept('first version'), 'the version from before the change'), (gen_random_uuid()::text, 'a made-up version'), (null, 'no version')) tries (version, what);
select pg_temp.keep('last version', pg_temp.version_of(:'game')) \g /dev/null
select is(
  pg_temp.undo(:'aster', :'game', pg_temp.version_of(:'game')) || ', ' || pg_temp.has_none(:'game') || ', ' || pg_temp.times(:'aster', :'game'),
  'ok, true, open until ' || :'eight' || ', no undo', 'LOCK-15: undoing removes the lineup with its changes, and opens answers until the normal time'
);
select is(pg_temp.answers_for(:'game'), pg_temp.kept('answers'), 'LOCK-15: nobody''s answer is lost or changed, also of those who were added or taken out');
select is(pg_temp.views(:'game', :'falcons'), pg_temp.kept('views'), 'LOCK-15: the captain and the players see exactly what they saw before');
select is(
  pg_temp.row_of(:'game')::jsonb - 'lock_tries', pg_temp.kept('row')::jsonb - 'lock_tries', 'LOCK-15: nothing else about the game is left from it'
);
select is(
  pg_temp.undo(:'aster', :'game', version) || ', ' || (pg_temp.views(:'game', :'falcons') = pg_temp.kept('views')), 'ok, true',
  format('LOCK-15: undoing again does nothing, with %s', what)
)
from (values (pg_temp.kept('last version'), 'the same version, as after a lost answer'), (null, 'no version')) tries (version, what);
select is(
  pg_temp.lock(:'game') || ', ' || pg_temp.publish(:'aster', :'game', pg_temp.kept('last version'), '[]') || ', ' || pg_temp.publish(:'aster', :'game', null, '[]')
    || ', ' || coalesce(pg_temp.draft(:'aster', :'game')::text, 'no form') || ', ' || pg_temp.has_none(:'game'),
  'not due, ERROR answers_open, ERROR answers_open, no form, true', 'LOCK-15 LOCK-10: after that, the job finds nothing to do, and an old form can''t publish'
);

select is(
  pg_temp.answer(:'bramble', :'game', :'day', 'libero') || ', ' || pg_temp.answer(pg_temp.account('Juniper'), :'game', :'day', 'middle') || ', '
    || pg_temp.close(:'aster', :'game', :'day') || ', ' || pg_temp.state(:'bramble', :'game') || ', '
    || pg_temp.lock(:'game', 'Bramble libero, Juniper middle sub, Clover outside sub') || ', ' || pg_temp.state(:'bramble', :'game') || ', '
    || (pg_temp.game(:'bramble', :'game') #>> '{myPlace,result}') || ', ' || (pg_temp.game(pg_temp.account('Juniper'), :'game') #>> '{myPlace,result}'),
  'ok, ok, ok, waiting, waiting, ok, published, published, first_choice, first_choice',
  'LOCK-15 LOCK-14 LOCK-4: players can answer again, and the next lineup, here from the job, uses the new answers'
);
select is(
  pg_temp.undo(:'aster', :'game', null) || ', ' || pg_temp.undo(:'aster', :'game', pg_temp.version_of(:'game')) || ', ' || pg_temp.has_none(:'game') || ', ' || pg_temp.times(:'aster', :'game'),
  'ERROR lineup_changed, ok, true, open until ' || :'eight' || ', no undo', 'LOCK-15: a lineup that the job made can be undone too, but not by a page from before it'
);
select is(
  pg_temp.close(:'aster', :'game', :'day') || ', ' || pg_temp.undo(:'aster', :'game', gen_random_uuid()::text) || ', ' || pg_temp.undo(:'aster', :'game', null) || ', '
    || pg_temp.times(:'aster', :'game'),
  'ok, ERROR lineup_changed, ok, open until ' || :'eight' || ', no undo', 'LOCK-15: it can also be undone before there is a lineup'
);
select is(
  pg_temp.close(:'aster', :'game', :'day') || ', ' || pg_temp.change(:'aster', :'game', 'Aster -, Clover -, Dahlia -, Elder -') || ', ' || pg_temp.state(:'aster', :'game') || ', '
    || pg_temp.undo(:'aster', :'game', pg_temp.version_of(:'game')) || ', ' || pg_temp.has_none(:'game') || ', ' || pg_temp.times(:'aster', :'game'),
  'ok, ok, none, none, ok, true, open until ' || :'eight' || ', no undo', 'LOCK-15 LOCK-13: and after the captain published without a lineup'
);
select is(
  pg_temp.row_of(:'next_week') || pg_temp.answers_for(:'next_week'), pg_temp.kept('next week'), 'LOCK-14 LOCK-15: the team''s other game is never touched'
);

-- A lineup that the site was working on
select pg_temp.close(:'aster', :'game', :'day') as closed, pg_temp.new_key() as key \gset
select is(
  (
    select (due ->> 'id' = :'game') || ', ' || pg_temp.undo(:'aster', :'game', null) || ', '
      || pg_temp.save_lineup(:'key', :'game', due ->> 'stamp', pg_temp.fit(due -> 'players')) || ', ' || pg_temp.has_none(:'game')
    from pg_temp.fetch(:'key', :'game') due
  ),
  'true, ok, ERROR lineup_changed, true', 'LOCK-15 LOCK-3: a lineup that the job was making when it was undone isn''t saved'
);

-- The normal time comes
update public.games set answers_close_at = now() where id::text = :'game';
select is(
  pg_temp.lock(:'game') || ', ' || pg_temp.times(:'aster', :'game') || ', ' || pg_temp.undo(:'aster', :'game', pg_temp.version_of(:'game')) || ', ' || pg_temp.state(:'aster', :'game'),
  'ok, closed, no undo, ERROR too_late, published, published', 'LOCK-15 LOCK-4: after undoing, the game still locks at its normal time, and that can''t be undone'
);

-- Someone leaves in between. That doesn't change the version.
select pg_temp.early_game(:'aster', :'falcons', :'day', :plan) as game \gset
create function pg_temp.undo_after_leaving(captain uuid, team text, game text) returns text language plpgsql as $$
declare
  version text := pg_temp.version_of(game);
  result text;
begin
  result := pg_temp.leave(pg_temp.account('Bramble'), team) || ', ' || pg_temp.undo(captain, game, version) || ', ' || pg_temp.has_none(game) || ', '
    || jsonb_array_length(pg_temp.answers_for(game)::jsonb) || ' answers';
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(
  pg_temp.undo_after_leaving(:'aster', :'falcons', :'game'), 'ok, ok, true, 8 answers', 'LOCK-15 LOCK-11: someone who left meanwhile isn''t in the way, and everyone else''s answer stays'
);

-- Who can (QUAL-3). Aster handed this team over to Bramble.

select pg_temp.full_team(:'aster') as crows \gset
select pg_temp.open_game(:'aster', :'crows', :'day') as crows_open, pg_temp.early_game(:'aster', :'crows', :'day', :plan) as crows_early \gset
select pg_temp.run(:'aster', format('hand_over_team(p_team_id => %L, p_player_id => %L)', :'crows', pg_temp.player_id(:'crows', :'bramble'))),
  pg_temp.keep('crows', pg_temp.row_of(:'crows_open') || pg_temp.row_of(:'crows_early') || pg_temp.stored(:'crows_early')) \g /dev/null
select matches(
  pg_temp.close(account, :'crows_open', :'day') || ', ' || pg_temp.undo(account, :'crows_early', pg_temp.version_of(:'crows_early')) || ', '
    || (pg_temp.row_of(:'crows_open') || pg_temp.row_of(:'crows_early') || pg_temp.stored(:'crows_early') = pg_temp.kept('crows')),
  format('^ERROR (%1$s), ERROR (%1$s), true$', case when account = :'unnamed' then 'no_profile|game_unavailable' else 'game_unavailable' end),
  format('LOCK-14 LOCK-15 QUAL-3: %s can neither generate nor undo', who)
)
from (values
  (:'aster'::uuid, 'a former captain who is still on the team'), (pg_temp.account('Clover'), 'a player'), (:'kale', 'the captain of another team'),
  (:'unnamed', 'someone without a profile')
) people (account, who);
select is(
  pg_temp.visit('select public.' || call, 'anon'), 'ERROR permission denied for function ' || split_part(call, '(', 1),
  format('QUAL-3: a visitor can''t run %s', split_part(call, '(', 1))
)
from (values (format('close_answers(%L, %L)', :'crows_open', :'day')), (format('reopen_answers(%L, null)', :'crows_early'))) calls (call);
select is(
  pg_temp.close(:'aster', game, :'day') || ', ' || pg_temp.undo(:'aster', game, null), 'ERROR game_unavailable, ERROR game_unavailable', format('LOCK-14 LOCK-15: the same for %s', what)
)
from (values (gen_random_uuid()::text, 'a game that doesn''t exist'), (null, 'no game at all')) games (game, what);
select is(
  pg_temp.close(:'bramble', :'crows_open', :'day') || ', ' || pg_temp.undo(:'bramble', :'crows_early', pg_temp.version_of(:'crows_early')),
  'ok, ok', 'LOCK-14 LOCK-15 TEAM-2: the new captain can do both, and gets nothing back'
);

-- When, and the order of the refusals. Each of these is undone.

-- Tries it for no day, for another day and for the right one, with only this many who are coming.
create function pg_temp.close_when(captain uuid, game text, day date, coming integer, change text) returns text language plpgsql as $$
declare
  result text;
begin
  delete from public.game_answers where game_id::text = game and is_coming
    and user_id not in (select id from people where place < coming);
  execute format('update public.games set %s where id = %L', change, game);
  result := concat_ws(
    ', ', pg_temp.close(captain, game, null), pg_temp.close(captain, game, day + 1), pg_temp.close(captain, game, day),
    regexp_replace(pg_temp.times(captain, game), 'until .{19}', 'until then')
  );
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select pg_temp.open_game(:'aster', :'falcons', :'day') as open \gset
select is(
  pg_temp.close_when(:'aster', :'open', :'day', coming, change), case
    when refusal is not null then format('ERROR %1$s, ERROR %1$s, ERROR %1$s, %2$s', refusal, after) else 'ERROR day_changed, ERROR day_changed, ' || after
  end,
  format('LOCK-14: generating %s', what)
)
from (values
  (5, 'notes = null', null, 'ok, closed, undo until then', 'with exactly 5 players who are coming'),
  (4, 'notes = null', null, 'ERROR too_few_players, open until then, no undo', 'with 4, and others who can''t come or didn''t answer'),
  (0, 'notes = null', null, 'ERROR too_few_players, open until then, no undo', 'with nobody'),
  -- As when someone left after a press whose answer got lost.
  (4, 'answers_close_at = now()', null, 'ok, closed, no undo', 'with 4, when answers have just closed at the normal time'),
  (8, 'answers_close_at = now() - interval ''1 hour''', null, 'ok, closed, no undo', 'with enough, an hour after the normal time'),
  (4, 'starts_at = now(), answers_close_at = now() - interval ''2 hours''', 'game_started', 'closed, no undo', 'when the game starts'),
  (4, 'cancelled_at = now()', 'game_cancelled', 'open until then, no undo', 'for a cancelled game'),
  (4, 'cancelled_at = now(), starts_at = now(), answers_close_at = now() - interval ''2 hours''', 'game_cancelled', 'closed, no undo', 'for a cancelled game that would have started')
) moments (coming, change, refusal, after, what);

-- Tries it with a wrong version and with the right one.
create function pg_temp.undo_when(captain uuid, game text, change text) returns text language plpgsql as $$
declare
  version text := pg_temp.version_of(game);
  result text;
begin
  -- It was generated a day ago.
  execute format('update public.games set answers_close_at = now() - interval ''1 day'', %s where id = %L', change, game);
  result := case when pg_temp.game(captain, game) ->> 'undoUntil' is null then 'no button' else 'the button' end || ', '
    || pg_temp.undo(captain, game, gen_random_uuid()::text) || ', ' || pg_temp.undo(captain, game, version) || ', '
    || case when pg_temp.has_none(game) then 'gone' else 'still there' end;
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(
  pg_temp.undo_when(:'aster', :'game', change), case
    when refusal is null then 'the button, ERROR lineup_changed, ok, gone' else format('no button, ERROR %1$s, ERROR %1$s, still there', refusal)
  end,
  format('LOCK-15: undoing a lineup %s', what)
)
from (values
  -- Not just one second, because the clock goes on while this runs.
  ('would_close_at = clock_timestamp() + interval ''3 seconds''', null, 'a moment before the normal time'),
  ('would_close_at = now()', 'too_late', 'exactly at the normal time'),
  ('would_close_at = now() - interval ''1 second''', 'too_late', 'one second later'),
  ('would_close_at = null', 'too_late', 'that was made at the normal time'),
  ('would_close_at = now() - interval ''2 hours'', starts_at = now()', 'game_started', 'when the game starts'),
  ('cancelled_at = now()', 'game_cancelled', 'of a cancelled game'),
  ('would_close_at = null, cancelled_at = now(), starts_at = now()', 'game_cancelled', 'of a cancelled game that would have started')
) moments (change, refusal, what);

-- The game or the team changes while answers are closed early (SCH-3, TEAM-6)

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
-- Each is undone. Gives back when it could be undone and what was there, and the same after undoing.
create function pg_temp.changes(captain uuid, team text, day date, plan text, start_time time, zone text) returns text language plpgsql as $$
declare
  game text := pg_temp.early_game(captain, team, day, plan);
  before text := pg_temp.stored(game);
  result text;
begin
  result := coalesce(pg_temp.save(captain, team, game, day, start_time), 'null') || ', ' || pg_temp.save_zone(captain, team, zone) || ', ' || pg_temp.times(captain, game)
    || ', ' || case when pg_temp.stored(game) = before then 'the same lineup' else 'another lineup' end
    || ' / ' || pg_temp.undo(captain, game, pg_temp.version_of(game)) || ', ' || pg_temp.times(captain, game)
    || ', ' || jsonb_array_length(pg_temp.answers_for(game)::jsonb) || ' answers';
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(
  pg_temp.changes(:'aster', :'falcons', day, :plan, start_time, zone),
  format('ok, ok, closed, undo until %1$s, the same lineup / ok, open until %1$s, no undo, 9 answers', pg_temp.utc(closes)),
  format('LOCK-15 %s: %s moves the time until which it can be undone, and nothing else, on %s', id, what, which)
)
from (values (:'day'::date, 'an ordinary day'), (:'spring', 'the day the clocks go forward'), (:'autumn', 'the day they go back')) days (day, which)
cross join lateral (values
  ('SCH-3', '21:30'::time, 'America/Denver', 'a later start', (day + time '08:00') at time zone 'America/Denver'),
  -- This one closes real hours before the start, in the night.
  ('SCH-3', '03:30', 'America/Denver', 'an early start', (day + time '03:30') at time zone 'America/Denver' - interval '2 hours'),
  ('TEAM-6', '19:00', 'America/New_York', 'a new time zone', (day + time '08:00') at time zone 'America/New_York')
) changes (id, start_time, zone, what, closes);

-- Once that moment has passed, nothing brings it back. In Phoenix and Honolulu the clocks never change.
create function pg_temp.passes(captain uuid, team text, game text, wait interval, zones text[]) returns text language plpgsql as $$
declare
  zone text;
  result text;
begin
  perform pg_temp.save_zone(captain, team, 'America/Phoenix');
  -- As if it was added earlier: it starts in 3 hours.
  execute format(
    'update public.games set day = %2$L::timestamp::date, start_time = %2$L::timestamp::time, starts_at = %3$L, answers_close_at = now() - interval ''1 hour'',
       would_close_at = now() + %4$L::interval where id = %1$L',
    game, date_trunc('minute', now() + interval '3 hours') at time zone 'America/Phoenix', date_trunc('minute', now() + interval '3 hours'), wait
  );
  foreach zone in array zones loop
    result := concat_ws(' / ', result, pg_temp.save_zone(captain, team, zone) || ', ' || pg_temp.times(captain, game) || ', '
      || pg_temp.undo(captain, game, pg_temp.version_of(game)) || ', ' || pg_temp.state(captain, game));
  end loop;
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
\set late '\'ok, closed, no undo, ERROR too_late, published, published\''
select is(
  -- It is 2 hours later in Panama, so the game then starts in an hour.
  pg_temp.passes(:'aster', :'falcons', :'game', '1 hour', array['America/Panama', 'Pacific/Honolulu']), :late || ' / ' || :late,
  'LOCK-15 TEAM-6: if a change makes the normal time pass, the lineup stays and can''t be undone, also after another change'
);
select is(
  pg_temp.passes(:'aster', :'falcons', :'game', '-1 minute', array['Pacific/Honolulu']), :late,
  'LOCK-15 TEAM-6: once the normal time has come, a later start doesn''t make it possible again'
);
create function pg_temp.passes_and_moves(captain uuid, team text, game text, day date) returns text language plpgsql as $$
declare
  result text;
begin
  execute format('update public.games set answers_close_at = now() - interval ''1 hour'', would_close_at = now() - interval ''1 minute'' where id = %L', game);
  result := pg_temp.save(captain, team, game, day, '21:30') || ', ' || pg_temp.times(captain, game) || ', '
    || pg_temp.undo(captain, game, pg_temp.version_of(game)) || ', ' || pg_temp.state(captain, game);
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(pg_temp.passes_and_moves(:'aster', :'falcons', :'game', :'day'), :late, 'LOCK-15 SCH-3: the same when the captain gives the game another start');

-- Another day clears the lineup and the answers, and then nothing is closed early anymore.
select pg_temp.version_of(:'game') as version \gset
select is(
  pg_temp.save(:'aster', :'falcons', :'game', :'day'::date + 1, '19:00') || ', ' || pg_temp.times(:'aster', :'game') || ' / '
    || pg_temp.save(:'aster', :'falcons', :'game', :'day'::date + 1, '19:00', true) || ', ' || pg_temp.times(:'aster', :'game') || ', ' || pg_temp.has_none(:'game')
    || ', ' || coalesce(pg_temp.answers_for(:'game'), 'no answers'),
  format('ERROR clears_answers, closed, undo until %s / ok, open until %s, no undo, true, no answers', :'eight',
    pg_temp.utc((:'day'::date + 1 + time '08:00') at time zone 'America/Denver')),
  'SCH-3 LOCK-15: moving it to another day still asks first, and then opens answers for the new day'
);
select pg_temp.keep('moved', pg_temp.row_of(:'game')) \g /dev/null
select is(
  pg_temp.undo(:'aster', :'game', :'version') || ', ' || pg_temp.close(:'aster', :'game', :'day') || ', ' || pg_temp.close(:'aster', :'game', :'day'::date + 1) || ', '
    || (pg_temp.row_of(:'game') = pg_temp.kept('moved')),
  'ok, ERROR day_changed, ERROR too_few_players, true', 'SCH-3 LOCK-14 LOCK-15: a page from before the move changes nothing'
);
-- On this day, answers never open.
update public.games set answers_close_at = now() where id::text = :'game';
select is(
  pg_temp.times(:'aster', :'game') || ', ' || pg_temp.undo(:'aster', :'game', null), 'closed, no undo, ERROR too_late', 'LOCK-15 SCH-3: nothing is left to undo on the new day'
);

-- Two games on one day (M-10, LOCK-12). In the first, others don't get their first choice after a change.

select pg_temp.early_game(:'aster', :'falcons', :'day', :plan, '20:30') as later \gset
select pg_temp.open_game(:'aster', :'falcons', :'day', '18:00') as earlier \gset
create function pg_temp.note(captain uuid, game text) returns text language sql as $$
  select pg_temp.game(captain, game) ->> 'haveNumbersChanged'
$$;
select is(
  pg_temp.note(:'aster', :'later') || ', ' || pg_temp.close(:'aster', :'earlier', :'day') || ', ' || pg_temp.change(:'aster', :'earlier', :plan) || ', '
    || pg_temp.note(:'aster', :'later') || ', ' || pg_temp.undo(:'aster', :'earlier', pg_temp.version_of(:'earlier')) || ', ' || pg_temp.note(:'aster', :'later'),
  'false, ok, ok, true, ok, false', 'LOCK-12 M-10 LOCK-14 LOCK-15: the captain is told at the later game when generating the earlier one changes its numbers, until that is undone'
);

select * from finish();
rollback;
