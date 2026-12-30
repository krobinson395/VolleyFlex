-- Pickup sessions: making teams. See "Making teams" in docs/design/pickup.md.

alter table public.pickup_sessions
  -- Goes up whenever a player joins, leaves, or changes their choices or sub answer.
  add column entries_version integer not null default 0,
  -- The entries_version that the teams were made from. Null until there are any.
  add column teams_version integer;

-- A player's place. All null for someone who isn't on a team.
alter table public.pickup_players
  add column team smallint check (team between 1 and 8),
  add column position text
    check (position in ('setter', 'outside', 'middle', 'opposite', 'libero')),
  add column is_sub boolean,
  add constraint place_is_complete check (num_nulls(team, position, is_sub) in (0, 3));

-- The next two are only for the functions below. Visitors can't run them.
create function public.pickup_placement(p_player public.pickup_players) returns jsonb
language sql stable set search_path = ''
as $$
  select case when p_player.team is not null then jsonb_build_object(
    'team', p_player.team,
    'position', p_player.position,
    'isSub', p_player.is_sub
  ) end
$$;

create function public.pickup_teams_status(p_session public.pickup_sessions) returns text
language sql stable set search_path = ''
as $$
  select case
    when not exists (
      select from public.pickup_players
      where session_id = p_session.id and team is not null
    ) then null
    when p_session.teams_version = p_session.entries_version then 'current'
    else 'outdated'
  end
$$;

create or replace function public.get_pickup_session(
  p_join_code text, p_device_token text default null
) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'closesAt', s.closes_at,
    'isFull', public.is_pickup_session_full(s.id),
    'teamsStatus', public.pickup_teams_status(s),
    'players', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object('name', p.name, 'placement', public.pickup_placement(p))
          order by p.id
        ),
        '[]'
      )
      from public.pickup_players p
      where p.session_id = s.id
    ),
    'me', (
      select jsonb_build_object(
        'name', p.name,
        'firstChoice', p.first_choice,
        'secondChoice', p.second_choice,
        'willingToSub', p.willing_to_sub,
        'placement', public.pickup_placement(p)
      )
      from public.pickup_players p
      where p.session_id = s.id
        and p.device_token_hash = sha256(convert_to(p_device_token, 'UTF8'))
    )
  )
  from public.pickup_sessions s
  where s.join_code = p_join_code and s.closes_at > now()
$$;

create or replace function public.get_pickup_session_as_host(p_host_token text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'joinCode', s.join_code,
    'closesAt', s.closes_at,
    'isFull', public.is_pickup_session_full(s.id),
    'teamsStatus', public.pickup_teams_status(s),
    'entriesVersion', s.entries_version,
    'players', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'name', p.name,
            'firstChoice', p.first_choice,
            'secondChoice', p.second_choice,
            'willingToSub', p.willing_to_sub,
            'placement', public.pickup_placement(p)
          )
          order by p.id
        ),
        '[]'
      )
      from public.pickup_players p
      where p.session_id = s.id
    )
  )
  from public.pickup_sessions s
  where s.host_token_hash = sha256(convert_to(p_host_token, 'UTF8')) and s.closes_at > now()
$$;

