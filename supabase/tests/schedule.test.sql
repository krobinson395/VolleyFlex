-- The schedule, in docs/design/schedule.md: who can see, add, change and cancel games
-- (SCH-1, SCH-2, SCH-4, TEAM-7, TEAM-9, ACC-4, QUAL-3). When answers close is in
-- schedule_times.test.sql, and players' answers are in answers.test.sql. Two people at the
-- same moment need two connections, so that is in schedule-same-moment.spec.ts.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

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

-- As the database's owner, so that a missing table or column is a failed test and doesn't
-- stop the others.
create function pg_temp.as_owner(query text) returns text language sql as $$
  select pg_temp.visit(query, current_user::text)
$$;

-- The new functions. Named arguments, because that is how the API passes them.
create function pg_temp.saving(
  team text, game text, day text, start_time text, location text, opponent text, notes text
) returns text language sql as $$
  select format(
    'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => %L, '
      'p_location => %L, p_opponent => %L, p_notes => %L)',
    team, game, day, start_time, location, opponent, notes
  )
$$;
create function pg_temp.save(
  account uuid, team text, game text, day date default current_date + 30, start_time time default '19:00',
  location text default 'Main gym', opponent text default null, notes text default null
) returns text language sql as $$
  select pg_temp.run(
    account, pg_temp.saving(team, game, day::text, start_time::text, location, opponent, notes)
  )
$$;
create function pg_temp.cancel(account uuid, game text) returns text language sql as $$
  select pg_temp.run(account, format('cancel_game(p_game_id => %L)', game))
$$;

-- An error becomes {"error": "ERROR ..."}. Keys without a value stay.
create function pg_temp.look(account uuid, call text) returns jsonb language sql as $$
  select case when result like 'ERROR%' then jsonb_build_object('error', result) else result::jsonb end
  from pg_temp.run(account, call) result
$$;
create function pg_temp.game(account uuid, game text) returns jsonb language sql as $$
  select pg_temp.look(account, format('get_game(p_game_id => %L)', game))
$$;
create function pg_temp.games(account uuid, team text) returns jsonb language sql as $$
  select pg_temp.look(account, format('get_games(p_team_id => %L)', team))
$$;

create function pg_temp.keys(item jsonb) returns text language sql as $$
  select string_agg(key, ', ' order by key collate "C") from jsonb_object_keys(item) key
$$;
-- Such as 'Main gym, Side gym', in the order of the list.
create function pg_temp.locations(games jsonb) returns text language sql as $$
  select string_agg(game ->> 'location', ', ' order by place)
  from jsonb_array_elements(case jsonb_typeof(games) when 'array' then games else '[]' end)
    with ordinality list (game, place)
$$;

-- Everything that is stored about the games of this test's teams, or of all but one. Only
-- teams made in this transaction count, because this also runs on the hosted database, where
-- someone can add a team or a game meanwhile. If there is no such table, it is never the
-- same as before.
create function pg_temp.stored(but_not text default null) returns text language sql as $$
  select case when result like 'ERROR%' then result || random() else result end
  from pg_temp.as_owner(format(
    'select coalesce(jsonb_agg(to_jsonb(g) order by g.id), ''[]'') from public.games g
     where g.team_id::text is distinct from %L
       and exists (select from public.teams t where t.id = g.team_id and t.created_at = now())', but_not
  )) result
$$;

