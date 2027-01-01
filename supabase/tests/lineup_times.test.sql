-- When lineups are generated: the team's default, and a game's own time (LOCK-1, LOCK-16, and TEAM-6,
-- SCH-1 and SCH-3 where they touch it). See "Times, in part 3b" in docs/design/locking.md. Everything
-- about 8:00 AM on the day of the game, which every team starts with, is in schedule_times.test.sql.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- The first helpers are the same as in schedule_times.test.sql.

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
create function pg_temp.look(account uuid, call text) returns jsonb language sql as $$
  select case when result like 'ERROR%' then jsonb_build_object('error', result) else result::jsonb end
  from pg_temp.run(account, call) result
$$;
-- As the database's owner, so that a missing table or function is a failed test and doesn't
-- stop the others.
create function pg_temp.as_owner(query text) returns text language sql as $$
  select pg_temp.visit(query, current_user::text)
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

-- A time for generating lineups is written like 'day 08:00', 'day_before 20:00' or 'hours_before 3'.
-- 'team' is "As usual for the team". Null leaves the new arguments out, as the site does that was
-- live before this.
create function pg_temp.arguments(choice text) returns text language sql as $$
  select coalesce(format(
    ', p_lineup_when => %L, p_lineup_time => %L, p_lineup_hours => %L', split_part(choice, ' ', 1),
    substring(choice from ' (.*:.*)$'), substring(choice from ' (-?\d+)$')
  ), '')
$$;
create function pg_temp.as_json(choice text) returns jsonb language sql as $$
  select case when choice <> 'team' then jsonb_build_object(
    'when', split_part(choice, ' ', 1), 'time', substring(choice from ' (.*:.*)$'), 'hours', substring(choice from ' (\d+)$')::integer
  ) else 'null' end
$$;

create function pg_temp.new_team(captain uuid, zone text default 'America/Denver') returns text language sql as $$
  select pg_temp.run(captain, format('create_team(p_name => ''Falcons'', p_time_zone => %L)', zone))
$$;
create function pg_temp.save_team(
  captain uuid, team text, choice text, zone text default 'America/Denver', name text default 'Falcons'
) returns text language sql as $$
  select pg_temp.run(captain, format(
    'save_team(p_team_id => %L, p_name => %L, p_time_zone => %L%s)', team, name, zone, pg_temp.arguments(choice)
  ))
$$;
create function pg_temp.save(
  captain uuid, team text, game text, day date, start_time time, choice text, location text default 'Main gym'
) returns text language sql as $$
  select pg_temp.run(captain, format(
    'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => %L, '
      'p_location => %L, p_opponent => null, p_notes => null, p_clears_answers => false%s)',
    team, game, day, start_time, location, pg_temp.arguments(choice)
  ))
$$;

