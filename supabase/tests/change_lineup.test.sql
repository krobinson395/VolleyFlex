-- The captain changes a lineup: who can, what the form starts with, and what can be published
-- (LOCK-6, LOCK-7, LOCK-10, LOCK-11, LOCK-13, PREF-5). See "Part 2" in docs/design/lineups.md. What
-- a change does to miss points, and the job, are in change_lineup_points.test.sql. Two things at the
-- same moment need two connections, so that is in change-lineup-same-moment.spec.ts.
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
\set plan '\'Aster setter, Bramble outside, Clover outside sub, Dahlia outside, Elder middle, Fern middle, Gorse opposite, Heather libero\''
-- Bramble and Dahlia have swapped with Elder and Fern.
\set other '\'Aster setter, Bramble middle chosen, Clover outside sub, Dahlia middle chosen, Elder outside chosen, Fern outside chosen, Gorse opposite, Heather libero\''

-- What the form starts with (LOCK-6, PREF-5). Whole answers are compared, so that anything extra fails.

create function pg_temp.expected_draft(reader text, version text, changes jsonb) returns jsonb language sql as $$
  select jsonb_build_object('version', version, 'players', jsonb_agg(
    jsonb_build_object(
      'id', m.player_id, 'name', p.name, 'isYou', p.name = reader, 'isComing', a.first is not null, 'place', null, 'isPlaceChosen', false,
      'answer', case when a.first is not null then jsonb_build_object('firstChoice', a.first, 'secondChoice', a.second, 'willingToSub', a.willing) end,
      'addedChoices', null, 'missPoints', 0, 'subAppearances', 0, 'madeWith', null
    ) || coalesce(changes -> p.name, '{}') order by p.place
  ))
  from people p join public.team_members m on m.user_id = p.id left join answers a using (name)
  where p.place < 10
$$;
select pg_temp.set_address(null), pg_temp.new_game(:'falcons') as game \gset
select is(
  pg_temp.draft(:'aster', :'game'), pg_temp.expected_draft('Aster', null, '{}'),
  'LOCK-6 PREF-5: before there is a lineup, the form starts with the answers, and everyone else isn''t coming'
);
select is(pg_temp.lock(:'game', :plan), 'ok', 'LOCK-4: the game gets its lineup');
create function pg_temp.seat("position" text, is_sub boolean default false, chosen boolean default false) returns jsonb language sql as $$
  select jsonb_build_object(
    'place', jsonb_build_object('position', "position", 'isSub', is_sub), 'isPlaceChosen', chosen, 'madeWith', '{"missPoints": 0, "subAppearances": 0}'::jsonb
  )
$$;
select is(
  pg_temp.draft(:'aster', :'game'),
  pg_temp.expected_draft('Aster', pg_temp.version_of(:'game'), jsonb_build_object(
    'Aster', pg_temp.seat('setter'), 'Bramble', pg_temp.seat('outside'), 'Clover', pg_temp.seat('outside', true), 'Dahlia', pg_temp.seat('outside'),
    'Elder', pg_temp.seat('middle'), 'Fern', pg_temp.seat('middle'), 'Gorse', pg_temp.seat('opposite'), 'Heather', pg_temp.seat('libero')
  )),
  'LOCK-6 PREF-5: after lock it starts with the lineup, and the numbers that were used for it'
);
select is(
  (select count(*)::integer from public.team_members where team_id = :'falcons' and position(user_id::text in pg_temp.draft(:'aster', :'game')::text) > 0)
    || ', ' || position('@example.com' in pg_temp.draft(:'aster', :'game')::text),
  '0, 0', 'ACC-5 PREF-5: it has no account ID and no email address of anyone'
);

-- Who can run the two functions (QUAL-3)

select pg_temp.new_team(:'aster') as crows \gset
select pg_temp.add(:'crows', id, place) from people where place between 1 and 9 order by place \g /dev/null
select pg_temp.new_game(:'crows') as crows_game \gset
select pg_temp.lock(:'crows_game', :plan) \g /dev/null
select pg_temp.keep('crows', pg_temp.entries(pg_temp.draft(:'aster', :'crows_game'), :other)),
  pg_temp.keep('crows version', to_jsonb(pg_temp.version_of(:'crows_game'))), pg_temp.keep('crows before', to_jsonb(pg_temp.stored(:'crows_game'))) \g /dev/null