-- As if a game was added earlier: gives it another start, counted from now.
create function pg_temp.start_in(game text, start interval) returns text language sql as $$
  select pg_temp.as_owner(format(
    'update public.games g set starts_at = now() + %1$L::interval,
       answers_close_at = now() + %1$L::interval - interval ''2 hours'',
       day = ((now() + %1$L::interval) at time zone t.time_zone)::date,
       start_time = ((now() + %1$L::interval) at time zone t.time_zone)::time
     from public.teams t where t.id = g.team_id and g.id = %2$L returning ''ok''', start, game
  ))
$$;

select no_plan();

select
  pg_temp.new_account('Aster') as aster, pg_temp.new_account('Bramble') as bramble,
  pg_temp.new_account('Clover') as clover, pg_temp.new_account('Dahlia') as dahlia,
  pg_temp.new_account() as unnamed, gen_random_uuid() as nowhere,
  gen_random_uuid() as first, gen_random_uuid() as plain, gen_random_uuid() as called_off,
  gen_random_uuid() as begun, gen_random_uuid() as begun_and_off, gen_random_uuid() as elsewhere
\gset
select pg_temp.new_team(:'aster', 'Falcons') as falcons, pg_temp.new_team(:'dahlia', 'Herons') as herons \gset
insert into public.team_members (team_id, user_id) values
  (:'falcons', :'bramble'), (:'falcons', :'clover'), (:'herons', :'bramble');

-- Adding a game, and who sees it

select is(pg_temp.games(:'aster', :'falcons'), '[]', 'SCH-2: a team without games has an empty list');
select is(
  pg_temp.save(
    :'aster', :'falcons', :'first', current_date + 30, '19:05', '  Main gym  ', '  Night Owls ',
    E'  Bring both shirts.\n\nThe side door is open.  '
  ),
  'ok', 'SCH-1: the captain can add a game, and gets nothing back'
);
select is(
  pg_temp.keys(pg_temp.game(account, :'first')),
  'answersCloseAt, areAnswersClosed, coming, day, hasStarted, ' || case when account = :'aster' then 'haveNumbersChanged, ' else '' end
    || 'id, isCancelled, isCaptain, lastChoices, lineup, lineupState, ' || case when account = :'aster' then 'lineupTime, ' else '' end || 'location, '
    'myAnswer, myPlace, noAnswer, notComing, notes, opponent, playerCount, startTime, startsAt, teamId, '
    || case when account = :'aster' then 'teamLineupTime, ' else '' end || 'teamName, timeZone'
    || case when account = :'aster' then ', undoUntil' else '' end,
  format('SCH-2 ACC-5: a game has exactly these parts for %s', who)
)
from (values (:'aster'::uuid, 'the captain'), (:'bramble', 'a player')) people (account, who);
-- Who has answered is in answers.test.sql.
select is(
  pg_temp.game(account, :'first') - 'startsAt' - 'answersCloseAt' - 'noAnswer',
  jsonb_build_object(
    'id', :'first'::uuid, 'teamId', :'falcons', 'teamName', 'Falcons', 'timeZone', 'America/Denver',
    'isCaptain', account = :'aster', 'day', to_char(current_date + 30, 'YYYY-MM-DD'), 'startTime', '19:05',
    'areAnswersClosed', false, 'location', 'Main gym', 'opponent', 'Night Owls',
    'notes', E'Bring both shirts.\n\nThe side door is open.', 'isCancelled', false, 'hasStarted', false,
    'playerCount', 3, 'myAnswer', null, 'lastChoices', null, 'coming', '[]'::jsonb, 'notComing', '[]'::jsonb,
    'lineupState', null, 'myPlace', null, 'lineup', null
    -- Only the captain gets these. See lineups.md and locking.md in docs/design.
  ) || case when account = :'aster' then '{"haveNumbersChanged": false, "undoUntil": null,
    "lineupTime": null, "teamLineupTime": {"when": "day", "time": "08:00", "hours": null}}'::jsonb else '{}' end,
  format('SCH-1 SCH-2: %s sees everything about the game, without the spaces around it', who)
)
from (values (:'aster'::uuid, 'the captain'), (:'bramble', 'a player')) people (account, who);
select is(
  pg_temp.keys(pg_temp.games(account, :'falcons') -> 0),
  'answersCloseAt, comingCount, day, hasStarted, id, isCancelled, isComing, lineupState, location, myPlace, '
    'opponent, startTime, startsAt',
  format('SCH-2 ACC-5: a game in the list has exactly these parts for %s', who)
)
from (values (:'aster'::uuid, 'the captain'), (:'bramble', 'a player')) people (account, who);
select is(
  (pg_temp.games(:'bramble', :'falcons') -> 0) - 'startsAt' - 'answersCloseAt',
  jsonb_build_object(
    'id', :'first'::uuid, 'day', to_char(current_date + 30, 'YYYY-MM-DD'), 'startTime', '19:05',
    'location', 'Main gym', 'opponent', 'Night Owls', 'isCancelled', false, 'hasStarted', false,
    'isComing', null, 'comingCount', 0, 'lineupState', null, 'myPlace', null
  ),
  'SCH-2: a player sees the game in the list'
);
select is(
  (item ->> 'startsAt')::timestamptz || ', ' || (item ->> 'answersCloseAt')::timestamptz,
  ((current_date + 30 + time '19:05') at time zone 'America/Denver') || ', '
    || ((current_date + 30 + time '08:00') at time zone 'America/Denver'),
  format('SCH-1 LOCK-1 TEAM-6: %s gives the exact moments, by the clock where the team is', what)
)
from (values
  (pg_temp.game(:'bramble', :'first'), 'a game'), (pg_temp.games(:'bramble', :'falcons') -> 0, 'the list')
) items (item, what);
select matches(
  concat_ws(' ', item ->> 'startsAt', item ->> 'answersCloseAt'),
  '^\d{4}-\d\d-\d\dT[\d:.]+(Z|\+00(:00)?) \d{4}-\d\d-\d\dT[\d:.]+(Z|\+00(:00)?)$',
  format('SCH-1: %s gives the moments in UTC', what)
)
from (values
  (pg_temp.game(:'bramble', :'first'), 'a game'), (pg_temp.games(:'bramble', :'falcons') -> 0, 'the list')
) items (item, what);

select pg_temp.save(:'aster', :'falcons', :'plain', current_date + 20, '09:30', 'Side gym', '   ', '') \g /dev/null
select is(
  jsonb_build_array(
    game -> 'startTime', game -> 'opponent', game -> 'notes', pg_temp.games(:'aster', :'falcons') -> 0 -> 'opponent'
  ),
  '["09:30", null, null, null]', 'SCH-1: an empty opponent and empty notes become null'
)
from pg_temp.game(:'aster', :'plain') game;

select pg_temp.save(:'dahlia', :'herons', :'elsewhere', location => 'Far gym') \g /dev/null
select ok(
  outputs like '%Main gym%' and outputs like '%Far gym%' and outputs not like '%@%' and not exists (
    select from auth.users where position(id::text in outputs) > 0
  ),
  'ACC-5: nothing about a game has an account ID or email address'
)
from concat(
  pg_temp.game(:'aster', :'first'), pg_temp.game(:'bramble', :'first'), pg_temp.games(:'aster', :'falcons'),
  pg_temp.games(:'bramble', :'falcons'), pg_temp.games(:'bramble', :'herons'), pg_temp.game(:'bramble', :'elsewhere')
) outputs;

-- Changing a game, and sending the same one again

select is(pg_temp.save(:'aster', :'falcons', :'plain', current_date + 20, '09:30', 'Side gym'), 'ok', 'SCH-1: sending the same game again is fine');
select is(
  pg_temp.save(:'aster', :'falcons', :'plain', current_date + 40, '18:15', 'North gym', 'Crows', 'Shirts'), 'ok',
  'SCH-1 SCH-3: the captain can change everything about a game'
);
select is(
  jsonb_build_array(game -> 'day', game -> 'startTime', game -> 'location', game -> 'opponent', game -> 'notes'),
  jsonb_build_array(to_char(current_date + 40, 'YYYY-MM-DD'), '18:15', 'North gym', 'Crows', 'Shirts'),
  'SCH-1 SCH-3: the changes are there'
)
from pg_temp.game(:'bramble', :'plain') game;
select is(
  pg_temp.locations(pg_temp.games(:'aster', :'falcons')), 'Main gym, North gym',
  'SCH-1 SCH-2: the same ID never adds a second game, and the list goes by the start'
);
select pg_temp.save(:'aster', :'falcons', :'plain', current_date + 30, '19:04', 'North gym') \g /dev/null
select is(
  pg_temp.locations(pg_temp.games(:'aster', :'falcons')), 'North gym, Main gym',
  'SCH-2: two games on one day go by their time'
);
select is(
  jsonb_build_array(game -> 'opponent', game -> 'notes'), '[null, null]', 'SCH-1: the opponent and notes can be taken away'
)
from pg_temp.game(:'aster', :'plain') game;

-- Cancelling a game, and games that have started

select pg_temp.save(:'aster', :'falcons', :'called_off', current_date + 30, '12:00', 'Old gym', 'Crows', 'Shirts') \g /dev/null
select pg_temp.stored() as before \gset
select is(pg_temp.cancel(:'aster', :'called_off'), 'ok', 'SCH-4: the captain can cancel a game');
select is(
  jsonb_build_array(
    game -> 'isCancelled', game -> 'day', game -> 'startTime', game -> 'location', game -> 'opponent', game -> 'notes'
  ),
  jsonb_build_array(true, to_char(current_date + 30, 'YYYY-MM-DD'), '12:00', 'Old gym', 'Crows', 'Shirts'),
  'SCH-4: the team still sees a cancelled game, with everything about it'
)
from pg_temp.game(:'bramble', :'called_off') game;
select is(
  (
    select jsonb_agg(item -> 'location' || (item -> 'isCancelled') order by place)
    from jsonb_array_elements(
      case jsonb_typeof(games) when 'array' then games else '[]' end
    ) with ordinality list (item, place)
  ),
  '[["Old gym", true], ["North gym", false], ["Main gym", false]]', 'SCH-4: it stays in its place in the list'
)
from pg_temp.games(:'bramble', :'falcons') games;
select isnt(pg_temp.stored(), :'before', 'SCH-4: cancelling is stored');
-- As if that was an hour ago, because the clock stands still inside a test.
select pg_temp.as_owner(format(
  'update public.games set cancelled_at = cancelled_at - interval ''1 hour'' where id = %L returning ''ok''', :'called_off'
)) \g /dev/null
select pg_temp.stored() as after \gset
select is(pg_temp.cancel(:'aster', :'called_off'), 'ok', 'SCH-4: cancelling a game again is fine');
select is(pg_temp.stored(), :'after', 'SCH-4: cancelling it again changes nothing, not even the moment it was cancelled');

