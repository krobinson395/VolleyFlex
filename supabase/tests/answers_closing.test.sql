-- Until when players can answer: PREF-4, and LOCK-1, SCH-3 and TEAM-6 where they decide that.
-- See docs/design/schedule.md. When exactly answers close is in schedule_times.test.sql, and
-- everything else about answers is in answers.test.sql.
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

-- With `clears`, the call has the argument from part 2.
create function pg_temp.save(
  account uuid, team text, game text, day date, start_time time, clears boolean default null
) returns text language sql as $$
  select pg_temp.run(account, format(
    'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => %L, p_location => ''Main gym'', '
      'p_opponent => null, p_notes => null%s)',
    team, game, day, start_time, ', p_clears_answers => ' || clears::text
  ))
$$;
create function pg_temp.save_zone(captain uuid, team text, zone text) returns text language sql as $$
  select pg_temp.run(captain, format('save_team(p_team_id => %L, p_name => ''Falcons'', p_time_zone => %L)', team, zone))
$$;
create function pg_temp.answer(account uuid, game text, day date, first_choice text) returns text language sql as $$
  select pg_temp.run(account, format(
    'save_answer(p_game_id => %L, p_day => %L, p_is_coming => true, p_first_choice => %L, '
      'p_second_choice => ''fill'', p_willing_to_sub => false)', game, day, first_choice
  ))
$$;

-- As if some time has gone by: answers closed this long ago, or close this long from now.
create function pg_temp.close_in(game text, wait interval) returns text language sql as $$
  update public.games set answers_close_at = now() + wait where id::text = game returning 'waited'
$$;

-- What the team sees: whether answers are closed, how many are coming, and the player's own
-- first choice.
create function pg_temp.seen(account uuid, game text) returns text language sql as $$
  select case when result like 'ERROR%' then result else format(
    '%s, %s coming, %s', case when (result::jsonb ->> 'areAnswersClosed')::boolean then 'closed' else 'open' end,
    coalesce(jsonb_array_length(result::jsonb -> 'coming')::text, 'unknown'),
    coalesce(result::jsonb -> 'myAnswer' ->> 'firstChoice', 'no answer')
  ) end
  from pg_temp.run(account, format('get_game(p_game_id => %L)', game)) result
$$;

select no_plan();

select
  pg_temp.new_account('Aster') as aster, pg_temp.new_account('Bramble') as bramble, pg_temp.new_account('Clover') as clover,
  gen_random_uuid() as game, gen_random_uuid() as moved, gen_random_uuid() as begun, gen_random_uuid() as kept,
  gen_random_uuid() as sooner, gen_random_uuid() as late, current_date + 30 as day
\gset
select pg_temp.new_team(:'aster', 'Falcons') as falcons \gset
insert into public.team_members (team_id, user_id) values (:'falcons', :'bramble'), (:'falcons', :'clover');
select pg_temp.save(:'aster', :'falcons', game, :'day', '19:00')
from (values (:'game'), (:'moved'), (:'begun'), (:'kept')) games (game) \g /dev/null

-- From the closing time on, nobody can answer, by the database's own clock

-- A minute, because the clock goes on while these tests run.
select is(
  pg_temp.close_in(:'game', '1 minute') || ', ' || pg_temp.answer(:'bramble', :'game', :'day', 'setter') || ', '
    || pg_temp.answer(:'bramble', :'game', :'day', 'outside') || ', ' || pg_temp.seen(:'bramble', :'game'),
  'waited, ok, ok, open, 1 coming, outside', 'PREF-4 LOCK-1: shortly before answers close, a player can still answer, and change it'
);
select is(
  pg_temp.close_in(:'game', wait) || ', ' || pg_temp.answer(:'bramble', :'game', :'day', 'middle') || ', '
    || pg_temp.answer(:'clover', :'game', :'day', 'setter') || ', ' || pg_temp.answer(:'aster', :'game', :'day', 'setter')
    || ', ' || pg_temp.seen(:'bramble', :'game') || ', ' || pg_temp.seen(:'clover', :'game'),
  'waited, ERROR answers_closed, ERROR answers_closed, ERROR answers_closed, closed, 1 coming, outside, closed, 1 coming, no answer',
  format('PREF-4 LOCK-1: %s, nobody can change an answer or give a first one, not even the captain, and the last one counts', what)
)
from (values
  (interval '0', 'exactly when answers close'), (interval '-1 second', 'one second later'), (interval '-1 day', 'a day later')
) waits (wait, what);
select pg_temp.answer(:'bramble', :'begun', :'day', 'setter') \g /dev/null
update public.games set starts_at = now(), answers_close_at = now() - interval '2 hours' where id = :'begun';
select is(
  pg_temp.answer(:'bramble', :'begun', :'day', 'middle') || ', ' || pg_temp.seen(:'bramble', :'begun'),
  'ERROR answers_closed, closed, 1 coming, setter', 'PREF-4: a game that has started has closed answers'
);

-- Moving a game after answers have closed (SCH-3)

