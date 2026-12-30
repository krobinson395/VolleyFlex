-- What the host can do with the players of a pickup session, and closing it to new
-- players (PICK-3, PICK-6, PICK-7, PICK-8 and QUAL-3). That the tables stay closed
-- is in pickup_access.test.sql.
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


-- Runs a function that gives nothing back. Gives back 'ok' or the error.
create function pg_temp.act(call text) returns text language sql as $$
  select coalesce(nullif(pg_temp.visit('select public.' || call), ''), 'ok')
$$;

-- Named arguments, because that is how the API passes them. The player ID is text,
-- so that a missing one can be tried. Moves earlier players back, like save_entry.
create function pg_temp.add_player(
  host_token text, player_id text, name text, first_choice text, second_choice text,
  sub boolean default false, adult boolean default true
) returns text language plpgsql as $$
begin
  update public.pickup_players set created_at = created_at - interval '1 second';
  return pg_temp.act(format(
    'add_pickup_player(p_host_token => %L, p_player_id => %L, p_name => %L,
      p_first_choice => %L, p_second_choice => %L, p_willing_to_sub => %L, p_is_adult => %L)',
    host_token, player_id, name, first_choice, second_choice, sub, adult
  ));
end $$;

create function pg_temp.change_player(
  host_token text, player_id text, name text, first_choice text, second_choice text,
  sub boolean default false
) returns text language sql as $$
  select pg_temp.act(format(
    'change_pickup_player(p_host_token => %L, p_player_id => %L, p_name => %L,
      p_first_choice => %L, p_second_choice => %L, p_willing_to_sub => %L)',
    host_token, player_id, name, first_choice, second_choice, sub
  ))
$$;

create function pg_temp.remove_player(host_token text, player_id text)
returns text language sql as $$
  select pg_temp.act(format(
    'remove_pickup_player(p_host_token => %L, p_player_id => %L)', host_token, player_id
  ))
$$;

create function pg_temp.set_open(host_token text, is_open boolean)
returns text language sql as $$
  select pg_temp.act(format(
    'set_pickup_open(p_host_token => %L, p_is_open => %L)', host_token, is_open
  ))
$$;

-- What the host is told about the first player with this name.
create function pg_temp.player(host_token text, name text) returns jsonb language sql as $$
  select player
  from jsonb_array_elements(pg_temp.look_as_host(host_token) -> 'players')
    with ordinality players (player, place)
  where player ->> 'name' = $2
  order by place
  limit 1
$$;

create function pg_temp.id_of(host_token text, name text) returns text language sql as $$
  select pg_temp.player(host_token, name) ->> 'id'
$$;

create function pg_temp.names(host_token text) returns text language sql as $$
  select string_agg(player ->> 'name', ', ' order by place)
  from jsonb_array_elements(pg_temp.look_as_host(host_token) -> 'players')
    with ordinality players (player, place)
$$;

-- What is really stored for a session, apart from the times that these helpers move.
create function pg_temp.stored(join_code text) returns jsonb language sql as $$
  select jsonb_build_object(
    'session', to_jsonb(s) - 'created_at' - 'closes_at',
    'players', (
      select coalesce(jsonb_agg(to_jsonb(p) - 'created_at' order by p.id), '[]')
      from public.pickup_players p
      where p.session_id = s.id
    )
  )
  from public.pickup_sessions s
  where s.join_code = $1
$$;

-- What each side says about being open to new players: the host, then players.
create function pg_temp.is_open(host_token text, join_code text) returns text language sql as $$
  select format(
    '%s, %s',
    pg_temp.look_as_host(host_token) ->> 'isOpen', pg_temp.look(join_code) ->> 'isOpen'
  )
$$;

select plan(114);

-- Two sessions. Aster and Bramble joined the first on their own devices, and
-- Clover the second. The IDs are for the players that the hosts add.

select session ->> 'joinCode' as code, session ->> 'hostToken' as host
from pg_temp.start_session() session \gset
select session ->> 'joinCode' as other_code, session ->> 'hostToken' as other_host
from pg_temp.start_session() session \gset
select
  pg_temp.device(1) as aster, pg_temp.device(2) as bramble, pg_temp.device(3) as clover,
  '11111111-1111-4111-8111-111111111111' as marlowe,
  '22222222-2222-4222-8222-222222222222' as nettle,
  '99999999-9999-4999-8999-999999999999' as nobody \gset
