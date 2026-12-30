-- PICK-3: the host's functions refuse a huge name, and work out the hash of the host
-- token, before they lock the session, so that neither can hold up everyone else.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

-- A host token that leads nowhere shows the order: the first check to fail gives
-- the error.
select throws_ok(
  format('select public.' || call, name), 'P0001', error, what
)
from (values
  (
    'add_pickup_player(''no-such-token'', gen_random_uuid(), %L, ''fill'', null, false, true)',
    repeat('q', 100000), 'invalid_entry', 'PICK-3: when adding, the length of a name is checked first'
  ),
  (
    'add_pickup_player(''no-such-token'', gen_random_uuid(), %L, ''fill'', null, false, true)',
    'Fen', 'session_unavailable', 'PICK-3: when adding, then the session is looked up'
  ),
  (
    'change_pickup_player(''no-such-token'', gen_random_uuid(), %L, ''fill'', null, false)',
    repeat('q', 100000), 'invalid_entry', 'PICK-3: when changing, the length of a name is checked first'
  ),
  (
    'change_pickup_player(''no-such-token'', gen_random_uuid(), %L, ''fill'', null, false)',
    'Fen', 'session_unavailable', 'PICK-3: when changing, then the session is looked up'
  )
) attempts (call, name, error, what);

-- Nothing shows the order of the rest from outside, so this looks at the functions
-- themselves, without comments. If one leaves the locking to a helper, the helper's
-- code counts as coming right after the statement that runs it.
create function pg_temp.code_of(function regprocedure) returns text language plpgsql as $$
declare
  code text;
  helper record;
begin
  select lower(regexp_replace(prosrc, '--[^\n]*', '', 'g')) into code
  from pg_proc where oid = function;
  for helper in
    select proname, lower(regexp_replace(prosrc, '--[^\n]*', '', 'g')) as helper_code
    from pg_proc
    where pronamespace = 'public'::regnamespace and oid <> function
  loop
    code := regexp_replace(
      code, '(public\.' || helper.proname || '\([^;]*;)',
      '\1 ' || replace(helper.helper_code, '\', '\\') || ';'
    );
  end loop;
  return code;
end $$;

select ok(
  position('sha256' in code) between 1 and position('for update' in code),
  'PICK-3: ' || split_part(signature, '(', 1) || ' hashes the host token before it locks the session'
)
from unnest(array[
  'add_pickup_player(text,uuid,text,text,text,boolean,boolean)',
  'change_pickup_player(text,uuid,text,text,text,boolean)',
  'remove_pickup_player(text,uuid)',
  'set_pickup_open(text,boolean)'
]) signature
cross join lateral pg_temp.code_of(to_regprocedure('public.' || signature)) code;

select * from finish();
rollback;