select pg_temp.save(:'aster', :'falcons', game, location => 'Past gym')
from (values (:'begun'), (:'begun_and_off')) games (game) \g /dev/null
select pg_temp.cancel(:'aster', :'begun_and_off') \g /dev/null
select is(
  pg_temp.start_in(:'begun', start) || ', ' || (pg_temp.game(:'bramble', :'begun') ->> 'hasStarted')
    || ', ' || (pg_temp.games(:'bramble', :'falcons') -> 0 ->> 'hasStarted') || ', '
    || pg_temp.cancel(:'aster', :'begun') || ', ' || pg_temp.save(:'aster', :'falcons', :'begun'),
  'ok, true, true, ERROR game_started, ERROR game_started',
  format('SCH-3 SCH-4 SCH-5: a game that started %s can''t be moved, changed or cancelled', what)
)
from (values (interval '0', 'right now'), (interval '-1 day', 'a day ago')) starts (start, what);
select is(
  pg_temp.start_in(:'begun', '1 minute') || ', ' || (pg_temp.game(:'bramble', :'begun') ->> 'hasStarted')
    || ', ' || pg_temp.save(:'aster', :'falcons', :'begun', location => 'Past gym'),
  'ok, false, ok', 'SCH-3: a game that starts in a minute can still be moved'
);
select is(
  pg_temp.start_in(:'begun', start) || ', ' || (pg_temp.game(:'bramble', :'begun') ->> 'areAnswersClosed'), 'ok, ' || are_closed,
  format('LOCK-1: answers that close %s %s', what, case when are_closed then 'are closed' else 'aren''t closed yet' end)
)
from (values
  (interval '2 hours', true, 'right now'), (interval '2 hours 1 minute', false, 'in a minute')
) starts (start, are_closed, what);
select pg_temp.start_in(:'begun', '-3 hours'), pg_temp.start_in(:'begun_and_off', '-2 hours') \g /dev/null

