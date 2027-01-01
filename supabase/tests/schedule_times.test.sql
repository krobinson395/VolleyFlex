-- When answers close, and what moving a game or changing the team's time zone does to its
-- times (LOCK-1, SCH-3, TEAM-6). See docs/design/schedule.md. Here every team has the time that it
-- starts with, 8:00 AM on the day of the game. The other times are in lineup_times.test.sql.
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

create function pg_temp.new_account(name text) returns uuid language plpgsql as $$
declare
  account uuid := gen_random_uuid();
begin
  insert into auth.users (id, email) values (account, account || '@example.com');
  insert into public.profiles (user_id, display_name, confirmed_adult_at) values (account, name, now());
  return account;
end $$;

create function pg_temp.new_team(captain uuid, zone text) returns text language sql as $$
  select pg_temp.run(captain, format('create_team(p_name => ''Falcons'', p_time_zone => %L)', zone))
$$;
create function pg_temp.save_team(captain uuid, team text, name text, zone text) returns text language sql as $$
  select pg_temp.run(captain, format('save_team(p_team_id => %L, p_name => %L, p_time_zone => %L)', team, name, zone))
$$;

create function pg_temp.save(
  account uuid, team text, game text, day date, start_time time, location text default 'Main gym'
) returns text language sql as $$
  select pg_temp.run(account, format(
    'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => %L, '
      'p_location => %L, p_opponent => null, p_notes => null)',
    team, game, day, start_time, location
  ))
$$;

-- As the database's owner, so that a missing table or function is a failed test and doesn't
-- stop the others.
create function pg_temp.as_owner(query text) returns text language sql as $$
  select pg_temp.visit(query, current_user::text)
$$;

-- All times below are in UTC, such as '2026-01-14 15:00:00'.
create function pg_temp.closes(day text, start_time text, zone text, at_moment text) returns text language sql as $$
  select pg_temp.as_owner(format(
    'select to_char(public.answers_close_at(p_day => %L, p_start_time => %L, p_time_zone => %L, p_now => %L,
         p_lineup_when => ''day'', p_lineup_time => ''08:00'', p_lineup_hours => null)
       at time zone ''UTC'', ''YYYY-MM-DD HH24:MI:SS'')',
    day, start_time, zone, at_moment || '+00'
  ))
