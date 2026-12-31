-- The rules for joining a pickup session, its size limit and when it closes
-- (PICK-2, PICK-6, PICK-8 and PICK-9). Who can see and change what is in
-- pickup_access.test.sql.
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

select plan(82);

select session ->> 'joinCode' as code, session ->> 'hostToken' as host
from pg_temp.start_session() session \gset

-- Names

select is(
  pg_temp.save_entry(:'code', pg_temp.device(1), entered, 'fill', null), 'ok',
  'PICK-2: a name can be ' || what
)
from (values
  ('Q', '1 character'),
  (repeat('q', 40), '40 characters'),
  (repeat('é', 40), '40 accented characters'),
  ('   ' || repeat('q', 40) || '   ', '40 characters with spaces around it'),
  ('<b>Fen</b> & "Tib"', 'made of HTML'),
  ('Søren-Åse O''Quill 花', 'made of letters from other alphabets'),
  ('花', 'one letter without upper or lower case'),
  ('7', 'a number')
) names (entered, what);

select is(
  pg_temp.save_entry(:'code', pg_temp.device(1), '  Fen Tib ', 'fill', null), 'ok',
  'PICK-2: a name can have spaces around it'
);
select is(
  pg_temp.look(:'code', pg_temp.device(1)) -> 'me' ->> 'name', 'Fen Tib',
  'PICK-2: spaces around a name are removed'
);

select is(
  pg_temp.save_entry(:'code', pg_temp.device(1), entered, 'fill', null), 'ERROR invalid_entry',
  'PICK-2: a name cannot be ' || what
)
from (values
  (null, 'missing'),
  ('', 'empty'),
  ('   ', 'only spaces'),
  (repeat('q', 41), '41 characters'),
  (E'Fen\tTib', 'split by a tab'),
  (E'Fen\nTib', 'split by a new line'),
  (E'Fen\u001bTib', 'hiding an escape character'),
  (E'Fen\u007fTib', 'hiding a delete character'),
  (E'Fen\u0085Tib', 'hiding a C1 control character'),
  (E'\u200b\u200b', 'only invisible characters'),
  (E'\u00a0', 'only a non-breaking space'),
  ('...', 'only punctuation')
) names (entered, what);
select is(
  pg_temp.look(:'code') -> 'players', '[{"name": "Fen Tib", "placement": null}]',
  'PICK-2: a refused change leaves the entry as it was'
);

-- Choices

select set_eq(
  format($$
    select first_choice, second_choice
    from unnest(array[
      'setter', 'outside', 'middle', 'opposite', 'libero', 'fill', 'Setter', 'bench', '', null
    ]) first_choice
    cross join unnest(array[
      'setter', 'outside', 'middle', 'opposite', 'libero', 'fill', 'Setter', 'bench', '', null
    ]) second_choice
    where pg_temp.save_entry(
      %L, pg_temp.device(1), 'Fen', first_choice, second_choice
    ) = 'ok'
  $$, :'code'),
  $$
    with positions as (
      select unnest(array['setter', 'outside', 'middle', 'opposite', 'libero']) as name
    )
    select a.name, b.name as second_name from positions a cross join positions b where a.name <> b.name
    union all select name, 'fill' from positions
    union all select 'fill', null
  $$,
  'PICK-2: choices are two different positions, a position then Fill, or Fill alone'
);
select is(
  pg_temp.save_entry(:'code', pg_temp.device(1), 'Fen', first_choice, second_choice),
  'ERROR invalid_entry',
  format('PICK-2: choices cannot be %s then %s', coalesce(first_choice, 'nothing'), coalesce(second_choice, 'nothing'))
)
from (values
  ('setter', null), ('setter', 'setter'), ('setter', 'bench'), ('bench', 'setter'),
  ('fill', 'setter'), ('fill', 'fill'), (null, 'setter'), (null, null)
) choices (first_choice, second_choice);

-- The table itself refuses bad choices too, whatever writes to it.
select throws_ok(
  format(
    $$
      insert into public.pickup_players
        (session_id, name, first_choice, second_choice, willing_to_sub, confirmed_adult_at)
      select id, 'Fen', %L, %L, false, now() from public.pickup_sessions where join_code = %L
    $$,
    first_choice, second_choice, :'code'
  ),
  '23514', null,
  format('PICK-2: the table refuses %s then %s', first_choice, coalesce(second_choice, 'nothing'))
)
from (values
  ('setter', null), ('setter', 'setter'), ('setter', 'bench'), ('bench', 'setter'),
  ('fill', 'setter'), ('fill', 'fill')
) choices (first_choice, second_choice);

