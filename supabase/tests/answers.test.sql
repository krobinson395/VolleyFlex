-- Players' answers, in docs/design/schedule.md: who can give one and who sees what, what an
-- answer can be, and what happens to answers when the game or the team changes (PREF-1 to
-- PREF-5, SCH-3). Until when someone can answer is in answers_closing.test.sql. Two people
-- at the same moment need two connections, so that is in answers-same-moment.spec.ts.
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

-- As the database's owner, so that a missing table or column is a failed test and doesn't
-- stop the others.
create function pg_temp.as_owner(query text) returns text language sql as $$
  select pg_temp.visit(query, current_user::text)
$$;

-- With `clears`, the call has the argument from part 2.
create function pg_temp.save(
  account uuid, team text, game text, day date default current_date + 30, start_time time default '19:00',
  location text default 'Main gym', clears boolean default null
) returns text language sql as $$
  select pg_temp.run(account, format(
    'save_game(p_team_id => %L, p_game_id => %L, p_day => %L, p_start_time => %L, p_location => %L, '
      'p_opponent => null, p_notes => null%s)',
    team, game, day, start_time, location, ', p_clears_answers => ' || clears::text
  ))
$$;
-- Named arguments, because that is how the API passes them.
create function pg_temp.answering(
  game text, day text, is_coming text, first_choice text, second_choice text, willing_to_sub text
) returns text language sql as $$
  select format(
    'save_answer(p_game_id => %L, p_day => %L, p_is_coming => %L, p_first_choice => %L, '
      'p_second_choice => %L, p_willing_to_sub => %L)',
    game, day, is_coming, first_choice, second_choice, willing_to_sub
  )
$$;
create function pg_temp.answer(
  account uuid, game text, is_coming boolean, first_choice text default null, second_choice text default null,
  willing_to_sub boolean default false, day date default current_date + 30
) returns text language sql as $$
  select pg_temp.run(
    account, pg_temp.answering(game, day::text, is_coming::text, first_choice, second_choice, willing_to_sub::text)
  )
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
-- What part 2 adds to a game. The rest is in schedule.test.sql.
create function pg_temp.answers(account uuid, game text) returns jsonb language sql as $$
  select result - array[
    'id', 'teamId', 'teamName', 'timeZone', 'isCaptain', 'day', 'startTime', 'startsAt', 'answersCloseAt',
    'areAnswersClosed', 'location', 'opponent', 'notes', 'isCancelled', 'hasStarted'
  ] from pg_temp.game(account, game) result
$$;

