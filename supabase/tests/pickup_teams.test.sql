-- Saving and showing the teams of a pickup session (PICK-4, PICK-6, PICK-7 and
-- QUAL-3). That the tables stay closed is in pickup_access.test.sql.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- Runs a query the way the website does, as a visitor unless told otherwise.
-- Gives back its result, or 'ERROR' and the message. Everything outside these
-- helpers runs as the database owner, to prepare data and look behind the scenes.
create function pg_temp.visit(query text, as_role text default 'anon')
returns text language plpgsql as $$
declare
  owner_role text := current_setting('role');
  result text;
begin
  perform set_config('role', as_role, true);
  execute query into result;
  perform set_config('role', owner_role, true);
  return result;
exception when others then
  return 'ERROR ' || sqlerrm;
end $$;

-- The same for a query that gives JSON and should never fail.
create function pg_temp.visit_json(query text) returns jsonb language plpgsql as $$
declare
  result text := pg_temp.visit(query);
begin
  if result like 'ERROR %' then raise exception '%', result; end if;
  return result::jsonb;
end $$;

-- Named arguments, because that is how the API passes them.
create function pg_temp.start_session() returns jsonb language sql as $$
  select pg_temp.visit_json('select public.create_pickup_session()')
$$;

create function pg_temp.look(join_code text, device text default null)
returns jsonb language sql as $$
  select pg_temp.visit_json(format(
    'select public.get_pickup_session(p_join_code => %L, p_device_token => %L)',
    join_code, device
  ))
$$;

create function pg_temp.look_as_host(host_token text) returns jsonb language sql as $$
  select pg_temp.visit_json(format(
    'select public.get_pickup_session_as_host(p_host_token => %L)', host_token
  ))
$$;

-- Gives back 'ok' or the error. Moves earlier players back a second first, since
-- the clock stands still inside a test and players are listed in joining order.
create function pg_temp.save_entry(
  join_code text, device text, name text, first_choice text, second_choice text,
  sub boolean default false, adult boolean default true
) returns text language plpgsql as $$
begin
  update public.pickup_players set created_at = created_at - interval '1 second';
  return coalesce(nullif(pg_temp.visit(format(
    'select public.save_pickup_entry(p_join_code => %L, p_device_token => %L,
      p_name => %L, p_first_choice => %L, p_second_choice => %L,
      p_willing_to_sub => %L, p_is_adult => %L)',
    join_code, device, name, first_choice, second_choice, sub, adult
  )), ''), 'ok');
end $$;

create function pg_temp.remove_entry(join_code text, device text)
returns text language sql as $$
  select coalesce(nullif(pg_temp.visit(format(
    'select public.remove_pickup_entry(p_join_code => %L, p_device_token => %L)',
    join_code, device
  )), ''), 'ok')
$$;

-- Makes a session look as if it was created this long ago.
create function pg_temp.set_age(join_code text, age interval) returns void language plpgsql as $$
begin
  update public.pickup_sessions s
  set created_at = now() - age, closes_at = now() - age + interval '168 hours'
  where s.join_code = $1;
end $$;

create function pg_temp.device(number int) returns text language sql as $$
  select 'device-' || lpad(number::text, 40, '0')
$$;

-- Named arguments, because that is how the API passes them.
create function pg_temp.save_teams(host_token text, version int, placements jsonb)
returns text language sql as $$
  select coalesce(nullif(pg_temp.visit(format(
    'select public.save_pickup_teams(p_host_token => %L, p_entries_version => %L, p_placements => %L)',
    host_token, version, placements
  )), ''), 'ok')
$$;

-- 0 when there is none, so that a missing version fails the tests one by one.
create function pg_temp.version(host_token text) returns int language sql as $$
  select coalesce((pg_temp.look_as_host(host_token) ->> 'entriesVersion')::int, 0)
$$;

-- A complete lineup for each team, one team after the other.
create function pg_temp.teams_of(variadic sizes int[]) returns jsonb language sql as $$
  select jsonb_agg(
    jsonb_build_object(
      'team', team,
      'position', (array[
        'setter', 'outside', 'outside', 'middle', 'middle', 'opposite', 'libero',
        'outside', 'middle', 'opposite', 'libero', 'outside', 'middle', 'outside', 'middle'
      ])[place],
      'isSub', place > 7
    )
    order by team, place
  )
  from unnest(sizes) with ordinality teams (size, team)
  cross join lateral generate_series(1, size) place
$$;

