-- "The profile" in docs/design/accounts.md: a display name and the age confirmation
-- (ACC-2), which nobody else can reach (ACC-5, QUAL-3).
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- Runs a query the way the API does: with the role and account from the session.
-- Gives back its result, or 'ERROR' and the message.
create function pg_temp.visit(query text, as_role text, account uuid default null)
returns text language plpgsql as $$
declare
  owner_role text := current_setting('role');
  result text;
begin
  perform set_config(
    'request.jwt.claims',
    jsonb_strip_nulls(jsonb_build_object('role', as_role, 'sub', account))::text,
    true
  );
  perform set_config('role', as_role, true);
  -- Only a query has a result to keep.
  if query ~* '^\s*select\M' then execute query into result; else execute query; end if;
  perform set_config('role', owner_role, true);
  return result;
exception when others then
  return 'ERROR ' || sqlerrm;
end $$;

-- As the database's owner, so that a missing table is a failed test and doesn't stop
-- the others.
create function pg_temp.as_owner(query text) returns text language sql as $$
  select pg_temp.visit(query, current_user::text)
$$;

-- Named arguments, because that is how the API passes them. Gives back 'ok' or the error.
create function pg_temp.save(account uuid, name text, adult boolean default true)
returns text language sql as $$
  select coalesce(nullif(pg_temp.visit(format(
    'select public.save_my_profile(p_display_name => %L, p_is_adult => %L)', name, adult
  ), 'authenticated', account), ''), 'ok')
$$;

create function pg_temp.my_name(account uuid) returns text language sql as $$
  select pg_temp.visit('select public.get_my_profile()', 'authenticated', account)
$$;

-- What is really stored for an account. Both times are how long ago they are.
create function pg_temp.stored(account uuid) returns text language sql as $$
  select pg_temp.as_owner(format(
    $q$
      select format('%%s, adult %%s, created %%s', display_name,
        now() - confirmed_adult_at, now() - created_at)
      from public.profiles where user_id = %L
    $q$, account
  ))
$$;

select plan(59);

select gen_random_uuid() as aster, gen_random_uuid() as bramble, gen_random_uuid() as clover \gset
insert into auth.users (id, email, raw_user_meta_data)
select id, id || '@example.com', '{"full_name": "Google Name", "name": "Google Name"}'
from unnest(array[:'aster', :'bramble', :'clover']::uuid[]) id;

-- The table

select is(
  (select relrowsecurity from pg_class where oid = to_regclass('public.profiles')), true,
  'QUAL-3: the table profiles has row level security'
);
select set_eq(
  $$
    select column_name::text from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles'
  $$,
  array['user_id', 'display_name', 'confirmed_adult_at', 'created_at'],
  'ACC-5: a profile has no place for Google''s name, picture or email address'
);

-- Signing up

select is(pg_temp.my_name(:'aster'), null, 'ACC-2: a new account has no display name yet');
select is(pg_temp.save(:'aster', 'Aster'), 'ok', 'ACC-2: a signed-in user can save a profile');
select is(pg_temp.my_name(:'aster'), 'Aster', 'ACC-2: they get their own display name back');
select is(
  pg_temp.stored(:'aster'), 'Aster, adult 00:00:00, created 00:00:00',
  'ACC-2: the moment they confirmed their age is stored'
);

-- Someone else

select is(pg_temp.my_name(:'bramble'), null, 'QUAL-3: a second user doesn''t get the first one''s profile');
select is(pg_temp.save(:'bramble', 'Bramble'), 'ok', 'QUAL-3: a second user can save a profile too');
select is(pg_temp.my_name(:'bramble'), 'Bramble', 'QUAL-3: the second user gets their own name back');
select is(pg_temp.my_name(:'aster'), 'Aster', 'QUAL-3: a second user''s name doesn''t change the first one''s');

-- Straight to the table, as visitors and as the person whose profile it is.
select is(
  pg_temp.visit(query, role, case role when 'authenticated' then :'aster'::uuid end),
  'ERROR permission denied for table profiles',
  format('QUAL-3: %s can''t %s profiles', role, split_part(query, ' ', 1))
)
from unnest(array['anon', 'authenticated']) role
cross join unnest(array[
  'select display_name from public.profiles',
  'insert into public.profiles (display_name) values (''Fen'')',
  'update public.profiles set display_name = ''Fen''',
  'delete from public.profiles'
]) query;

-- Without an account