-- What is stored for a game, such as 'Bramble setter fill false, Clover not coming'. If
-- there is no such table, this is an error, which is never the same as before.
create function pg_temp.stored(game text) returns text language sql as $$
  select case when result like 'ERROR%' then result || random() else result end
  from pg_temp.as_owner(format(
    'select coalesce(string_agg(
       p.display_name || case
         when a.is_coming then concat_ws('' '', '''', a.first_choice, coalesce(a.second_choice, ''-''), a.willing_to_sub::text)
         when a.first_choice is null and a.second_choice is null and not a.willing_to_sub then '' not coming''
         else '' not coming, but with choices''
       end, '', '' order by p.display_name
     ), ''nothing'')
     from public.game_answers a join public.profiles p using (user_id) where a.game_id = %L', game
  )) result
$$;
-- Everything about them, also when they were given.
create function pg_temp.exactly(game text) returns text language sql as $$
  select case when result like 'ERROR%' then result || random() else result end
  from pg_temp.as_owner(format(
    'select coalesce(jsonb_agg(to_jsonb(a) order by a.user_id), ''[]'') from public.game_answers a where a.game_id = %L', game
  )) result
$$;
-- As if everything so far was answered an hour earlier. The clock stands still inside a test.
create function pg_temp.pass_an_hour() returns text language sql as $$
  select pg_temp.as_owner(
    'with aged as (
       update public.game_answers a set answered_at = answered_at - interval ''1 hour''
       from public.teams t where t.id = a.team_id and t.created_at = now() returning 1
     ) select count(*) from aged'
  )
$$;

-- Adds a player. The roster goes by when they joined.
create function pg_temp.add(team text, account uuid, place integer) returns void language sql as $$
  insert into public.team_members (team_id, user_id, joined_at)
  values (team::uuid, account, now() + make_interval(secs => place))
$$;
create function pg_temp.player_id(team text, account uuid) returns uuid language sql as $$
  select player_id from public.team_members where team_id::text = team and user_id = account
$$;

select no_plan();

select
  pg_temp.new_account('Aster') as aster, pg_temp.new_account('Bramble') as bramble,
  pg_temp.new_account('Clover') as clover, pg_temp.new_account('Dahlia') as dahlia,
  pg_temp.new_account('Elder') as elder, pg_temp.new_account('Fern') as fern, pg_temp.new_account() as unnamed,
  gen_random_uuid() as nowhere, gen_random_uuid() as first, gen_random_uuid() as second,
  gen_random_uuid() as called_off, gen_random_uuid() as closed, gen_random_uuid() as elsewhere
\gset
-- Bramble is on both teams, and Fern was on the first one until now.
select pg_temp.new_team(:'aster', 'Falcons') as falcons, pg_temp.new_team(:'dahlia', 'Herons') as herons \gset
select pg_temp.add(:'falcons', :'bramble', 1), pg_temp.add(:'falcons', :'clover', 2),
  pg_temp.add(:'falcons', :'elder', 3), pg_temp.add(:'falcons', :'fern', 4), pg_temp.add(:'herons', :'bramble', 1) \g /dev/null
select pg_temp.save(:'aster', :'falcons', :'first'), pg_temp.save(:'aster', :'falcons', :'second', current_date + 31),
  pg_temp.save(:'dahlia', :'herons', :'elsewhere') \g /dev/null

-- Before anyone has answered

select is(
  pg_temp.answers(account, :'first'),
  jsonb_build_object(
    'playerCount', 5, 'myAnswer', null, 'lastChoices', null, 'coming', '[]'::jsonb, 'notComing', '[]'::jsonb,
    'lineupState', null, 'myPlace', null, 'lineup', null,
    'noAnswer', jsonb_build_array(
      jsonb_build_object('name', 'Aster', 'isYou', account = :'aster'),
      jsonb_build_object('name', 'Bramble', 'isYou', account = :'bramble'),
      '{"name": "Clover", "isYou": false}'::jsonb, '{"name": "Elder", "isYou": false}'::jsonb,
      '{"name": "Fern", "isYou": false}'::jsonb
    )
    -- Only the captain gets these. See lineups.md and locking.md in docs/design.
  ) || case when account = :'aster' then '{"haveNumbersChanged": false, "undoUntil": null,
    "lineupTime": null, "teamLineupTime": {"when": "day", "time": "08:00", "hours": null}}'::jsonb else '{}' end,
  format('PREF-1 PREF-5: without answers, %s sees everyone under "No answer yet", in the order of the roster', who)
)
from (values (:'aster'::uuid, 'the captain'), (:'bramble', 'a player')) people (account, who);
select is(
  pg_temp.answer(:'fern', :'first', true, 'libero', 'middle') || ', '
    || pg_temp.run(:'aster', format('remove_player(p_team_id => %L, p_player_id => %L)', :'falcons', pg_temp.player_id(:'falcons', :'fern'))),
  'ok, ok', 'PREF-1: someone answers, and is then removed'
);

-- Answering, and who sees what (PREF-5). Whole answers are compared, so that anything extra fails.

select is(
  pg_temp.answer(:'bramble', :'first', true, 'setter', 'fill') || ', ' || pg_temp.answer(:'aster', :'first', true, 'fill')
    || ', ' || pg_temp.answer(:'clover', :'first', false),
  'ok, ok, ok', 'PREF-1 PREF-2: players and the captain can say whether they''re coming, and get nothing back'
);
select is(
  pg_temp.stored(:'first'), 'Aster fill - false, Bramble setter fill false, Clover not coming', 'PREF-1 PREF-2: their answers are stored'
);
select is(
  pg_temp.answers(:'aster', :'first'),
  '{
    "playerCount": 4,
    "myAnswer": {"isComing": true, "firstChoice": "fill", "secondChoice": null, "willingToSub": false},
    "lastChoices": {"firstChoice": "fill", "secondChoice": null, "willingToSub": false},
    "coming": [
      {"name": "Aster", "isYou": true, "firstChoice": "fill", "secondChoice": null, "willingToSub": false},
      {"name": "Bramble", "isYou": false, "firstChoice": "setter", "secondChoice": "fill", "willingToSub": false}
    ],
    "notComing": [{"name": "Clover", "isYou": false}],
    "noAnswer": [{"name": "Elder", "isYou": false}],
    "lineupState": null, "myPlace": null, "lineup": null, "haveNumbersChanged": false, "undoUntil": null,
    "lineupTime": null, "teamLineupTime": {"when": "day", "time": "08:00", "hours": null}
  }',
  'PREF-5: the captain sees the three lists, and the choices of everyone who is coming'
);
select is(
  pg_temp.answers(account, :'first'),
  format('{
    "playerCount": 4, "myAnswer": %s, "lastChoices": %s,
    "coming": [{"name": "Aster", "isYou": false}, {"name": "Bramble", "isYou": %s}],
    "notComing": [{"name": "Clover", "isYou": %s}], "noAnswer": [{"name": "Elder", "isYou": %s}],
    "lineupState": null, "myPlace": null, "lineup": null
  }', answer, choices, (account = :'bramble')::text, (account = :'clover')::text, (account = :'elder')::text)::jsonb,
  format('PREF-5: a player who %s sees the three lists, and nobody''s choices but their own answer', what)
)
from (values
  (
    :'bramble'::uuid, 'is coming', '{"isComing": true, "firstChoice": "setter", "secondChoice": "fill", "willingToSub": false}',
    '{"firstChoice": "setter", "secondChoice": "fill", "willingToSub": false}'
  ),
  (:'clover', 'isn''t coming', '{"isComing": false, "firstChoice": null, "secondChoice": null, "willingToSub": false}', 'null'),
  (:'elder', 'hasn''t answered', 'null', 'null')
) people (account, what, answer, choices);
select is(
  (
    select jsonb_agg(jsonb_build_array(item -> 'isComing', item -> 'comingCount') order by place)
    from jsonb_array_elements(case jsonb_typeof(games) when 'array' then games else '[]' end) with ordinality list (item, place)
  ),
  format('[[%s, 2], [null, 0]]', is_coming)::jsonb,
  format('PREF-1: the list of games has the own answer of someone who %s, and how many are coming', what)
)
from (values
  (:'aster'::uuid, 'is coming', 'true'), (:'clover', 'isn''t coming', 'false'), (:'elder', 'hasn''t answered', 'null')
) people (account, what, is_coming)
cross join lateral pg_temp.games(account, :'falcons') games;
select is(
  (
    select string_agg(distinct found[1], ', ')
    from regexp_matches(outputs, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'g') found
    where found[1] not in (:'falcons', :'first', :'second')
  ),
  null, format('PREF-5 ACC-5: %s gets no ID of anyone', who)
)
from (values (:'aster'::uuid, 'the captain'), (:'bramble', 'a player')) people (account, who)
cross join lateral concat(pg_temp.game(account, :'first'), pg_temp.games(account, :'falcons')) outputs;
select is(
  coalesce(pg_temp.game(account, :'first')::text, 'null') || ', ' || coalesce(pg_temp.games(account, :'falcons')::text, 'null'),
  'null, null', format('PREF-5 TEAM-7: %s sees nothing of a game with answers', who)
)
from (values (:'dahlia'::uuid, 'the captain of another team'), (:'fern', 'someone who was removed')) people (account, who);

-- What an answer can be (PREF-2). The rules are the same as in pickup.

create temp table positions (name text);
insert into positions values ('setter'), ('outside'), ('middle'), ('opposite'), ('libero');
select is(
  (
    select string_agg(concat_ws(' ', first, second), ', ') from (
      select a.name as first, b.name as second from positions a join positions b on a.name <> b.name
      union all select name, 'fill' from positions
      union all select 'fill', null
    ) choices
    where pg_temp.answer(:'bramble', :'first', true, first, second) || ', ' || pg_temp.stored(:'first')
      <> format('ok, Aster fill - false, Bramble %s %s false, Clover not coming', first, coalesce(second, '-'))
  ),
  null, 'PREF-2: any position goes with any other one or with Fill as the second choice, and Fill stands alone'
);
select pg_temp.answer(:'bramble', :'first', true, 'setter', 'fill') \g /dev/null
select pg_temp.exactly(:'first') as before \gset
select is(
  pg_temp.run(:'bramble', pg_temp.answering(:'first', (current_date + 30)::text, is_coming, first, second, 'false')),
  'ERROR invalid_answer', format('PREF-1 PREF-2: %s is refused', what)
)
from (values
  (null, 'setter', 'fill', 'neither coming nor not coming'), ('true', null, null, 'coming without choices'),
  ('true', null, 'setter', 'no first choice'), ('true', 'setter', null, 'a position without a second choice'),
  ('true', 'setter', 'setter', 'the same position twice'), ('true', 'fill', 'setter', 'Fill with a position'),
  ('true', 'fill', 'fill', 'Fill twice'), ('true', 'Setter', 'fill', 'a position with a capital'),
  ('true', 'setter', 'bench', 'an unknown second choice'), ('true', 'bench', 'fill', 'an unknown first choice'),
  ('true', '', '', 'empty choices'), ('true', 'setter', '', 'an empty second choice')
) mistakes (is_coming, first, second, what);
select is(pg_temp.exactly(:'first'), :'before', 'PREF-2: none of them changed the answer that was there');
select is(
  pg_temp.answer(:'elder', :'first', false, first, second, sub) || ', ' || pg_temp.stored(:'first'),
  'ok, Aster fill - false, Bramble setter fill false, Clover not coming, Elder not coming',
  format('PREF-1: "not coming" stores no choices, also with %s', what)
)
from (values
  ('setter', 'fill', true, 'good ones'), ('fill', 'fill', true, 'wrong ones'), ('bench', '', null, 'unknown ones')
) sent (first, second, sub, what);

-- Changing an answer (PREF-4)

select is(
  pg_temp.answer(:'elder', :'first', true, 'middle', 'libero') || ', ' || pg_temp.answer(:'bramble', :'first', false) || ', '
    || pg_temp.answer(:'bramble', :'first', false) || ', ' || pg_temp.stored(:'first'),
  'ok, ok, ok, Aster fill - false, Bramble not coming, Clover not coming, Elder middle libero false',
  'PREF-4: an answer can change both ways, and the same one can be sent again'
);
select is(
  pg_temp.answers(:'bramble', :'first') -> 'myAnswer',
  '{"isComing": false, "firstChoice": null, "secondChoice": null, "willingToSub": false}',
  'PREF-1: nothing is left of the choices of someone who can''t come anymore'
);

-- Who is refused, and what comes first

select is(
  pg_temp.save(:'aster', :'falcons', :'called_off') || ', ' || pg_temp.save(:'aster', :'falcons', :'closed') || ', '
    || pg_temp.answer(:'bramble', :'called_off', true, 'setter', 'fill') || ', '
    || pg_temp.run(:'aster', format('cancel_game(p_game_id => %L)', :'called_off')),
  'ok, ok, ok, ok', 'SCH-4 PREF-1: a game with an answer can be cancelled'
);
update public.games set answers_close_at = now() where id in (:'called_off', :'closed');
select pg_temp.exactly(:'first') as before, pg_temp.exactly(:'called_off') as before_called_off \gset
-- Each breaks its own rule and as many later ones as it can.
select is(
  pg_temp.run(account, pg_temp.answering(game, (current_date + days)::text, 'true', 'fill', 'fill', 'false')), 'ERROR ' || refusal,
  format('PREF-1 PREF-4 QUAL-3: %s comes before the refusals after it, for %s', refusal, what)
)
from (values
  (null::uuid, :'called_off', 9, 'not_signed_in', 'a session without an account'),
  (:'unnamed', :'called_off', 9, 'no_profile', 'someone without a profile'),
  (:'dahlia', :'called_off', 9, 'game_unavailable', 'the captain of another team'),
  (:'fern', :'called_off', 9, 'game_unavailable', 'someone who was removed'),
  (:'fern', :'first', 30, 'game_unavailable', 'someone who was removed, on the right day'),
  (:'aster', :'elsewhere', 9, 'game_unavailable', 'another team''s game'),
  (:'aster', :'nowhere', 9, 'game_unavailable', 'a made-up game'),
  (:'aster', null, 9, 'game_unavailable', 'no game'),
  (:'bramble', :'called_off', 9, 'game_cancelled', 'a cancelled game'),
  (:'bramble', :'closed', 9, 'answers_closed', 'a game whose answers are closed'),
  (:'bramble', :'first', 31, 'day_changed', 'the day after'),
  (:'bramble', :'first', 29, 'day_changed', 'the day before'),
  (:'bramble', :'first', 30, 'invalid_answer', 'choices that aren''t right')
) mistakes (account, game, days, refusal, what);
select matches(
  pg_temp.run(:'bramble', pg_temp.answering(:'first', null, 'true', 'setter', 'fill', 'false')),
  '^ERROR (day_changed|invalid_answer)$', 'SCH-3: an answer has to say for which day it is'
);
select is(
  pg_temp.exactly(:'first') || pg_temp.exactly(:'called_off') || pg_temp.stored(:'closed'),
  :'before' || :'before_called_off' || 'nothing', 'PREF-4 QUAL-3: none of them changed anything'
);
select is(
  pg_temp.visit('select public.' || pg_temp.answering(:'first', (current_date + 30)::text, 'false', null, null, 'false'), 'anon'),
  'ERROR permission denied for function save_answer', 'QUAL-3: visitors can''t run save_answer'
);
select is(
  pg_temp.visit(query, as_role, account),
  'ERROR permission denied for table game_answers', format('PREF-5 QUAL-3: %s can''t %s the table itself', who, split_part(query, ' ', 1))
)
from (values
  ('anon', null::uuid, 'visitors'), ('authenticated', :'aster', 'the captain'), ('authenticated', :'bramble', 'a player')
) roles (as_role, account, who)
cross join (values
  ('select first_choice from public.game_answers'), ('insert into public.game_answers default values'),
  ('update public.game_answers set is_coming = false'), ('delete from public.game_answers')
) queries (query);

-- Cancelling keeps the answers

select is(
  pg_temp.answers(:'elder', :'called_off'),
  '{
    "playerCount": 4, "myAnswer": null,
    "lastChoices": {"firstChoice": "middle", "secondChoice": "libero", "willingToSub": false},
    "coming": [{"name": "Bramble", "isYou": false}], "notComing": [],
    "noAnswer": [{"name": "Aster", "isYou": false}, {"name": "Clover", "isYou": false}, {"name": "Elder", "isYou": true}],
    "lineupState": null, "myPlace": null, "lineup": null
  }',
  'SCH-4 PREF-5: the team still sees who had answered for a cancelled game'
);

-- What someone chose last time (PREF-2)

select pg_temp.new_account('Gorse') as gorse, gen_random_uuid() as third \gset
select pg_temp.add(:'falcons', :'gorse', 5), pg_temp.add(:'herons', :'gorse', 5),
  pg_temp.save(:'aster', :'falcons', :'third', current_date + 5) \g /dev/null
-- Such as 'setter fill false'. Any other key shows up too.
create function pg_temp.last_choices(account uuid, game text) returns text language sql as $$
  select case
    when look ? 'error' then look ->> 'error'
    when not look ? 'lastChoices' then 'not there'
    when jsonb_typeof(look -> 'lastChoices') = 'null' then 'none'
    else concat_ws(
      ' ', look -> 'lastChoices' ->> 'firstChoice', coalesce(look -> 'lastChoices' ->> 'secondChoice', '-'),
      look -> 'lastChoices' ->> 'willingToSub',
      nullif(((look -> 'lastChoices') - array['firstChoice', 'secondChoice', 'willingToSub'])::text, '{}')
    )
  end
  from pg_temp.game(account, game) look
$$;
select is(
  pg_temp.answer(:'gorse', :'elsewhere', true, 'opposite', 'libero') || ', ' || pg_temp.last_choices(:'gorse', :'first'),
  'ok, none', 'PREF-2: choices for another team don''t count as the last ones, and neither do those of teammates'
);
select is(
  pg_temp.answer(:'gorse', :'first', true, 'outside', 'middle') || ', ' || pg_temp.last_choices(:'gorse', :'second'),
  'ok, outside middle false', 'PREF-2: the last choices are there for the next game'
);
select pg_temp.pass_an_hour() \g /dev/null
select is(
  pg_temp.answer(:'gorse', :'third', true, 'libero', 'fill', day => current_date + 5) || ', ' || pg_temp.last_choices(:'gorse', :'second'),
  'ok, libero fill false', 'PREF-2: they come from the latest answer, also when that game is earlier'
);
select pg_temp.pass_an_hour() \g /dev/null
select is(
  pg_temp.answer(:'gorse', :'second', false, day => current_date + 31) || ', ' || pg_temp.last_choices(:'gorse', :'second'),
  'ok, libero fill false', 'PREF-1 PREF-2: a later "not coming" doesn''t count as the last choices'
);
select pg_temp.pass_an_hour() \g /dev/null
select is(
  pg_temp.answer(:'gorse', :'first', true, 'outside', 'setter') || ', ' || pg_temp.last_choices(:'gorse', :'second'),
  'ok, outside setter false', 'PREF-2 PREF-4: changing an older answer makes it the latest'
);
select pg_temp.pass_an_hour() \g /dev/null
select is(
  pg_temp.answer(:'gorse', :'first', false) || ', ' || pg_temp.last_choices(:'gorse', :'second'),
  'ok, libero fill false', 'PREF-1 PREF-2: once that says "not coming", the one before counts again'
);
select is(
  pg_temp.last_choices(:'gorse', :'elsewhere'), 'opposite libero false', 'PREF-2: on the other team, the choices are still those from there'
);

-- Moving a game (SCH-3)

select gen_random_uuid() as untouched, gen_random_uuid() as moving \gset
select is(
  pg_temp.save(:'aster', :'falcons', :'untouched') || ', '
    || pg_temp.save(:'aster', :'falcons', :'untouched', current_date + 33) || ', '
    || pg_temp.save(:'aster', :'falcons', :'untouched', current_date + 34, clears => false) || ', '
    || pg_temp.save(:'aster', :'falcons', :'untouched', current_date + 35, clears => true) || ', '
    || (pg_temp.game(:'aster', :'untouched') ->> 'day'),
  'ok, ok, ok, ok, ' || (current_date + 35), 'SCH-3: a game without answers moves to another day with or without the new argument'
);
select pg_temp.save(:'aster', :'falcons', :'moving'), pg_temp.answer(:'clover', :'moving', false) \g /dev/null
create function pg_temp.when_and_where(account uuid, game text) returns text language sql as $$
  select concat_ws(' ', look ->> 'day', look ->> 'startTime', look ->> 'location') from pg_temp.game(account, game) look
$$;
select pg_temp.exactly(:'moving') as before \gset
select is(
  pg_temp.save(:'aster', :'falcons', :'moving', current_date + 31, '18:15', 'New gym', clears) || ', '
    || pg_temp.when_and_where(:'aster', :'moving') || ', ' || pg_temp.exactly(:'moving'),
  'ERROR clears_answers, ' || (current_date + 30) || ' 19:00 Main gym, ' || :'before',
  format('SCH-3: with one answer, even "not coming", another day is refused and changes nothing, %s', what)
)
from (values (null::boolean, 'without the new argument'), (false, 'and when it is false')) arguments (clears, what);
select is(
  pg_temp.answer(:'bramble', :'moving', true, 'setter', 'fill') || ', ' || pg_temp.answer(:'elder', :'moving', true, 'fill'),
  'ok, ok', 'SCH-3: more players answer'
);
select pg_temp.pass_an_hour() \g /dev/null
select pg_temp.exactly(:'moving') as before \gset
select is(
  pg_temp.save(:'aster', :'falcons', :'moving', current_date + 30, start_time, location, clears) || ', '
    || pg_temp.when_and_where(:'aster', :'moving') || ', ' || pg_temp.exactly(:'moving'),
  format('ok, %s %s %s, %s', current_date + 30, to_char(start_time, 'HH24:MI'), location, :'before'),
  format('SCH-3: %s keeps every answer as it was', what)
)
from (values
  (1, time '18:15', 'Main gym', null::boolean, 'another time on the same day'),
  (2, '18:15', 'New gym', false, 'another place'),
  (3, '09:30', 'Side gym', true, 'another time and place, even with the captain''s "yes",')
) changes (place, start_time, location, clears, what)
order by place;
select is(
  pg_temp.save(:'aster', :'falcons', game, current_date + days, '19:00', location), 'ERROR ' || refusal,
  format('SCH-3: %s comes before clears_answers', refusal)
)
from (values
  (:'called_off', 31, 'Gym', 'game_cancelled'), (:'moving', 31, '...', 'invalid_game'),
  (:'moving', -9, 'Gym', 'start_in_past'), (:'moving', 999, 'Gym', 'start_too_far')
) mistakes (game, days, location, refusal);
select is(
  pg_temp.save(:'bramble', :'falcons', :'moving', current_date + 31, clears => true) || ', '
    || pg_temp.save(:'dahlia', :'herons', :'moving', current_date + 31, clears => true) || ', ' || pg_temp.exactly(:'moving'),
  'ERROR team_unavailable, ERROR game_unavailable, ' || :'before',
  'SCH-2 QUAL-3: only the captain can clear the answers'
);
select pg_temp.exactly(:'first') as others \gset
select is(
  pg_temp.save(:'aster', :'falcons', :'moving', current_date + 31, clears => true) || ', '
    || pg_temp.when_and_where(:'elder', :'moving') || ', ' || pg_temp.stored(:'moving'),
  'ok, ' || (current_date + 31) || ' 19:00 Main gym, nothing', 'SCH-3: with the captain''s "yes", another day clears all of them'
);
select is(
  pg_temp.answers(:'aster', :'moving') - array['playerCount', 'myAnswer', 'lastChoices'],
  '{
    "coming": [], "notComing": [],
    "noAnswer": [
      {"name": "Aster", "isYou": true}, {"name": "Bramble", "isYou": false}, {"name": "Clover", "isYou": false},
      {"name": "Elder", "isYou": false}, {"name": "Gorse", "isYou": false}
    ],
    "lineupState": null, "myPlace": null, "lineup": null, "haveNumbersChanged": false, "undoUntil": null,
    "lineupTime": null, "teamLineupTime": {"when": "day", "time": "08:00", "hours": null}
  }',
  'SCH-3: then nobody has answered'
);
select is(pg_temp.exactly(:'first'), :'others', 'SCH-3: the answers for other games stay as they were');
select is(
  pg_temp.last_choices(:'elder', :'moving'), 'middle libero false',
  'SCH-3 PREF-2: the last choices then come from an answer that is still there'
);
select is(
  pg_temp.answer(:'elder', :'moving', false) || ', ' || pg_temp.answer(:'elder', :'moving', false, day => current_date + 31),
  'ERROR day_changed, ok', 'SCH-3: only an answer for the new day counts'
);
select is(
  pg_temp.save(:'aster', :'falcons', :'moving', current_date + 31, clears => true) || ', ' || pg_temp.stored(:'moving'),
  'ok, Elder not coming', 'SCH-3: sending the same move again, after a lost answer, doesn''t clear the new ones'
);

-- 7 and 8 players (PREF-3)

select pg_temp.new_account('Heather') as heather, pg_temp.new_account('Iris') as iris, gen_random_uuid() as small \gset
create temp table more as select number, pg_temp.new_account('Player ' || number) as id from generate_series(1, 7) number;
select pg_temp.new_team(:'heather', 'Crows') as crows \gset
select pg_temp.add(:'crows', :'iris', 1), pg_temp.save(:'heather', :'crows', :'small') \g /dev/null
select pg_temp.add(:'crows', id, 1 + number) from more where number <= 5 \g /dev/null
select is(
  pg_temp.answer(:'iris', :'small', true, 'setter', 'fill', true) || ', ' || pg_temp.answer(:'heather', :'small', true, 'fill', null, null)
    || ', ' || pg_temp.stored(:'small'),
  'ok, ok, Heather fill - false, Iris setter fill false', 'PREF-3: with 7 players, whatever is said about being a sub is ignored'
);
-- The number of players, what someone sees of their own, and what they see of everyone.
create function pg_temp.willing(account uuid, game text) returns text language sql as $$
  select concat_ws(
    ', ', look ->> 'playerCount', 'own ' || (look -> 'myAnswer' ->> 'willingToSub'), 'last ' || (look -> 'lastChoices' ->> 'willingToSub'),
    (
      select string_agg(concat_ws(' ', item ->> 'name', item ->> 'willingToSub'), ', ' order by place)
      from jsonb_array_elements(look -> 'coming') with ordinality list (item, place)
    )
  ) from pg_temp.game(account, game) look
$$;
select pg_temp.add(:'crows', id, 1 + number) from more where number = 6 \g /dev/null
select is(
  pg_temp.willing(:'heather', :'small') || '; ' || pg_temp.willing(:'iris', :'small'),
  '8, own false, last false, Heather false, Iris false; 8, own false, last false, Heather, Iris',
  'PREF-3: when the team grows to 8, whoever answered before still isn''t willing to be a sub'
);
select is(
  pg_temp.answer(:'iris', :'small', true, 'setter', 'fill', true) || ', ' || pg_temp.stored(:'small') || '; '
    || pg_temp.willing(:'heather', :'small') || '; ' || pg_temp.willing(:'iris', :'small') || '; ' || pg_temp.willing(id, :'small'),
  'ok, Heather fill - false, Iris setter fill true; 8, own false, last false, Heather false, Iris true; '
    '8, own true, last true, Heather, Iris; 8, Heather, Iris',
  'PREF-3 PREF-5: with 8 players it counts, and only that player and the captain see it'
)
from more where number = 1;
select is(
  pg_temp.answer(:'iris', :'small', true, 'setter', 'fill', false) || ', ' || pg_temp.stored(:'small') || ', '
    || pg_temp.answer(:'iris', :'small', false, null, null, true) || ', ' || pg_temp.stored(:'small'),
  'ok, Heather fill - false, Iris setter fill false, ok, Heather fill - false, Iris not coming',
  'PREF-1 PREF-3: that can be taken back, and someone who isn''t coming is never willing'
);
select matches(
  pg_temp.answer(:'iris', :'small', true, 'setter', 'fill', null) || ', ' || pg_temp.stored(:'small'),
  '^(ok, .*Iris setter fill false|ERROR invalid_answer, .*Iris not coming)$', 'PREF-3: with 8 players, saying nothing about it is never a yes'
);
select is(
  pg_temp.answer(:'iris', :'small', true, 'setter', 'fill', true) || ', '
    || pg_temp.run(id, format('leave_team(p_team_id => %L)', :'crows')) || ', '
    || pg_temp.answer(:'iris', :'small', true, 'setter', 'fill', true) || ', ' || pg_temp.stored(:'small'),
  'ok, ok, ok, Heather fill - false, Iris setter fill false', 'PREF-3: back at 7 players, an answer that is saved never says willing'
)
from more where number = 6;
select pg_temp.add(:'crows', id, 10 + number) from more where number >= 6 \g /dev/null
select is(
  pg_temp.willing(:'heather', :'small'), '9, own false, last false, Heather false, Iris false', 'PREF-3: and growing again doesn''t change that'
);

-- Leaving, coming back, and deleting

select is(
  pg_temp.answer(:'bramble', :'elsewhere', true, 'opposite', 'fill') || ', ' || pg_temp.answer(:'bramble', :'first', true, 'middle', 'fill'),
  'ok, ok', 'PREF-1: someone on two teams answers for both'
);
select is(
  pg_temp.run(:'bramble', format('leave_team(p_team_id => %L)', :'falcons')) || ', ' || pg_temp.stored(:'first') || ', '
    || pg_temp.stored(:'called_off') || ', ' || pg_temp.stored(:'elsewhere'),
  'ok, Aster fill - false, Clover not coming, Elder middle libero false, Gorse not coming, nothing, '
    'Bramble opposite fill false, Gorse opposite libero false',
  'TEAM-5 PREF-1: the answers of someone who leaves go, also for cancelled games, but not those for another team'
);
select pg_temp.add(:'falcons', :'bramble', 9) \g /dev/null
select is(
  pg_temp.answers(:'bramble', :'first') - array['coming', 'notComing', 'playerCount'],
  '{"myAnswer": null, "lastChoices": null, "noAnswer": [{"name": "Bramble", "isYou": true}],
    "lineupState": null, "myPlace": null, "lineup": null}',
  'TEAM-5 PREF-1: they come back without any answer or last choices'
);
select is(
  pg_temp.answer(:'bramble', :'first', true, 'middle', 'fill') || ', ' || pg_temp.run(:'aster', format(
    'remove_player(p_team_id => %L, p_player_id => %L)', :'falcons', pg_temp.player_id(:'falcons', :'bramble')
  )) || ', ' || pg_temp.stored(:'first') || ', ' || pg_temp.answer(:'bramble', :'first', true, 'middle', 'fill'),
  'ok, ok, Aster fill - false, Clover not coming, Elder middle libero false, Gorse not coming, ERROR game_unavailable',
  'TEAM-5 PREF-1: so do the answers of someone who is removed, who can''t give any more'
);
select is(
  pg_temp.run(:'gorse', 'delete_my_account()') || ', ' || pg_temp.stored(:'first') || ', ' || pg_temp.stored(:'elsewhere'),
  'ok, Aster fill - false, Clover not coming, Elder middle libero false, Bramble opposite fill false',
  'ACC-4 PREF-1: and those of a deleted account, on every team'
);

-- Handing over (PREF-5)

select is(
  pg_temp.run(:'aster', format('hand_over_team(p_team_id => %L, p_player_id => %L)', :'falcons', pg_temp.player_id(:'falcons', :'elder'))),
  'ok', 'TEAM-2: the captain hands over'
);
select is(
  pg_temp.answers(account, :'first') -> 'coming', coming::jsonb, format('PREF-5 TEAM-2: after handing over, %s', what)
)
from (values
  (
    :'aster'::uuid, '[{"name": "Aster", "isYou": true}, {"name": "Elder", "isYou": false}]', 'the old captain doesn''t see the choices anymore'
  ),
  (
    :'elder', '[
      {"name": "Aster", "isYou": false, "firstChoice": "fill", "secondChoice": null, "willingToSub": false},
      {"name": "Elder", "isYou": true, "firstChoice": "middle", "secondChoice": "libero", "willingToSub": false}
    ]', 'the new one does'
  )
) people (account, coming, what);
select is(
  pg_temp.run(:'elder', format('delete_team(p_team_id => %L)', :'falcons')) || ', ' || pg_temp.exactly(:'first') || ', '
    || pg_temp.exactly(:'moving') || ', ' || pg_temp.stored(:'elsewhere'),
  'ok, [], [], Bramble opposite fill false', 'TEAM-9: deleting the team deletes its answers, and no other ones'
);

select * from finish();
rollback;