create function pg_temp.placements(session jsonb) returns jsonb language sql as $$
  select jsonb_agg(player -> 'placement' order by place)
  from jsonb_array_elements(session -> 'players') with ordinality players (player, place)
$$;

-- What both sides say about the teams: the status for the host and for players.
create function pg_temp.status(host_token text, join_code text) returns text language sql as $$
  select format(
    '%s, %s',
    coalesce(pg_temp.look_as_host(host_token) ->> 'teamsStatus', 'none'),
    coalesce(pg_temp.look(join_code) ->> 'teamsStatus', 'none')
  )
$$;

select plan(96);

-- Two sessions with ten players each. Player 10 chose Fill alone, and the others
-- Setter and then Outside.

select session ->> 'joinCode' as code, session ->> 'hostToken' as host
from pg_temp.start_session() session \gset
select session ->> 'joinCode' as other_code, session ->> 'hostToken' as other_host
from pg_temp.start_session() session \gset
select pg_temp.save_entry(
  join_code, pg_temp.device(number), 'Player ' || number,
  case when number = 10 then 'fill' else 'setter' end,
  case when number = 10 then null else 'outside' end
)
from unnest(array[:'code', :'other_code']) join_code, generate_series(1, 10) number
order by join_code, number \g /dev/null

select pg_temp.teams_of(5, 5) as two_teams, pg_temp.teams_of(10) as one_team \gset

select is(
  pg_temp.status(:'host', :'code'), 'none, none',
  'PICK-4: there is no status before teams are made'
);
select is(
  jsonb_typeof(pg_temp.look_as_host(:'host') -> 'entriesVersion'), 'number',
  'PICK-4: the host gets a version number to save with'
);

-- Who can save

select pg_temp.look_as_host(:'host') as before, pg_temp.version(:'host') as version \gset

select is(
  pg_temp.save_teams(token, :version, :'two_teams'), 'ERROR session_unavailable',
  'QUAL-3: teams cannot be saved with ' || what
)
from (values
  ('not-a-real-host-token', 'a wrong host token'),
  (:'code', 'the join code'),
  (pg_temp.device(1), 'a player''s device token'),
  (encode(sha256(convert_to(:'host', 'UTF8')), 'hex'), 'the hash of the host token'),
  ('', 'an empty host token'),
  (null, 'a missing host token')
) tokens (token, what);
select is(
  pg_temp.save_teams(:'other_host', pg_temp.version(:'other_host'), :'two_teams'), 'ok',
  'QUAL-3: another host can save teams for their own session'
);
select is(
  pg_temp.look_as_host(:'host'), :'before'::jsonb,
  'QUAL-3: none of that changed this session'
);

-- What can be saved. Each of these differs from two teams of 5 in one way.

create function pg_temp.renumber(placements jsonb, from_team int, to_team jsonb)
returns jsonb language sql as $$
  select jsonb_agg(
    case when (place ->> 'team')::int = from_team
      then jsonb_set(place, '{team}', to_team) else place
    end
    order by number
  )
  from jsonb_array_elements(placements) with ordinality places (place, number)
$$;

