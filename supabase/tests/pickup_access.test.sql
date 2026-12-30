-- Who can see and change what in a pickup session (PICK-1, PICK-7, PICK-8 and
-- QUAL-3). The rules for entries and limits are in pickup_entries.test.sql.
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

-- Read through JSON, so that a missing column fails one test and not the file.
create function pg_temp.entries_version(join_code text) returns jsonb language plpgsql as $$
begin
  return (
    select to_jsonb(s) -> 'entries_version' from public.pickup_sessions s where s.join_code = $1
  );
end $$;

-- What is really stored for a session, apart from the joining time.
create function pg_temp.stored(join_code text) returns jsonb language plpgsql as $$
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(p) - 'created_at' order by p.created_at, p.name), '[]')
    from public.pickup_players p
    join public.pickup_sessions s on s.id = p.session_id
    where s.join_code = $1
  );
end $$;

-- The IDs that the host uses to say which player is meant, in joining order.
-- Read through JSON, so that a missing column fails one test and not the file.
create function pg_temp.player_ids(join_code text) returns text[] language sql as $$
  select array_agg(to_jsonb(p) ->> 'player_id' order by p.id)
  from public.pickup_players p
  join public.pickup_sessions s on s.id = p.session_id
  where s.join_code = $1
$$;

select plan(78);

-- Direct access to the tables

select has_table('public', 'pickup_sessions', 'PICK-1: sessions are stored');
select has_table('public', 'pickup_players', 'PICK-2: players are stored');

select is(
  pg_temp.visit(format(command, target), as_role),
  'ERROR permission denied for table ' || target,
  format('QUAL-3: %s cannot run: %s', as_role, format(command, target))
)
from unnest(array['anon', 'authenticated']) as_role
cross join unnest(array['pickup_sessions', 'pickup_players']) target
cross join unnest(array[
  'select count(*) from public.%s',
  'insert into public.%s default values',
  'update public.%s set created_at = now()',
  'delete from public.%s'
]) command;

select is_empty(
  $$
    select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in ('pickup_sessions', 'pickup_players')
  $$,
  'QUAL-3: no policy opens the pickup tables'
);

select set_eq(
  $$
    select proname::text from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname like '%pickup%'
      and has_function_privilege('anon', oid, 'EXECUTE')
      and prosecdef
      and 'search_path=""' = any(proconfig)
  $$,
  array[
    'create_pickup_session', 'get_pickup_session', 'get_pickup_session_as_host',
    'save_pickup_entry', 'remove_pickup_entry', 'save_pickup_teams',
    'add_pickup_player', 'change_pickup_player', 'remove_pickup_player', 'set_pickup_open',
    'delete_closed_pickup_sessions'
  ],
  'QUAL-3: the eleven pickup functions run with their own rights and an empty search path'
);

select is(
  pg_temp.visit('select public.' || call, 'authenticated'),
  'ERROR permission denied for function ' || split_part(call, '(', 1),
  'QUAL-3: signed-in users cannot run ' || split_part(call, '(', 1)
)
from unnest(array[
  'create_pickup_session()',
  'get_pickup_session(''x'')',
  'get_pickup_session_as_host(''x'')',
  'save_pickup_entry(''x'', ''x'', ''x'', ''fill'', null, false, true)',
  'remove_pickup_entry(''x'', ''x'')',
  'save_pickup_teams(''x'', 1, ''[]'')',
  'add_pickup_player(''x'', gen_random_uuid(), ''x'', ''fill'', null, false, true)',
  'change_pickup_player(''x'', gen_random_uuid(), ''x'', ''fill'', null, false)',
  'remove_pickup_player(''x'', gen_random_uuid())',
  'set_pickup_open(''x'', true)',
  'delete_closed_pickup_sessions()'
]) call;

-- Two sessions. Aster and Bramble are in the first, Clover is in the second.

select session ->> 'joinCode' as code, session ->> 'hostToken' as host, session
from pg_temp.start_session() session \gset
select session ->> 'joinCode' as other_code, session ->> 'hostToken' as other_host
from pg_temp.start_session() session \gset
select
  'aster-device-' || repeat('a', 30) as aster,
  'bramble-device-' || repeat('b', 30) as bramble,
  'clover-device-' || repeat('c', 30) as clover,
  'stranger-device-' || repeat('d', 30) as stranger \gset

