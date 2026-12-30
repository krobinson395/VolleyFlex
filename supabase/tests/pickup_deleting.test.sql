-- Deleting pickup sessions once their 7 days are over (PICK-6). Not to be confused
-- with closing a session to new players, which deletes nothing.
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

create function pg_temp.device(number int) returns text language sql as $$
  select 'device-' || lpad(number::text, 40, '0')
$$;


-- Makes a session close this long from now, or ago when it is negative.
create function pg_temp.set_closing(join_code text, away interval) returns void language sql as $$
  update public.pickup_sessions s
  set created_at = now() + away - interval '168 hours', closes_at = now() + away
  where s.join_code = $1
$$;

create function pg_temp.delete_closed() returns text language sql as $$
  select coalesce(nullif(pg_temp.visit('select public.delete_closed_pickup_sessions()'), ''), 'ok')
$$;

select plan(13);

-- One player in each session, on the same device. The number is its place in the
-- list below.

create temporary table made as
select place, away, what, pg_temp.start_session() ->> 'joinCode' as code, null::bigint as id
from (values
  (1, interval '168 hours', 'one that was just created'),
  (2, interval '1 microsecond', 'one that closes a moment later'),
  (3, interval '1 hour', 'one that is closed to new players, but not over'),
  (4, interval '0', 'one that closes right now'),
  (5, interval '-1 second', 'one that closed a second ago'),
  (6, interval '-30 days', 'one that closed long ago')
) sessions (place, away, what);
update made set id = s.id from public.pickup_sessions s where s.join_code = made.code;
select pg_temp.save_entry(code, pg_temp.device(1), 'Aster ' || place, 'fill', null)
from made order by place \g /dev/null
select pg_temp.set_closing(code, away) from made \g /dev/null

-- Skipped while there is no such column. Then this session is like the others.
do $$
begin
  if exists (
    select from information_schema.columns
    where table_name = 'pickup_sessions' and column_name = 'is_open'
  ) then
    update public.pickup_sessions set is_open = false
    where id = (select id from made where place = 3);
  end if;
end $$;

create function pg_temp.left_of(place int) returns text language sql as $$
  select format(
    '%s session, %s player',
    (select count(*) from public.pickup_sessions s where s.id = made.id),
    (select count(*) from public.pickup_players p where p.session_id = made.id)
  )
  from made where made.place = $1
$$;

select is(
  pg_temp.look(code) is not null, place <= 3,
  format('PICK-6: before deleting, %s %s be opened', what, case when place <= 3 then 'can' else 'cannot' end)
)
from made where place in (2, 4) order by place;

select is(pg_temp.delete_closed(), 'ok', 'PICK-6: anyone can start the deletion, and it gives nothing back');
select is(
  pg_temp.left_of(place),
  case when place <= 3 then '1 session, 1 player' else '0 session, 0 player' end,
  format('PICK-6: %s is %s', what, case when place <= 3 then 'kept, with its player' else 'deleted, with its player' end)
)
from made order by place;
select is(pg_temp.delete_closed(), 'ok', 'PICK-6: deleting again when nothing has closed is not an error');

-- Many at once, more than the 1000 rows that the API handles in one answer.

create temporary table many (id bigint);
with added as (
  insert into public.pickup_sessions (join_code, host_token_hash, created_at, closes_at)
  select 'many-' || number, sha256(convert_to('many-' || number, 'UTF8')),
    now() - interval '169 hours', now() - interval '1 hour'
  from generate_series(1, 2500) number
  returning id
)
insert into many select id from added;
insert into public.pickup_players
  (session_id, name, first_choice, willing_to_sub, confirmed_adult_at)
select id, 'Filler ' || number, 'fill', false, now()
from many cross join lateral generate_series(1, case when id % 100 = 0 then 42 else 1 end) number;
select is(pg_temp.delete_closed(), 'ok', 'PICK-6: thousands of closed sessions can be deleted at once');
select is(
  array[
    (select count(*) from public.pickup_sessions join many using (id))::text,
    (select count(*) from public.pickup_players where session_id in (select id from many))::text,
    pg_temp.left_of(1), pg_temp.left_of(2)
  ],
  array['0', '0', '1 session, 1 player', '1 session, 1 player'],
  'PICK-6: one run deletes every closed session, however many there are'
);

select isnt_empty(
  $$
    select from pg_index
    join pg_attribute on attrelid = indrelid and attnum = indkey[0]
    where indrelid = 'public.pickup_sessions'::regclass and attname = 'closes_at'
  $$,
  'PICK-6: an index finds the closed sessions without reading them all'
);

select * from finish();
rollback;