-- Who is refused

create temp table calls (call text, is_reading boolean);
insert into calls values
  (format('get_games(p_team_id => %L)', :'falcons'), true),
  (format('get_game(p_game_id => %L)', :'first'), true),
  (pg_temp.saving(:'falcons', :'nowhere', (current_date + 30)::text, '19:00', 'New gym', null, null), false),
  (pg_temp.saving(:'falcons', :'first', (current_date + 30)::text, '19:00', 'New gym', null, null), false),
  (format('cancel_game(p_game_id => %L)', :'first'), false),
  -- This one would move every game that hasn't started.
  (format('save_team(p_team_id => %L, p_name => ''Falcons'', p_time_zone => ''Europe/London'')', :'falcons'), false);
select pg_temp.stored() as before \gset

select is(
  pg_temp.run(account, call),
  case when is_reading then null when call like 'save_%' then 'ERROR team_unavailable' else 'ERROR game_unavailable' end,
  format(
    'SCH-2 TEAM-6 TEAM-7 QUAL-3: %s %s from %s', who, case when is_reading then 'gets nothing' else 'is refused' end,
    split_part(call, '(', 1)
  )
)
from calls
cross join (values
  (:'bramble'::uuid, 'a player who isn''t the captain'), (:'dahlia', 'the captain of another team')
) people (account, who)
-- A player can look.
where not (account = :'bramble' and is_reading);
select is(
  pg_temp.look(:'aster', call), pg_temp.look(:'aster', replace(call, :'nowhere', :'herons')),
  format('TEAM-7 QUAL-3: someone else''s and a made-up one look the same to %s', split_part(call, '(', 1))
)
from (values (format('get_games(p_team_id => %L)', :'nowhere')), (format('get_game(p_game_id => %L)', :'nowhere'))) made_up (call);
select is(
  coalesce(pg_temp.game(:'aster', :'elsewhere')::text, 'null') || ', ' || pg_temp.cancel(:'aster', :'elsewhere')
    || ', ' || pg_temp.save(:'aster', :'falcons', :'elsewhere') || ', ' || pg_temp.save(:'aster', :'herons', :'elsewhere'),
  'null, ERROR game_unavailable, ERROR game_unavailable, ERROR team_unavailable',
  'SCH-2 TEAM-7 QUAL-3: a captain can''t see, cancel, take or change another team''s game'
);
select is(
  coalesce(pg_temp.games(:'aster', null)::text, 'null') || ', ' || coalesce(pg_temp.game(:'aster', null)::text, 'null')
    || ', ' || pg_temp.cancel(:'aster', null) || ', ' || pg_temp.save(:'aster', null, :'first'),
  'null, null, ERROR game_unavailable, ERROR team_unavailable', 'SCH-2: a missing ID is no team and no game'
);
select matches(
  coalesce(pg_temp.run(:'unnamed', call), 'null'), case when is_reading then '^(null|ERROR no_profile)$' else '^ERROR no_profile$' end,
  format('ACC-2: without a profile, there is nothing from %s', split_part(call, '(', 1))
)
from calls;
select matches(
  coalesce(pg_temp.run(null, call), 'null'), case when is_reading then '^(null|ERROR not_signed_in)$' else '^ERROR not_signed_in$' end,
  format('QUAL-3: a session without an account gets nothing from %s', split_part(call, '(', 1))
)
from calls;
select is(
  pg_temp.visit('select public.' || call, 'anon'), 'ERROR permission denied for function ' || split_part(call, '(', 1),
  format('QUAL-3: visitors can''t run %s', split_part(call, '(', 1))
)
from calls;
select is(
  pg_temp.visit(
    'select public.answers_close_at(p_day => current_date, p_start_time => ''19:00'', p_time_zone => ''America/Denver'', p_now => now(), '
      'p_lineup_when => ''day'', p_lineup_time => ''08:00'', p_lineup_hours => null)',
    as_role, case as_role when 'authenticated' then :'aster'::uuid end
  ),
  'ERROR permission denied for function answers_close_at', format('QUAL-3: %s can''t run answers_close_at', who)
)
from (values
  ('anon', 'visitors'), ('authenticated', 'signed-in users'), ('service_role', 'the site''s secret key')
) roles (as_role, who);
select is(
  pg_temp.visit(query, as_role, case as_role when 'authenticated' then :'aster'::uuid end),
  'ERROR permission denied for table games', format('QUAL-3: %s can''t %s the table itself', who, split_part(query, ' ', 1))
)
from (values ('anon', 'visitors'), ('authenticated', 'signed-in users, even the captain,')) roles (as_role, who)
cross join (values
  ('select location from public.games'), ('update public.games set location = ''x'''), ('delete from public.games')
) queries (query);
select is(pg_temp.stored(), :'before', 'SCH-2 TEAM-6 QUAL-3: none of them changed anything');

