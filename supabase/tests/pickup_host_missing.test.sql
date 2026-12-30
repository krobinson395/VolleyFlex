-- PICK-3: what the host's functions say when an answer is missing altogether. The
-- rest of what they refuse is in pickup_host_tools.test.sql.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

select public.create_pickup_session() ->> 'hostToken' as host \gset

select throws_ok(
  format('select public.remove_pickup_player(%L, null)', :'host'), 'P0001', 'invalid_entry',
  'PICK-3: removing is refused without a player ID'
);
select throws_ok(
  'select public.' || call, 'P0001', 'session_unavailable',
  'QUAL-3: a missing host token is like a wrong one for ' || split_part(call, '(', 1)
)
from unnest(array[
  'add_pickup_player(null, gen_random_uuid(), ''Fen'', ''fill'', null, false, true)',
  'change_pickup_player(null, gen_random_uuid(), ''Fen'', ''fill'', null, false)',
  'remove_pickup_player(null, gen_random_uuid())',
  'set_pickup_open(null, true)'
]) call;

select * from finish();
rollback;