select
  pg_temp.save_entry(:'code', :'aster', 'Aster', 'libero', 'middle', true),
  pg_temp.save_entry(:'code', :'bramble', 'Bramble', 'fill', null),
  pg_temp.save_entry(:'other_code', :'clover', 'Clover', 'setter', 'fill') \g /dev/null

select is(
  pg_temp.is_open(:'host', :'code'), 'true, true',
  'PICK-3: a new session is open to new players'
);

-- Adding

select is(
  pg_temp.add_player(:'host', :'marlowe', '  Marlowe ', 'setter', 'outside', true), 'ok',
  'PICK-3: the host can add a player'
);
select is(
  pg_temp.player(:'host', 'Marlowe'),
  jsonb_build_object(
    'id', :'marlowe', 'name', 'Marlowe', 'firstChoice', 'setter', 'secondChoice', 'outside',
    'willingToSub', true, 'placement', null
  ),
  'PICK-3: the host sees the player they added, with the ID they chose'
);
select is(
  pg_temp.names(:'host'), 'Aster, Bramble, Marlowe',
  'PICK-3: a player the host adds comes after everyone who was there'
);
select is(
  (
    select array[player -> 'device_token_hash', to_jsonb(player ->> 'confirmed_adult_at' is not null)]
    from jsonb_array_elements(pg_temp.stored(:'code') -> 'players') player
    where player ->> 'name' = 'Marlowe'
  ),
  array['null', 'true']::jsonb[],
  'PICK-9: the player has no device, and the host''s answer about their age is recorded'
);

-- This compares the whole answer, so an ID, a choice or a hint about who was added
-- by hand is a failure.
select is(
  pg_temp.look(:'code', device) - 'closesAt' - 'me',
  '{
    "isFull": false, "isOpen": true, "teamsStatus": null,
    "players": [
      {"name": "Aster", "placement": null}, {"name": "Bramble", "placement": null},
      {"name": "Marlowe", "placement": null}
    ]
  }',
  'PICK-7: the join code still shows only names to ' || what
)
from (values (null, 'a visitor'), (:'aster', 'a player')) devices (device, what);
select is(
  pg_temp.look(:'code', :'aster') -> 'me',
  '{
    "name": "Aster", "firstChoice": "libero", "secondChoice": "middle", "willingToSub": true,
    "placement": null
  }',
  'PICK-7: a player isn''t told their own ID'
);

-- Adding again, as after a lost reply

select is(
  pg_temp.add_player(:'host', :'marlowe', 'Marlowe B', 'middle', 'fill', false), 'ok',
  'PICK-3: adding again with the same ID is not an error'
);
select is(
  array[pg_temp.names(:'host'), (pg_temp.player(:'host', 'Marlowe B') - 'name')::text],
  array[
    'Aster, Bramble, Marlowe B',
    jsonb_build_object(
      'id', :'marlowe', 'firstChoice', 'middle', 'secondChoice', 'fill',
      'willingToSub', false, 'placement', null
    )::text
  ],
  'PICK-3: adding again with the same ID changes that player, and adds nobody'
);
select throws_ok(
  $$
    insert into public.pickup_players
      (session_id, player_id, name, first_choice, willing_to_sub, confirmed_adult_at)
    select session_id, player_id, 'Copy', 'fill', false, now()
    from public.pickup_players where name = 'Marlowe B'
  $$,
  '23505', null,
  'PICK-3: the table refuses two players with the same ID in a session'
);

-- What can't be added, or saved for someone

create temporary table bad_entries (name text, first_choice text, second_choice text, sub boolean, what text);
insert into bad_entries values
  (null, 'fill', null, false, 'no name'),
  ('', 'fill', null, false, 'an empty name'),
  ('   ', 'fill', null, false, 'only spaces as a name'),
  (repeat('q', 41), 'fill', null, false, 'a name of 41 characters'),
  (E'Fen\nTib', 'fill', null, false, 'a name split by a new line'),
  (E'\u200b\u200b', 'fill', null, false, 'an invisible name'),
  ('Fen', null, null, false, 'no choices'),
  ('Fen', 'setter', null, false, 'no second choice'),
  ('Fen', 'setter', 'setter', false, 'the same choice twice'),
  ('Fen', 'fill', 'setter', false, 'a second choice after Fill'),
  ('Fen', 'bench', 'setter', false, 'an unknown position'),
  ('Fen', 'fill', null, null, 'no answer about being a sub');