select pg_temp.run(:'aster', format('hand_over_team(p_team_id => %L, p_player_id => %L)', :'crows', pg_temp.player_id(:'crows', :'bramble'))) \g /dev/null
select matches(
  coalesce(pg_temp.draft(account, :'crows_game')::text, 'null') || ', '
    || pg_temp.publish(account, :'crows_game', pg_temp.kept('crows version') #>> '{}', pg_temp.kept('crows')) || ', '
    || pg_temp.publish(account, :'crows_game', null, '"nonsense"') || ', ' || (pg_temp.stored(:'crows_game') = pg_temp.kept('crows before') #>> '{}'),
  -- Without a profile, other functions say that first.
  format('^null, ERROR (%1$s), ERROR (%1$s), true$', case when account = :'unnamed' then 'no_profile|game_unavailable' else 'game_unavailable' end),
  format('LOCK-6 PREF-5 QUAL-3: %s gets no form, and can''t publish anything', who)
)
from (values
  (:'aster'::uuid, 'a former captain who is still on the team'), (pg_temp.account('Clover'), 'a player'), (:'kale', 'the captain of another team'),
  (:'unnamed', 'someone without a profile')
) people (account, who);
select is(
  pg_temp.visit('select public.' || call, 'anon'), 'ERROR permission denied for function ' || split_part(call, '(', 1),
  format('QUAL-3: a visitor can''t run %s', split_part(call, '(', 1))
)
from (values
  (format('get_lineup_draft(%L)', :'crows_game')), (format('publish_lineup(%L, null, ''[]'')', :'crows_game'))
) calls (call);
select is(
  coalesce(pg_temp.draft(:'aster', game)::text, 'null') || ', ' || pg_temp.publish(:'aster', game, null, '[]'), 'null, ERROR game_unavailable',
  format('LOCK-6: the same for %s', what)
)
from (values (gen_random_uuid()::text, 'a game that doesn''t exist'), (null, 'no game at all')) games (game, what);
select is(
  pg_temp.publish(:'bramble', :'crows_game', pg_temp.kept('crows version') #>> '{}', pg_temp.kept('crows')) || ', ' || pg_temp.lineup(:'bramble', :'crows_game'),
  'ok, setter Aster, outside Elder, outside Fern, sub outside Clover, middle Bramble (you), middle Dahlia, opposite Gorse, libero Heather',
  'LOCK-6 TEAM-2: after handing over, the new captain can publish, and gets nothing back'
);
select is(
  pg_temp.visit(query, 'authenticated', :'bramble'), 'ERROR permission denied for table ' || place,
  format('QUAL-3: the captain still can''t write to %s without the function', place)
)
from (values ('lineups', 'update public.lineups set has_lineup = false'), ('lineup_players', 'update public.lineup_players set is_sub = true')) tables (place, query);

-- When (LOCK-1, LOCK-6), and the order of the refusals. Each of these is undone.

create function pg_temp.at_moment(captain uuid, game text, other text, change text) returns text language plpgsql as $$
declare
  draft jsonb := pg_temp.draft(captain, game);
  result text;
begin
  execute format('update public.games set %s where id = %L', change, game);
  result := case when pg_temp.draft(captain, game) is not distinct from draft then 'a form' else coalesce(pg_temp.draft(captain, game)::text, 'no form') end
    || ', ' || pg_temp.publish(captain, game, gen_random_uuid()::text, '"nonsense"') || ', ' || pg_temp.publish(captain, game, draft ->> 'version', '"nonsense"')
    || ', ' || pg_temp.publish(captain, game, draft ->> 'version', pg_temp.entries(draft, other));
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(
  pg_temp.at_moment(:'aster', :'game', :other, change), case
    when refusal is null then 'a form, ERROR lineup_changed, ERROR lineup_invalid, ok' else format('no form, ERROR %1$s, ERROR %1$s, ERROR %1$s', refusal)
  end, format('LOCK-1 LOCK-6: what the captain can do with a lineup %s', what)
)
from (values
  ('answers_close_at = now()', 'when answers close', null),
  ('answers_close_at = now() - interval ''3 days''', 'days after that', null),
  ('answers_close_at = clock_timestamp() + interval ''1 minute''', 'while answers are open', 'answers_open'),
  ('starts_at = clock_timestamp() + interval ''1 minute''', 'a minute before the start', null),
  ('starts_at = now()', 'when the game starts', 'game_started'),
  ('starts_at = now() - interval ''1 day''', 'after the game', 'game_started'),
  ('cancelled_at = now()', 'of a cancelled game', 'game_cancelled'),
  ('cancelled_at = now() - interval ''1 day'', starts_at = now()', 'of a cancelled game that would have started', 'game_cancelled'),
  ('cancelled_at = now(), answers_close_at = now() + interval ''1 hour''', 'of a game that was cancelled while answers were open', 'game_cancelled')
) moments (change, what, refusal);

-- Choices (LOCK-6, PREF-5)

-- What the captain sees about everyone in the lineup, such as 'Aster setter fill, Elder fill -'.
create function pg_temp.choices_in(captain uuid, game text) returns text language sql as $$
  select string_agg(concat_ws(
    ' ', one ->> 'name', one ->> 'firstChoice', coalesce(one ->> 'secondChoice', '-'), case when (one ->> 'willingToSub')::boolean then 'willing' end
  ), ', ' order by one ->> 'name')
  from pg_temp.items(pg_temp.game(captain, game) -> 'lineup')
$$;
select pg_temp.keep('choices', to_jsonb(pg_temp.choices_in(:'aster', :'game'))) \g /dev/null
-- Sends other choices for everyone. Gives back what is stored then.
create function pg_temp.sends_choices(captain uuid, game text, plan text, first jsonb, second jsonb) returns text language plpgsql as $$
declare
  draft jsonb := pg_temp.draft(captain, game);
  result text;
begin
  select pg_temp.publish(captain, game, draft ->> 'version', jsonb_agg(one || jsonb_build_object('firstChoice', first, 'secondChoice', second, 'willingToSub', true)))
  into result from pg_temp.items(pg_temp.entries(draft, plan));
  result := result || ', ' || pg_temp.choices_in(captain, game);
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(
  pg_temp.sends_choices(:'aster', :'game', :other, first::jsonb, second::jsonb), 'ok, ' || (pg_temp.kept('choices') #>> '{}'),
  format('LOCK-6: players who answered keep their own choices, if the captain sends %s', what)
)
from (values
  ('"middle"', '"libero"', 'others'), ('null', 'null', 'none'), ('"bench"', '"bench"', 'some that don''t exist'), ('5', '{"a": [1]}', 'something else than texts')
) sent (first, second, what);

\set ten '\'Aster setter, Bramble outside, Clover outside sub, Dahlia outside, Elder middle, Fern middle, Gorse opposite, Heather libero, Iris middle sub first=middle second=setter, Juniper opposite sub chosen\''
select is(
  pg_temp.change(:'aster', :'game', :ten) || ', ' || pg_temp.form(:'aster', :'game'),
  'ok, ' || replace(:ten, ' first=middle second=setter', '') || ' / ',
  'LOCK-6: the captain can add someone who can''t come and someone who didn''t answer'
);
select is(
  pg_temp.game(pg_temp.account(who), :'game') -> 'myPlace', place::jsonb, format('LOCK-6 LOCK-8: %s', what)
)
from (values
  ('Iris', '{"position": "middle", "isSub": true, "firstChoice": "middle", "secondChoice": "setter", "willingToSub": false, "result": "first_choice",
    "isAdded": true, "isPlaceChosen": false}', 'an added player has the choices that the captain entered'),
  ('Juniper', '{"position": "opposite", "isSub": true, "firstChoice": "fill", "secondChoice": null, "willingToSub": false, "result": "fill_alone",
    "isAdded": true, "isPlaceChosen": true}', 'without any, an added player counts as Fill, and is never willing to be a sub'),
  ('Fern', '{"position": "middle", "isSub": false, "firstChoice": "setter", "secondChoice": "outside", "willingToSub": true, "result": "neither_choice",
    "isAdded": false, "isPlaceChosen": false}', 'someone who answered wasn''t added')
) people (who, place, what);
select is(
  (
    select jsonb_object_agg(one ->> 'name', jsonb_build_object('answer', one -> 'answer', 'addedChoices', one -> 'addedChoices'))
    from pg_temp.items(pg_temp.draft(:'aster', :'game') -> 'players') where one ->> 'name' in ('Clover', 'Iris', 'Juniper')
  ),
  '{
    "Clover": {"answer": {"firstChoice": "outside", "secondChoice": "middle", "willingToSub": true}, "addedChoices": null},
    "Iris": {"answer": null, "addedChoices": {"firstChoice": "middle", "secondChoice": "setter"}},
    "Juniper": {"answer": null, "addedChoices": {"firstChoice": "fill", "secondChoice": null}}
  }',
  'LOCK-6: the next form has them too, and nobody''s answer has changed'
);
select is(
  pg_temp.names(:'bramble', :'game', 'coming') || ' / ' || pg_temp.names(:'bramble', :'game', 'notComing') || ' / ' || (
    select string_agg(coalesce(pg_temp.game(pg_temp.account(who), :'game') #>> '{myAnswer,isComing}', 'none'), ', ' order by who) from unnest(array['Iris', 'Juniper']) who
  ),
  'Aster, Bramble, Clover, Dahlia, Elder, Fern, Gorse, Heather, Iris, Juniper / nobody at all / false, none',
  'LOCK-6 PREF-1: whoever is added is coming for the whole team, and their own answer stays'
);
create function pg_temp.adds_iris(captain uuid, game text, choices jsonb) returns text language plpgsql as $$
declare
  draft jsonb := pg_temp.draft(captain, game);
  players jsonb := pg_temp.entries(draft, 'Aster setter, Bramble outside, Dahlia outside, Elder middle, Iris middle');
  before text := pg_temp.stored(game);
  result text;
begin
  result := pg_temp.publish(captain, game, draft ->> 'version', (players - 4) || ((players -> 4) - array['firstChoice', 'secondChoice'] || choices));
  if result <> 'ok' then
    return result || case when pg_temp.stored(game) = before then '' else ', but something is stored' end;
  end if;
  result := result || ', ' || coalesce(pg_temp.game(pg_temp.account('Iris'), game) -> 'myPlace' ->> 'firstChoice', 'none') || ' '
    || coalesce(pg_temp.game(pg_temp.account('Iris'), game) -> 'myPlace' ->> 'secondChoice', '-');
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(pg_temp.adds_iris(:'aster', :'game', choices::jsonb), outcome, format('LOCK-6: for an added player, these choices: %s', choices))
from (values
  ('{}', 'ok, fill -'), ('{"firstChoice": null, "secondChoice": null}', 'ok, fill -'), ('{"firstChoice": "fill"}', 'ok, fill -'),
  ('{"firstChoice": "setter", "secondChoice": "fill"}', 'ok, setter fill'), ('{"firstChoice": "libero", "secondChoice": "opposite"}', 'ok, libero opposite'),
  ('{"firstChoice": "setter"}', 'ERROR lineup_invalid'), ('{"firstChoice": "setter", "secondChoice": null}', 'ERROR lineup_invalid'),
  ('{"firstChoice": "setter", "secondChoice": "setter"}', 'ERROR lineup_invalid'), ('{"firstChoice": "fill", "secondChoice": "fill"}', 'ERROR lineup_invalid'),
  ('{"firstChoice": "fill", "secondChoice": "setter"}', 'ERROR lineup_invalid'), ('{"firstChoice": "bench", "secondChoice": "setter"}', 'ERROR lineup_invalid'),
  ('{"firstChoice": "setter", "secondChoice": "bench"}', 'ERROR lineup_invalid'), ('{"firstChoice": "Setter", "secondChoice": "fill"}', 'ERROR lineup_invalid'),
  ('{"firstChoice": "", "secondChoice": null}', 'ERROR lineup_invalid'), ('{"firstChoice": 5, "secondChoice": "fill"}', 'ERROR lineup_invalid'),
  ('{"firstChoice": ["setter"], "secondChoice": "fill"}', 'ERROR lineup_invalid'), ('{"firstChoice": "setter", "secondChoice": {}}', 'ERROR lineup_invalid')
) tries (choices, outcome);

-- Taking someone out, and adding them again. Bramble had answered, and Iris was added with choices.
\set eight '\'Aster setter, Clover outside chosen, Dahlia outside, Elder middle, Fern middle, Gorse opposite, Heather libero, Juniper opposite sub\''
select is(
  pg_temp.change(:'aster', :'game', :eight) || ', ' || pg_temp.lineup(:'bramble', :'game') || ' / ' || pg_temp.names(:'bramble', :'game', 'notComing') || ' / '
    || coalesce(pg_temp.game(:'bramble', :'game') ->> 'myPlace', 'no place') || ' / ' || (pg_temp.game(:'bramble', :'game') #>> '{myAnswer,isComing}'),
  'ok, setter Aster, outside Clover, outside Dahlia, middle Elder, middle Fern, opposite Gorse, sub opposite Juniper, libero Heather / Bramble, Iris / no place / true',
  'LOCK-6: whoever the captain takes out isn''t coming, and their own answer stays'
);
select is(
  (
    select jsonb_object_agg(one ->> 'name', one - array['id', 'name', 'isYou'])
    from pg_temp.items(pg_temp.draft(:'aster', :'game') -> 'players') where one ->> 'name' in ('Bramble', 'Iris')
  ),
  '{
    "Bramble": {"isComing": false, "place": null, "isPlaceChosen": false, "answer": {"firstChoice": "outside", "secondChoice": "middle", "willingToSub": false},
      "addedChoices": null, "missPoints": 0, "subAppearances": 0, "madeWith": null},
    "Iris": {"isComing": false, "place": null, "isPlaceChosen": false, "answer": null, "addedChoices": null, "missPoints": 0, "subAppearances": 0, "madeWith": null}
  }',
  'LOCK-6: in the next form, they are like anyone else who isn''t coming'
);
select is(
  pg_temp.change(:'aster', :'game', :eight || ', Bramble outside sub first=setter second=libero') || ', ' || (pg_temp.game(:'bramble', :'game') ->> 'myPlace')::jsonb,
  'ok, '::text || '{"position": "outside", "isSub": true, "firstChoice": "outside", "secondChoice": "middle", "willingToSub": false, "result": "first_choice",
    "isAdded": false, "isPlaceChosen": false}'::jsonb,
  'LOCK-6: someone who had answered and is added again has their own choices, and doesn''t count as added'
);

-- What others get to know (PREF-5)

select is(
  (
    select string_agg(distinct keys, ' / ' order by keys) from (
      select (select string_agg(key, ', ' order by key) from jsonb_object_keys(one) key) as keys from pg_temp.items(pg_temp.game(account, :'game') -> 'lineup')
    ) places
  ) || ', ' || (pg_temp.game(account, :'game') ? 'haveNumbersChanged'),
  parts, format('PREF-5: %s learns this about the others in a lineup that the captain changed', who)
)
from (values
  (pg_temp.account('Dahlia'), 'a player', 'isOpen, isSub, isYou, name, position, false'),
  (:'aster', 'the captain', 'firstChoice, isOpen, isSub, isYou, name, position, result, secondChoice, willingToSub, true')
) people (account, who, parts);
select is(
  (select string_agg(distinct key, ', ' order by key) from pg_temp.items(pg_temp.game(pg_temp.account('Dahlia'), :'game') -> which), jsonb_object_keys(one) key),
  'isYou, name', format('PREF-5: and nothing else about those in "%s"', which)
)
from unnest(array['coming', 'notComing']) which;
select is(
  (
    select string_agg(distinct found[1], ', ')
    from regexp_matches(concat(pg_temp.game(account, :'game'), pg_temp.look(account, format('get_games(p_team_id => %L)', :'falcons')), pg_temp.look(account, 'get_my_teams()')),
      '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'g') found
    where found[1] not in (select id::text from public.games where team_id in (:'falcons', :'crows') union select unnest(array[:'falcons', :'crows']))
  ),
  null, format('PREF-5 ACC-5: %s gets no ID of anyone, and not the version', who)
)
from (values (:'aster'::uuid, 'the captain'), (pg_temp.account('Dahlia'), 'a player')) people (account, who);
select is(
  (select one - array['id', 'day', 'startTime', 'startsAt', 'answersCloseAt', 'location', 'opponent', 'isCancelled', 'hasStarted']
   from pg_temp.items(pg_temp.look(account, format('get_games(p_team_id => %L)', :'falcons'))) where one ->> 'id' = :'game'),
  expected::jsonb, format('LOCK-10 PREF-5: the list of games has the new place of %s', who)
)
from (values
  (pg_temp.account('Clover'), 'someone who was a sub', '{"lineupState": "published", "myPlace": {"position": "outside", "isSub": false}, "isComing": true, "comingCount": 9}'),
  (pg_temp.account('Juniper'), 'an added player', '{"lineupState": "published", "myPlace": {"position": "opposite", "isSub": true}, "isComing": null, "comingCount": 9}'),
  (pg_temp.account('Iris'), 'someone who was taken out', '{"lineupState": "published", "myPlace": null, "isComing": false, "comingCount": 9}')
) people (account, who, expected);

-- Versions, and sending the same again (LOCK-10)

select pg_temp.new_game(:'falcons', '3 hours') as game \gset
select is(
  pg_temp.publish(:'aster', :'game', gen_random_uuid()::text, pg_temp.entries(pg_temp.draft(:'aster', :'game'), :plan)) || ', ' || pg_temp.has_none(:'game'),
  'ERROR lineup_changed, true', 'LOCK-10: with any version while there is no lineup, nothing is published'
);
select pg_temp.keep('first form', pg_temp.draft(:'aster', :'game')) \g /dev/null
select is(
  pg_temp.publish(:'aster', :'game', null, pg_temp.entries(pg_temp.kept('first form'), :plan)) || ', ' || pg_temp.state(:'bramble', :'game') || ', '
    || pg_temp.form(:'aster', :'game'),
  'ok, published, published, ' || :plan || ' / Iris, Juniper', 'LOCK-6: the captain can make the first lineup, also while games don''t lock by themselves'
);
select pg_temp.keep('second form', pg_temp.draft(:'aster', :'game')), pg_temp.keep('stored', to_jsonb(pg_temp.stored(:'game'))) \g /dev/null
select is(
  pg_temp.publish(:'aster', :'game', version, players) || ', ' || (pg_temp.stored(:'game') = pg_temp.kept('stored') #>> '{}'), 'ok, true',
  format('LOCK-10: publishing exactly the same again does nothing, %s', what)
)
from (
  select null as version, 'with the version from before' as what, pg_temp.entries(pg_temp.kept('first form'), :plan) as players
  union all select gen_random_uuid()::text, 'with a made-up version', pg_temp.entries(pg_temp.kept('first form'), :plan)
  union all select pg_temp.kept('second form') ->> 'version', 'with the current version', pg_temp.entries(pg_temp.kept('second form'), :plan)
  union all select null, 'in another order', (select jsonb_agg(one order by number desc) from pg_temp.items(pg_temp.entries(pg_temp.kept('first form'), :plan)))
) tries;
-- Anything that differs needs the current version.
select is(
  pg_temp.publish(:'aster', :'game', version, pg_temp.entries(pg_temp.kept('second form'), :other)) || ', ' || (pg_temp.stored(:'game') = pg_temp.kept('stored') #>> '{}'),
  'ERROR lineup_changed, true', format('LOCK-10: something else isn''t published %s', what)
)
from (values (null, 'without the version'), (gen_random_uuid()::text, 'with a made-up version')) tries (version, what);
create function pg_temp.differs(captain uuid, game text, players jsonb) returns text language plpgsql as $$
declare
  before text := pg_temp.version_of(game);
  result text := pg_temp.publish(captain, game, gen_random_uuid()::text, players);
begin
  result := result || ', ' || pg_temp.publish(captain, game, before, players) || ', ' || case pg_temp.version_of(game) when before then 'the same' else 'a new' end || ' version';
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
select is(
  pg_temp.differs(:'aster', :'game', jsonb_set(pg_temp.entries(pg_temp.kept('second form'), :plan), path::text[], value::jsonb)),
  'ERROR lineup_changed, ok, a new version', format('LOCK-10: it isn''t the same if only this differs: %s', what)
)
from (values
  ('{0,isPlaceChosen}', 'true', 'who chose a place'), ('{0,missPoints}', '4', 'the miss points it was made with'), ('{7,subAppearances}', '1', 'the sub counts it was made with')
) changes (path, value, what);
select is(
  pg_temp.publish(:'aster', :'game', pg_temp.kept('second form') ->> 'version', pg_temp.entries(pg_temp.kept('second form'), :other)) || ', '
    || (pg_temp.version_of(:'game') <> pg_temp.kept('second form') ->> 'version') || ', '
    || pg_temp.publish(:'aster', :'game', pg_temp.kept('second form') ->> 'version', pg_temp.entries(pg_temp.kept('second form'), :plan)) || ', '
    || pg_temp.publish(:'aster', :'game', pg_temp.kept('second form') ->> 'version', '"nonsense"') || ', ' || pg_temp.form(:'aster', :'game'),
  'ok, true, ERROR lineup_changed, ERROR lineup_changed, ' || :other || ' / Iris, Juniper',
  'LOCK-10: each change has a new version. A form from before can''t undo it, and lineup_changed comes before lineup_invalid'
);

-- Every number of players (LOCK-7, M-1, M-2)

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
create function pg_temp.captain_of(game text) returns uuid language sql as $$
  select captain_id from public.teams where id = (select team_id from public.games where id::text = game)
$$;
-- A lineup for the first ones on the team, or for fewer than 5 the same without places.
create function pg_temp.lineup_for(draft jsonb, size integer) returns jsonb language sql as $$
  select pg_temp.dress(case when size < 5 then coalesce(jsonb_agg(jsonb_build_object('playerId', one -> 'id', 'position', null, 'isSub', false)), '[]')
    else pg_temp.fit(jsonb_agg(jsonb_build_object('id', one -> 'id'))) end, draft)
  from pg_temp.items(draft -> 'players') where number <= size
$$;
-- Tries to publish something and undoes it.
create function pg_temp.try_out(captain uuid, game text, version text, players jsonb) returns text language plpgsql as $$
declare
  result text;
begin
  result := pg_temp.publish(captain, game, version, players);
  if result = 'ok' and pg_temp.has_none(game) then
    result := 'ok, but nothing is stored';
  end if;
  raise exception 'undo';
exception when others then
  return result;
end $$;
-- Tries every mistake in a lineup for this many players. Gives back the ones with another outcome.
create function pg_temp.mistakes(size integer, stranger uuid) returns text language plpgsql as $$
declare
  game text := pg_temp.crowd(size, 1);
  captain uuid := pg_temp.captain_of(game);
  draft jsonb := pg_temp.draft(captain, game);
  good jsonb := pg_temp.lineup_for(draft, size);
  spare jsonb := draft #> array['players', size::text, 'id'];
  invalid text := 'ERROR lineup_invalid';
  changed text := 'ERROR lineup_changed';
  -- The design doesn't say which of the two it is for something that isn't an ID.
  either text := 'ERROR lineup_(invalid|changed)';
  result text;
begin
  if jsonb_array_length(good) is distinct from size then
    return coalesce(draft ->> 'error', 'no form');
  end if;
  with one as (
    select number::integer - 1 as i, item, item ->> 'position' as "position", (item ->> 'isSub')::boolean as is_sub
    from jsonb_array_elements(good) with ordinality list (item, number)
  ), tries (what, players, outcome) as (
    values ('no list', '{}'::jsonb, invalid), ('nothing', null, invalid), ('null', 'null', invalid), ('a text', '"setter"', invalid), ('a number', '5', invalid),
      ('a list of texts', '["setter"]', either), ('a list of nulls', '[null, null, null, null, null]', either), ('a list of lists', '[[], [], [], [], []]', either),
      ('a list of nothing', '[{}, {}, {}, {}, {}]', either)
    -- Without the Libero of 7 or the Opposite of 6, it would be right for fewer players.
    union all select format('without the starter at %s', "position"), good - i, invalid from one
    where not is_sub and (size, "position") not in ((6, 'opposite'), (7, 'libero'))
    union all select format('one more starter at %s', "position"), good || (good -> 0 || jsonb_build_object('playerId', spare, 'position', "position", 'isSub', false)), invalid
    from places where (size, "position") not in ((5, 'opposite'), (6, 'libero'))
    union all select format('one more sub at %s, for 7 players or fewer', "position"),
      good || (good -> 0 || jsonb_build_object('playerId', spare, 'position', "position", 'isSub', true)), invalid from places where size < 7
    union all select format('number %s twice', i), good || item, invalid from one
    union all select format('number %s instead of the one after', i), jsonb_set(good, array[((i + 1) % size)::text, 'playerId'], item -> 'playerId'), invalid from one
    union all select 'a stranger', jsonb_set(good, '{0,playerId}', to_jsonb(gen_random_uuid())), changed
    union all select 'someone from another team', jsonb_set(good, '{0,playerId}', to_jsonb(stranger)), changed
    union all select 'an account ID', jsonb_set(good, '{0,playerId}', to_jsonb(captain)), changed
    union all select format('%s as the player', wrong), jsonb_set(good, '{0,playerId}', wrong), either
    from (values ('null'::jsonb), ('5'), ('""'), ('"Player 01"'), ('{}'), ('[]')) ids (wrong)
    union all select 'no player', good #- '{0,playerId}', either
    union all select format('one too few at %s and one too many at %s', one."position", places."position"),
      jsonb_set(good, array[i::text, 'position'], to_jsonb(places."position")), invalid
    from one join places on places."position" <> one."position" where not is_sub
    union all select format('a starter at %s who is a sub', "position"), jsonb_set(good, array[i::text, 'isSub'], 'true'), invalid from one where not is_sub
    union all select format('a sub at %s who is a starter', "position"), jsonb_set(good, array[i::text, 'isSub'], 'false'), invalid from one where is_sub
    union all select format('the position %s', wrong), jsonb_set(good, '{0,position}', wrong), invalid
    from (values ('"fill"'::jsonb), ('"bench"'), ('"Setter"'), ('""'), ('null'), ('5'), ('["setter"]'), ('{}')) positions (wrong)
    union all select 'without ' || key, good #- array['0', key], invalid
    from unnest(array['position', 'isSub', 'isPlaceChosen', 'missPoints', 'subAppearances']) key
    union all select format('%s for %s', wrong, key), jsonb_set(good, array['0', key], wrong), invalid
    from unnest(array['isSub', 'isPlaceChosen']) key cross join (values ('null'::jsonb), ('"false"'), ('0'), ('[]')) kinds (wrong)
    union all select format('%s for %s', left(wrong::text, 20), key), jsonb_set(good, array[(size - 1)::text, key], wrong), invalid
    from unnest(array['missPoints', 'subAppearances']) key
    cross join (values ('null'::jsonb), ('"0"'), ('true'), ('[]'), ('-1'), ('0.5'), ('1000001'), ('99999999999999999999'), ('1e1000'), ('-1e1000')) kinds (wrong)
  )
  select string_agg(what || ': ' || answer, '; ') into result
  from tries cross join lateral pg_temp.try_out(captain, game, null, players) answer
  where answer !~ ('^' || outcome || '$');
  return concat_ws(', ', result, case when pg_temp.has_none(game) then 'nothing is stored' else 'something is stored' end, pg_temp.publish(captain, game, null, good));
end $$;
select is(
  pg_temp.mistakes(size, pg_temp.player_id(:'herons', :'kale')), 'nothing is stored, ok',
  format('LOCK-7 M-1: for %s players, no mistake can be published, and then the right lineup can', size)
)
from generate_series(5, 14) size;

-- Every way to spread the subs. Gives back the ones with the wrong outcome.
create function pg_temp.spreads(size integer) returns text language plpgsql as $$
declare
  game text := pg_temp.crowd(size);
  captain uuid := pg_temp.captain_of(game);
  good jsonb := pg_temp.lineup_for(pg_temp.draft(captain, game), size);
  starters jsonb;
  subs jsonb;
  result text;
begin
  select jsonb_agg(one) filter (where not (one ->> 'isSub')::boolean), jsonb_agg(one) filter (where (one ->> 'isSub')::boolean)
  into starters, subs from jsonb_array_elements(good) one;
  with spreads as (
    select s, o, m, p, size - 7 - s - o - m - p as l
    from generate_series(0, size - 7) s, generate_series(0, size - 7) o, generate_series(0, size - 7) m, generate_series(0, size - 7) p
    where s + o + m + p <= size - 7
  )
  select concat(count(*) filter (where answer = 'ok'), ' can be published', string_agg(
    format('; %s subs at Setter, %s Outside, %s Middle, %s Opposite, %s Libero: %s', s, o, m, p, l, answer), ''
  ) filter (where answer <> case when s = 0 and o <= 3 and m <= 3 and p <= 1 and l <= 1 then 'ok' else 'ERROR lineup_invalid' end))
  into result
  from spreads
  cross join lateral (
    select starters || jsonb_agg(subs -> (n - 1) || jsonb_build_object('position', case
      when n <= s then 'setter' when n <= s + o then 'outside' when n <= s + o + m then 'middle' when n <= s + o + m + p then 'opposite' else 'libero'
    end)) as players
    from generate_series(1, size - 7) n
  ) made
  cross join lateral pg_temp.try_out(captain, game, null, players) answer;
  return result;
end $$;
select is(
  pg_temp.spreads(size), format('%s can be published', ways),
  format('LOCK-7 M-2: with %s players, subs can be spread in %s ways, with at most 3 at Outside and Middle, 1 at Opposite and Libero, and none at Setter', size, ways)
)
from (values (8, 4), (9, 8), (10, 12), (11, 14), (12, 12), (13, 8), (14, 4)) sizes (size, ways);

select is(
  (select pg_temp.publish(pg_temp.captain_of(game), game, null, jsonb_set(jsonb_set(
    pg_temp.lineup_for(pg_temp.draft(pg_temp.captain_of(game), game), 5), '{0,missPoints}', '1000000'), '{4,subAppearances}', '1000000'))
   from pg_temp.crowd(5) game),
  'ok', 'LOCK-12: the largest numbers that are allowed'
);

-- No lineup, and back (LOCK-13)

create function pg_temp.too_few(size integer) returns text language plpgsql as $$
declare
  game text := pg_temp.crowd(7);
  captain uuid := pg_temp.captain_of(game);
  draft jsonb := pg_temp.draft(captain, game);
  seven jsonb := pg_temp.lineup_for(draft, 7);
  few jsonb := pg_temp.lineup_for(draft, size);
  result text;
begin
  result := pg_temp.publish(captain, game, null, seven);
  draft := pg_temp.draft(captain, game);
  -- None of these is "no lineup".
  select result || coalesce(string_agg('; ' || what || ': ' || answer, ''), '') into result
  from (values
    ('a place', jsonb_set(few, '{0,position}', '"setter"'), 'ERROR lineup_invalid'), ('a sub', jsonb_set(few, '{0,isSub}', 'true'), 'ERROR lineup_invalid'),
    ('someone twice', few - (size - 1) || (few -> 0) || (few -> 0), 'ERROR lineup_invalid'),
    ('a stranger', jsonb_set(few, '{0,playerId}', to_jsonb(gen_random_uuid())), 'ERROR lineup_changed')
  ) tries (what, players, outcome)
  cross join lateral pg_temp.try_out(captain, game, draft ->> 'version', players) answer
  where size between 1 and 3 and answer <> outcome;
  result := concat_ws(', ', result, pg_temp.publish(captain, game, draft ->> 'version', few), pg_temp.state(captain, game), pg_temp.lineup(captain, game),
    coalesce(pg_temp.game(captain, game) ->> 'myPlace', 'no place'),
    (select count(*) || ' coming' from pg_temp.items(pg_temp.game(captain, game) -> 'coming')));
  draft := pg_temp.draft(captain, game);
  return concat_ws(', ', result, (select count(*) filter (where (one ->> 'isComing')::boolean) || ' in the form' from pg_temp.items(draft -> 'players')),
    (select count(*) filter (where one -> 'place' <> 'null') || ' places' from pg_temp.items(draft -> 'players')),
    pg_temp.publish(captain, game, null, few), pg_temp.publish(captain, game, draft ->> 'version', pg_temp.lineup_for(draft, 7)), pg_temp.state(captain, game));
end $$;
select is(
  pg_temp.too_few(size), format('ok, ok, none, none, none, no place, %1$s coming, %1$s in the form, 0 places, ok, ok, published, published', size),
  format('LOCK-13 LOCK-7: the captain can publish "no lineup" for %s players, twice without an effect, and then a lineup again', size)
)
from generate_series(0, 4) size;
select is(
  (select pg_temp.publish(pg_temp.captain_of(game), game, null, pg_temp.lineup_for(pg_temp.draft(pg_temp.captain_of(game), game), 4)) || ', '
    || pg_temp.state(pg_temp.captain_of(game), game) || ', ' || (select count(*) from pg_temp.items(pg_temp.game(pg_temp.captain_of(game), game) -> 'notComing'))
   from pg_temp.crowd(14) game),
  'ok, none, none, 10', 'LOCK-13: also right away, when 14 had said that they are coming'
);

-- One game with each number of players in turn. Every place belongs to someone each time.
create function pg_temp.walk(sizes integer[]) returns text language plpgsql as $$
declare
  game text := pg_temp.crowd(14);
  captain uuid := pg_temp.captain_of(game);
  draft jsonb;
  size integer;
  result text := '';
begin
  foreach size in array sizes loop
    draft := pg_temp.draft(captain, game);
    result := result || pg_temp.publish(captain, game, draft ->> 'version', pg_temp.lineup_for(draft, size)) || ' ' || (
      select count(*) from pg_temp.items(pg_temp.game(captain, game) -> 'lineup') where one ->> 'name' is not null
    ) || ', ';
  end loop;
  return result;
end $$;
select is(
  pg_temp.walk(array[14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 0, 5, 14, 2, 8]),
  'ok 14, ok 13, ok 12, ok 11, ok 10, ok 9, ok 8, ok 7, ok 6, ok 5, ok 0, ok 0, ok 5, ok 14, ok 0, ok 8, ',
  'LOCK-6 LOCK-13: a game can go from each number of players to another one'
);

-- More than can be on a team

-- Sends lists that are too long, each with the current version, or what someone else would send. Gives
-- back every answer that isn't the right one, and whether anything has changed.
create function pg_temp.too_many(captain uuid, game text) returns text language plpgsql as $$
declare
  draft jsonb := pg_temp.draft(captain, game);
  before text := pg_temp.version_of(game) || pg_temp.form(captain, game);
  -- All that are on the team, as if they are coming, and then entries to make it longer.
  team jsonb := (select jsonb_agg(
    jsonb_build_object(
      'playerId', one ->> 'id', 'position', 'outside', 'isSub', number > 7, 'isPlaceChosen', false, 'firstChoice', null, 'secondChoice', null,
      'missPoints', 0, 'subAppearances', 0
    ) order by number
  ) from pg_temp.items(draft -> 'players'));
  wrong text := '';
  what text; filler text; size integer; who text; answer text; list jsonb;
begin
  foreach size in array array[15, 16, 40] loop
    for what, filler in values ('unknown players', null), ('the captain again', (team -> 0)::text), ('nothing', 'null'), ('a word', '"x"'), ('objects', '{}') loop
      list := (select jsonb_agg(
        coalesce(team -> (number - 1), filler::jsonb, (team -> 0) || jsonb_build_object('playerId', gen_random_uuid())) order by number
      ) from generate_series(1, size) number);
      foreach who in array array['Aster', 'Bramble', 'Kale'] loop
        answer := pg_temp.publish(pg_temp.account(who), game, draft ->> 'version', list);
        if answer is distinct from (case who when 'Aster' then 'ERROR lineup_invalid' else 'ERROR game_unavailable' end) then
          wrong := wrong || format('%s with %s (%s): %s. ', size, what, who, answer);
        end if;
      end loop;
    end loop;
  end loop;
  return wrong || case when before = pg_temp.version_of(game) || pg_temp.form(captain, game) then 'nothing changed' else 'something changed' end;
end $$;
select pg_temp.new_game(:'falcons') as crowded \gset
select is(pg_temp.too_many(:'aster', :'crowded'), 'nothing changed', 'LOCK-7 QUAL-3: more than 14 entries are never a lineup, before there is one');
select is(pg_temp.change(:'aster', :'crowded', :plan), 'ok', 'LOCK-6: the right ones still are');
select is(pg_temp.too_many(:'aster', :'crowded'), 'nothing changed', 'LOCK-7 QUAL-3: more than 14 entries are never a lineup, and the one that is there stays');

-- Each number has 131,072 digits when it is written out. Reading 5,000 of those can use up the
-- database's memory, so this only tries if a list that is just too long isn't read either. The list is
-- made before, because that takes time too.
create temp table huge_list as
  select jsonb_agg(jsonb_build_object('playerId', 1e131071::numeric)) as list from generate_series(1, 5000);
grant select on huge_list to public;
create function pg_temp.huge(account uuid, captain uuid, game text) returns text language plpgsql as $$
declare
  call constant text := 'publish_lineup(p_game_id => %L, p_version => %L, p_players => (%s))';
  version text := pg_temp.version_of(game);
  start timestamptz;
  answer text;
begin
  answer := pg_temp.run(captain, format(
    call, game, version, $list$select jsonb_agg(jsonb_build_object('playerId', gen_random_uuid())) from generate_series(1, 15)$list$
  ));
  if answer is distinct from 'ERROR lineup_invalid' then
    return 'not tried, because 15 entries give ' || coalesce(answer, 'null');
  end if;
  start := clock_timestamp();
  answer := pg_temp.run(account, format(call, game, version, 'select list from pg_temp.huge_list'));
  return answer || case when clock_timestamp() - start < interval '1 second' then ', within a second' else ', too slow: ' || (clock_timestamp() - start) end;
end $$;
select is(
  pg_temp.huge(pg_temp.account(who), :'aster', :'crowded'), 'ERROR ' || refusal || ', within a second',
  format('QUAL-3: a list of 5,000 with huge numbers is refused without reading it, for %s', who)
)
from (values ('Aster', 'lineup_invalid'), ('Bramble', 'game_unavailable'), ('Kale', 'game_unavailable')) cases (who, refusal);

-- Leaving, and coming back, while the form is open (LOCK-11)

-- So that none of the games above is due before these.
update public.games set cancelled_at = now() where cancelled_at is null and starts_at > now();

-- Something happens while a form with the current lineup is open. What comes after it: publishing a
-- change with this person, the same without them, and the form after that.
create function pg_temp.meanwhile(captain uuid, team text, who text, way text, without text) returns text language plpgsql as $$
declare
  game text;
  draft jsonb;
  result text;
  before text;
begin
  game := pg_temp.new_game(team, '4 hours');
  result := pg_temp.lock(game, 'Aster setter, Bramble outside, Clover outside sub, Dahlia outside, Elder middle, Fern middle, Gorse opposite, Heather libero');
  draft := pg_temp.draft(captain, game);
  before := pg_temp.version_of(game);
  case way
    when 'leaves' then result := result || ', ' || pg_temp.leave(pg_temp.account(who), team);
    when 'is removed' then
      result := result || ', ' || pg_temp.run(captain, format('remove_player(p_team_id => %L, p_player_id => %L)', team, pg_temp.player_id(team, pg_temp.account(who))));
    when 'deletes their account' then result := result || ', ' || pg_temp.run(pg_temp.account(who), 'delete_my_account()');
    when 'leaves and comes back' then
      result := result || ', ' || pg_temp.leave(pg_temp.account(who), team);
      perform pg_temp.add(team, pg_temp.account(who), 30);
  end case;
  result := result || ', ' || (pg_temp.version_of(game) = before);
  result := result || ', ' || pg_temp.publish(captain, game, draft ->> 'version', pg_temp.entries(
    draft, 'Aster setter, Bramble middle chosen, Clover outside sub, Dahlia middle chosen, Elder outside chosen, Fern outside chosen, Gorse opposite, Heather libero'
  ));
  if without is not null then
    result := result || ', ' || pg_temp.publish(captain, game, draft ->> 'version', pg_temp.entries(draft, without));
  end if;
  result := result || ', ' || pg_temp.form(captain, game);
  raise exception 'undo';
exception when others then
  return case sqlerrm when 'undo' then result else 'ERROR ' || sqlerrm end;
end $$;
\set seven '\'Aster setter, Bramble outside, Clover outside chosen, Elder middle, Fern middle, Gorse opposite, Heather libero\''
select is(
  pg_temp.meanwhile(:'aster', :'falcons', 'Dahlia', way, :seven), 'ok, ok, true, ERROR lineup_changed, ok, ' || :seven || ' / ' || others,
  format('LOCK-11: if a player in the form %s, it can''t be published with them, and it can without them', way)
)
from (values
  ('leaves', 'Iris, Juniper'), ('is removed', 'Iris, Juniper'), ('deletes their account', 'Iris, Juniper'), ('leaves and comes back', 'Iris, Juniper, Dahlia')
) ways (way, others);
select is(
  pg_temp.meanwhile(:'aster', :'falcons', 'Juniper', way, null), 'ok, ok, true, ok, ' || :other || ' / ' || others,
  format('LOCK-11: if someone who isn''t in the form %s, it isn''t in the way', way)
)
from (values ('leaves', 'Iris'), ('deletes their account', 'Iris'), ('leaves and comes back', 'Iris, Juniper')) ways (way, others);

select pg_temp.new_game(:'falcons', '4 hours') as game \gset
select pg_temp.lock(:'game', :plan) \g /dev/null
select pg_temp.leave(:'bramble', :'falcons'), pg_temp.leave(pg_temp.account('Clover'), :'falcons') \g /dev/null
select is(
  pg_temp.form(:'aster', :'game') || ', ' || pg_temp.lineup(:'aster', :'game'),
  'Aster setter, Dahlia outside, Elder middle, Fern middle, Gorse opposite, Heather libero / Iris, Juniper, '
    'setter Aster (you), outside Dahlia, outside Open, sub outside Open, middle Elder, middle Fern, opposite Gorse, libero Heather',
  'LOCK-11: whoever has left isn''t in the form, and their places stay open until something is published'
);
select pg_temp.add(:'falcons', :'bramble', 40) \g /dev/null
select is(
  pg_temp.change(:'aster', :'game', 'Aster setter, Dahlia outside, Elder middle, Fern middle, Gorse opposite, Heather libero, Bramble outside chosen first=setter second=outside')
    || ', ' || pg_temp.lineup(:'aster', :'game') || ' / ' || (pg_temp.game(:'bramble', :'game') ->> 'myPlace')::jsonb,
  'ok, setter Aster (you), outside Dahlia, outside Bramble, middle Elder, middle Fern, opposite Gorse, libero Heather / '::text
    || '{"position": "outside", "isSub": false, "firstChoice": "setter", "secondChoice": "outside", "willingToSub": false, "result": "second_choice",
      "isAdded": true, "isPlaceChosen": true}'::jsonb,
  'LOCK-11 LOCK-6: the captain can fill the open place with someone who came back. Their old answer is gone, so they count as added'
);
select is(
  pg_temp.leave(:'bramble', :'falcons') || ', ' || pg_temp.lineup(:'aster', :'game'),
  'ok, setter Aster (you), outside Dahlia, outside Open, middle Elder, middle Fern, opposite Gorse, libero Heather',
  'LOCK-11: a place in a lineup that the captain published becomes open too'
);
select pg_temp.add(:'falcons', :'bramble', 50), pg_temp.add(:'falcons', pg_temp.account('Clover'), 51) \g /dev/null

-- Moving the game (SCH-3, TEAM-6)

create function pg_temp.save(captain uuid, team text, game text, new_day date, new_time time, clears boolean) returns text language sql as $$
  select pg_temp.run(captain, format(
    'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => %L, p_location => ''Main gym'', p_opponent => null, p_notes => null, p_clears_answers => %L)',
    team, game, new_day, new_time, clears
  ))
$$;
\set six '\'Aster setter, Dahlia outside, Elder outside, Fern middle, Gorse middle, Heather opposite\''
select pg_temp.new_game(:'falcons', '4 hours') as game \gset
update public.games set day = current_date + 30, start_time = '19:00', starts_at = (current_date + 30 + time '19:00') at time zone 'America/Denver' where id = :'game';
select pg_temp.lock(:'game', :six) \g /dev/null
select pg_temp.change(:'aster', :'game', 'Aster outside chosen, Dahlia setter chosen, Elder outside, Fern middle, Gorse middle, Heather opposite') \g /dev/null
select pg_temp.keep('form', pg_temp.draft(:'aster', :'game')) \g /dev/null
select is(
  pg_temp.save(:'aster', :'falcons', :'game', current_date + 30, '20:00', false) || ', '
    || pg_temp.run(:'aster', format('save_team(p_team_id => %L, p_name => ''Falcons'', p_time_zone => ''Asia/Tokyo'')', :'falcons')) || ', '
    || (pg_temp.draft(:'aster', :'game') = pg_temp.kept('form')) || ', '
    || pg_temp.publish(:'aster', :'game', pg_temp.kept('form') ->> 'version', pg_temp.entries(pg_temp.kept('form'), :six)),
  'ok, ok, true, ok', 'SCH-3 TEAM-6 LOCK-6: another time that day or another time zone changes nothing about the form, and publishing still works'
);
select pg_temp.keep('form', pg_temp.draft(:'aster', :'game')) \g /dev/null
select is(
  pg_temp.save(:'aster', :'falcons', :'game', current_date + 31, '20:00', true) || ', ' || coalesce(pg_temp.draft(:'aster', :'game')::text, 'no form') || ', '
    || pg_temp.publish(:'aster', :'game', pg_temp.kept('form') ->> 'version', pg_temp.entries(pg_temp.kept('form'), :six)) || ', ' || pg_temp.has_none(:'game'),
  'ok, no form, ERROR answers_open, true', 'SCH-3 LOCK-6: on another day answers are open again, so nothing can be published, not even what was there'
);
update public.games set answers_close_at = now() where id = :'game';
select is(
  pg_temp.publish(:'aster', :'game', pg_temp.kept('form') ->> 'version', pg_temp.entries(pg_temp.kept('form'), :six)) || ', ' || pg_temp.form(:'aster', :'game')
    || ', ' || (pg_temp.draft(:'aster', :'game') ->> 'version' is null) || ', ' || pg_temp.change(:'aster', :'game', 'Aster -') || ', ' || pg_temp.state(:'aster', :'game'),
  'ERROR lineup_changed,  / Aster, Dahlia, Elder, Fern, Gorse, Heather, Iris, Juniper, Bramble, Clover, true, ok, none, none',
  'SCH-3 LOCK-10: once they close there too, the old form can''t be published, and a new one starts without anyone'
);

-- Deleting the team or the account (TEAM-9, ACC-4)

select is(
  pg_temp.change(:'aster', :'game', 'Aster setter, Dahlia outside, Elder outside, Fern middle, Gorse middle') || ', ' || pg_temp.start_in(:'game', '-1 second') || ', '
    || pg_temp.run(pg_temp.account('Gorse'), 'delete_my_account()') || ', ' || pg_temp.lineup(pg_temp.account('Fern'), :'game'),
  'ok, waited, ok, setter Aster, outside Dahlia, outside Elder, middle Fern (you), middle nobody', 'ACC-4: a player whom the captain added is a former player too'
);
select is(
  pg_temp.run(:'aster', format('delete_team(p_team_id => %L)', :'falcons')) || ', ' || pg_temp.has_none(:'game') || ', '
    || coalesce(pg_temp.draft(:'aster', :'game')::text, 'no form') || ', ' || pg_temp.publish(:'aster', :'game', null, '[]'),
  'ok, true, no form, ERROR game_unavailable', 'TEAM-9: after deleting the team there is nothing left to change'
);

select * from finish();
rollback;
