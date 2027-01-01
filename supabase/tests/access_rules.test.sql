-- QUAL-3: access rules are enforced in the database. These checks cover
-- everything in the public schema. They can't tell whether a table's policies
-- are right, so each table also needs its own tests with a refused user.
--
-- Every test file starts as postgres. The local database does that by itself, but
-- `supabase test db --remote` signs in as a user who can't see pgTAP.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);

select is_empty(
  $$
    select c.relname
    from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity
  $$,
  'QUAL-3: every table has row level security turned on'
);

-- A view runs with its owner's rights, and so skips the tables' access rules,
-- unless it is created with security_invoker.
select is_empty(
  $$
    select c.relname
    from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and (
        c.relkind = 'm'
        or (
          c.relkind = 'v'
          and not coalesce(
            (
              select option_value::boolean
              from pg_options_to_table(c.reloptions)
              where option_name = 'security_invoker'
            ),
            false
          )
        )
      )
  $$,
  'QUAL-3: every view follows the access rules of its tables'
);

-- Everything visitors (anon) and signed-in users (authenticated) can reach,
-- however they were given it. When a migration grants something on purpose, add
-- it to the list below. Each line deserves a careful look. For example:
--   'anon SELECT games'                      the whole table, and later columns
--   'anon SELECT players.name'               one column
--   'anon EXECUTE join_session(uuid,text)'   a function
select set_eq(
  $$
    with relations as (
      select oid, relname
      from pg_class
      where relnamespace = 'public'::regnamespace
        and relkind in ('r', 'p', 'v', 'm', 'f')
    ),
    roles as (select unnest(array['anon', 'authenticated']) as role)
    select format('%s %s %s', role, privilege, relname)
    from relations
    cross join roles
    cross join unnest(array[
      'SELECT', 'INSERT', 'UPDATE', 'DELETE',
      'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'
    ]) as privilege
    where has_table_privilege(role, oid, privilege)
    union all
    select format('%s %s %s.%s', role, privilege, relname, attname)
    from relations
    join pg_attribute on attrelid = oid and attnum > 0 and not attisdropped
    cross join roles
    cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) as privilege
    where has_column_privilege(role, oid, attnum, privilege)
      and not has_table_privilege(role, oid, privilege)
    union all
    select format('%s EXECUTE %s', role, p.oid::regprocedure)
    from pg_proc p
    cross join unnest(array['anon', 'authenticated']) as role
    where p.pronamespace = 'public'::regnamespace
      and has_function_privilege(role, p.oid, 'EXECUTE')
  $$,
  array[
    -- Pickup. Each function checks the join code or token it is given.
    'anon EXECUTE create_pickup_session()',
    'anon EXECUTE get_pickup_session(text,text)',
    'anon EXECUTE get_pickup_session_as_host(text)',
    'anon EXECUTE save_pickup_entry(text,text,text,text,text,boolean,boolean)',
    'anon EXECUTE remove_pickup_entry(text,text)',
    'anon EXECUTE save_pickup_teams(text,integer,jsonb)',
    'anon EXECUTE add_pickup_player(text,uuid,text,text,text,boolean,boolean)',
    'anon EXECUTE change_pickup_player(text,uuid,text,text,text,boolean)',
    'anon EXECUTE remove_pickup_player(text,uuid)',
    'anon EXECUTE set_pickup_open(text,boolean)',
    -- The only one that checks nothing. It deletes what nobody can open anymore.
    'anon EXECUTE delete_closed_pickup_sessions()',
    -- Accounts. Each finds the person from their session, and never from an argument.
    'authenticated EXECUTE get_my_profile()',
    'authenticated EXECUTE save_my_profile(text,boolean)',
    'authenticated EXECUTE create_team(text,text)',
    'authenticated EXECUTE get_my_teams()',
    'authenticated EXECUTE get_team(uuid)',
    'authenticated EXECUTE get_invite(text)',
    'authenticated EXECUTE join_team(text)',
    'authenticated EXECUTE save_team(uuid,text,text,text,time without time zone,integer)',
    'authenticated EXECUTE reset_invite(uuid)',
    'authenticated EXECUTE leave_team(uuid)',
    'authenticated EXECUTE remove_player(uuid,uuid)',
    'authenticated EXECUTE hand_over_team(uuid,uuid)',
    'authenticated EXECUTE delete_team(uuid)',
    'authenticated EXECUTE delete_my_account()',
    'authenticated EXECUTE get_games(uuid)',
    'authenticated EXECUTE get_game(uuid)',
    'authenticated EXECUTE save_game(uuid,uuid,date,time without time zone,text,text,text,boolean,'
      'text,time without time zone,integer)',
    'authenticated EXECUTE cancel_game(uuid)',
    'authenticated EXECUTE save_answer(uuid,date,boolean,text,text,boolean)',
    'authenticated EXECUTE get_lineup_draft(uuid)',
    'authenticated EXECUTE publish_lineup(uuid,uuid,jsonb)',
    'authenticated EXECUTE close_answers(uuid,date)',
    'authenticated EXECUTE reopen_answers(uuid,uuid)',
    -- For everyone, and the only one here that checks nothing. It deletes only what is due.
    'anon EXECUTE delete_unfinished_sign_ups()',
    'authenticated EXECUTE delete_unfinished_sign_ups()',
    -- For everyone too, but they do nothing without a key that the database has made itself.
    'anon EXECUTE get_due_game(text)',
    'authenticated EXECUTE get_due_game(text)',
    'anon EXECUTE save_locked_lineup(text,uuid,text,jsonb)',
    'authenticated EXECUTE save_locked_lineup(text,uuid,text,jsonb)'
  ],
  'QUAL-3: visitors and users can reach only what is listed here'
);

select * from finish();
rollback;