select pg_temp.stored(:'code') as before, pg_temp.stored(:'other_code') as other_before \gset

select is(
  pg_temp.add_player(:'host', :'nettle', name, first_choice, second_choice, sub),
  'ERROR invalid_entry', 'PICK-3: the host cannot add someone with ' || what
)
from bad_entries;
select is(
  pg_temp.change_player(
    :'host', pg_temp.id_of(:'host', 'Aster'), name, first_choice, second_choice, sub
  ),
  'ERROR invalid_entry', 'PICK-3: the host cannot give someone ' || what
)
from bad_entries;
select is(
  array[
    pg_temp.add_player(:'host', null, 'Nettle', 'fill', null),
    pg_temp.change_player(:'host', null, 'Nettle', 'fill', null)
  ],
  array['ERROR invalid_entry', 'ERROR invalid_entry'],
  'PICK-3: adding and changing are refused without a player ID'
);
-- The design doesn't say whether this is an error, only that nothing is left out.
select matches(
  pg_temp.remove_player(:'host', null), '^(ok|ERROR invalid_entry)$',
  'PICK-3: removing without a player ID is harmless'
);
select is(
  pg_temp.add_player(:'host', :'nettle', 'Nettle', 'fill', null, false, adult),
  'ERROR not_adult', 'PICK-9: adding is refused when 18 or older is ' || coalesce(adult::text, 'missing')
)
from unnest(array[false, null]) adult;
select is(
  pg_temp.stored(:'code'), :'before'::jsonb,
  'PICK-3: none of those changed anything'
);
select is(
  pg_temp.add_player(:'host', :'nettle', repeat('é', 40), 'fill', null), 'ok',
  'PICK-3: the host can add someone with a name of 40 accented characters'
);
select is(
  pg_temp.remove_player(:'host', :'nettle'), 'ok', 'PICK-3: the host can remove someone they added'
);

-- Changing

select pg_temp.stored(:'code') as before \gset
select is(
  pg_temp.change_player(:'host', pg_temp.id_of(:'host', 'Aster'), ' Aster B ', 'opposite', 'fill', false),
  'ok', 'PICK-3: the host can change someone who joined on their own device'
);
select is(
  pg_temp.look(:'code', :'aster') -> 'me',
  '{
    "name": "Aster B", "firstChoice": "opposite", "secondChoice": "fill", "willingToSub": false,
    "placement": null
  }',
  'PICK-8: the player sees what the host changed, on their own device'
);
select is(
  (pg_temp.stored(:'code') -> 'players' -> 0)
    - array['name', 'first_choice', 'second_choice', 'willing_to_sub'],
  (:'before'::jsonb -> 'players' -> 0)
    - array['name', 'first_choice', 'second_choice', 'willing_to_sub'],
  'PICK-8: a change by the host leaves the player''s device, ID and age answer alone'
);
select is(
  pg_temp.stored(:'code') -> 'players' -> 1, :'before'::jsonb -> 'players' -> 1,
  'PICK-3: a change by the host leaves the other players alone'
);
select is(
  pg_temp.change_player(:'host', :'marlowe', 'Marlowe', 'fill', null, true), 'ok',
  'PICK-3: the host can change someone they added'
);
select is(
  pg_temp.player(:'host', 'Marlowe') - 'id',
  '{
    "name": "Marlowe", "firstChoice": "fill", "secondChoice": null, "willingToSub": true,
    "placement": null
  }',
  'PICK-3: the change is saved'
);
select is(
  array[
    pg_temp.save_entry(:'code', :'aster', 'Aster', 'libero', 'middle', true),
    pg_temp.names(:'host'),
    pg_temp.player(:'host', 'Aster') ->> 'firstChoice'
  ],
  array['ok', 'Aster, Bramble, Marlowe', 'libero'],
  'PICK-8: the player can still change their own entry, and the last one to save wins'
);
select is(
  pg_temp.id_of(:'host', 'Aster'), :'before'::jsonb -> 'players' -> 0 ->> 'player_id',
  'PICK-3: a player keeps the same ID when they change their entry'
);

-- Players the host can't reach