-- What a game can be

create function pg_temp.with_value(field text, value text) returns text language sql as $$
  select pg_temp.saving(
    'TEAM', case field when 'ID' then value else 'GAME' end,
    case field when 'day' then value else (current_date + 30)::text end,
    case field when 'time' then value else '19:00' end,
    case field when 'location' then value else 'New gym' end,
    case field when 'opponent' then value end, case field when 'notes' then value end
  )
$$;
select is(
  pg_temp.run(:'aster', replace(replace(pg_temp.with_value(field, value), 'TEAM', :'falcons'), 'GAME', game)),
  'ERROR invalid_game', format('SCH-1: %s is refused for %s', what, case game when :'nowhere' then 'a new game' else 'a change' end)
)
from (values
  ('day', null, 'no date'), ('time', null, 'no start time'),
  ('location', null, 'no location'), ('location', '', 'an empty location'), ('location', '   ', 'a location of only spaces'),
  ('location', '... - !', 'a location of only punctuation'), ('location', repeat('q', 101), 'a location of 101 characters'),
  ('location', E'Main\tgym', 'a tab in the location'), ('location', E'Main\ngym', 'a location of two lines'),
  ('location', E'Main\u0085gym', 'a control character in the location'),
  ('opponent', '?!', 'an opponent of only punctuation'), ('opponent', repeat('q', 41), 'an opponent of 41 characters'),
  ('opponent', E'Night\u0001Owls', 'a control character in the opponent'), ('opponent', E'Night\nOwls', 'an opponent of two lines'),
  ('notes', repeat('q', 501), 'notes of 501 characters'), ('notes', repeat('q', 250) || E'\n' || repeat('q', 250), 'two lines of 501 characters together'),
  ('notes', E'Bring\u0007shirts', 'a control character in the notes'), ('notes', E'Bring\u0085shirts', 'another control character in the notes')
) mistakes (field, value, what)
cross join (values (:'nowhere'), (:'first')) games (game);
select matches(
  pg_temp.save(:'aster', :'falcons', null), '^ERROR (invalid_game|game_unavailable)$', 'SCH-1: a game needs an ID'
);
select is(pg_temp.stored(), :'before', 'SCH-1: nothing was added or changed then');