select pg_temp.answer(:'bramble', :'moved', :'day', 'setter'), pg_temp.close_in(:'moved', '-1 minute') \g /dev/null
select is(
  pg_temp.save(:'aster', :'falcons', :'moved', :'day', '21:30') || ', ' || pg_temp.seen(:'bramble', :'moved') || ', '
    || pg_temp.answer(:'bramble', :'moved', :'day', 'middle'),
  'ok, closed, 1 coming, setter, ERROR answers_closed',
  'SCH-3 PREF-4: a later time on the same day keeps the answers, and they stay closed'
);
select is(
  pg_temp.save(:'aster', :'falcons', :'moved', :'day'::date + 1, '19:00') || ', ' || pg_temp.seen(:'bramble', :'moved'),
  'ERROR clears_answers, closed, 1 coming, setter', 'SCH-3: another day still needs the captain''s "yes"'
);
select is(
  pg_temp.save(:'aster', :'falcons', :'moved', :'day'::date + 1, '19:00', true) || ', ' || pg_temp.seen(:'bramble', :'moved') || ', '
    || pg_temp.answer(:'bramble', :'moved', :'day', 'middle') || ', ' || pg_temp.answer(:'bramble', :'moved', :'day'::date + 1, 'middle')
    || ', ' || pg_temp.seen(:'bramble', :'moved'),
  'ok, open, 0 coming, no answer, ERROR day_changed, ok, open, 1 coming, middle',
  'SCH-3 PREF-4: with it, answers are cleared and open again for the new day'
);

-- A new time zone, where the clocks never change.

create function pg_temp.there(moment timestamptz) returns timestamp language sql as $$
  select moment at time zone 'America/Phoenix'
$$;
select date_trunc('minute', now()) + interval '3 hours' as start \gset
select pg_temp.there(:'start')::date as start_day \gset
select pg_temp.save_zone(:'aster', :'falcons', 'America/Phoenix') \g /dev/null
-- As if it was added earlier: it starts in 3 hours, and answers close in an hour.
update public.games set day = :'start_day', start_time = pg_temp.there(:'start')::time, starts_at = :'start',
  answers_close_at = :'start'::timestamptz - interval '2 hours'
where id = :'kept';
select is(
  pg_temp.answer(:'bramble', :'kept', :'start_day', 'setter') || ', ' || pg_temp.seen(:'bramble', :'kept'),
  'ok, open, 1 coming, setter', 'LOCK-1 PREF-4: more than 2 hours before the start, a player can answer'
);
-- It is 2 hours later in Panama, so it now starts in an hour.
select is(
  pg_temp.save_zone(:'aster', :'falcons', 'America/Panama') || ', ' || pg_temp.seen(:'bramble', :'kept') || ', '
    || pg_temp.answer(:'bramble', :'kept', :'start_day', 'middle'),
  'ok, closed, 1 coming, setter, ERROR answers_closed',
  'TEAM-6 LOCK-1 PREF-4: a new time zone can close answers right away, with the ones that are there'
);
select is(
  pg_temp.save_zone(:'aster', :'falcons', 'Pacific/Honolulu') || ', ' || pg_temp.seen(:'bramble', :'kept') || ', '
    || pg_temp.answer(:'bramble', :'kept', :'start_day', 'middle'),
  'ok, closed, 1 coming, setter, ERROR answers_closed',
  'TEAM-6 SCH-3 PREF-4: once closed, another time zone doesn''t open them again, even if the game starts hours later there'
);
select is(
  pg_temp.save(:'aster', :'falcons', :'sooner', :'day', '19:00') || ', ' || pg_temp.answer(:'bramble', :'sooner', :'day', 'setter')
    || ', ' || pg_temp.save_zone(:'aster', :'falcons', 'Europe/London') || ', ' || pg_temp.seen(:'bramble', :'sooner') || ', '
    || pg_temp.answer(:'bramble', :'sooner', :'day', 'middle') || ', ' || pg_temp.seen(:'bramble', :'sooner'),
  'ok, ok, ok, open, 1 coming, setter, ok, open, 1 coming, middle',
  'TEAM-6 PREF-4: long before a game, a new time zone keeps the answers, and they can still change'
);

-- A game that is added less than 2 hours before the start (LOCK-1)

select date_trunc('minute', now()) + interval '100 minutes' as start \gset
select is(
  pg_temp.save_zone(:'aster', :'falcons', 'America/Phoenix') || ', '
    || pg_temp.save(:'aster', :'falcons', :'late', pg_temp.there(:'start')::date, pg_temp.there(:'start')::time) || ', '
    || pg_temp.seen(:'bramble', :'late') || ', ' || pg_temp.answer(:'bramble', :'late', pg_temp.there(:'start')::date, 'setter'),
  'ok, ok, closed, 0 coming, no answer, ERROR answers_closed',
  'LOCK-1 PREF-4: a game that is added less than 2 hours before it starts never takes answers'
);

-- The days when the clocks change in Denver. When exactly answers close then is in
-- schedule_times.test.sql.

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
select pg_temp.save_zone(:'aster', :'falcons', 'America/Denver') \g /dev/null
create function pg_temp.over_change(captain uuid, player uuid, team text, day date) returns text language plpgsql as $$
declare
  game text := gen_random_uuid();
begin
  return concat_ws(
    ', ', pg_temp.save(captain, team, game, day, '02:30'), pg_temp.answer(player, game, day - 1, 'setter'),
    pg_temp.answer(player, game, day, 'setter'), pg_temp.save(captain, team, game, day, '01:30'), pg_temp.seen(player, game),
    pg_temp.save(captain, team, game, day, '00:00'), pg_temp.seen(player, game),
    pg_temp.save(captain, team, game, day - 1, '23:59'), pg_temp.seen(player, game)
  );
end $$;
select is(
  pg_temp.over_change(:'aster', :'bramble', :'falcons', day),
  'ok, ERROR day_changed, ok, ok, open, 1 coming, setter, ok, open, 1 coming, setter, ERROR clears_answers, open, 1 coming, setter',
  format('SCH-3 PREF-4 TEAM-6: on the day the clocks go %s, any time that day keeps the answers, and a minute earlier is another day', what)
)
from (values (:'spring'::date, 'forward'), (:'autumn', 'back')) days (day, what);

select * from finish();
rollback;