select pg_temp.stored(:'code') as before \gset
select is(
  pg_temp.change_player(:'host', player_id, 'Taken', 'fill', null), 'ERROR player_gone',
  'PICK-3: the host cannot change ' || what
)
from (values
  (:'nobody', 'someone who was never there'),
  (:'nettle', 'someone who was removed'),
  (pg_temp.id_of(:'other_host', 'Clover'), 'someone in another session')
) players (player_id, what);
select is(
  pg_temp.remove_player(:'host', player_id), 'ok',
  'PICK-3: there is nothing to remove for ' || what
)
from (values
  (:'nobody', 'someone who was never there'),
  (:'nettle', 'someone who was removed already'),
  (pg_temp.id_of(:'other_host', 'Clover'), 'someone in another session')
) players (player_id, what);
select is(
  array[pg_temp.stored(:'code'), pg_temp.stored(:'other_code')],
  array[:'before', :'other_before']::jsonb[],
  'QUAL-3: none of those changed either session'
);
select is(
  pg_temp.add_player(:'host', pg_temp.id_of(:'other_host', 'Clover'), 'Fern', 'fill', null), 'ok',
  'QUAL-3: an ID from another session counts as new when adding'
);
select is(
  array[pg_temp.names(:'host'), pg_temp.names(:'other_host')],
  array['Aster, Bramble, Marlowe, Fern', 'Clover'],
  'QUAL-3: the new player is only in the session of the host who added them'
);
select is(
  array[
    pg_temp.change_player(:'host', pg_temp.id_of(:'other_host', 'Clover'), 'Fern B', 'fill', null),
    pg_temp.remove_player(:'host', pg_temp.id_of(:'other_host', 'Clover')),
    pg_temp.names(:'host')
  ],
  array['ok', 'ok', 'Aster, Bramble, Marlowe'],
  'QUAL-3: two sessions can use the same ID for different players'
);
select is(
  pg_temp.stored(:'other_code'), :'other_before'::jsonb,
  'QUAL-3: the player with that ID in the other session is never touched'
);

-- Removing

select is(
  pg_temp.remove_player(:'host', pg_temp.id_of(:'host', 'Bramble')), 'ok',
  'PICK-3: the host can remove someone who joined on their own device'
);
select is(pg_temp.names(:'host'), 'Aster, Marlowe', 'PICK-3: only that player is gone');
select is(
  pg_temp.look(:'code', :'bramble') -> 'me', 'null'::jsonb,
  'PICK-8: a removed player has no entry anymore'
);
select is(
  array[pg_temp.save_entry(:'code', :'bramble', 'Bramble', 'fill', null), pg_temp.names(:'host')],
  array['ok', 'Aster, Marlowe, Bramble'],
  'PICK-8: a removed player can join again'
);

-- Who can do any of this

create function pg_temp.try_all(host_token text, player_id text) returns text[] language sql as $$
  select array[
    pg_temp.add_player(host_token, '33333333-3333-4333-8333-333333333333', 'Intruder', 'fill', null),
    pg_temp.change_player(host_token, player_id, 'Intruder', 'fill', null),
    pg_temp.remove_player(host_token, player_id),
    pg_temp.set_open(host_token, false)
  ]
$$;
select pg_temp.stored(:'code') as before, pg_temp.id_of(:'host', 'Aster') as aster_id \gset

select is(
  pg_temp.try_all(token, pg_temp.id_of(:'host', 'Aster')),
  array_fill('ERROR session_unavailable'::text, array[4]),
  'QUAL-3: the host tools are refused with ' || what
)
from (values
  ('not-a-real-host-token', 'a wrong host token'),
  (:'code', 'the join code'),
  (:'aster', 'a player''s device token'),
  (pg_temp.id_of(:'host', 'Aster'), 'a player''s ID'),
  (encode(sha256(convert_to(:'host', 'UTF8')), 'hex'), 'the hash of the host token'),
  ('', 'an empty host token')
) tokens (token, what);
-- "Anything missing" could also cover this one.
select is(
  (
    select count(*) from unnest(pg_temp.try_all(null, pg_temp.id_of(:'host', 'Aster'))) result
    where result in ('ERROR session_unavailable', 'ERROR invalid_entry')
  ),
  4::bigint,
  'QUAL-3: the host tools are refused without a host token'
);
select is(
  array[
    pg_temp.change_player(:'other_host', pg_temp.id_of(:'host', 'Aster'), 'Intruder', 'fill', null),
    pg_temp.remove_player(:'other_host', pg_temp.id_of(:'host', 'Aster'))
  ],
  array['ERROR player_gone', 'ok'],
  'QUAL-3: another host cannot reach a player in this session'
);
select is(pg_temp.stored(:'code'), :'before'::jsonb, 'QUAL-3: none of that changed this session');

