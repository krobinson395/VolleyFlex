-- PICK-6: save_pickup_entry refuses what it can before it locks the session, so
-- that a bad request can't hold up everyone else who is joining. A join code
-- that leads nowhere shows the order: the first check to fail gives the error.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

select throws_ok(
  format(
    'select public.save_pickup_entry(%L, %L, %L, %L, null, false, %L)',
    'no-such-session', device, name, 'fill', adult
  ),
  'P0001', error, what
)
from (values
  (repeat('d', 32), 'Fen', false, 'not_adult', 'age is checked first'),
  (repeat('d', 31), 'Fen', true, 'invalid_entry', 'the device token is checked first'),
  (repeat('d', 32), repeat('q', 100000), true, 'invalid_entry', 'the length of a name is checked first'),
  (repeat('d', 32), null, true, 'invalid_entry', 'a missing name is noticed first'),
  (repeat('d', 32), 'Fen', true, 'session_unavailable', 'then the session is looked up')
) attempts (device, name, adult, error, what);

select * from finish();
rollback;
