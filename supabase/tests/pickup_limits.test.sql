-- "Limits" in docs/design/pickup.md: how many sessions can be started in an hour
-- (PICK-1), and how many entries players can save in a minute (PICK-2, PICK-8).
-- Which refusal comes first when several apply isn't in the design.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- What visitors can do is explained in pickup_entries.test.sql. This can also run
-- as someone else.
create function pg_temp.visit(query text, as_role text default 'anon')
returns text language plpgsql as $$
declare
  owner_role text := current_setting('role');
  result text;
begin
  perform set_config('role', as_role, true);
  -- Only a query has a result to keep.
  if query ~* '^\s*select\M' then execute query into result; else execute query; end if;
  perform set_config('role', owner_role, true);
  return coalesce(nullif(result, ''), 'ok');
exception when others then
  return 'ERROR ' || sqlerrm;
end $$;

-- The same as the database's owner, so that a missing table is a failed test and
-- doesn't stop the others.
create function pg_temp.as_owner(query text) returns text language sql as $$
  select pg_temp.visit(query, current_user::text)
$$;

-- Fills in the settings again as the migrations do, because seed.sql changes them
-- in a local database. The database keeps a copy of every migration it has run.
create function pg_temp.restore_settings() returns void language plpgsql as $$
declare
  statement text;
begin
  perform pg_temp.as_owner('delete from public.pickup_settings');
  for statement in
    select one
    from supabase_migrations.schema_migrations m
    cross join lateral unnest(m.statements) with ordinality parts (one, place)
    where one ~* '^\s*(--[^\n]*\n\s*)*(insert\s+into|update)\s+(public\.)?pickup_settings\M'
    order by m.version, place
  loop
    perform pg_temp.as_owner(statement);
  end loop;
end $$;

-- Tries to add a second row in every way that could get past a rule about one of
-- the columns. Gives back how many rows there are then.
create function pg_temp.rows_after_adding() returns text language plpgsql as $$
declare
  other text;
begin
  perform pg_temp.as_owner('insert into public.pickup_settings default values');
  perform pg_temp.as_owner('insert into public.pickup_settings (max_new_sessions_per_hour) values (300)');
  for other in
    select column_name from information_schema.columns
    where table_schema = 'public' and table_name = 'pickup_settings'
      and column_name <> 'max_new_sessions_per_hour'
  loop
    perform pg_temp.as_owner(format(
      $q$
        insert into public.pickup_settings
        select (jsonb_populate_record(s, jsonb_build_object(%1$L,
          case jsonb_typeof(to_jsonb(s) -> %1$L)
            when 'boolean' then to_jsonb(not (to_jsonb(s) ->> %1$L)::boolean)
            when 'number' then to_jsonb((to_jsonb(s) ->> %1$L)::numeric + 1)
            else to_jsonb('other'::text)
          end
        ))).*
        from public.pickup_settings s limit 1
      $q$, other
    ));
  end loop;
  return pg_temp.as_owner('select count(*) from public.pickup_settings');
end $$;

create function pg_temp.start_session() returns text language sql as $$
  select case when answer like 'ERROR %' then answer else 'ok' end
  from pg_temp.visit('select public.create_pickup_session()') answer
$$;

create function pg_temp.save(join_code text, device int, name text default 'Fen', adult boolean default true)
returns text language sql as $$
  select pg_temp.visit(format(
    'select public.save_pickup_entry(p_join_code => %L, p_device_token => %L,
      p_name => %L, p_first_choice => %L, p_second_choice => null,
      p_willing_to_sub => false, p_is_adult => %L)',
    join_code, 'device-' || lpad(device::text, 40, '0'), name, 'fill', adult
  ))
$$;

create function pg_temp.remove(join_code text, device int) returns text language sql as $$
  select pg_temp.visit(format(
    'select public.remove_pickup_entry(p_join_code => %L, p_device_token => %L)',
    join_code, 'device-' || lpad(device::text, 40, '0')
  ))
$$;

-- Runs a query many times, one after the other. Gives back each answer it got and
-- how often, such as 'ok 60'.
create function pg_temp.many(times int, query text) returns text language plpgsql as $$
declare
  answer text;
  answers text[];
begin
  for turn in 1..times loop
    execute query into answer;
    answers := answers || answer;
  end loop;
  return (
    select string_agg(format('%s %s', one, count), ', ' order by one)
    from (select one, count(*) from unnest(answers) one group by one) counts
  );
end $$;