select is(
  (select array_agg(key order by key) from jsonb_object_keys(:'session'::jsonb) key),
  array['hostToken', 'joinCode'],
  'PICK-1: starting a session gives a join code and a host token, and nothing else'
);
select matches(:'code'::text, '^[A-Za-z0-9_-]{20,}$', 'PICK-1: the join code is long and fits in a link');
select matches(:'host'::text, '^[A-Za-z0-9_-]{20,}$', 'PICK-1: the host token is long and fits in a link');
select is(
  (
    select count(distinct secret)
    from (select pg_temp.start_session() as made from generate_series(1, 50)) sessions
    cross join lateral (values (made ->> 'joinCode'), (made ->> 'hostToken')) secrets (secret)
  ),
  100::bigint,
  'PICK-1: 50 sessions get 100 different secrets'
);

select is(
  pg_temp.save_entry(:'code', :'aster', 'Aster', 'libero', 'middle', true), 'ok',
  'PICK-2: the first player joins'
);
select is(
  pg_temp.save_entry(:'code', :'bramble', 'Bramble', 'fill', null, false), 'ok',
  'PICK-2: the second player joins'
);
select is(
  pg_temp.save_entry(:'other_code', :'clover', 'Clover', 'setter', 'fill', false), 'ok',
  'PICK-2: a player joins the other session'
);

-- What the join code shows. These compare the whole answer, so anything extra in
-- it, such as a choice, token, hash or ID, is a failure.

select is(
  pg_temp.look(:'code') - 'closesAt',
  '{
    "isFull": false, "isOpen": true, "teamsStatus": null, "me": null,
    "players": [{"name": "Aster", "placement": null}, {"name": "Bramble", "placement": null}]
  }',
  'PICK-7: the join code shows names in joining order, and nothing else'
);
select is(
  pg_temp.visit_json(format('select public.get_pickup_session(%L)', :'code')),
  pg_temp.look(:'code'),
  'PICK-7: the device token can be left out'
);
select is(
  pg_temp.look(:'code', :'aster') - 'closesAt',
  '{
    "isFull": false, "isOpen": true, "teamsStatus": null,
    "players": [{"name": "Aster", "placement": null}, {"name": "Bramble", "placement": null}],
    "me": {
      "name": "Aster", "firstChoice": "libero", "secondChoice": "middle", "willingToSub": true,
      "placement": null
    }
  }',
  'PICK-7: a player also sees their own choices, but not the second player''s'
);
select is(
  pg_temp.look(:'code', :'bramble') - 'closesAt',
  '{
    "isFull": false, "isOpen": true, "teamsStatus": null,
    "players": [{"name": "Aster", "placement": null}, {"name": "Bramble", "placement": null}],
    "me": {
      "name": "Bramble", "firstChoice": "fill", "secondChoice": null, "willingToSub": false,
      "placement": null
    }
  }',
  'PICK-7: a player also sees their own choices, but not the first player''s'
);

select is(
  pg_temp.look(:'code', device) -> 'me', 'null'::jsonb,
  'PICK-7: no entry is shown for ' || what
)
from (values
  (:'stranger', 'a device that has not joined'),
  (:'clover', 'a device that joined another session'),
  (:'host', 'the host token'),
  (encode(sha256(convert_to(:'aster', 'UTF8')), 'hex'), 'the hash of a player''s token'),
  ((pg_temp.player_ids(:'code'))[1], 'a player''s ID'),
  ('', 'an empty device token')
) devices (device, what);

select is(pg_temp.look(join_code), null, 'QUAL-3: joining side shows nothing for ' || what)
from (values
  ('not-a-real-join-code', 'a wrong join code'),
  (:'host', 'the host token'),
  (:'aster', 'a device token'),
  ('', 'an empty join code'),
  ('%', 'a wildcard'),
  (null, 'a missing join code')
) codes (join_code, what);

select is(
  pg_temp.look(:'other_code', :'aster') - 'closesAt',
  '{
    "isFull": false, "isOpen": true, "teamsStatus": null, "me": null,
    "players": [{"name": "Clover", "placement": null}]
  }',
  'QUAL-3: another session''s join code shows only that session'
);

-- What the host token shows