-- Closing to new players

select is(
  array[pg_temp.set_open(:'host', false), pg_temp.is_open(:'host', :'code')],
  array['ok', 'false, false'], 'PICK-3: the host can close the session to new players'
);
select is(
  array[pg_temp.set_open(:'host', false), pg_temp.is_open(:'host', :'code')],
  array['ok', 'false, false'], 'PICK-3: closing it again is not an error'
);
select is(
  array[pg_temp.set_open(:'host', null), pg_temp.is_open(:'host', :'code')],
  array['ERROR invalid_entry', 'false, false'], 'PICK-3: a missing answer is refused'
);
select is(
  pg_temp.is_open(:'other_host', :'other_code'), 'true, true',
  'QUAL-3: closing one session to new players leaves another open'
);
select is(
  pg_temp.save_entry(:'code', pg_temp.device(4), 'Dahlia', 'fill', null), 'ERROR not_open',
  'PICK-3: someone new is refused'
);
select is(
  array[
    pg_temp.save_entry(:'code', :'aster', 'Aster C', 'setter', 'fill'),
    pg_temp.look(:'code', :'aster') -> 'me' ->> 'name'
  ],
  array['ok', 'Aster C'], 'PICK-8: someone who has joined can still change their entry'
);
select is(
  array[
    pg_temp.remove_entry(:'code', :'bramble'),
    pg_temp.save_entry(:'code', :'bramble', 'Bramble', 'fill', null)
  ],
  array['ok', 'ERROR not_open'],
  'PICK-3: someone who has joined can still leave, but then counts as new'
);
select is(
  array[
    pg_temp.add_player(:'host', :'nettle', 'Nettle', 'fill', null),
    pg_temp.change_player(:'host', :'nettle', 'Nettle B', 'fill', null),
    pg_temp.remove_player(:'host', pg_temp.id_of(:'host', 'Aster C')),
    pg_temp.names(:'host')
  ],
  array['ok', 'ok', 'ok', 'Marlowe, Nettle B'],
  'PICK-3: the host can still add, change and remove players'
);
select is(
  pg_temp.save_entry(:'code', :'aster', 'Aster', 'fill', null), 'ERROR not_open',
  'PICK-3: someone the host removed cannot join again while it is closed to new players'
);
select is(
  array[
    pg_temp.set_open(:'host', true), pg_temp.is_open(:'host', :'code'),
    pg_temp.save_entry(:'code', pg_temp.device(4), 'Dahlia', 'fill', null),
    pg_temp.save_entry(:'code', :'aster', 'Aster', 'fill', null)
  ],
  array['ok', 'true, true', 'ok', 'ok'],
  'PICK-3: the host can open it again, and then anyone can join'
);

-- 42 players. The first 40 are added by hand, without a device.

select session ->> 'joinCode' as big_code, session ->> 'hostToken' as big_host
from pg_temp.start_session() session \gset
insert into public.pickup_players
  (session_id, name, first_choice, willing_to_sub, confirmed_adult_at)
select id, 'Filler ' || number, 'fill', false, now()
from public.pickup_sessions cross join generate_series(1, 40) number
where join_code = :'big_code';

create function pg_temp.fullness(host_token text) returns text language sql as $$
  select format('%s, %s', session ->> 'isFull', jsonb_array_length(session -> 'players'))
  from pg_temp.look_as_host(host_token) session
$$;