create function pg_temp.save_many(join_code text, times int) returns text language sql as $$
  select pg_temp.many(times, format('select pg_temp.save(%L, 1)', join_code))
$$;

-- The clock stands still inside a test. So this moves every time that is stored
-- about a session back instead, whatever the columns are called.
create function pg_temp.pass_time(join_code text, away interval) returns void
language plpgsql as $$
declare
  session bigint := (select s.id from public.pickup_sessions s where s.join_code = $1);
  place record;
begin
  for place in
    select t.table_name, c.column_name,
      case when t.table_name = 'pickup_sessions' then 'id' else 'session_id' end as key
    from information_schema.tables t join information_schema.columns c using (table_schema, table_name)
    where t.table_schema = 'public' and t.table_type = 'BASE TABLE'
      and c.data_type like 'timestamp%'
      and (t.table_name = 'pickup_sessions' or exists (
        select from information_schema.columns k
        where k.table_schema = 'public' and k.table_name = t.table_name and k.column_name = 'session_id'
      ))
  loop
    execute format(
      'update public.%I set %I = %2$I - %L::interval where %I = %L',
      place.table_name, place.column_name, away, place.key, session
    );
  end loop;
end $$;

create function pg_temp.stored(join_code text) returns jsonb language sql as $$
  select to_jsonb(s) || jsonb_build_object('players', (
    select jsonb_agg(to_jsonb(p) order by p.id) from public.pickup_players p where p.session_id = s.id
  ))
  from public.pickup_sessions s where s.join_code = $1
$$;

select plan(45);

-- New sessions

delete from public.pickup_sessions;
select pg_temp.restore_settings() \g /dev/null
select is(
  pg_temp.as_owner('select string_agg(max_new_sessions_per_hour::text, '','') from public.pickup_settings'),
  '200', 'PICK-1: the migrations fill in one limit, of 200'
);
select is(
  pg_temp.many(200, 'select pg_temp.start_session()'), 'ok 200',
  'PICK-1: 200 sessions can be started in an hour'
);
select is(
  pg_temp.start_session(), 'ERROR too_many_sessions',
  'PICK-1: number 201 is refused'
);
select is(
  (select count(*) from public.pickup_sessions), 200::bigint,
  'PICK-1: a session that is refused is not there'
);

select join_code as oldest from public.pickup_sessions order by id limit 1 \gset
select pg_temp.pass_time(:'oldest', '59 minutes 59 seconds') \g /dev/null
select is(
  pg_temp.start_session(), 'ERROR too_many_sessions',
  'PICK-1: a session from just under an hour ago still counts'
);
select pg_temp.pass_time(:'oldest', '2 seconds') \g /dev/null
select is(pg_temp.start_session(), 'ok', 'PICK-1: a session from over an hour ago does not count');
select is(
  pg_temp.start_session(), 'ERROR too_many_sessions',
  'PICK-1: that makes room for one, and no more'
);

select pg_temp.as_owner('update public.pickup_settings set max_new_sessions_per_hour = 201') \g /dev/null
select is(pg_temp.start_session(), 'ok', 'PICK-1: the setting raises the limit');
select is(
  pg_temp.start_session(), 'ERROR too_many_sessions',
  'PICK-1: the raised limit is a limit too'
);

-- The table with that setting. access_rules.test.sql covers every table's row level
-- security and grants. These try it, as someone who should be refused.

select ok(
  (select relrowsecurity from pg_class where oid = to_regclass('public.pickup_settings')),
  'QUAL-3: the settings have row level security turned on'
);
select is(
  pg_temp.visit(query, as_role), 'ERROR permission denied for table pickup_settings',
  format('QUAL-3: %s cannot %s the settings', as_role, split_part(query, ' ', 1))
)
from unnest(array['anon', 'authenticated']) as_role
cross join unnest(array[
  'select max_new_sessions_per_hour from public.pickup_settings',
  'insert into public.pickup_settings (max_new_sessions_per_hour) values (9999)',
  'update public.pickup_settings set max_new_sessions_per_hour = 9999',
  'delete from public.pickup_settings'
]) query;
select is(pg_temp.rows_after_adding(), '1', 'PICK-1: the settings cannot have a second row');

-- Entries. Codes and host tokens are chosen here, so that the sessions need no
-- place under the limit above.

insert into public.pickup_sessions (join_code, host_token_hash)
select code, sha256(convert_to('host of ' || code, 'UTF8'))
from unnest(array['busy', 'quiet', 'joining', 'mistakes', 'hosted']) code;