create function pg_temp.save_details(
  account uuid, team text, game text, location text, opponent text, notes text
) returns jsonb language plpgsql as $$
begin
  return jsonb_build_array(pg_temp.save(
    account, team, game, location => location, opponent => opponent, notes => notes
  )) || (
    select jsonb_build_array(item -> 'location', item -> 'opponent', item -> 'notes') from pg_temp.game(account, game) item
  );
end $$;
select is(
  pg_temp.save_details(:'aster', :'falcons', :'plain', location, opponent, notes),
  jsonb_build_array('ok', btrim(location), btrim(opponent), btrim(notes)), format('SCH-1: %s is fine', what)
)
from (values
  ('  ' || repeat('q', 100) || '  ', '  ' || repeat('w', 40) || '  ', '  ' || repeat('e', 500) || '  ', 'the longest of each, with spaces around it'),
  (repeat('🏐', 99) || '1', repeat('🏐', 39) || 'x', repeat('🏐', 500), 'the longest of each, in characters that take more space'),
  ('体育館', 'Équipe 2', '?!', 'other writing, and notes of only punctuation'),
  ('<b>Gym</b> "A" & ''B''', 'O''Neil''s', repeat(E'Line\n', 99) || 'Last!', 'other signs, and a hundred lines of notes')
) details (location, opponent, notes, what);

-- When a game can start. This team is where the clocks never change, so that a time there is
-- always one moment.

select pg_temp.run(
  :'dahlia', format('save_team(p_team_id => %L, p_name => ''Herons'', p_time_zone => ''America/Phoenix'')', :'herons')
) \g /dev/null
create function pg_temp.save_at(account uuid, team text, game text, start timestamptz) returns text language sql as $$
  select pg_temp.save(account, team, game, (start at time zone 'America/Phoenix')::date, (start at time zone 'America/Phoenix')::time)
$$;
select is(
  pg_temp.save_at(:'dahlia', :'herons', coalesce(game, gen_random_uuid()::text), start), answer,
  format('SCH-1 SCH-3: %s that starts %s is %s', what, whenever, case answer when 'ok' then 'fine' else 'refused' end)
)
from (values
  (1, date_trunc('minute', now()), 'at the last full minute', 'ERROR start_in_past'),
  (2, now() - interval '1 day', 'a day ago', 'ERROR start_in_past'),
  (3, now() - interval '50 years', '50 years ago', 'ERROR start_in_past'),
  (4, date_trunc('minute', now()) + interval '2 minutes', 'within 2 minutes', 'ok'),
  (5, now() + interval '2 years' - interval '1 day', 'in 2 years less a day', 'ok'),
  (6, now() + interval '2 years' + interval '1 day', 'in 2 years and a day', 'ERROR start_too_far'),
  (7, now() + interval '7000 years', 'in 7000 years', 'ERROR start_too_far')
) starts (place, start, whenever, answer)
cross join (values (:'elsewhere', 'a changed game'), (null, 'a new game')) games (game, what)
order by place;
select matches(
  pg_temp.run(:'dahlia', pg_temp.saving(:'herons', :'elsewhere', day, '19:00', 'Far gym', null, null)), answer,
  format('SCH-1: the date "%s" has a refusal of its own too', day)
)
from (values
  ('infinity', '^ERROR (invalid_game|start_too_far)$'), ('-infinity', '^ERROR (invalid_game|start_in_past)$'),
  ('5874897-12-31', '^ERROR (invalid_game|start_too_far)$'), ('4713-01-01 BC', '^ERROR (invalid_game|start_in_past)$')
) days (day, answer);