select is(
  pg_temp.look_as_host(:'host') - 'closesAt',
  jsonb_build_object(
    'joinCode', :'code',
    'isFull', false,
    'isOpen', true,
    'teamsStatus', null,
    'entriesVersion', pg_temp.entries_version(:'code'),
    'players', jsonb_build_array(
      '{
        "name": "Aster", "firstChoice": "libero", "secondChoice": "middle", "willingToSub": true,
        "placement": null
      }'::jsonb || jsonb_build_object('id', (pg_temp.player_ids(:'code'))[1]),
      '{
        "name": "Bramble", "firstChoice": "fill", "secondChoice": null, "willingToSub": false,
        "placement": null
      }'::jsonb || jsonb_build_object('id', (pg_temp.player_ids(:'code'))[2])
    )
  ),
  'PICK-7: the host sees the join code and every player''s choices, but no tokens'
);
-- The table's own id counts players across every session, so it must stay inside.
select is(
  (
    select count(distinct player ->> 'id')
    from (values (:'host'), (:'other_host')) hosts (token)
    cross join lateral jsonb_array_elements(pg_temp.look_as_host(token) -> 'players') player
    where player ->> 'id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  ),
  3::bigint,
  'PICK-3: the host gets a different random ID for each player'
);
select is(
  pg_temp.look_as_host(:'other_host') - 'closesAt',
  jsonb_build_object(
    'joinCode', :'other_code',
    'isFull', false,
    'isOpen', true,
    'teamsStatus', null,
    'entriesVersion', pg_temp.entries_version(:'other_code'),
    'players', jsonb_build_array(
      '{
        "name": "Clover", "firstChoice": "setter", "secondChoice": "fill", "willingToSub": false,
        "placement": null
      }'::jsonb || jsonb_build_object('id', (pg_temp.player_ids(:'other_code'))[1])
    )
  ),
  'QUAL-3: another host sees only their own session'
);

select is(pg_temp.look_as_host(token), null, 'QUAL-3: the host side shows nothing for ' || what)
from (values
  ('not-a-real-host-token', 'a wrong host token'),
  (:'code', 'the join code'),
  (:'aster', 'a device token'),
  (encode(sha256(convert_to(:'host', 'UTF8')), 'hex'), 'the hash of the host token'),
  ('', 'an empty host token'),
  (null, 'a missing host token')
) tokens (token, what);

-- One device and another device's entry

select pg_temp.stored(:'code') as before \gset

select is(pg_temp.remove_entry(:'code', :'stranger'), 'ok', 'PICK-8: removing without an entry is not an error');
select is(pg_temp.remove_entry(:'code', :'clover'), 'ok', 'PICK-8: a device from another session has nothing to remove');
select is(pg_temp.remove_entry(:'other_code', :'aster'), 'ok', 'PICK-8: a device has nothing to remove in a session it did not join');
select is(
  pg_temp.remove_entry(:'code', encode(sha256(convert_to(:'aster', 'UTF8')), 'hex')), 'ok',
  'PICK-8: the hash of a token has nothing to remove'
);
select is(pg_temp.stored(:'code'), :'before'::jsonb, 'PICK-8: none of those removals touched anyone''s entry');

select is(
  pg_temp.save_entry(:'code', :'bramble', 'Aster', 'setter', 'outside', true), 'ok',
  'PICK-2: two players may have the same name'
);
select is(
  pg_temp.stored(:'code') -> 0, :'before'::jsonb -> 0,
  'PICK-8: a device using someone else''s name changes only its own entry'
);
select is(
  pg_temp.save_entry(:'other_code', :'aster', 'Dahlia', 'fill', null), 'ok',
  'PICK-8: a device can join a second session'
);
select is(
  pg_temp.look(:'code', :'aster') -> 'me' ->> 'name', 'Aster',
  'PICK-8: joining a second session leaves the entry in the first one alone'
);
select is(pg_temp.remove_entry(:'code', :'bramble'), 'ok', 'PICK-8: a device can remove its own entry');
select is(
  pg_temp.stored(:'code'), jsonb_build_array(:'before'::jsonb -> 0),
  'PICK-8: removing an entry leaves the other players alone'
);

-- What is stored

select is(
  (
    select host_token_hash::text from public.pickup_sessions where join_code = :'code'
  ) in (
    encode(sha256(convert_to(:'host', 'UTF8')), 'hex'),
    sha256(convert_to(:'host', 'UTF8'))::text
  ),
  true,
  'QUAL-3: the host token is stored as its SHA-256 hash'
);
select is(
  (
    select p.device_token_hash::text
    from public.pickup_players p join public.pickup_sessions s on s.id = p.session_id
    where s.join_code = :'code'
  ) in (
    encode(sha256(convert_to(:'aster', 'UTF8')), 'hex'),
    sha256(convert_to(:'aster', 'UTF8'))::text
  ),
  true,
  'QUAL-3: the device token is stored as its SHA-256 hash'
);
select is(
  (
    select count(*)
    from (
      select s::text as stored_row from public.pickup_sessions s
      union all
      select p::text from public.pickup_players p
    ) stored_rows
    cross join unnest(array[:'host', :'aster', :'clover']) token
    where strpos(stored_row, token) > 0
      or strpos(stored_row, encode(convert_to(token, 'UTF8'), 'hex')) > 0
  ),
  0::bigint,
  'QUAL-3: no table holds a host or device token itself'
);

select * from finish();
rollback;