$$;
create function pg_temp.at(day date, start_time time, zone text) returns text language sql as $$
  select to_char((day + start_time) at time zone zone at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS')
$$;

-- What the team sees of a game: when it starts by the clock, when that is, when answers close,
-- and whether it has started and they have closed. Reads it as someone on the team would.
create function pg_temp.times(account uuid, game text) returns text language plpgsql as $$
declare
  answer text := pg_temp.run(account, format('get_game(p_game_id => %L)', game));
  item jsonb;
begin
  if answer is null or answer like 'ERROR%' then
    return answer;
  end if;
  item := answer;
  return format(
    '%s %s = %s, closes %s%s%s', item ->> 'day', item ->> 'startTime',
    to_char((item ->> 'startsAt')::timestamptz at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
    to_char((item ->> 'answersCloseAt')::timestamptz at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
    case when (item ->> 'hasStarted')::boolean then ', started' else '' end,
    case when (item ->> 'areAnswersClosed')::boolean then ', closed' else '' end
  );
end $$;
-- The same, as it should be.
create function pg_temp.expected(
  day date, start_time time, zone text, closes text, marks text default ''
) returns text language sql as $$
  select format('%s %s = %s, closes %s%s', day, to_char(start_time, 'HH24:MI'), pg_temp.at(day, start_time, zone), closes, marks)
$$;

-- As if some time has gone by: answers closed this long ago, or close this long from now.
create function pg_temp.close_in(game text, wait interval) returns text language sql as $$
  select pg_temp.as_owner(format(
    'update public.games set answers_close_at = date_trunc(''second'', now()) + %L::interval where id = %L returning ''ok''',
    wait, game
  ))
$$;
create function pg_temp.soon(wait interval) returns text language sql as $$
  select to_char((date_trunc('second', now()) + wait) at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS')
$$;

create function pg_temp.stored(team text) returns text language sql as $$
  select pg_temp.as_owner(format(
    'select jsonb_agg(to_jsonb(g) order by g.id) from public.games g where g.team_id = %L', team
  ))
$$;

select no_plan();

-- The rule itself. These days are in the past, where the rules for the clocks can't change
-- anymore.

select is(
  pg_temp.closes(day, start_time, zone, at_moment), closes,
  format('LOCK-1: %s, a game at %s on %s in %s, seen at %s UTC', what, start_time, day, zone, at_moment)
)
from (values
  -- Denver is 7 hours behind in winter.
  ('8:00 AM that day', '2026-01-14', '19:00', 'America/Denver', '2026-01-10 00:00:00', '2026-01-14 15:00:00'),
  ('8:00 AM that day', '2026-01-14', '23:59', 'America/Denver', '2026-01-10 00:00:00', '2026-01-14 15:00:00'),
  ('8:00 AM that day, just inside', '2026-01-14', '10:00', 'America/Denver', '2026-01-10 00:00:00', '2026-01-14 15:00:00'),
  ('2 hours before, just outside', '2026-01-14', '09:59', 'America/Denver', '2026-01-10 00:00:00', '2026-01-14 14:59:00'),
  ('2 hours before', '2026-01-14', '08:00', 'America/Denver', '2026-01-10 00:00:00', '2026-01-14 13:00:00'),
  ('11:00 PM the evening before', '2026-01-14', '01:00', 'America/Denver', '2026-01-10 00:00:00', '2026-01-14 06:00:00'),
  ('10:00 PM the evening before', '2026-01-14', '00:00', 'America/Denver', '2026-01-10 00:00:00', '2026-01-14 05:00:00'),
  ('one second before 8:00 AM', '2026-01-14', '19:00', 'America/Denver', '2026-01-14 14:59:59', '2026-01-14 15:00:00'),
  ('exactly at 8:00 AM', '2026-01-14', '19:00', 'America/Denver', '2026-01-14 15:00:00', '2026-01-15 00:00:00'),
  ('one second after 8:00 AM', '2026-01-14', '19:00', 'America/Denver', '2026-01-14 15:00:01', '2026-01-15 00:00:00'),
  ('after 8:00 AM, but both are the same', '2026-01-14', '10:00', 'America/Denver', '2026-01-14 15:30:00', '2026-01-14 15:00:00'),
  ('one second before 2 hours before', '2026-01-14', '19:00', 'America/Denver', '2026-01-14 23:59:59', '2026-01-15 00:00:00'),
  ('exactly 2 hours before', '2026-01-14', '19:00', 'America/Denver', '2026-01-15 00:00:00', '2026-01-15 00:00:00'),
  ('one second after 2 hours before', '2026-01-14', '19:00', 'America/Denver', '2026-01-15 00:00:01', '2026-01-15 00:00:00'),
  ('an early game, one second before', '2026-01-14', '09:00', 'America/Denver', '2026-01-14 13:59:59', '2026-01-14 14:00:00'),
  ('an early game, exactly then', '2026-01-14', '09:00', 'America/Denver', '2026-01-14 14:00:00', '2026-01-14 14:00:00'),
  ('an early game, one second after', '2026-01-14', '09:00', 'America/Denver', '2026-01-14 14:00:01', '2026-01-14 14:00:00'),
  ('already past 11:00 PM the evening before', '2026-01-14', '01:00', 'America/Denver', '2026-01-14 06:30:00', '2026-01-14 06:00:00'),
  ('8:00 AM that day in summer', '2026-07-14', '19:00', 'America/Denver', '2026-07-10 00:00:00', '2026-07-14 14:00:00'),
  -- On March 8, 2:00 AM became 3:00 AM in Denver.
  ('the day the clocks go forward', '2026-03-08', '19:00', 'America/Denver', '2026-03-01 00:00:00', '2026-03-08 14:00:00'),
  ('that day, one second before 8:00 AM', '2026-03-08', '19:00', 'America/Denver', '2026-03-08 13:59:59', '2026-03-08 14:00:00'),
  ('that day, exactly at 8:00 AM', '2026-03-08', '19:00', 'America/Denver', '2026-03-08 14:00:00', '2026-03-08 23:00:00'),
  ('that day, 2 hours before', '2026-03-08', '09:59', 'America/Denver', '2026-03-01 00:00:00', '2026-03-08 13:59:00'),
  ('2 real hours before, over the change', '2026-03-08', '03:30', 'America/Denver', '2026-03-01 00:00:00', '2026-03-08 07:30:00'),
  ('a skipped time counts as an hour later', '2026-03-08', '02:30', 'America/Denver', '2026-03-01 00:00:00', '2026-03-08 07:30:00'),
  ('that day at 1:00 AM', '2026-03-08', '01:00', 'America/Denver', '2026-03-01 00:00:00', '2026-03-08 06:00:00'),
  ('the day before', '2026-03-07', '19:00', 'America/Denver', '2026-03-01 00:00:00', '2026-03-07 15:00:00'),
  ('the day after', '2026-03-09', '01:00', 'America/Denver', '2026-03-01 00:00:00', '2026-03-09 05:00:00'),
  -- On November 1, 2:00 AM became 1:00 AM.
  ('the day the clocks go back', '2026-11-01', '19:00', 'America/Denver', '2026-10-20 00:00:00', '2026-11-01 15:00:00'),
  ('that day, one second before 8:00 AM', '2026-11-01', '19:00', 'America/Denver', '2026-11-01 14:59:59', '2026-11-01 15:00:00'),
  ('that day, exactly at 8:00 AM', '2026-11-01', '19:00', 'America/Denver', '2026-11-01 15:00:00', '2026-11-02 00:00:00'),
  ('2 real hours before, over the change', '2026-11-01', '03:00', 'America/Denver', '2026-10-20 00:00:00', '2026-11-01 08:00:00'),
  -- 1:30 AM is there twice, at 07:30 and at 08:30.
  ('a time that happens twice counts as the second', '2026-11-01', '01:30', 'America/Denver', '2026-10-20 00:00:00', '2026-11-01 06:30:00'),
  ('the day before', '2026-10-31', '19:00', 'America/Denver', '2026-10-20 00:00:00', '2026-10-31 14:00:00'),
  -- The clocks never change in Phoenix.
  ('where the clocks don''t change', '2026-03-08', '19:00', 'America/Phoenix', '2026-03-01 00:00:00', '2026-03-08 15:00:00'),
  ('where the clocks don''t change', '2026-07-14', '19:00', 'America/Phoenix', '2026-07-10 00:00:00', '2026-07-14 15:00:00'),
  -- In London they changed three weeks later, on March 29 at 1:00 AM, and a week earlier, on October 25.
  ('winter, when Denver has summer', '2026-03-14', '19:00', 'Europe/London', '2026-03-01 00:00:00', '2026-03-14 08:00:00'),
  ('the day the clocks go forward', '2026-03-29', '19:00', 'Europe/London', '2026-03-01 00:00:00', '2026-03-29 07:00:00'),
  ('that day, 2 hours before', '2026-03-29', '09:59', 'Europe/London', '2026-03-01 00:00:00', '2026-03-29 06:59:00'),
  ('a skipped time counts as an hour later', '2026-03-29', '01:30', 'Europe/London', '2026-03-01 00:00:00', '2026-03-28 23:30:00'),
  ('the day the clocks go back', '2026-10-25', '19:00', 'Europe/London', '2026-10-01 00:00:00', '2026-10-25 08:00:00'),
  ('2 real hours before, over the change', '2026-10-25', '03:00', 'Europe/London', '2026-10-01 00:00:00', '2026-10-25 01:00:00'),
  ('a time that happens twice counts as the second', '2026-10-25', '01:30', 'Europe/London', '2026-10-01 00:00:00', '2026-10-24 23:30:00'),
  -- In Sydney summer ends in April and starts in October. 8:00 AM is still the day before in UTC.
  ('the day the clocks go back', '2026-04-05', '19:00', 'Australia/Sydney', '2026-04-01 00:00:00', '2026-04-04 22:00:00'),
  ('the day the clocks go forward', '2026-10-04', '19:00', 'Australia/Sydney', '2026-10-01 00:00:00', '2026-10-03 21:00:00'),
  ('that day, exactly at 8:00 AM', '2026-10-04', '19:00', 'Australia/Sydney', '2026-10-03 21:00:00', '2026-10-04 06:00:00'),
  ('half an hour apart from most others', '2026-07-14', '19:00', 'Asia/Kolkata', '2026-07-10 00:00:00', '2026-07-14 02:30:00')
) cases (what, day, start_time, zone, at_moment, closes);

select
  pg_temp.new_account('Aster') as aster,
  gen_random_uuid() as open, gen_random_uuid() as closed, gen_random_uuid() as early, gen_random_uuid() as skipped,
  gen_random_uuid() as today, gen_random_uuid() as called_off, gen_random_uuid() as begun, gen_random_uuid() as begun_later,
  gen_random_uuid() as nightly, gen_random_uuid() as twice
\gset
select pg_temp.new_team(:'aster', 'America/Denver') as falcons \gset
-- Days in January, when the clocks don't change in any of the places below.
select day, day + 3 as other_day from (values
  ((date_trunc('year', now()) + interval '19 days')::date), ((date_trunc('year', now()) + interval '1 year 19 days')::date)
) days (day) where day > current_date + 2 order by day limit 1 \gset

-- Adding and moving a game

select pg_temp.save(:'aster', :'falcons', game, :'day'::date, '19:00')
from (values (:'open'), (:'closed')) games (game) \g /dev/null
select is(
  pg_temp.times(:'aster', :'open'),
  pg_temp.expected(:'day', '19:00', 'America/Denver', pg_temp.at(:'day', '08:00', 'America/Denver')),
  'SCH-1 LOCK-1: a new game closes at 8:00 AM where the team is'
);
select is(
  pg_temp.save(:'aster', :'falcons', :'open', :'day', '09:30') || ', ' || pg_temp.times(:'aster', :'open'),
  'ok, ' || pg_temp.expected(:'day', '09:30', 'America/Denver', pg_temp.at(:'day', '07:30', 'America/Denver')),
  'SCH-3 LOCK-1: a new time on the same day sets a new closing time, if answers haven''t closed'
);
select is(
  pg_temp.save(:'aster', :'falcons', :'open', :'other_day', '20:00') || ', ' || pg_temp.times(:'aster', :'open'),
  'ok, ' || pg_temp.expected(:'other_day', '20:00', 'America/Denver', pg_temp.at(:'other_day', '08:00', 'America/Denver')),
  'SCH-3 LOCK-1: another day sets a new closing time'
);

-- From the closing time on, they are closed.
select is(
  pg_temp.close_in(:'closed', wait) || ', ' || pg_temp.times(:'aster', :'closed') || ', '
    || pg_temp.save(:'aster', :'falcons', :'closed', :'day', '09:30') || ', ' || pg_temp.times(:'aster', :'closed') || ', '
    || pg_temp.save(:'aster', :'falcons', :'closed', :'day', '19:00') || ', ' || pg_temp.times(:'aster', :'closed'),
  concat_ws(
    ', ok, ', 'ok, ' || pg_temp.expected(:'day', '19:00', 'America/Denver', pg_temp.soon(wait), ', closed'),
    pg_temp.expected(:'day', '09:30', 'America/Denver', pg_temp.soon(wait), ', closed'),
    pg_temp.expected(:'day', '19:00', 'America/Denver', pg_temp.soon(wait), ', closed')
  ),
  format('SCH-3 LOCK-1: when answers closed %s, a new time on the same day keeps the closing time', what)
)
from (values (interval '0', 'right now'), (interval '-1 day', 'a day ago')) waits (wait, what);
select is(
  pg_temp.save(:'aster', :'falcons', :'closed', :'other_day', '19:00') || ', ' || pg_temp.times(:'aster', :'closed'),
  'ok, ' || pg_temp.expected(:'other_day', '19:00', 'America/Denver', pg_temp.at(:'other_day', '08:00', 'America/Denver')),
  'SCH-3 LOCK-1: another day opens answers again, also when they were closed'
);
select is(
  pg_temp.close_in(:'closed', wait) || ', ' || pg_temp.save(:'aster', :'falcons', :'closed', :'other_day', '19:00', 'New gym')
    || ', ' || pg_temp.times(:'aster', :'closed'),
  'ok, ok, ' || pg_temp.expected(:'other_day', '19:00', 'America/Denver', closes, marks),
  format('SCH-3: changing only the location of a game whose answers %s leaves its times alone', what)
)
from (values
  (interval '-1 day', pg_temp.soon('-1 day'), ', closed', 'have closed'),
  -- It doesn't matter how it is worked out again: this is what it comes to.
  (interval '1 minute', pg_temp.at(:'other_day', '08:00', 'America/Denver'), '', 'haven''t closed')
) waits (wait, closes, marks, what);

-- The next day in March when 2:30 AM is skipped in Denver.
select day as skipped_day from (
  select (first + (7 - extract(dow from first)::integer) % 7 + 7) as day
  from (values (date_trunc('year', now())::date), (date_trunc('year', now() + interval '1 year')::date)) years (new_year)
  cross join lateral (select (new_year + interval '2 months')::date as first) march
) days where day > current_date + 1 order by day limit 1 \gset
select is(
  pg_temp.save(:'aster', :'falcons', :'skipped', :'skipped_day', '02:30') || ', '
    || split_part(pg_temp.times(:'aster', :'skipped'), ' = ', 2),
  format(
    'ok, %s, closes %s', pg_temp.at(:'skipped_day', '03:30', 'America/Denver'),
    pg_temp.at((:'skipped_day')::date, '00:30', 'America/Denver')
  ),
  'SCH-1 LOCK-1: a game at a time that is skipped when the clocks change starts an hour later'
);

-- The next day in November when 1:30 AM happens twice in Denver. The second time, it is 7
-- hours behind.
select day as twice_day from (
  select first + (7 - extract(dow from first)::integer) % 7 as day
  from (values (date_trunc('year', now())::date), (date_trunc('year', now() + interval '1 year')::date)) years (new_year)
  cross join lateral (select (new_year + interval '10 months')::date as first) november
) days where day > current_date + 1 order by day limit 1 \gset
select is(
  pg_temp.save(:'aster', :'falcons', :'twice', :'twice_day', '01:30') || ', ' || pg_temp.times(:'aster', :'twice'),
  format('ok, %1$s 01:30 = %1$s 08:30:00, closes %1$s 06:30:00', :'twice_day'),
  'SCH-1 LOCK-1: a game at a time that happens twice when the clocks change starts the second time'
);

-- A game today, when 8:00 AM has passed. Finds a place where it is the right time of day now.
-- The clocks don't change in any of them.

create function pg_temp.place_between(earliest time, latest time) returns text language sql as $$
  select zone from unnest(array[
    'Pacific/Pago_Pago', 'Pacific/Honolulu', 'America/Phoenix', 'America/Sao_Paulo', 'Africa/Abidjan',
    'Asia/Karachi', 'Asia/Kolkata', 'Asia/Tokyo', 'Pacific/Guadalcanal', 'Pacific/Tongatapu', 'Pacific/Kiritimati'
  ]) zone
  where (now() at time zone zone)::time >= earliest and (now() at time zone zone)::time < latest limit 1
$$;
select pg_temp.place_between('10:00', '16:00') as zone \gset
select (now() at time zone :'zone')::date as today_there, date_trunc('minute', now() at time zone :'zone')::time as now_there \gset
select pg_temp.new_team(:'aster', :'zone') as herons \gset
select is(
  pg_temp.save(:'aster', :'herons', :'today', :'today_there', :'now_there'::time + wait) || ', ' || pg_temp.times(:'aster', :'today'),
  'ok, ' || pg_temp.expected(
    :'today_there', :'now_there'::time + wait, :'zone',
    pg_temp.at(:'today_there', :'now_there'::time + wait - interval '2 hours', :'zone'), marks
  ),
  format('SCH-3 LOCK-1: after 8:00 AM, a game today that is %s %s from now closes 2 hours before%s', what, wait, marks)
)
from (values
  (1, interval '4 hours', '', 'added'), (2, interval '5 hours', '', 'moved to'),
  (3, interval '1 hour', ', closed', 'moved to')
) moves (place, wait, marks, what)
order by place;
select is(
  pg_temp.save(:'aster', :'herons', :'today', :'today_there', :'now_there'::time + interval '6 hours')
    || ', ' || pg_temp.times(:'aster', :'today'),
  'ok, ' || pg_temp.expected(
    :'today_there', :'now_there'::time + interval '6 hours', :'zone',
    pg_temp.at(:'today_there', :'now_there'::time - interval '1 hour', :'zone'), ', closed'
  ),
  'SCH-3 LOCK-1: a later time today doesn''t open answers again after they closed'
);
select is(
  pg_temp.save(:'aster', :'herons', :'today', :'today_there'::date + 1, :'now_there') || ', ' || pg_temp.times(:'aster', :'today'),
  'ok, ' || pg_temp.expected(
    :'today_there'::date + 1, :'now_there', :'zone', pg_temp.at(:'today_there'::date + 1, '08:00', :'zone')
  ),
  'SCH-3 LOCK-1: moving it to tomorrow does'
);

-- Changing the time zone

select pg_temp.save(:'aster', :'falcons', :'open', :'day', '19:00'), pg_temp.save(:'aster', :'falcons', :'early', :'day', '01:00'),
  pg_temp.save(:'aster', :'falcons', :'closed', :'day', '20:00'), pg_temp.close_in(:'closed', '-1 minute'),
  pg_temp.save(:'aster', :'falcons', :'called_off', :'day', '21:00'),
  pg_temp.run(:'aster', format('cancel_game(p_game_id => %L)', :'called_off')) \g /dev/null
select pg_temp.stored(:'falcons') as before \gset
select is(
  pg_temp.save_team(:'aster', :'falcons', 'Night Owls', 'America/Denver') || ', '
    || pg_temp.stored(:'falcons'),
  'ok, ' || :'before', 'TEAM-6: changing only the name leaves every game alone'
);
select is(
  pg_temp.save_team(:'aster', :'falcons', 'Falcons', 'Europe/London'), 'ok', 'TEAM-6: the time zone can change once there are games'
);
select is(
  pg_temp.times(:'aster', :'open'),
  pg_temp.expected(:'day', '19:00', 'Europe/London', pg_temp.at(:'day', '08:00', 'Europe/London')),
  'TEAM-6 LOCK-1: a game keeps its clock time, and its answers close at 8:00 AM in the new time zone'
);
select is(
  pg_temp.times(:'aster', :'early'),
  pg_temp.expected(:'day', '01:00', 'Europe/London', pg_temp.at(:'day'::date - 1, '23:00', 'Europe/London')),
  'TEAM-6 LOCK-1: a game at 1:00 AM still closes at 11:00 PM the evening before'
);
select is(
  pg_temp.times(:'aster', :'closed'),
  pg_temp.expected(:'day', '20:00', 'Europe/London', pg_temp.soon('-1 minute'), ', closed'),
  'TEAM-6 SCH-3: a game whose answers have closed keeps its clock time, and they stay closed'
);
select is(
  split_part(pg_temp.times(:'aster', :'called_off'), ',', 1),
  split_part(pg_temp.expected(:'day', '21:00', 'Europe/London', ''), ',', 1),
  'TEAM-6 SCH-4: a cancelled game that hasn''t started keeps its clock time'
);
select is(
  pg_temp.times(:'aster', :'today'),
  pg_temp.expected(
    :'today_there'::date + 1, :'now_there', :'zone', pg_temp.at(:'today_there'::date + 1, '08:00', :'zone')
  ),
  'TEAM-6: the games of another team stay as they were'
);

-- Games that have started, and one that starts because of the change. It is always 7 or 8
-- hours later in London than in Phoenix, and 3 hours earlier in Honolulu.
select pg_temp.new_team(:'aster', 'America/Phoenix') as crows \gset
select date_trunc('minute', now() at time zone 'America/Phoenix') as phoenix \gset
select pg_temp.save(:'aster', :'crows', game, :'day', '19:00') from (values (:'begun'), (:'begun_later')) games (game) \g /dev/null
create function pg_temp.start_at(game text, start timestamp) returns text language sql as $$
  select pg_temp.as_owner(format(
    'update public.games set day = %1$L::timestamp::date, start_time = %1$L::timestamp::time,
       starts_at = %1$L::timestamp at time zone ''America/Phoenix'',
       answers_close_at = %1$L::timestamp at time zone ''America/Phoenix'' - interval ''2 hours''
     where id = %2$L returning ''ok''', start, game
  ))
$$;
select pg_temp.start_at(:'begun', :'phoenix'::timestamp - interval '1 hour'),
  pg_temp.start_at(:'begun_later', :'phoenix'::timestamp + interval '1 hour') \g /dev/null
select pg_temp.times(:'aster', :'begun') as begun_times \gset
select matches(:'begun_times'::text, ', started, closed$', 'SCH-3: a game that started an hour ago has started');
select is(
  pg_temp.save_team(:'aster', :'crows', 'Crows', 'Europe/London') || ', ' || pg_temp.times(:'aster', :'begun'),
  'ok, ' || :'begun_times', 'TEAM-6: a game that has started doesn''t change'
);
select is(
  split_part(pg_temp.times(:'aster', :'begun_later'), ', closes', 1) || substring(pg_temp.times(:'aster', :'begun_later') from ', started.*'),
  split_part(pg_temp.expected(start::date, start::time, 'Europe/London', ''), ', closes', 1) || ', started, closed',
  'TEAM-6: a game that was still to come can count as started because of the new time zone'
)
from (select :'phoenix'::timestamp + interval '1 hour' as start) starts;
select pg_temp.times(:'aster', :'begun_later') as begun_later_times \gset
select is(
  pg_temp.save_team(:'aster', :'crows', 'Crows', 'Pacific/Honolulu') || ', ' || pg_temp.times(:'aster', :'begun')
    || ', ' || pg_temp.times(:'aster', :'begun_later'),
  concat_ws(', ', 'ok', :'begun_times', :'begun_later_times'),
  'TEAM-6: neither changes again, even where their clock time is still to come'
);
select is(
  pg_temp.save(:'aster', :'crows', :'begun_later', :'day', '19:00'), 'ERROR game_started', 'TEAM-6 SCH-5: it can''t be moved anymore'
);

-- A game today, when 8:00 AM hasn't passed in the old time zone, but has in the new one.
create function pg_temp.places(out west text, out east text, at_moment timestamptz default now()) language sql as $$
  with places as (
    select zone, at_moment at time zone zone as clock from unnest(array[
      'Pacific/Pago_Pago', 'Pacific/Honolulu', 'America/Phoenix', 'America/Sao_Paulo', 'Africa/Abidjan',
      'Asia/Karachi', 'Asia/Kolkata', 'Asia/Tokyo', 'Pacific/Guadalcanal', 'Pacific/Tongatapu', 'Pacific/Kiritimati'
    ]) zone
  )
  select w.zone, e.zone from places w join places e on e.clock::date = w.clock::date
  where w.clock::time < '07:50' and e.clock::time between '08:10' and '20:00' limit 1
$$;
select west, east, (now() at time zone west)::date as today_there from pg_temp.places() \gset
select pg_temp.new_team(:'aster', :'west') as owls \gset
select is(
  pg_temp.save(:'aster', :'owls', :'nightly', :'today_there', '23:00') || ', ' || pg_temp.times(:'aster', :'nightly'),
  'ok, ' || pg_temp.expected(:'today_there', '23:00', :'west', pg_temp.at(:'today_there', '08:00', :'west')),
  'LOCK-1: before 8:00 AM, a game today still closes then'
);
select is(
  pg_temp.save_team(:'aster', :'owls', 'Owls', :'east') || ', ' || pg_temp.times(:'aster', :'nightly'),
  'ok, ' || pg_temp.expected(:'today_there', '23:00', :'east', pg_temp.at(:'today_there', '21:00', :'east')),
  'TEAM-6 LOCK-1: it closes 2 hours before if 8:00 AM has passed in the new time zone'
);

select * from finish();
rollback;