-- Being a sub

select is(
  pg_temp.save_entry(:'code', pg_temp.device(1), 'Fen', 'fill', null, null), 'ERROR invalid_entry',
  'PICK-2: the answer about being a sub cannot be missing'
);

-- Tokens that can't belong to an entry

select is(
  pg_temp.remove_entry(:'code', token), 'ok',
  'PICK-8: removing with a ' || what || ' device token does nothing'
)
from (values (null, 'missing'), ('short', 'short')) tokens (token, what);

-- Age

select is(
  pg_temp.save_entry(:'code', pg_temp.device(2), 'Gorse', 'fill', null, false, adult),
  'ERROR not_adult',
  'PICK-9: joining is refused when 18 or older is ' || coalesce(adult::text, 'missing')
)
from unnest(array[false, null]) adult;
select is(
  pg_temp.look(:'code') -> 'players', '[{"name": "Fen", "placement": null}]',
  'PICK-9: nobody is added without confirming their age'
);
select is(
  (select count(*) from public.pickup_players where confirmed_adult_at is null), 0::bigint,
  'PICK-9: the confirmation is recorded'
);

-- Device tokens

select is(
  pg_temp.save_entry(:'code', device, 'Gorse', 'fill', null), 'ERROR invalid_entry',
  'PICK-8: joining is refused when the device token is ' || what
)
from (values
  (null, 'missing'), ('', 'empty'), (repeat('g', 31), '31 characters')
) devices (device, what);
select is(
  pg_temp.save_entry(:'code', repeat('g', 32), 'Gorse', 'fill', null), 'ok',
  'PICK-8: a device token of 32 characters is accepted'
);

-- One entry per device

select is(
  pg_temp.save_entry(:'code', pg_temp.device(1), 'Fen Two', 'opposite', 'libero', true), 'ok',
  'PICK-8: saving again is allowed'
);
select is(
  (
    -- The IDs are random. They have tests of their own.
    select jsonb_agg(player - 'id' order by place)
    from jsonb_array_elements(pg_temp.look_as_host(:'host') -> 'players')
      with ordinality players (player, place)
  ),
  '[
    {
      "name": "Fen Two", "firstChoice": "opposite", "secondChoice": "libero", "willingToSub": true,
      "placement": null
    },
    {
      "name": "Gorse", "firstChoice": "fill", "secondChoice": null, "willingToSub": false,
      "placement": null
    }
  ]',
  'PICK-8: saving again changes the entry, keeps its place and adds nobody'
);
select throws_ok(
  $$
    insert into public.pickup_players (
      session_id, device_token_hash, name, first_choice, willing_to_sub, confirmed_adult_at
    )
    select session_id, device_token_hash, 'Copy', 'fill', false, now()
    from public.pickup_players where name = 'Gorse'
  $$,
  '23505', null,
  'PICK-8: the table refuses a second entry for one device'
);
select is(pg_temp.remove_entry(:'code', repeat('g', 32)), 'ok', 'PICK-8: an entry can be removed');
select is(pg_temp.remove_entry(:'code', repeat('g', 32)), 'ok', 'PICK-8: removing it again is not an error');
select is(
  pg_temp.save_entry(:'code', repeat('g', 32), 'Gorse', 'fill', null), 'ok',
  'PICK-8: the device can join again after removing its entry'
);

-- Links that lead nowhere

select is(
  pg_temp.save_entry(join_code, pg_temp.device(3), 'Heather', 'fill', null),
  'ERROR session_unavailable', 'QUAL-3: joining is refused with ' || what
)
from (values
  ('not-a-real-join-code', 'a wrong join code'), (:'host', 'the host token'), (null, 'no join code')
) codes (join_code, what);
select is(
  pg_temp.remove_entry(join_code, pg_temp.device(1)),
  'ERROR session_unavailable', 'QUAL-3: removing is refused with ' || what
)
from (values
  ('not-a-real-join-code', 'a wrong join code'), (:'host', 'the host token'), (null, 'no join code')
) codes (join_code, what);

-- 42 players. The first 40 are added by hand, without a device.

select session ->> 'joinCode' as big_code, session ->> 'hostToken' as big_host
from pg_temp.start_session() session \gset
insert into public.pickup_players
  (session_id, name, first_choice, willing_to_sub, confirmed_adult_at)
select id, 'Filler ' || number, 'fill', false, now()
from public.pickup_sessions cross join generate_series(1, 40) number
where join_code = :'big_code';