-- All times below are in UTC, such as '2027-01-14 15:00:00'.
create function pg_temp.utc(moment timestamptz) returns text language sql as $$
  select to_char(moment at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS')
$$;
-- When answers should close: at a time such as '-1 20:00' for the evening before, '0 08:00' for that
-- day, or '180' for that many minutes before the start.
create function pg_temp.should(day date, start_time time, zone text, closes text) returns text language sql as $$
  select 'open until ' || pg_temp.utc(case
    when closes like '% %' then (day + split_part(closes, ' ', 1)::integer + split_part(closes, ' ', 2)::time) at time zone zone
    else (day + start_time) at time zone zone - make_interval(mins => closes::integer)
  end)
$$;
-- What it is, for the captain: 'open until …', 'closed', or 'closed, undo until …'.
create function pg_temp.times(captain uuid, game text) returns text language sql as $$
  select coalesce(look ->> 'error', case
    when (look ->> 'areAnswersClosed')::boolean
      then 'closed' || coalesce(', undo until ' || pg_temp.utc((look ->> 'undoUntil')::timestamptz), '')
    else 'open until ' || pg_temp.utc((look ->> 'answersCloseAt')::timestamptz)
  end)
  from pg_temp.look(captain, format('get_game(p_game_id => %L)', game)) look
$$;
-- The game's own time, and the team's, as the page gets them.
create function pg_temp.settings(captain uuid, game text) returns jsonb language sql as $$
  select jsonb_build_array(look -> 'lineupTime', look -> 'teamLineupTime')
  from pg_temp.look(captain, format('get_game(p_game_id => %L)', game)) look
$$;
-- A game and its lineup, exactly as they are stored. And everything about a team.
create function pg_temp.row_of(game text) returns text language sql as $$
  select jsonb_build_array(to_jsonb(g), (select to_jsonb(l) from public.lineups l where l.game_id = g.id))::text
  from public.games g where g.id::text = game
$$;
create function pg_temp.stored(team text) returns text language sql as $$
  select to_jsonb(t)::text || coalesce((select string_agg(pg_temp.row_of(g.id::text), ' ' order by g.id) from public.games g where g.team_id = t.id), '')
  from public.teams t where t.id::text = team
$$;

-- As if answers closed a minute ago at their normal time, or because the captain did that early.
-- There is a lineup then.
create function pg_temp.lock(game text, is_early boolean) returns void language plpgsql as $$
begin
  update public.games set would_close_at = case when is_early then answers_close_at end, answers_close_at = now() - interval '1 minute'
  where id::text = game;
  insert into public.lineups (game_id, team_id, has_lineup) select id, team_id, true from public.games where id::text = game;
end $$;

select no_plan();

-- The rule itself. The site has the same one, for the text under the field, and
-- tests/unit/accounts/lineup-times.test.ts compares it with this same list. So change both together.
--
-- Each line is a game: its day, its start, where, when that is, and the moment from which it's seen.
-- Then, for each choice in the first line, how many minutes before the start answers close. '2h' means
-- that the choice doesn't work for this game, so they close 2 hours before. 'now' means that not even
-- that is left. These days are in the past, where the rules for the clocks can't change
-- anymore. In Denver they changed on March 8 and November 1, in London on March 29 and October 25, and
-- in Sydney on April 5 and October 4. In Nuuk 11:00 PM was skipped on March 28, and happened twice on
-- October 24, and on Lord Howe Island it's only half an hour.
create temp table texts as select $games$
day/05:00 day/08:00 day/12:00 day/17:00 day/23:00 day_before/05:00 day_before/08:00 day_before/12:00 day_before/20:00 day_before/23:00 hours_before/1 hours_before/2 hours_before/3 hours_before/4 hours_before/6 hours_before/12 hours_before/24
2026-01-14 19:00 America/Denver 2026-01-15T02:00Z 2026-01-10T00:00:00Z 840 660 420 120 2h 2280 2100 1860 1380 1200 60 120 180 240 360 720 1440
2026-01-14 00:00 America/Denver 2026-01-14T07:00Z 2026-01-10T00:00:00Z 2h 2h 2h 2h 2h 1140 960 720 240 2h 60 120 180 240 360 720 1440
2026-01-14 01:00 America/Denver 2026-01-14T08:00Z 2026-01-10T00:00:00Z 2h 2h 2h 2h 2h 1200 1020 780 300 120 60 120 180 240 360 720 1440
2026-01-14 06:30 America/Denver 2026-01-14T13:30Z 2026-01-10T00:00:00Z 2h 2h 2h 2h 2h 1530 1350 1110 630 450 60 120 180 240 360 720 1440
2026-01-14 07:00 America/Denver 2026-01-14T14:00Z 2026-01-10T00:00:00Z 120 2h 2h 2h 2h 1560 1380 1140 660 480 60 120 180 240 360 720 1440
2026-01-14 09:59 America/Denver 2026-01-14T16:59Z 2026-01-10T00:00:00Z 299 2h 2h 2h 2h 1739 1559 1319 839 659 60 120 180 240 360 720 1440
2026-01-14 10:00 America/Denver 2026-01-14T17:00Z 2026-01-10T00:00:00Z 300 120 2h 2h 2h 1740 1560 1320 840 660 60 120 180 240 360 720 1440
2026-01-14 14:00 America/Denver 2026-01-14T21:00Z 2026-01-10T00:00:00Z 540 360 120 2h 2h 1980 1800 1560 1080 900 60 120 180 240 360 720 1440
2026-01-14 23:59 America/Denver 2026-01-15T06:59Z 2026-01-10T00:00:00Z 1139 959 719 419 2h 2579 2399 2159 1679 1499 60 120 180 240 360 720 1440
2026-01-14 19:00 America/Denver 2026-01-15T02:00Z 2026-01-13T11:59:59Z 840 660 420 120 2h 2280 2100 1860 1380 1200 60 120 180 240 360 720 1440
2026-01-14 19:00 America/Denver 2026-01-15T02:00Z 2026-01-13T12:00:00Z 840 660 420 120 2h 2h 2100 1860 1380 1200 60 120 180 240 360 720 1440
2026-01-14 19:00 America/Denver 2026-01-15T02:00Z 2026-01-14T02:59:59Z 840 660 420 120 2h 2h 2h 2h 1380 1200 60 120 180 240 360 720 2h
2026-01-14 19:00 America/Denver 2026-01-15T02:00Z 2026-01-14T03:00:00Z 840 660 420 120 2h 2h 2h 2h 2h 1200 60 120 180 240 360 720 2h
2026-01-14 19:00 America/Denver 2026-01-15T02:00Z 2026-01-14T14:59:59Z 2h 660 420 120 2h 2h 2h 2h 2h 2h 60 120 180 240 360 2h 2h
2026-01-14 19:00 America/Denver 2026-01-15T02:00Z 2026-01-14T15:00:00Z 2h 2h 420 120 2h 2h 2h 2h 2h 2h 60 120 180 240 360 2h 2h
2026-01-14 19:00 America/Denver 2026-01-15T02:00Z 2026-01-14T23:59:59Z 2h 2h 2h 120 2h 2h 2h 2h 2h 2h 60 120 2h 2h 2h 2h 2h
2026-01-14 19:00 America/Denver 2026-01-15T02:00Z 2026-01-15T00:00:00Z now now now now now now now now now now 60 now now now now now now
2026-01-14 19:00 America/Denver 2026-01-15T02:00Z 2026-01-15T00:59:59Z now now now now now now now now now now 60 now now now now now now
2026-01-14 19:00 America/Denver 2026-01-15T02:00Z 2026-01-15T01:00:00Z now now now now now now now now now now now now now now now now now
2026-01-14 10:00 America/Denver 2026-01-14T17:00Z 2026-01-14T14:59:59Z 2h 120 2h 2h 2h 2h 2h 2h 2h 2h 60 120 2h 2h 2h 2h 2h
2026-01-14 10:00 America/Denver 2026-01-14T17:00Z 2026-01-14T15:00:00Z now now now now now now now now now now 60 now now now now now now
2026-07-14 19:00 America/Denver 2026-07-15T01:00Z 2026-07-01T00:00:00Z 840 660 420 120 2h 2280 2100 1860 1380 1200 60 120 180 240 360 720 1440
2026-03-08 19:00 America/Denver 2026-03-09T01:00Z 2026-03-01T00:00:00Z 840 660 420 120 2h 2220 2040 1800 1320 1140 60 120 180 240 360 720 1440
2026-03-08 12:00 America/Denver 2026-03-08T18:00Z 2026-03-01T00:00:00Z 420 240 2h 2h 2h 1800 1620 1380 900 720 60 120 180 240 360 720 1440
2026-03-08 03:30 America/Denver 2026-03-08T09:30Z 2026-03-01T00:00:00Z 2h 2h 2h 2h 2h 1290 1110 870 390 210 60 120 180 240 360 720 1440
2026-03-08 02:30 America/Denver 2026-03-08T09:30Z 2026-03-01T00:00:00Z 2h 2h 2h 2h 2h 1290 1110 870 390 210 60 120 180 240 360 720 1440
2026-03-08 01:00 America/Denver 2026-03-08T08:00Z 2026-03-01T00:00:00Z 2h 2h 2h 2h 2h 1200 1020 780 300 120 60 120 180 240 360 720 1440
2026-03-08 19:00 America/Denver 2026-03-09T01:00Z 2026-03-08T13:59:59Z 2h 660 420 120 2h 2h 2h 2h 2h 2h 60 120 180 240 360 2h 2h
2026-03-08 19:00 America/Denver 2026-03-09T01:00Z 2026-03-08T14:00:00Z 2h 2h 420 120 2h 2h 2h 2h 2h 2h 60 120 180 240 360 2h 2h
2026-03-09 01:00 America/Denver 2026-03-09T07:00Z 2026-03-01T00:00:00Z 2h 2h 2h 2h 2h 1200 1020 780 300 120 60 120 180 240 360 720 1440
2026-03-09 19:00 America/Denver 2026-03-10T01:00Z 2026-03-01T00:00:00Z 840 660 420 120 2h 2280 2100 1860 1380 1200 60 120 180 240 360 720 1440
2026-11-01 19:00 America/Denver 2026-11-02T02:00Z 2026-10-20T00:00:00Z 840 660 420 120 2h 2340 2160 1920 1440 1260 60 120 180 240 360 720 1440
2026-11-01 12:00 America/Denver 2026-11-01T19:00Z 2026-10-20T00:00:00Z 420 240 2h 2h 2h 1920 1740 1500 1020 840 60 120 180 240 360 720 1440
2026-11-01 03:00 America/Denver 2026-11-01T10:00Z 2026-10-20T00:00:00Z 2h 2h 2h 2h 2h 1380 1200 960 480 300 60 120 180 240 360 720 1440
2026-11-01 01:30 America/Denver 2026-11-01T08:30Z 2026-10-20T00:00:00Z 2h 2h 2h 2h 2h 1290 1110 870 390 210 60 120 180 240 360 720 1440
2026-11-01 19:00 America/Denver 2026-11-02T02:00Z 2026-11-01T14:59:59Z 2h 660 420 120 2h 2h 2h 2h 2h 2h 60 120 180 240 360 2h 2h
2026-11-01 19:00 America/Denver 2026-11-02T02:00Z 2026-11-01T15:00:00Z 2h 2h 420 120 2h 2h 2h 2h 2h 2h 60 120 180 240 360 2h 2h
2026-11-02 00:30 America/Denver 2026-11-02T07:30Z 2026-10-20T00:00:00Z 2h 2h 2h 2h 2h 1170 990 750 270 2h 60 120 180 240 360 720 1440
2026-11-02 19:00 America/Denver 2026-11-03T02:00Z 2026-10-20T00:00:00Z 840 660 420 120 2h 2280 2100 1860 1380 1200 60 120 180 240 360 720 1440
2026-03-08 19:00 America/Phoenix 2026-03-09T02:00Z 2026-03-01T00:00:00Z 840 660 420 120 2h 2280 2100 1860 1380 1200 60 120 180 240 360 720 1440
2026-03-29 19:00 Europe/London 2026-03-29T18:00Z 2026-03-01T00:00:00Z 840 660 420 120 2h 2220 2040 1800 1320 1140 60 120 180 240 360 720 1440
2026-03-29 01:30 Europe/London 2026-03-29T01:30Z 2026-03-01T00:00:00Z 2h 2h 2h 2h 2h 1230 1050 810 330 150 60 120 180 240 360 720 1440
2026-10-25 19:00 Europe/London 2026-10-25T19:00Z 2026-10-01T00:00:00Z 840 660 420 120 2h 2340 2160 1920 1440 1260 60 120 180 240 360 720 1440
2026-10-25 03:00 Europe/London 2026-10-25T03:00Z 2026-10-01T00:00:00Z 2h 2h 2h 2h 2h 1380 1200 960 480 300 60 120 180 240 360 720 1440
2026-10-25 01:30 Europe/London 2026-10-25T01:30Z 2026-10-01T00:00:00Z 2h 2h 2h 2h 2h 1290 1110 870 390 210 60 120 180 240 360 720 1440
2026-04-05 19:00 Australia/Sydney 2026-04-05T09:00Z 2026-04-01T00:00:00Z 840 660 420 120 2h 2340 2160 1920 1440 1260 60 120 180 240 360 720 1440
2026-10-04 19:00 Australia/Sydney 2026-10-04T08:00Z 2026-10-01T00:00:00Z 840 660 420 120 2h 2220 2040 1800 1320 1140 60 120 180 240 360 720 1440
2026-10-04 19:00 Australia/Sydney 2026-10-04T08:00Z 2026-10-03T21:00:00Z 2h 2h 420 120 2h 2h 2h 2h 2h 2h 60 120 180 240 360 2h 2h
2026-04-05 12:00 Australia/Lord_Howe 2026-04-05T01:30Z 2026-04-01T00:00:00Z 420 240 2h 2h 2h 1890 1710 1470 990 810 60 120 180 240 360 720 1440
2026-03-29 12:00 America/Nuuk 2026-03-29T13:00Z 2026-03-01T00:00:00Z 420 240 2h 2h 2h 1800 1620 1380 900 720 60 120 180 240 360 720 1440
2026-10-25 12:00 America/Nuuk 2026-10-25T14:00Z 2026-10-01T00:00:00Z 420 240 2h 2h 2h 1920 1740 1500 1020 780 60 120 180 240 360 720 1440
2026-07-14 19:00 Asia/Kolkata 2026-07-14T13:30Z 2026-07-01T00:00:00Z 840 660 420 120 2h 2280 2100 1860 1380 1200 60 120 180 240 360 720 1440
2026-01-01 08:00 Pacific/Kiritimati 2025-12-31T18:00Z 2025-12-01T00:00:00Z 180 2h 2h 2h 2h 1620 1440 1200 720 540 60 120 180 240 360 720 1440
$games$ as games;
create temp table lines as
  select line, string_to_array(line, ' ') as words, number
  from texts, regexp_split_to_table(btrim(games, E'\n'), E'\n') with ordinality list (line, number);
select is(
  pg_temp.as_owner(format(
    $$select string_agg(
        case
          when result = 'now' and closes <= %4$L then 'now'
          -- The moment is the same whether it's what was chosen or not.
          when result = '2h' and closes = %5$L::timestamptz - interval '2 hours' then '2h'
          else (extract(epoch from %5$L::timestamptz - closes) / 60)::float::text
        end, ' ' order by number)
      from unnest(%6$L::text[], %7$L::text[]) with ordinality choices (choice, result, number)
      cross join lateral public.answers_close_at(
        p_day => %1$L, p_start_time => %2$L, p_time_zone => %3$L, p_now => %4$L,
        p_lineup_when => split_part(choice, '/', 1),
        p_lineup_time => case when choice like 'day%%' then split_part(choice, '/', 2)::time end,
        p_lineup_hours => case when choice like 'hours%%' then split_part(choice, '/', 2)::integer end
      ) closes$$,
    words[1], words[2], words[3], words[5], words[4], (select words from lines where number = 1), words[6:]
  )),
  array_to_string(words[6:], ' '),
  format('LOCK-1: every choice for a game at %s on %s in %s, seen at %s', words[2], words[1], words[3], words[5])
)
from lines where number > 1 order by number;

select
  pg_temp.new_account('Aster') as aster, pg_temp.new_account('Bramble') as bramble, pg_temp.new_account('Kale') as kale,
  pg_temp.new_account() as unnamed, current_date + 30 as day, gen_random_uuid() as game, gen_random_uuid() as other
\gset
select pg_temp.new_team(:'aster') as falcons, pg_temp.new_team(:'kale') as herons \gset

-- A game's own time

select is(
  pg_temp.save(:'aster', :'falcons', :'game', :'day', start_time, choice) || ', ' || pg_temp.times(:'aster', :'game')
    || ', ' || pg_temp.settings(:'aster', :'game'),
  'ok, ' || pg_temp.should(:'day', start_time, 'America/Denver', closes) || ', '
    || jsonb_build_array(pg_temp.as_json(shown), pg_temp.as_json('day 08:00')),
  format('LOCK-1 %s: %s', requirement, what)
)
from (values
  (1, 'SCH-1', '19:00'::time, 'day_before 20:00', 'day_before 20:00', '-1 20:00', 'a new game can have its own time, the evening before'),
  (2, 'SCH-3', '19:00', 'day 12:00', 'day 12:00', '0 12:00', 'it can get another, on the day itself'),
  (3, 'SCH-3', '13:30', 'day 12:00', 'day 12:00', '120', 'it starts too early for that, so it''s 2 hours before'),
  (4, 'SCH-3', '19:00', 'hours_before 24', 'hours_before 24', '1440', 'it can be 24 hours before'),
  (5, 'SCH-3', '19:00', 'hours_before 1', 'hours_before 1', '60', 'it can be 1 hour before'),
  (6, 'SCH-3', '19:30', null, 'hours_before 1', '60', 'a change without the new arguments keeps the game''s own time'),
  (7, 'SCH-3', '19:30', 'team', 'team', '0 08:00', 'it can go back to the team''s time'),
  (8, 'SCH-3', '20:00', null, 'team', '0 08:00', 'then it stays with the team, also without the new arguments')
) changes (place, requirement, start_time, choice, shown, closes, what)
order by place;
select is(
  pg_temp.save(:'aster', :'falcons', :'game', :'day', '19:00', 'day_before 20:00') || ', '
    || pg_temp.save(:'aster', :'falcons', :'game', :'day'::date + 3, '19:00', choice) || ', ' || pg_temp.times(:'aster', :'game')
    || ', ' || (pg_temp.settings(:'aster', :'game') -> 0),
  'ok, ok, ' || pg_temp.should(:'day'::date + 3, '19:00', 'America/Denver', '-1 20:00') || ', ' || pg_temp.as_json('day_before 20:00'),
  format('LOCK-1 SCH-3: a game that moves to another day keeps its own time, counted from the new day, %s', what)
)
from (values (1, 'day_before 20:00', 'with the form as it was'), (2, null, 'without the new arguments')) ways (place, choice, what)
order by place;

-- Times that have passed. In Phoenix the clocks never change.

select pg_temp.new_team(:'aster', 'America/Phoenix') as crows, gen_random_uuid() as soon \gset
create function pg_temp.save_in(captain uuid, team text, game text, wait interval, choice text) returns text language sql as $$
  select pg_temp.save(captain, team, game, start::date, start::time, choice)
  from (select date_trunc('minute', now() + wait) at time zone 'America/Phoenix' as start) starts
$$;
create function pg_temp.before(wait interval, earlier interval) returns text language sql as $$
  select pg_temp.utc(date_trunc('minute', now() + wait) - earlier)
$$;
select is(
  pg_temp.save_in(:'aster', :'crows', game, wait, choice) || ', ' || pg_temp.times(:'aster', game),
  'ok, ' || coalesce('open until ' || pg_temp.before(wait, earlier), 'closed'),
  format('LOCK-1 SCH-1: with "%s", a new game in %s closes %s', choice, wait, coalesce(earlier || ' before', 'at once'))
)
from (values
  (interval '5 hours', 'hours_before 24', interval '2 hours'), (interval '150 minutes', 'hours_before 3', interval '2 hours'),
  (interval '150 minutes', 'hours_before 2', interval '2 hours'), (interval '90 minutes', 'hours_before 2', null),
  (interval '90 minutes', 'hours_before 1', interval '1 hour'), (interval '50 minutes', 'hours_before 1', null)
) cases (wait, choice, earlier)
cross join lateral (select gen_random_uuid()::text as game where wait is not null) games;
select is(
  concat_ws(
    ', ', pg_temp.save_in(:'aster', :'crows', :'soon', '90 minutes', 'hours_before 1'), pg_temp.save_in(:'aster', :'crows', :'soon', '90 minutes', 'hours_before 2'),
    pg_temp.times(:'aster', :'soon'), pg_temp.save_in(:'aster', :'crows', :'soon', '90 minutes', 'hours_before 1'), pg_temp.times(:'aster', :'soon')
  ),
  'ok, ok, closed, ok, closed', 'LOCK-1 LOCK-16: a new time for which it''s too late closes answers at once, and another one doesn''t open them again'
);

-- A new default

select is(
  pg_temp.save_team(:'aster', :'falcons', choice) || ', ' || (pg_temp.look(:'aster', format('get_team(p_team_id => %L)', :'falcons')) -> 'lineupTime')
    || ', ' || pg_temp.settings(:'aster', :'game'),
  'ok, '::text || pg_temp.as_json(choice) || ', ' || jsonb_build_array(pg_temp.as_json('day_before 20:00'), pg_temp.as_json(choice)),
  format('LOCK-1: a team can have "%s"', choice)
)
from unnest(array[
  'day 05:00', 'day 23:00', 'day_before 05:00', 'day_before 23:00', 'hours_before 1', 'hours_before 2', 'hours_before 3', 'hours_before 4',
  'hours_before 6', 'hours_before 12', 'hours_before 24', 'day 08:00'
]) with ordinality choices (choice, place)
order by place;

-- One game of each kind. Those that don't follow the team's time may not change at all.
create temp table kinds as
  select gen_random_uuid()::text as game, * from (values
    ('open', 'team', '19:00'::time), ('early', 'team', '09:00'), ('own', 'hours_before 3', '19:00'), ('locked', 'team', '18:00'),
    ('generated', 'team', '19:30'), ('generated, own', 'day 12:00', '19:30'), ('cancelled', 'team', '20:00'), ('begun', 'team', '21:00')
  ) kinds (kind, choice, start_time);
grant select on kinds to public;
create function pg_temp.game(which text) returns text language sql as $$ select game from kinds where kind = which $$;
select pg_temp.new_team(:'aster') as owls \gset
insert into public.team_members (team_id, user_id) values (:'owls', :'bramble');
select pg_temp.save(:'aster', :'owls', game, :'day', start_time, choice), pg_temp.save(:'kale', :'herons', :'other', :'day', '19:00', null) from kinds \g /dev/null
select pg_temp.lock(pg_temp.game('locked'), false), pg_temp.lock(pg_temp.game('generated'), true), pg_temp.lock(pg_temp.game('generated, own'), true),
  pg_temp.run(:'aster', format('cancel_game(p_game_id => %L)', pg_temp.game('cancelled'))) \g /dev/null
-- As if it was added long ago. Answers would still be open, if it hadn't started.
update public.games set starts_at = now() - interval '1 minute', answers_close_at = now() + interval '1 minute' where id::text = pg_temp.game('begun');
create temp table before as select kind, pg_temp.row_of(game) as stored from kinds;
select pg_temp.stored(:'herons') as herons_before, pg_temp.stored(:'owls') as owls_before \gset

select is(
  pg_temp.save_team(:'aster', :'owls', choice) || ', ' || (pg_temp.stored(:'owls') = :'owls_before'), 'ok, true',
  format('LOCK-1 TEAM-6: saving the team %s changes nothing', what)
)
from (values (null, 'without the new arguments'), ('day 08:00', 'with the same time')) ways (choice, what);

select pg_temp.save_team(:'aster', :'owls', 'day_before 20:00') as saved \gset
select is(:'saved'::text, 'ok', 'LOCK-1: the captain can change the team''s time once there are games');
select is(
  pg_temp.times(:'aster', pg_temp.game(kind)), pg_temp.should(:'day', start_time, 'America/Denver', '-1 20:00'),
  format('LOCK-1: a game at %s without its own time follows the team''s new time', start_time)
)
from kinds where kind in ('open', 'early');
select is(
  pg_temp.row_of(game), stored, format('LOCK-1 LOCK-16: a new time for the team doesn''t change a game that is %s', case kind when 'own' then 'open with its own time' else kind end)
)
from kinds join before using (kind) where kind in ('own', 'locked', 'generated, own', 'cancelled', 'begun');
select is(
  pg_temp.times(:'aster', pg_temp.game('generated')) || ', ' || (
    pg_temp.row_of(pg_temp.game('generated'))::jsonb #- '{0,would_close_at}' = (select stored from before where kind = 'generated')::jsonb #- '{0,would_close_at}'
  ),
  'closed, undo until ' || replace(pg_temp.should(:'day', '19:30', 'America/Denver', '-1 20:00'), 'open until ', '') || ', true',
  'LOCK-15 LOCK-16: for a lineup generated early, it only moves the time until which that can be undone'
);
select is(pg_temp.stored(:'herons'), :'herons_before', 'LOCK-1: other teams stay as they were');

-- The team's time zone

select is(
  pg_temp.save_team(:'aster', :'owls', null, 'Europe/London') || ', ' || pg_temp.times(:'aster', pg_temp.game('open')) || ', '
    || pg_temp.times(:'aster', pg_temp.game('own')) || ', ' || pg_temp.times(:'aster', pg_temp.game('locked')) || ', '
    || pg_temp.times(:'aster', pg_temp.game('generated, own')),
  concat_ws(
    ', ', 'ok', pg_temp.should(:'day', '19:00', 'Europe/London', '-1 20:00'), pg_temp.should(:'day', '19:00', 'Europe/London', '180'), 'closed',
    'closed, undo until ' || replace(pg_temp.should(:'day', '19:30', 'Europe/London', '0 12:00'), 'open until ', '')
  ),
  'TEAM-6 LOCK-1 LOCK-16: with a new time zone, the team''s and a game''s own time are on the clock there, and locked games stay locked'
);
select is(
  pg_temp.save_team(:'aster', :'owls', 'day 23:00', 'America/Denver') || ', ' || pg_temp.times(:'aster', pg_temp.game('open')) || ', '
    || pg_temp.times(:'aster', pg_temp.game('own')),
  concat_ws(
    ', ', 'ok', pg_temp.should(:'day', '19:00', 'America/Denver', '120'), pg_temp.should(:'day', '19:00', 'America/Denver', '180')
  ),
  'TEAM-6 LOCK-1: both can change at once, here to a time that is too late for the game'
);

-- A new default that has passed already

select gen_random_uuid() as later, gen_random_uuid() as sooner, gen_random_uuid() as undoable \gset
select pg_temp.save_team(:'aster', :'crows', 'hours_before 1', 'America/Phoenix'), pg_temp.save_in(:'aster', :'crows', :'later', '5 hours', 'team'),
  pg_temp.save_in(:'aster', :'crows', :'sooner', '90 minutes', 'team'), pg_temp.save_in(:'aster', :'crows', :'undoable', '90 minutes', 'team'),
  pg_temp.lock(:'undoable', true) \g /dev/null
select is(
  concat_ws(
    ', ', pg_temp.save_team(:'aster', :'crows', choice, 'America/Phoenix'), pg_temp.times(:'aster', :'later'), pg_temp.times(:'aster', :'sooner'),
    pg_temp.times(:'aster', :'undoable')
  ),
  'ok, open until ' || pg_temp.before('5 hours', earlier) || ', ' || after, format('LOCK-1 LOCK-15 LOCK-16 %s: %s', place, what)
)
from (values
  (1, 'hours_before 1', interval '1 hour', 'open until ' || pg_temp.before('90 minutes', '1 hour') || ', closed, undo until ' || pg_temp.before('90 minutes', '1 hour'), 'before the change'),
  (2, 'hours_before 6', '2 hours', 'closed, closed', 'a new time that has passed means 2 hours before, or at once, and then a lineup generated early can''t be undone anymore'),
  (3, 'hours_before 1', '1 hour', 'closed, closed', 'the old time again brings back neither')
) changes (place, choice, earlier, after, what)
order by place;

-- A game that has locked

select is(
  pg_temp.save(:'aster', :'owls', pg_temp.game(kind), :'day', start_time, 'hours_before 4') || ', ' || pg_temp.times(:'aster', pg_temp.game(kind)) || ', '
    || (pg_temp.settings(:'aster', pg_temp.game(kind)) -> 0) || ', '
    || (pg_temp.row_of(pg_temp.game(kind)) like '%"has_lineup": true%' and pg_temp.row_of(pg_temp.game(kind)) like '%' || to_json(now() - interval '1 minute')::text || '%'),
  concat('ok, closed', case when kind = 'generated' then ', undo until ' || replace(pg_temp.should(:'day', start_time, 'America/Denver', '240'), 'open until ', '') end,
    ', ', pg_temp.as_json('hours_before 4'), ', true'),
  format('LOCK-16 LOCK-15: a new time of its own keeps a game that is %s locked with its lineup', kind)
)
from (select row_to_json(k) ->> 'kind' as kind, start_time from kinds k where kind in ('locked', 'generated')) kinds;
select is(
  pg_temp.save(:'aster', :'owls', pg_temp.game('locked'), :'day'::date + 1, '18:00', null) || ', ' || pg_temp.times(:'aster', pg_temp.game('locked')),
  'ok, ' || pg_temp.should(:'day'::date + 1, '18:00', 'America/Denver', '240'), 'LOCK-1 SCH-3: on another day answers are open again, and the time it got while it was locked counts'
);

-- What can't be saved

select pg_temp.stored(:'owls') as before \gset
create temp table wrong as select choice from unnest(array[
  'day', 'day_before', 'hours_before', 'noon 08:00', 'day 08:30', 'day 08:00:30', 'day 24:00', 'day 3', 'hours_before 08:00', 'hours_before 0',
  'hours_before 25', 'hours_before -1', 'Day 08:00'
]) choice;
select is(
  pg_temp.save_team(:'aster', :'owls', choice) || ', ' || pg_temp.save(:'aster', :'owls', pg_temp.game('open'), :'day', '19:00', choice)
    || ', ' || (pg_temp.stored(:'owls') = :'before'),
  'ERROR invalid_lineup_time, ERROR invalid_game, true', format('LOCK-1: neither a team nor a game can have "%s"', choice)
)
from wrong;
select is(pg_temp.save_team(:'aster', :'owls', 'team'), 'ERROR invalid_lineup_time', 'LOCK-1: a team can''t have "as usual for the team"');
select is(
  pg_temp.run(:'aster', format('save_team(p_team_id => %L, p_name => ''Falcons'', p_time_zone => ''America/Denver'', %s)', :'owls', pair)) || ', '
    || pg_temp.run(:'aster', format(
      'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => ''19:00'', p_location => ''Gym'', p_opponent => null, p_notes => null, %s)',
      :'owls', pg_temp.game('open'), :'day', pair
    )) || ', ' || (pg_temp.stored(:'owls') = :'before'),
  'ERROR invalid_lineup_time, ERROR invalid_game, true', format('LOCK-1: nor both a time and hours, with %s', pair)
)
from (values
  ('p_lineup_when => ''day'', p_lineup_time => ''08:00'', p_lineup_hours => 3'), ('p_lineup_when => ''hours_before'', p_lineup_time => ''08:00'', p_lineup_hours => 3')
) calls (pair);
-- The tables refuse most of that too.
select matches(
  pg_temp.as_owner(format('update public.%s set %s where id = %L returning ''stored''', place, change, case place when 'teams' then :'owls' else pg_temp.game('open') end)),
  'violates (check|not-null) constraint', format('LOCK-1: the table %s can''t store %s', place, change)
)
from unnest(array['teams', 'games']) place cross join unnest(array[
  'lineup_when = ''day'', lineup_time = null, lineup_hours = null', 'lineup_when = ''day_before'', lineup_time = ''08:00'', lineup_hours = 3',
  'lineup_when = ''hours_before'', lineup_time = null, lineup_hours = null', 'lineup_when = ''hours_before'', lineup_time = ''08:00'', lineup_hours = 3',
  'lineup_when = null, lineup_time = ''08:00'', lineup_hours = null', 'lineup_when = ''noon'', lineup_time = ''08:00'', lineup_hours = null'
]) change;
select is(
  pg_temp.save(:'aster', :'owls', pg_temp.game(kind), :'day', '19:00', 'day 12:00'), refusal, format('LOCK-1: a game that is %s can''t get another time', kind)
)
from (values ('cancelled', 'ERROR game_cancelled'), ('begun', 'ERROR game_started')) games (kind, refusal);

-- Who can (QUAL-3)

select is(
  concat_ws(
    ', ', pg_temp.save_team(account, :'owls', 'day 12:00'), pg_temp.save(account, :'owls', pg_temp.game('open'), :'day', '19:00', 'day 12:00'),
    pg_temp.stored(:'owls') = :'before'
  ),
  format('ERROR %1$s, ERROR %1$s, t', refusal), format('QUAL-3: %s can''t change when lineups are generated', who)
)
from (values
  (:'bramble'::uuid, 'team_unavailable', 'a player'), (:'kale', 'team_unavailable', 'the captain of another team'),
  (:'unnamed', 'no_profile', 'someone without a profile'), (null, 'not_signed_in', 'a session without an account')
) people (account, refusal, who);

select * from finish();
rollback;