select is(
  pg_temp.visit('select public.get_my_profile()', 'anon'),
  'ERROR permission denied for function get_my_profile',
  'QUAL-3: visitors can''t ask for a profile'
);
select is(
  pg_temp.visit('select public.save_my_profile(p_display_name => ''Fen'', p_is_adult => true)', 'anon'),
  'ERROR permission denied for function save_my_profile',
  'QUAL-3: visitors can''t save a profile'
);
select is(
  pg_temp.save(null, 'Fen'), 'ERROR not_signed_in',
  'QUAL-3: a session without an account can''t save a profile'
);
select ok(
  coalesce(pg_temp.my_name(null), 'ERROR not_signed_in') = 'ERROR not_signed_in',
  'QUAL-3: a session without an account gets no profile'
);
select is(
  pg_temp.as_owner('select count(*) from public.profiles where user_id is null or display_name = ''Fen'''), '0',
  'QUAL-3: nothing was stored for them'
);

-- Age

select is(pg_temp.save(:'clover', 'Clover', false), 'ERROR not_adult', 'ACC-2: someone under 18 is refused');
select is(pg_temp.save(:'clover', 'Clover', null), 'ERROR not_adult', 'ACC-2: a missing answer about age is refused');

-- Names. The rules are the same as in pickup_entries.test.sql.

select is(
  pg_temp.save(:'clover', entered), 'ERROR invalid_name', 'ACC-2: a display name cannot be ' || what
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
  pg_temp.as_owner(format('select count(*) from public.profiles where user_id = %L', :'clover')), '0',
  'ACC-2: nothing is stored for someone who was refused'
);

select is(
  pg_temp.save(:'bramble', entered) || ': ' || pg_temp.my_name(:'bramble'), 'ok: ' || trim(entered),
  'ACC-2: a display name can be ' || what
)
from (values
  ('Q', '1 character'),
  (repeat('q', 40), '40 characters'),
  (repeat('é', 40), '40 accented characters'),
  ('   ' || repeat('q', 40) || '   ', '40 characters with spaces around it, which are removed'),
  ('<b>Fen</b> & "Tib"', 'made of HTML'),
  ('Søren-Åse O''Quill 花', 'made of letters from other alphabets'),
  ('花', 'one letter without upper or lower case'),
  ('7', 'a number'),
  ('Aster', 'the same as someone else''s')
) names (entered, what);

-- Changing the name later. The clock stands still inside a test, so this moves the
-- times back.

select pg_temp.as_owner(
  'update public.profiles set confirmed_adult_at = now() - interval ''5 days'', created_at = now() - interval ''6 days'''
);
select is(pg_temp.save(:'aster', 'Aster One', null), 'ok', 'ACC-2: changing a name needs no answer about age');
select is(pg_temp.save(:'aster', 'Aster Two', false), 'ok', 'ACC-2: a name can be changed without the tick');
select is(
  pg_temp.stored(:'aster'), 'Aster Two, adult 5 days, created 6 days',
  'ACC-2: a new name keeps the moment they confirmed their age'
);
select is(
  pg_temp.stored(:'bramble'), 'Aster, adult 5 days, created 6 days',
  'QUAL-3: changing a name changes nobody else''s profile'
);
select is(pg_temp.save(:'aster', '...'), 'ERROR invalid_name', 'ACC-2: a change to a name that isn''t allowed is refused');
select is(
  pg_temp.stored(:'aster'), 'Aster Two, adult 5 days, created 6 days',
  'ACC-2: a refused change leaves the profile as it was'
);

-- Deleting the account

select lives_ok(
  format('delete from auth.users where id = %L', :'aster'), 'ACC-2: an account with a profile can be deleted'
);
select is(pg_temp.stored(:'aster'), null, 'ACC-2: the profile goes with the account');
select is(
  pg_temp.stored(:'bramble'), 'Aster, adult 5 days, created 6 days', 'ACC-2: other profiles stay'
);
-- A session can outlast its account by up to an hour.
select is(
  pg_temp.my_name(:'aster'), 'ERROR not_signed_in',
  'ACC-4 QUAL-3: a session whose account is gone is refused, unlike an unfinished sign-up'
);
select matches(
  pg_temp.save(:'aster', 'Aster'), '^ERROR (?!function)', 'QUAL-3: a session whose account is gone can''t save a profile'
);

-- Pickup

select is_empty(
  $$
    select conrelid::regclass, confrelid::regclass
    from pg_constraint
    where contype = 'f' and conrelid::regclass::text ~ '^(public\.)?pickup_'
      and confrelid::regclass::text !~ '^(public\.)?pickup_'
  $$,
  'PICK-1 PICK-2: no pickup table points to an account'
);

select * from finish();
rollback;