select is(
  pg_temp.many(1, format('select pg_temp.save(%L, %s)', 'busy', device)), 'ok 1',
  format('PICK-2: player %s of 5 joins', device)
)
from generate_series(1, 5) device;
select is(
  pg_temp.save_many('busy', 55), 'ok 55',
  'PICK-2 PICK-8: 60 entries can be saved in a minute, 5 by joining and 55 by changing'
);
select pg_temp.stored('busy') as before \gset
select is(
  pg_temp.save('busy', device, name), 'ERROR too_many_changes', 'PICK-2 PICK-8: number 61 is refused for ' || who
)
from (values
  (1, 'Fen', 'a player who changes nothing'),
  (2, 'Tib', 'a player with a new name'),
  (6, 'Fen', 'someone who joins')
) entries (device, name, who);
select ok(pg_temp.stored('busy') = :'before'::jsonb, 'PICK-2 PICK-8: a refusal changes nothing');
select is(pg_temp.save('quiet', 1), 'ok', 'PICK-2: other sessions are not affected');

-- What is never refused, while that session is over its limit

select is(
  pg_temp.visit(format(
    'select public.save_pickup_teams(%L, %s, %L)', 'host of busy',
    (select entries_version from public.pickup_sessions where join_code = 'busy'),
    '[{"team":1,"position":"setter","isSub":false},{"team":1,"position":"outside","isSub":false},
      {"team":1,"position":"outside","isSub":false},{"team":1,"position":"middle","isSub":false},
      {"team":1,"position":"middle","isSub":false}]'
  )),
  'ok', 'PICK-3 PICK-4: the host can still assign positions'
);
select is(pg_temp.visit(query), 'ok', 'PICK-3: the host can still ' || what)
from (values
  (1, 'add a player', $$ select public.add_pickup_player('host of busy',
    '00000000-0000-4000-8000-000000000001', 'Marlowe', 'fill', null, false, true) $$),
  (2, 'change a player', $$ select public.change_pickup_player('host of busy',
    '00000000-0000-4000-8000-000000000001', 'Marlowe', 'setter', 'fill', false) $$),
  (3, 'remove a player', $$ select public.remove_pickup_player('host of busy',
    '00000000-0000-4000-8000-000000000001') $$),
  (4, 'close the session to new players', $$ select public.set_pickup_open('host of busy', false) $$),
  (5, 'open it again', $$ select public.set_pickup_open('host of busy', true) $$)
) tools (place, what, query)
order by place;
select is(pg_temp.remove('busy', 5), 'ok', 'PICK-8: players can still remove their own entry');

-- A minute later

select pg_temp.pass_time('busy', '59 seconds') \g /dev/null
select is(
  pg_temp.save('busy', 1), 'ERROR too_many_changes',
  'PICK-2 PICK-8: entries are still refused just before the minute is over'
);
select pg_temp.pass_time('busy', '2 seconds') \g /dev/null
select is(
  pg_temp.save_many('busy', 61), 'ERROR too_many_changes 1, ok 60',
  'PICK-2 PICK-8: a minute later, another 60 can be saved, and no more'
);

-- What counts

select is(
  pg_temp.many(61, $$ select pg_temp.save('joining', 1) || ' then ' || pg_temp.remove('joining', 1) $$),
  'ERROR too_many_changes then ok 1, ok then ok 60',
  'PICK-2 PICK-8: joining counts, and leaving in between makes no difference'
);

select is(pg_temp.save_many('mistakes', 59), 'ok 59', 'PICK-2: 59 entries are saved');
select is(
  array[
    pg_temp.many(5, $$ select pg_temp.save('mistakes', 1, '') $$),
    pg_temp.many(5, $$ select pg_temp.save('mistakes', 2, 'Tib', false) $$)
  ],
  array['ERROR invalid_entry 5', 'ERROR not_adult 5'],
  'PICK-2: 10 entries with mistakes are refused'
);
select is(
  pg_temp.save_many('mistakes', 2), 'ERROR too_many_changes 1, ok 1',
  'PICK-2: refused entries do not count'
);

select is(
  pg_temp.many(70, $$ select pg_temp.visit($q$ select public.add_pickup_player('host of hosted',
    '00000000-0000-4000-8000-000000000001', 'Marlowe', 'fill', null, false, true) $q$) $$),
  'ok 70', 'PICK-3: the host can save more than 60 times in a minute'
);
select is(
  pg_temp.save_many('hosted', 61), 'ERROR too_many_changes 1, ok 60',
  'PICK-3: what the host saves does not count for the players'
);

select * from finish();
rollback;