select is(
  array[pg_temp.save_entry(:'big_code', :'aster', 'Aster', 'fill', null), pg_temp.fullness(:'big_host')],
  array['ok', 'false, 41'], 'PICK-6: a session with 41 players is not full'
);
select is(
  array[pg_temp.add_player(:'big_host', :'marlowe', 'Marlowe', 'fill', null), pg_temp.fullness(:'big_host')],
  array['ok', 'true, 42'], 'PICK-6: the host can add player 42'
);
select is(
  pg_temp.add_player(:'big_host', :'nettle', 'Nettle', 'fill', null), 'ERROR session_full',
  'PICK-6: the host cannot add player 43'
);
select is(
  array[
    pg_temp.add_player(:'big_host', :'marlowe', 'Marlowe B', 'setter', 'fill'),
    pg_temp.fullness(:'big_host'), pg_temp.player(:'big_host', 'Marlowe B') ->> 'firstChoice'
  ],
  array['ok', 'true, 42', 'setter'],
  'PICK-6: adding player 42 again, after a lost reply, still only changes them'
);
select is(
  array[
    pg_temp.change_player(:'big_host', pg_temp.id_of(:'big_host', 'Filler 1'), 'Fern', 'libero', 'fill'),
    pg_temp.fullness(:'big_host')
  ],
  array['ok', 'true, 42'], 'PICK-6: the host can change someone in a full session'
);
select is(
  array[
    pg_temp.save_entry(:'big_code', :'bramble', 'Bramble', 'fill', null),
    pg_temp.set_open(:'big_host', false),
    pg_temp.save_entry(:'big_code', :'bramble', 'Bramble', 'fill', null),
    pg_temp.add_player(:'big_host', :'nettle', 'Nettle', 'fill', null),
    pg_temp.save_entry(:'big_code', :'aster', 'Aster B', 'fill', null)
  ],
  array['ERROR session_full', 'ok', 'ERROR not_open', 'ERROR session_full', 'ok'],
  'PICK-6: being closed to new players comes before being full, and only for people who join'
);
select is(
  array[
    pg_temp.remove_player(:'big_host', pg_temp.id_of(:'big_host', 'Filler 2')),
    pg_temp.fullness(:'big_host'),
    pg_temp.add_player(:'big_host', :'nettle', 'Nettle', 'fill', null),
    pg_temp.fullness(:'big_host')
  ],
  array['ok', 'false, 41', 'ok', 'true, 42'],
  'PICK-6: the host can fill a place that comes free'
);

-- What counts as a change of players. Every change starts from a lineup that is
-- current, for a session of seven: five on their own devices and two added.

select session ->> 'joinCode' as seven_code, session ->> 'hostToken' as seven_host
from pg_temp.start_session() session \gset
select pg_temp.save_entry(
  :'seven_code', pg_temp.device(number), 'Player ' || number, 'setter', 'outside'
)
from generate_series(1, 5) number \g /dev/null
select
  pg_temp.add_player(:'seven_host', :'marlowe', 'Marlowe', 'setter', 'outside'),
  pg_temp.add_player(:'seven_host', :'nettle', 'Nettle', 'fill', null) \g /dev/null

-- Gives back the answer, whether the version went up, and what both sides say
-- about the lineup.
create function pg_temp.effect_of(host_token text, join_code text, change text)
returns text[] language plpgsql as $$
declare
  before jsonb := pg_temp.look_as_host(host_token);
  saved text;
  changed text;
  after jsonb;
begin
  saved := pg_temp.act(format(
    'save_pickup_teams(%L, %L, %L)', host_token, before ->> 'entriesVersion',
    (
      select jsonb_agg(jsonb_build_object('team', 1, 'position', 'middle', 'isSub', false))
      from jsonb_array_elements(before -> 'players')
    )
  ));
  if saved <> 'ok' then return array['the lineup was not saved: ' || saved]; end if;
  execute change into changed;
  after := pg_temp.look_as_host(host_token);
  return array[
    changed,
    case
      when (after -> 'entriesVersion')::int > (before -> 'entriesVersion')::int then 'version up'
      when after -> 'entriesVersion' = before -> 'entriesVersion' then 'same version'
      else 'version down'
    end,
    after ->> 'teamsStatus',
    pg_temp.look(join_code) ->> 'teamsStatus'
  ];
end $$;