-- These 40 have no device token, so a missing one must not match them.
select is(pg_temp.look(:'big_code', null) -> 'me', 'null'::jsonb, 'PICK-8: no device token means no entry');
-- The answer may be 'ok' or an error, so it is not checked.
select pg_temp.remove_entry(:'big_code', null) as ignored \gset
select is(
  jsonb_array_length(pg_temp.stored(:'big_code')), 40,
  'PICK-8: removing without a device token removes nobody'
);

select is(pg_temp.save_entry(:'big_code', pg_temp.device(41), 'Ivy', 'fill', null), 'ok', 'PICK-6: player 41 can join');
select is(
  array[pg_temp.look(:'big_code') -> 'isFull', pg_temp.look_as_host(:'big_host') -> 'isFull'],
  array['false', 'false']::jsonb[], 'PICK-6: a session with 41 players is not full'
);
select is(pg_temp.save_entry(:'big_code', pg_temp.device(42), 'Juniper', 'fill', null), 'ok', 'PICK-6: player 42 can join');
select is(
  array[pg_temp.look(:'big_code') -> 'isFull', pg_temp.look_as_host(:'big_host') -> 'isFull'],
  array['true', 'true']::jsonb[], 'PICK-6: a session with 42 players is full'
);
select is(
  pg_temp.save_entry(:'big_code', pg_temp.device(43), 'Kelp', 'fill', null), 'ERROR session_full',
  'PICK-6: player 43 is refused'
);
select is(
  pg_temp.save_entry(:'big_code', pg_temp.device(41), 'Ivy Two', 'setter', 'fill'), 'ok',
  'PICK-6: someone already in a full session can change their entry'
);
select is(
  array[jsonb_array_length(pg_temp.stored(:'big_code')), jsonb_array_length(pg_temp.look(:'big_code') -> 'players')],
  array[42, 42], 'PICK-6: a full session still has 42 players'
);
select is(
  pg_temp.save_entry(:'code', pg_temp.device(43), 'Kelp', 'fill', null), 'ok',
  'PICK-6: a full session does not affect other sessions'
);
select is(pg_temp.remove_entry(:'big_code', pg_temp.device(42)), 'ok', 'PICK-6: someone can leave a full session');
select is(
  pg_temp.save_entry(:'big_code', pg_temp.device(43), 'Kelp', 'fill', null), 'ok',
  'PICK-6: a place that comes free can be taken'
);

-- Closing after 7 days

select results_eq(
  format($$
    select distinct closes_at - created_at = interval '168 hours', created_at = now()
    from public.pickup_sessions where join_code in (%L, %L)
  $$, :'code', :'big_code'),
  $$ values (true, true) $$,
  'PICK-6: a new session closes 7 days after it was created'
);
select is(
  array[
    (pg_temp.look(:'code') ->> 'closesAt')::timestamptz,
    (pg_temp.look_as_host(:'host') ->> 'closesAt')::timestamptz
  ],
  array[now() + interval '168 hours', now() + interval '168 hours'],
  'PICK-6: players and the host are told when it closes'
);

select pg_temp.set_age(:'code', interval '167 hours 59 minutes');
select is(
  array[pg_temp.look(:'code') is null, pg_temp.look_as_host(:'host') is null],
  array[false, false], 'PICK-6: a session can still be opened a minute before it closes'
);
select is(
  array[
    pg_temp.save_entry(:'code', pg_temp.device(4), 'Laurel', 'fill', null),
    pg_temp.remove_entry(:'code', pg_temp.device(4))
  ],
  array['ok', 'ok'], 'PICK-6: entries can still change a minute before it closes'
);

select pg_temp.stored(:'code') as at_closing \gset
select is(
  array[
    pg_temp.look(:'code', pg_temp.device(1))::text,
    pg_temp.look_as_host(:'host')::text,
    pg_temp.save_entry(:'code', pg_temp.device(4), 'Laurel', 'fill', null),
    pg_temp.save_entry(:'code', pg_temp.device(1), 'Laurel', 'fill', null),
    pg_temp.remove_entry(:'code', pg_temp.device(1))
  ],
  array[
    null, null,
    'ERROR session_unavailable', 'ERROR session_unavailable', 'ERROR session_unavailable'
  ],
  format('PICK-6: a session cannot be opened or changed %s after it was created', age)
)
from unnest(array['168 hours', '168 hours 1 second', '30 days']::interval[]) age
cross join lateral pg_temp.set_age(:'code', age);
select is(pg_temp.stored(:'code'), :'at_closing'::jsonb, 'PICK-6: nothing changed after it closed');
select isnt(pg_temp.look(:'big_code'), null, 'PICK-6: one session closing does not close another');

select * from finish();
rollback;
