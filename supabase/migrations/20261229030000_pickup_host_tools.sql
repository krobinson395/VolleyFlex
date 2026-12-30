-- Pickup sessions: the host's tools, and deleting closed sessions. See "Host tools"
-- and "Deleting closed sessions" in docs/design/pickup.md.

alter table public.pickup_sessions
  -- False while the host has closed the session to new players.
  add column is_open boolean not null default true;

-- For finding the sessions to delete.
create index on public.pickup_sessions (closes_at);

alter table public.pickup_players
  -- How the host says which player is meant. The table's own id counts players
  -- across every session, so it is never sent to anyone.
  add column player_id uuid not null default gen_random_uuid(),
  add unique (session_id, player_id);

create or replace function public.get_pickup_session(
  p_join_code text, p_device_token text default null
) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'closesAt', s.closes_at,
    'isFull', public.is_pickup_session_full(s.id),
    'isOpen', s.is_open,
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
    'isOpen', s.is_open,
    'teamsStatus', public.pickup_teams_status(s),
    'entriesVersion', s.entries_version,
    'players', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', p.player_id,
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
  v_is_open boolean;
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
  select id, is_open into v_session_id, v_is_open
  from public.pickup_sessions
  where join_code = p_join_code and closes_at > now()
  for update;
  if not found then
    raise exception 'session_unavailable';
  end if;

  if not exists (
    select from public.pickup_players
    where session_id = v_session_id and device_token_hash = v_device_token_hash
  ) then
    if not v_is_open then
      raise exception 'not_open';
    end if;
    if public.is_pickup_session_full(v_session_id) then
      raise exception 'session_full';
    end if;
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

-- Only for the functions below. Visitors can't run it. Gives back the ID of the
-- host's session, which nobody else can then change until the caller is done.
create function public.lock_pickup_session_as_host(p_host_token text) returns bigint
language plpgsql set search_path = ''
as $$
declare
  v_session_id bigint;
  -- Before the lock, so that a huge token can't hold everyone else up.
  v_host_token_hash bytea := sha256(convert_to(p_host_token, 'UTF8'));
begin
  select id into v_session_id
  from public.pickup_sessions
  where host_token_hash = v_host_token_hash and closes_at > now()
  for update;
  if not found then
    raise exception 'session_unavailable';
  end if;
  return v_session_id;
end
$$;

-- Adding someone again with the same ID changes them, so that a host whose reply
-- was lost can press the button again.
create function public.add_pickup_player(
  p_host_token text,
  p_player_id uuid,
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
  v_name text := btrim(p_name);
begin
  -- Before the lock, as in save_pickup_entry.
  if p_is_adult is not true then
    raise exception 'not_adult';
  end if;
  if p_player_id is null or v_name is null or char_length(v_name) > 40 then
    raise exception 'invalid_entry';
  end if;

  v_session_id := public.lock_pickup_session_as_host(p_host_token);
  if public.is_pickup_session_full(v_session_id) and not exists (
    select from public.pickup_players
    where session_id = v_session_id and player_id = p_player_id
  ) then
    raise exception 'session_full';
  end if;

  update public.pickup_sessions
  set entries_version = entries_version + 1
  where id = v_session_id and not exists (
    select from public.pickup_players
    where session_id = v_session_id
      and player_id = p_player_id
      and first_choice = p_first_choice
      and second_choice is not distinct from p_second_choice
      and willing_to_sub = p_willing_to_sub
  );

  insert into public.pickup_players (
    session_id, player_id, name,
    first_choice, second_choice, willing_to_sub, confirmed_adult_at
  )
  values (
    v_session_id, p_player_id, v_name,
    p_first_choice, p_second_choice, p_willing_to_sub, now()
  )
  on conflict (session_id, player_id) do update set
    name = excluded.name,
    first_choice = excluded.first_choice,
    second_choice = excluded.second_choice,
    willing_to_sub = excluded.willing_to_sub;
exception
  when check_violation or not_null_violation then
    raise exception 'invalid_entry';
end
$$;

create function public.change_pickup_player(
  p_host_token text,
  p_player_id uuid,
  p_name text,
  p_first_choice text,
  p_second_choice text,
  p_willing_to_sub boolean
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_session_id bigint;
  v_name text := btrim(p_name);
begin
  if p_player_id is null or v_name is null or char_length(v_name) > 40 then
    raise exception 'invalid_entry';
  end if;

  v_session_id := public.lock_pickup_session_as_host(p_host_token);
  update public.pickup_sessions
  set entries_version = entries_version + 1
  where id = v_session_id and not exists (
    select from public.pickup_players
    where session_id = v_session_id
      and player_id = p_player_id
      and first_choice = p_first_choice
      and second_choice is not distinct from p_second_choice
      and willing_to_sub = p_willing_to_sub
  );

  update public.pickup_players
  set
    name = v_name,
    first_choice = p_first_choice,
    second_choice = p_second_choice,
    willing_to_sub = p_willing_to_sub
  where session_id = v_session_id and player_id = p_player_id;
  if not found then
    -- This also undoes the new version.
    raise exception 'player_gone';
  end if;
exception
  when check_violation or not_null_violation then
    raise exception 'invalid_entry';
end
$$;

create function public.remove_pickup_player(p_host_token text, p_player_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_session_id bigint;
begin
  if p_player_id is null then
    raise exception 'invalid_entry';
  end if;

  v_session_id := public.lock_pickup_session_as_host(p_host_token);
  delete from public.pickup_players
  where session_id = v_session_id and player_id = p_player_id;
  if found then
    update public.pickup_sessions
    set entries_version = entries_version + 1
    where id = v_session_id;
  end if;
end
$$;

create function public.set_pickup_open(p_host_token text, p_is_open boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_session_id bigint;
begin
  if p_is_open is null then
    raise exception 'invalid_entry';
  end if;

  v_session_id := public.lock_pickup_session_as_host(p_host_token);
  update public.pickup_sessions set is_open = p_is_open where id = v_session_id;
end
$$;

-- Checks nothing, because it can only delete what nobody can open anymore, and
-- says nothing about it. The players go with their session. It has a limit, so that
-- a huge backlog can't run into the time limit, which would undo all of it.
create function public.delete_closed_pickup_sessions() returns void
language sql security definer set search_path = ''
as $$
  delete from public.pickup_sessions
  -- As an array, so that the sessions are picked only once.
  where id = any (array(
    select id from public.pickup_sessions
    where closes_at <= now()
    order by closes_at
    limit 5000
    for update skip locked
  ))
$$;

grant execute on function
  public.add_pickup_player(text, uuid, text, text, text, boolean, boolean),
  public.change_pickup_player(text, uuid, text, text, text, boolean),
  public.remove_pickup_player(text, uuid),
  public.set_pickup_open(text, boolean),
  public.delete_closed_pickup_sessions()
to anon;