select is(
  pg_temp.effect_of(
    :'seven_host', :'seven_code',
    format('select pg_temp.' || change, :'seven_host', coalesce(player_id, pg_temp.id_of(:'seven_host', 'Player 1')))
  ),
  array[answer] || case when outdates
    then array['version up', 'outdated', 'outdated']
    else array['same version', 'current', 'current']
  end,
  format('PICK-4: the lineup is %s after %s', case when outdates then 'outdated' else 'still current' end, what)
)
from (values
  (1, 'change_player(%L, %L, ''Renamed'', ''setter'', ''outside'')', null, 'ok', false, 'a new name'),
  (2, 'change_player(%L, %L, ''Renamed'', ''fill'', null)', :'nettle', 'ok', false, 'a new name for someone who chose Fill'),
  (3, 'change_player(%L, %L, ''Marlowe'', ''setter'', ''outside'')', :'marlowe', 'ok', false, 'saving without a change'),
  (4, 'add_player(%L, %L, ''Marlowe'', ''setter'', ''outside'')', :'marlowe', 'ok', false, 'adding the same player again'),
  (5, 'add_player(%L, %L, ''Marlowe B'', ''setter'', ''outside'')', :'marlowe', 'ok', false, 'adding them again with a new name'),
  (6, 'set_open(%L, false) -- %s', :'marlowe', 'ok', false, 'closing to new players'),
  (7, 'set_open(%L, true) -- %s', :'marlowe', 'ok', false, 'opening to new players'),
  (8, 'remove_player(%L, %L)', :'nobody', 'ok', false, 'removing someone who isn''t there'),
  (9, 'change_player(%L, %L, ''Fen'', ''libero'', ''fill'')', :'nobody', 'ERROR player_gone', false, 'changing someone who isn''t there'),
  (10, 'change_player(%L, %L, ''Fen'', ''setter'', ''setter'')', :'marlowe', 'ERROR invalid_entry', false, 'a refused change'),
  (11, 'add_player(%L, %L, ''Fen'', ''setter'', ''setter'')', :'nobody', 'ERROR invalid_entry', false, 'someone who couldn''t be added'),
  (12, 'change_player(%L, %L, ''Marlowe'', ''middle'', ''outside'')', :'marlowe', 'ok', true, 'a new first choice'),
  (13, 'change_player(%L, %L, ''Marlowe'', ''middle'', ''libero'')', :'marlowe', 'ok', true, 'a new second choice'),
  (14, 'change_player(%L, %L, ''Marlowe'', ''middle'', ''libero'', true)', :'marlowe', 'ok', true, 'a new sub answer'),
  (15, 'change_player(%L, %L, ''Marlowe'', ''fill'', null, true)', :'marlowe', 'ok', true, 'a change to Fill alone'),
  (16, 'add_player(%L, %L, ''Marlowe'', ''setter'', ''fill'', true)', :'marlowe', 'ok', true, 'adding someone again with new choices'),
  (17, 'add_player(%L, %L, ''Fern'', ''fill'', null)', :'nobody', 'ok', true, 'adding someone'),
  (18, 'remove_player(%L, %L)', :'nobody', 'ok', true, 'removing someone')
) changes (number, change, player_id, answer, outdates, what)
order by number;

select pg_temp.effect_of(
  :'seven_host', :'seven_code',
  format('select pg_temp.add_player(%L, %L, ''Fern'', ''fill'', null)', :'seven_host', :'nobody')
) \g /dev/null
select is(
  array[
    pg_temp.player(:'seven_host', 'Fern') -> 'placement',
    pg_temp.player(:'seven_host', 'Marlowe') -> 'placement',
    pg_temp.player(:'seven_host', 'Renamed') -> 'placement'
  ],
  array[
    'null', '{"team": 1, "position": "middle", "isSub": false}',
    '{"team": 1, "position": "middle", "isSub": false}'
  ]::jsonb[],
  'PICK-4: someone the host adds later has no place yet, and everyone else keeps theirs'
);

-- When the session has closed after 7 days

select pg_temp.set_age(:'code', interval '167 hours 59 minutes') \g /dev/null
select is(
  array[
    pg_temp.add_player(:'host', :'nobody', 'Late', 'fill', null),
    pg_temp.change_player(:'host', :'nobody', 'Later', 'fill', null),
    pg_temp.remove_player(:'host', :'nobody'),
    pg_temp.set_open(:'host', false), pg_temp.set_open(:'host', true)
  ],
  array['ok', 'ok', 'ok', 'ok', 'ok'],
  'PICK-6: the host tools still work a minute before the session closes'
);
select pg_temp.stored(:'code') as before \gset
select is(
  pg_temp.try_all(:'host', (:'before'::jsonb -> 'players' -> 0 ->> 'player_id')),
  array_fill('ERROR session_unavailable'::text, array[4]),
  format('PICK-6: the host tools are refused %s after the session was created', age)
)
from unnest(array['168 hours', '30 days']::interval[]) age
cross join lateral pg_temp.set_age(:'code', age);
select is(pg_temp.stored(:'code'), :'before'::jsonb, 'PICK-6: nothing changed after it closed');

select * from finish();
rollback;