-- A new time zone can put a game further ahead than 2 years: it is 3 hours earlier in Honolulu.
select gen_random_uuid() as far_ahead, date_trunc('minute', now() + interval '2 years' - interval '1 hour') as far_start \gset
select is(
  pg_temp.save_at(:'dahlia', :'herons', :'far_ahead', :'far_start') || ', ' || pg_temp.run(
    :'dahlia', format('save_team(p_team_id => %L, p_name => ''Herons'', p_time_zone => ''Pacific/Honolulu'')', :'herons')
  ),
  'ok, ok', 'TEAM-6: a team with a game almost 2 years ahead can get another time zone'
);
select ok(
  (pg_temp.game(:'dahlia', :'far_ahead') ->> 'startsAt')::timestamptz > now() + interval '2 years',
  'TEAM-6: that can put the game more than 2 years ahead'
);
-- These are clock times, so the ones in Phoenix are right in Honolulu too.
select is(
  pg_temp.save_at(:'dahlia', :'herons', :'far_ahead', :'far_start'::timestamptz + later), answer,
  format('SCH-1 SCH-3 TEAM-6: then a change that %s is %s', what, case answer when 'ok' then 'fine' else 'refused' end)
)
from (values
  (1, interval '0', 'keeps the day and time', 'ok'),
  (2, interval '1 minute', 'moves it by a minute', 'ERROR start_too_far'),
  (3, interval '-1 minute', 'moves it a minute closer, but still too far', 'ERROR start_too_far'),
  (4, interval '-1 day', 'moves it within the 2 years', 'ok')
) changes (place, later, what, answer)
order by place;

-- At most 50 games that haven't started

select gen_random_uuid() as fiftieth \gset
select pg_temp.new_team(:'clover', 'Crows') as crows \gset
select pg_temp.save(:'clover', :'crows', gen_random_uuid()::text, current_date + 10 + number, location => 'Gym ' || number)
from generate_series(1, 49) number \g /dev/null
select is(pg_temp.save(:'clover', :'crows', :'fiftieth'), 'ok', 'SCH-1: a team can have 50 games that haven''t started');
select is(
  pg_temp.save(:'clover', :'crows', :'nowhere'), 'ERROR too_many_games', 'SCH-1: a 51st is refused'
);
select is(
  pg_temp.save(:'clover', :'crows', :'fiftieth', location => 'Other gym'), 'ok',
  'SCH-1: with 50 games, sending one again or changing it is fine'
);
select is(pg_temp.save(:'dahlia', :'herons', :'elsewhere'), 'ok', 'SCH-1: the limit is for each team');
select is(
  pg_temp.cancel(:'clover', :'fiftieth') || ', ' || pg_temp.save(:'clover', :'crows', :'nowhere'),
  'ok, ERROR too_many_games', 'SCH-1 SCH-4: a cancelled game counts until it would have started'
);

-- At most 500 games in total. 449 of these are over, and a third of those were cancelled.

