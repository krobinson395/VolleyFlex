-- Pickup: how many sessions can be started in an hour, and how many entries players
-- can save in a minute. See "Limits" in docs/design/pickup.md.

create table public.pickup_settings (
  -- Can only be true, and only once, so there is never a second row.
  is_only_row boolean primary key default true check (is_only_row),
  max_new_sessions_per_hour integer not null
);

-- Without policies or grants, so visitors can't read or change it.
alter table public.pickup_settings enable row level security;

insert into public.pickup_settings (max_new_sessions_per_hour) values (200);

alter table public.pickup_sessions
  -- The entries that players saved in the minute from saves_counted_from.
  add column saves_counted integer not null default 0,
  add column saves_counted_from timestamptz not null default now();

create or replace function public.create_pickup_session() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  -- Random UUIDs hold 122 bits from a secure source. Without the dashes they are
  -- plain letters and digits, which chat apps never cut off the end of a link.
  v_join_code text := replace(gen_random_uuid()::text, '-', '');
  v_host_token text := replace(gen_random_uuid()::text, '-', '');
begin
  -- Sessions close 168 hours after they start, so these started in the last hour.
  -- Unlike created_at, closes_at has an index.
  if (
    select count(*) from public.pickup_sessions
    where closes_at > now() + interval '167 hours'
  ) >= coalesce((select max_new_sessions_per_hour from public.pickup_settings), 200) then
    raise exception 'too_many_sessions';
  end if;

  insert into public.pickup_sessions (join_code, host_token_hash)
  values (v_join_code, sha256(convert_to(v_host_token, 'UTF8')));
  return jsonb_build_object('joinCode', v_join_code, 'hostToken', v_host_token);
end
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
  v_saves_counted integer;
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
  select
    id,
    is_open,
    case when saves_counted_from > now() - interval '1 minute' then saves_counted else 0 end
  into v_session_id, v_is_open, v_saves_counted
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

  if v_saves_counted >= 60 then
    raise exception 'too_many_changes';
  end if;
  -- If the entry is refused below, this is undone.
  update public.pickup_sessions
  set
    saves_counted = v_saves_counted + 1,
    saves_counted_from = case when v_saves_counted = 0 then now() else saves_counted_from end
  where id = v_session_id;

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