create or replace function public.save_pickup_entry(
  p_join_code text,
  p_device_token text,
  p_name text,
  p_first_choice text,
  p_second_choice text,
  p_willing_to_sub boolean,
  p_is_adult boolean
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_session_id bigint;
  v_device_token_hash bytea := sha256(convert_to(p_device_token, 'UTF8'));
  v_name text := btrim(p_name);
begin
  -- Before the lock, so that a huge name can't hold everyone else up while the
  -- table's rules search through it.
  if p_is_adult is not true then
    raise exception 'not_adult';
  end if;
  if p_device_token is null or char_length(p_device_token) < 32
    or v_name is null or char_length(v_name) > 40
  then
    raise exception 'invalid_entry';
  end if;

  -- The lock makes people who join at the same moment take turns. Otherwise each
  -- could count the players before the others were added, and go over the limit.
  -- It also keeps the players still while save_pickup_teams runs.
  select id into v_session_id
  from public.pickup_sessions
  where join_code = p_join_code and closes_at > now()
  for update;
  if not found then
    raise exception 'session_unavailable';
  end if;

  if public.is_pickup_session_full(v_session_id) and not exists (
    select from public.pickup_players
    where session_id = v_session_id and device_token_hash = v_device_token_hash
  ) then
    raise exception 'session_full';
  end if;

  -- Unless this device's entry already has the same answers, and so at most the
  -- name is new. If the entry is refused below, this is undone.
  update public.pickup_sessions
  set entries_version = entries_version + 1
  where id = v_session_id and not exists (
    select from public.pickup_players
    where session_id = v_session_id
      and device_token_hash = v_device_token_hash
      and first_choice = p_first_choice
      and second_choice is not distinct from p_second_choice
      and willing_to_sub = p_willing_to_sub
  );

  -- The table's own rules decide whether the rest of the entry is allowed.
  insert into public.pickup_players (
    session_id, device_token_hash, name,
    first_choice, second_choice, willing_to_sub, confirmed_adult_at
  )
  values (
    v_session_id, v_device_token_hash, v_name,
    p_first_choice, p_second_choice, p_willing_to_sub, now()
  )
  on conflict (session_id, device_token_hash) do update set
    name = excluded.name,
    first_choice = excluded.first_choice,
    second_choice = excluded.second_choice,
    willing_to_sub = excluded.willing_to_sub;
exception
  when check_violation or not_null_violation then
    raise exception 'invalid_entry';
end
$$;

create or replace function public.remove_pickup_entry(p_join_code text, p_device_token text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_session_id bigint;
  -- Before the lock, so that a huge token can't hold everyone else up.
  v_device_token_hash bytea := sha256(convert_to(p_device_token, 'UTF8'));
begin
  -- The same lock as when saving, and always before touching a player, so that
  -- two people can't each wait for the other.
  select id into v_session_id
  from public.pickup_sessions
  where join_code = p_join_code and closes_at > now()
  for update;
  if not found then
    raise exception 'session_unavailable';
  end if;

  delete from public.pickup_players
  where session_id = v_session_id and device_token_hash = v_device_token_hash;
  if found then
    update public.pickup_sessions
    set entries_version = entries_version + 1
    where id = v_session_id;
  end if;
end
$$;

create function public.save_pickup_teams(
  p_host_token text,
  p_entries_version integer,
  p_placements jsonb
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_session public.pickup_sessions;
begin
  -- Nobody can join, leave or change an entry until this is done.
  select * into v_session
  from public.pickup_sessions
  where host_token_hash = sha256(convert_to(p_host_token, 'UTF8')) and closes_at > now()
  for update;
  if not found then
    raise exception 'session_unavailable';
  end if;
  if p_entries_version is distinct from v_session.entries_version then
    raise exception 'players_changed';
  end if;

  -- Each step relies on the one before it. Checking the length first also means
  -- that a huge list is never read.
  if jsonb_typeof(p_placements) is distinct from 'array' then
    raise exception 'invalid_teams';
  end if;
  if jsonb_array_length(p_placements) <> (
    select count(*) from public.pickup_players where session_id = v_session.id
  ) then
    raise exception 'invalid_teams';
  end if;
  if exists (
    select from jsonb_array_elements(p_placements) place
    -- `is not true`, because a missing value makes the whole test null.
    where (
      jsonb_typeof(place -> 'team') = 'number'
      and place ->> 'team' ~ '^[1-8]$'
      and place ->> 'position' in ('setter', 'outside', 'middle', 'opposite', 'libero')
      and jsonb_typeof(place -> 'isSub') = 'boolean'
    ) is not true
  ) then
    raise exception 'invalid_teams';
  end if;
  if exists (
    select from jsonb_array_elements(p_placements) place
    group by place ->> 'team'
    having count(*) not between 5 and 14
  ) then
    raise exception 'invalid_teams';
  end if;
  -- No team number is skipped when the highest is also how many there are. With
  -- no players there is no highest, which is refused too.
  if (
    select max((place ->> 'team')::integer) is distinct from count(distinct place ->> 'team')
    from jsonb_array_elements(p_placements) place
  ) then
    raise exception 'invalid_teams';
  end if;

  update public.pickup_players player
  set
    team = (place ->> 'team')::smallint,
    position = place ->> 'position',
    is_sub = (place ->> 'isSub')::boolean
  from (
    select id, row_number() over (order by id) as number
    from public.pickup_players
    where session_id = v_session.id
  ) joined
  join jsonb_array_elements(p_placements) with ordinality places (place, number) using (number)
  where player.id = joined.id;

  update public.pickup_sessions
  set teams_version = v_session.entries_version
  where id = v_session.id;
end
$$;

grant execute on function public.save_pickup_teams(text, integer, jsonb) to anon;