select is(
  pg_temp.save_teams(:'host', :version, placements), 'ERROR invalid_teams',
  'PICK-4: teams cannot be saved with ' || what
)
from (values
  (null, 'nothing'),
  ('null', 'a JSON null'),
  ('{}', 'an object instead of a list'),
  ('"teams"', 'text instead of a list'),
  ('[]', 'an empty list'),
  (:'two_teams'::jsonb - 9, 'one player missing'),
  (:'two_teams'::jsonb || (:'two_teams'::jsonb -> 9), 'one player too many'),
  (jsonb_set(:'two_teams', '{0}', 'null'), 'a null in the list'),
  (jsonb_set(:'two_teams', '{0}', '"setter"'), 'text in the list'),
  (jsonb_set(:'two_teams', '{0}', '[]'), 'a list in the list'),
  (:'two_teams'::jsonb #- '{0,team}', 'a missing team'),
  (jsonb_set(:'two_teams', '{0,team}', 'null'), 'a null team'),
  (jsonb_set(:'two_teams', '{0,team}', '"one"'), 'a word as a team'),
  (jsonb_set(:'two_teams', '{0,team}', '99999999999999999999'), 'a team number too big to store'),
  (pg_temp.renumber(:'two_teams', 2, '0'), 'a team 0'),
  (pg_temp.renumber(:'two_teams', 2, '-1'), 'a negative team'),
  (pg_temp.renumber(:'two_teams', 2, '1.5'), 'a team 1.5'),
  (pg_temp.renumber(:'two_teams', 2, '9'), 'a team 9'),
  (pg_temp.renumber(:'two_teams', 2, '3'), 'teams 1 and 3 but no team 2'),
  (pg_temp.renumber(:'two_teams', 1, '3'), 'teams 2 and 3 but no team 1'),
  (:'two_teams'::jsonb #- '{0,position}', 'a missing position'),
  (jsonb_set(:'two_teams', '{0,position}', 'null'), 'a null position'),
  (jsonb_set(:'two_teams', '{0,position}', '"fill"'), 'Fill as a position'),
  (jsonb_set(:'two_teams', '{0,position}', '"Setter"'), 'a position in the wrong case'),
  (jsonb_set(:'two_teams', '{0,position}', '1'), 'a number as a position'),
  (:'two_teams'::jsonb #- '{0,isSub}', 'a missing sub answer'),
  (jsonb_set(:'two_teams', '{0,isSub}', 'null'), 'a null sub answer'),
  (jsonb_set(:'two_teams', '{0,isSub}', '"maybe"'), 'a word as a sub answer'),
  (pg_temp.teams_of(6, 4), 'a team of 4')
) attempts (placements, what);
select is(
  pg_temp.look_as_host(:'host'), :'before'::jsonb,
  'PICK-4: a refused save changes nothing'
);

-- Saving, and what each side sees

select is(pg_temp.save_teams(:'host', :version, :'two_teams'), 'ok', 'PICK-4: the host can save teams');
select is(
  pg_temp.placements(pg_temp.look_as_host(:'host')), :'two_teams'::jsonb,
  'PICK-4: each player gets the place at the same point in the list'
);
select is(pg_temp.status(:'host', :'code'), 'current, current', 'PICK-4: new teams are current');
select is(pg_temp.version(:'host'), :version, 'PICK-4: saving teams does not count as a change of players');

-- These compare the whole answer, so a choice or sub answer in it is a failure.
select is(
  pg_temp.look(:'code') - 'closesAt',
  jsonb_build_object(
    'isFull', false, 'isOpen', true, 'teamsStatus', 'current', 'me', null,
    'players', (
      select jsonb_agg(
        jsonb_build_object('name', 'Player ' || number, 'placement', :'two_teams'::jsonb -> number - 1)
        order by number
      )
      from generate_series(1, 10) number
    )
  ),
  'PICK-7: the join code shows names and places, and no choices'
);
select is(
  pg_temp.look(:'code', pg_temp.device(7)) -> 'me',
  '{
    "name": "Player 7", "firstChoice": "setter", "secondChoice": "outside", "willingToSub": false,
    "placement": {"team": 2, "position": "outside", "isSub": false}
  }',
  'PICK-7: a player sees their own place with their choices'
);
select is(
  pg_temp.look(:'code', pg_temp.device(7)) -> 'players', pg_temp.look(:'code') -> 'players',
  'PICK-7: a player sees the same as a visitor about everyone else'
);

select is(
  pg_temp.save_teams(:'host', :version, pg_temp.teams_of(6, 4)), 'ERROR invalid_teams',
  'PICK-4: a refused save is refused after teams are made too'
);
select is(
  pg_temp.save_teams(:'host', wrong_version, :'one_team'), 'ERROR players_changed',
  'PICK-4: teams cannot be saved with a version that is ' || what
)
from (values (:version - 1, 'too old'), (:version + 1, 'too new')) versions (wrong_version, what);
select matches(
  pg_temp.save_teams(:'host', null, :'one_team'), '^ERROR (players_changed|invalid_teams)$',
  'PICK-4: teams cannot be saved without a version'
);
select is(
  pg_temp.placements(pg_temp.look_as_host(:'host')), :'two_teams'::jsonb,
  'PICK-4: a refused save keeps the earlier teams'
);
select is(pg_temp.save_teams(:'host', :version, :'one_team'), 'ok', 'PICK-4: the host can run it again');
select is(
  pg_temp.placements(pg_temp.look(:'code')), :'one_team'::jsonb,
  'PICK-4: new teams replace the earlier ones completely'
);

-- What counts as a change of players. Starts from teams that are current.

select is(
  pg_temp.save_entry(:'code', pg_temp.device(3), 'Renamed', 'setter', 'outside'), 'ok',
  'PICK-8: a player can change only their name'
);
select is(
  pg_temp.save_entry(:'code', pg_temp.device(10), 'Renamed Fill', 'fill', null), 'ok',
  'PICK-8: a player with no second choice can change only their name too'
);
select is(
  pg_temp.look(:'code') -> 'players' -> 2,
  jsonb_build_object('name', 'Renamed', 'placement', :'one_team'::jsonb -> 2),
  'PICK-4: a new name is shown in the same place'
);
select is(
  pg_temp.save_entry(:'code', pg_temp.device(3), 'Renamed', 'setter', 'outside'), 'ok',
  'PICK-8: a player can save without changing anything'
);
select is(
  pg_temp.remove_entry(:'code', pg_temp.device(99)), 'ok',
  'PICK-8: a stranger has nothing to remove'
);
select is(
  pg_temp.save_entry(:'code', pg_temp.device(98), 'Refused', 'setter', 'setter'),
  'ERROR invalid_entry', 'PICK-2: a stranger with a bad entry is refused'
);
select is(
  pg_temp.save_entry(:'other_code', pg_temp.device(3), 'Player 3', 'libero', 'fill'), 'ok',
  'PICK-8: a player can change their entry in another session'
);
select is(
  array[pg_temp.status(:'host', :'code'), pg_temp.version(:'host')::text],
  array['current, current', :'version'],
  'PICK-4: none of those count as a change of players'
);

-- Runs one change, and gives back what it does to current teams and to a host
-- whose page is out of date.
create function pg_temp.effect_of(host_token text, join_code text, change text)
returns text[] language plpgsql as $$
declare
  old_version int := pg_temp.version(host_token);
  everyone jsonb;
  saved text;
  changed text;
  late text;
begin
  everyone := pg_temp.teams_of(jsonb_array_length(pg_temp.look_as_host(host_token) -> 'players'));
  saved := pg_temp.save_teams(host_token, old_version, everyone);
  if saved <> 'ok' then return array['teams were not saved: ' || saved]; end if;
  execute change into changed;
  late := pg_temp.save_teams(
    host_token, old_version,
    pg_temp.teams_of(jsonb_array_length(pg_temp.look_as_host(host_token) -> 'players'))
  );
  return array[changed, pg_temp.status(host_token, join_code), late];
end $$;

select is(
  pg_temp.effect_of(:'host', :'code', format(
    'select pg_temp.save_entry(%L, pg_temp.device(3), %L, %L, %L, %L)',
    :'code', name, first_choice, second_choice, sub
  )),
  array['ok', 'outdated, outdated', 'ERROR players_changed'],
  'PICK-4: the teams are outdated after ' || what
)
from (values
  (1, 'Renamed', 'middle', 'outside', false, 'a new first choice'),
  (2, 'Renamed', 'middle', 'libero', false, 'a new second choice'),
  (3, 'Renamed', 'middle', 'libero', true, 'a new sub answer'),
  (4, 'Renamed', 'fill', null, true, 'a change to Fill alone'),
  (5, 'Again', 'opposite', 'fill', false, 'a new name and new choices')
) changes (number, name, first_choice, second_choice, sub, what);
select is(
  pg_temp.placements(pg_temp.look(:'code')), :'one_team'::jsonb,
  'PICK-4: outdated teams stay as they were made'
);

select is(
  pg_temp.effect_of(:'host', :'code', format(
    'select pg_temp.save_entry(%L, pg_temp.device(11), %L, %L, null)', :'code', 'Late', 'fill'
  )),
  array['ok', 'outdated, outdated', 'ERROR players_changed'],
  'PICK-4: the teams are outdated after someone joins'
);
select is(
  pg_temp.placements(pg_temp.look(:'code')), :'one_team'::jsonb || 'null'::jsonb,
  'PICK-4: someone who joins later has no place, and nobody else''s changes'
);
select is(
  pg_temp.look(:'code', pg_temp.device(11)) -> 'me' -> 'placement', 'null'::jsonb,
  'PICK-7: someone who joined later sees that they have no place'
);
select is(
  pg_temp.effect_of(:'host', :'code', format(
    'select pg_temp.remove_entry(%L, pg_temp.device(3))', :'code'
  )),
  array['ok', 'outdated, outdated', 'ERROR players_changed'],
  'PICK-4: the teams are outdated after someone leaves'
);
select is(
  pg_temp.placements(pg_temp.look(:'code')), pg_temp.teams_of(11) - 2,
  'PICK-4: someone who leaves is gone from the teams, and nobody else moves'
);
select is(
  pg_temp.save_entry(:'code', pg_temp.device(3), 'Renamed', 'fill', null), 'ok',
  'PICK-8: someone who left can join again'
);
select is(
  pg_temp.look(:'code') -> 'players' -> 10, '{"name": "Renamed", "placement": null}',
  'PICK-4: someone who left and joined again has no place'
);
select is(
  pg_temp.save_teams(:'host', pg_temp.version(:'host'), pg_temp.teams_of(6, 5)), 'ok',
  'PICK-4: teams can be saved again with the new version'
);
select is(
  array[
    pg_temp.status(:'host', :'code'),
    (pg_temp.placements(pg_temp.look(:'code')) = pg_temp.teams_of(6, 5))::text
  ],
  array['current, current', 'true'],
  'PICK-4: everyone is included and the teams are current again'
);
select is(
  pg_temp.status(:'other_host', :'other_code'), 'outdated, outdated',
  'PICK-4: another session has a status of its own'
);

-- When nobody is left on a team

select pg_temp.save_entry(:'code', pg_temp.device(12), 'Later', 'fill', null) \g /dev/null
select pg_temp.remove_entry(:'code', pg_temp.device(number))
from generate_series(1, 11) number \g /dev/null
select is(
  pg_temp.look(:'code') - 'closesAt',
  '{
    "isFull": false, "isOpen": true, "teamsStatus": null, "me": null,
    "players": [{"name": "Later", "placement": null}]
  }',
  'PICK-4: there is no status once everyone on a team has left'
);

-- Sizes. These players are added by hand, without a device.

create function pg_temp.session_of(size int, sizes int[]) returns text language plpgsql as $$
declare
  session jsonb := pg_temp.start_session();
  host_token text := session ->> 'hostToken';
  result text;
begin
  insert into public.pickup_players
    (session_id, name, first_choice, willing_to_sub, confirmed_adult_at)
  select id, 'Filler ' || number, 'fill', false, now()
  from public.pickup_sessions cross join generate_series(1, size) number
  where join_code = session ->> 'joinCode';
  result := pg_temp.save_teams(
    host_token, pg_temp.version(host_token), pg_temp.teams_of(variadic sizes)
  );
  if result = 'ok'
    and pg_temp.placements(pg_temp.look_as_host(host_token)) <> pg_temp.teams_of(variadic sizes)
  then
    return 'saved something else';
  end if;
  return result;
end $$;

select is(
  pg_temp.session_of(size, sizes), result,
  format('PICK-6: %s players in teams of %s: %s', size, array_to_string(sizes, ', '), result)
)
from (values
  (4, array[4], 'ERROR invalid_teams'),
  (5, array[5], 'ok'),
  (7, array[7], 'ok'),
  (14, array[14], 'ok'),
  (15, array[15], 'ERROR invalid_teams'),
  (19, array[14, 5], 'ok'),
  (42, array[14, 14, 14], 'ok'),
  (42, array[6, 6, 5, 5, 5, 5, 5, 5], 'ok')
) sessions (size, sizes, result);

-- The table refuses half a place, whatever writes to it.

select throws_ok(
  format('update public.pickup_players set %s where name = %L', change, 'Later'),
  '23514', null, 'PICK-4: the table refuses ' || what
)
from (values
  ('team = 1', 'a team without a position'),
  ('position = ''setter'', is_sub = false', 'a position without a team'),
  ('team = 1, position = ''setter''', 'a place without a sub answer'),
  ('team = 0, position = ''setter'', is_sub = false', 'a team 0'),
  ('team = 9, position = ''setter'', is_sub = false', 'a team 9'),
  ('team = 1, position = ''fill'', is_sub = false', 'Fill as a position')
) changes (change, what);

-- Closing after 7 days

select pg_temp.version(:'other_host') as version \gset
select pg_temp.set_age(:'other_code', interval '167 hours 59 minutes') \g /dev/null
select is(
  pg_temp.save_teams(:'other_host', :version, :'one_team'), 'ok',
  'PICK-6: teams can still be made a minute before the session closes'
);
select pg_temp.set_age(:'other_code', interval '168 hours') \g /dev/null
select is(
  pg_temp.save_teams(:'other_host', :version, :'two_teams'), 'ERROR session_unavailable',
  'PICK-6: teams cannot be made once the session has closed'
);
select pg_temp.set_age(:'other_code', interval '1 hour') \g /dev/null
select is(
  pg_temp.placements(pg_temp.look(:'other_code')), :'one_team'::jsonb,
  'PICK-6: trying after it closed changed nothing'
);

select * from finish();
rollback;