select gen_random_uuid() as begins_early, gen_random_uuid() as last_one, gen_random_uuid() as off \gset
select pg_temp.new_team(:'clover', 'Ravens') as ravens \gset
select pg_temp.as_owner(format(
  'insert into public.games (id, team_id, day, start_time, starts_at, answers_close_at, location, cancelled_at)
   select gen_random_uuid(), %L, day, ''19:00'', (day + time ''19:00'') at time zone ''America/Denver'',
     (day + time ''08:00'') at time zone ''America/Denver'', ''Gym '' || n, case when n %% 3 = 0 then now() end
   from (select n, current_date - 1 - n as day from generate_series(1, 449) n) days
   returning ''ok''', :'ravens'
)) \g /dev/null
-- One more starts in an hour, and then has started, because it is later in London.
select pg_temp.save(:'clover', :'ravens', :'begins_early'), pg_temp.start_in(:'begins_early', '1 hour') \g /dev/null
select is(
  pg_temp.run(:'clover', format('save_team(p_team_id => %L, p_name => ''Ravens'', p_time_zone => ''Europe/London'')', :'ravens'))
    || ', ' || (pg_temp.game(:'clover', :'begins_early') ->> 'hasStarted'),
  'ok, true', 'TEAM-6: a game counts as started because of the new time zone'
);
select pg_temp.save(:'clover', :'ravens', :'off'), pg_temp.cancel(:'clover', :'off') \g /dev/null
select pg_temp.save(:'clover', :'ravens', gen_random_uuid()::text, current_date + 10 + number, location => 'Gym ' || number)
from generate_series(1, 48) number \g /dev/null
select is(
  pg_temp.save(:'clover', :'ravens', :'last_one') || ', ' || jsonb_array_length(pg_temp.games(:'clover', :'ravens')),
  'ok, 500', 'SCH-1: a team can have 500 games in total'
);
select is(
  pg_temp.save(:'clover', :'ravens', :'nowhere'), 'ERROR schedule_full',
  'SCH-1 SCH-4 TEAM-6: a 501st is refused, counting past and cancelled ones, and one that started because of a new time zone'
);
select is(
  pg_temp.save(:'clover', :'ravens', :'last_one') || ', '
    || pg_temp.save(:'clover', :'ravens', :'last_one', current_date + 40, '18:15', 'Other gym'),
  'ok, ok', 'SCH-1 SCH-3: with 500 games, sending one again, changing or moving it is fine'
);
select is(pg_temp.save(:'dahlia', :'herons', :'elsewhere'), 'ok', 'SCH-1: the limit of 500 is for each team');

-- Each breaks its own rule and as many later ones as it can. The Ravens have 500 games, and
-- 50 of them haven't started.
select is(
  pg_temp.run(account, pg_temp.saving(team, game, day::text, '19:00', location, null, null)), 'ERROR ' || refusal,
  format('SCH-1: %s comes before the refusals after it', refusal)
)
from (values
  (null::uuid, :'nowhere', :'first', current_date - 9, '', 'not_signed_in'),
  (:'unnamed', :'nowhere', :'first', current_date - 9, '', 'no_profile'),
  (:'bramble', :'crows', :'first', current_date - 9, '', 'team_unavailable'),
  (:'clover', :'crows', :'first', current_date - 9, '', 'game_unavailable'),
  (:'clover', :'crows', :'begun_and_off', current_date - 9, '', 'game_unavailable'),
  (:'aster', :'falcons', :'begun_and_off', current_date - 9, '', 'game_started'),
  (:'clover', :'crows', :'fiftieth', current_date - 9, '', 'game_cancelled'),
  (:'clover', :'ravens', :'nowhere', current_date - 9, '', 'invalid_game'),
  (:'clover', :'ravens', :'nowhere', current_date - 9, 'Gym', 'start_in_past'),
  (:'clover', :'ravens', :'nowhere', current_date + 999, 'Gym', 'start_too_far'),
  (:'clover', :'ravens', :'nowhere', current_date + 9, 'Gym', 'schedule_full')
) mistakes (account, team, game, day, location, refusal);
select pg_temp.start_in(:'last_one', '-1 minute') \g /dev/null
select is(
  pg_temp.save(:'clover', :'ravens', gen_random_uuid()::text), 'ERROR schedule_full',
  'SCH-1: with 500 games, one that starts makes no room for another'
);
select pg_temp.start_in(:'fiftieth', '-1 minute') \g /dev/null
select is(
  pg_temp.save(:'clover', :'crows', :'nowhere'), 'ok', 'SCH-1: once one of the 50 has started, there is room for another'
);

-- When the team changes

select pg_temp.stored() as before \gset
select is(
  pg_temp.run(:'clover', 'delete_my_account()'), 'ERROR is_captain', 'ACC-4: a captain with games can''t delete their account'
);
select is(pg_temp.run(:'bramble', 'delete_my_account()'), 'ok', 'ACC-4: a player on teams with games can delete their account');
select is(pg_temp.stored(), :'before', 'ACC-4: the games stay as they were');
select coalesce(pg_temp.game(:'aster', :'first')::text, 'null') as shown \gset
insert into public.team_members (team_id, user_id) values (:'falcons', :'dahlia');
select pg_temp.run(:'aster', format('hand_over_team(p_team_id => %L, p_player_id => %L)', :'falcons', player_id))
from public.team_members where team_id = :'falcons' and user_id = :'dahlia' \g /dev/null
select is(
  pg_temp.save(:'aster', :'falcons', :'first') || ', ' || pg_temp.cancel(:'aster', :'first') || ', '
    || pg_temp.save(:'dahlia', :'falcons', :'first', location => 'New gym'),
  'ERROR team_unavailable, ERROR game_unavailable, ok',
  'TEAM-2 SCH-2: after handing over, only the new captain can change games'
);
select isnt(coalesce(pg_temp.game(:'aster', :'first')::text, 'null'), :'shown', 'SCH-2: the old captain still sees them');
select is(
  pg_temp.run(:'aster', format('leave_team(p_team_id => %L)', :'falcons')) || ', '
    || coalesce(pg_temp.game(:'aster', :'first')::text, 'null') || ', ' || coalesce(pg_temp.games(:'aster', :'falcons')::text, 'null'),
  'ok, null, null', 'TEAM-5 TEAM-7: someone who left doesn''t see the games anymore'
);
select pg_temp.stored(:'falcons') as others \gset
select is(
  pg_temp.run(:'dahlia', format('delete_team(p_team_id => %L)', :'falcons')), 'ok',
  'TEAM-9: the captain can delete a team with games that are coming up, cancelled and past'
);
select is(pg_temp.stored(), :'others', 'TEAM-9: its games are gone, and those of other teams stay as they were');

select * from finish();
rollback;
