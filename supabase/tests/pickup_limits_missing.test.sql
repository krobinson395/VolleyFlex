-- PICK-1: deleting the settings by accident doesn't remove the limit on new sessions.
-- The rest of the limits are in pickup_limits.test.sql.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(2);

delete from public.pickup_sessions;
delete from public.pickup_settings;

select lives_ok(
  'select public.create_pickup_session() from generate_series(1, 200)',
  'PICK-1: without the settings, 200 sessions can be started in an hour'
);
select throws_ok(
  'select public.create_pickup_session()', 'P0001', 'too_many_sessions',
  'PICK-1: without the settings, number 201 is refused'
);

select * from finish();
rollback;
