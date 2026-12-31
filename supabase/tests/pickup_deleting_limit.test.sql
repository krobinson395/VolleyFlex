-- Deleting closed sessions in parts (PICK-6), so that a huge backlog can't run
-- into the database's time limit. The rest is in pickup_deleting.test.sql.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(3);

-- Other sessions that have closed would count towards the 5,000.
delete from public.pickup_sessions where closes_at <= now();

-- The newest first, so that the order they were added in is no help.
insert into public.pickup_sessions (join_code, host_token_hash, created_at, closes_at)
select 'many-' || number, sha256(convert_to('many-' || number, 'UTF8')),
  now() - interval '169 hours' - number * interval '1 second',
  now() - interval '1 hour' - number * interval '1 second'
from generate_series(1, 5003) number;

set local role anon;
select public.delete_closed_pickup_sessions() \g /dev/null
set local role postgres;
select set_eq(
  $$ select join_code from public.pickup_sessions where join_code like 'many-%' $$,
  array['many-1', 'many-2', 'many-3'],
  'PICK-6: one run deletes the 5,000 that closed first'
);

set local role anon;
select public.delete_closed_pickup_sessions() \g /dev/null
set local role postgres;
select is_empty(
  $$ select from public.pickup_sessions where join_code like 'many-%' $$,
  'PICK-6: the next run deletes the rest'
);

-- One connection can't hold a lock against itself, so this only looks at how the
-- function is written. pickup-host-details.spec.ts tries it with two.
select matches(
  pg_get_functiondef('public.delete_closed_pickup_sessions()'::regprocedure),
  'for update skip locked',
  'PICK-6: a run skips what another one is deleting'
);

select * from finish();
rollback;
