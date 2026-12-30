-- PICK-8: remove_pickup_entry works out the hash of the device token before it
-- locks the session, so that a huge token can't hold up everyone else. Nothing
-- shows the order from outside, so this looks at the function itself.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(1);

select ok(
  position('sha256' in prosrc) between 1 and position('for update' in prosrc),
  'PICK-8: the device token is hashed before the session is locked'
)
from pg_proc
where oid = 'public.remove_pickup_entry(text,text)'::regprocedure;

select * from finish();
rollback;
