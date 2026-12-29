-- Pickup sessions: starting, sharing and joining. See docs/design/pickup.md.
-- Visitors can't touch the tables. They can only run the five functions granted
-- at the end, each of which checks the join code or token it is given.

create table public.pickup_sessions (
  id bigint generated always as identity primary key,
  join_code text not null unique,
  host_token_hash bytea not null unique,
  created_at timestamptz not null default now(),
  -- Hours, because a day can be 23 or 25 hours long in some time zones.
  closes_at timestamptz not null default now() + interval '168 hours'
);

create table public.pickup_players (
  -- Also the joining order.
  id bigint generated always as identity primary key,
  session_id bigint not null references public.pickup_sessions (id) on delete cascade,
  -- Null for players the host adds.
  device_token_hash bytea,
  name text not null
    constraint name_length check (char_length(name) between 1 and 40)
    constraint name_has_no_control_characters
      check (name !~ '[\u0001-\u001f\u007f-\u009f]')
    -- The collation makes this cover every alphabet, whatever the database's own.
    constraint name_has_a_letter_or_number
      check (name collate "und-x-icu" ~ '[[:alnum:]]'),
  first_choice text not null
    check (first_choice in ('setter', 'outside', 'middle', 'opposite', 'libero', 'fill')),
  second_choice text
    check (second_choice in ('setter', 'outside', 'middle', 'opposite', 'libero', 'fill')),
  willing_to_sub boolean not null,
  confirmed_adult_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (session_id, device_token_hash),
  constraint choices_go_together check (
    case
      when first_choice = 'fill' then second_choice is null
      else second_choice is not null and second_choice <> first_choice
    end
  )
);

alter table public.pickup_sessions enable row level security;
alter table public.pickup_players enable row level security;

-- Only for the functions below. Visitors can't run it.
create function public.is_pickup_session_full(p_session_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select count(*) >= 42 from public.pickup_players where session_id = p_session_id
$$;

create function public.create_pickup_session() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  -- Random UUIDs hold 122 bits from a secure source. Without the dashes they are
  -- plain letters and digits, which chat apps never cut off the end of a link.
  v_join_code text := replace(gen_random_uuid()::text, '-', '');
  v_host_token text := replace(gen_random_uuid()::text, '-', '');
begin
  insert into public.pickup_sessions (join_code, host_token_hash)
  values (v_join_code, sha256(convert_to(v_host_token, 'UTF8')));
  return jsonb_build_object('joinCode', v_join_code, 'hostToken', v_host_token);
end
$$;

create function public.get_pickup_session(p_join_code text, p_device_token text default null)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'closesAt', s.closes_at,
    'isFull', public.is_pickup_session_full(s.id),
    'players', (
      select coalesce(jsonb_agg(jsonb_build_object('name', p.name) order by p.id), '[]')
      from public.pickup_players p
      where p.session_id = s.id
    ),
    'me', (
      select jsonb_build_object(
        'name', p.name,
        'firstChoice', p.first_choice,
        'secondChoice', p.second_choice,
        'willingToSub', p.willing_to_sub
      )
      from public.pickup_players p
      where p.session_id = s.id
        and p.device_token_hash = sha256(convert_to(p_device_token, 'UTF8'))
    )
  )
  from public.pickup_sessions s
  where s.join_code = p_join_code and s.closes_at > now()
$$;

create function public.get_pickup_session_as_host(p_host_token text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'joinCode', s.join_code,
    'closesAt', s.closes_at,
    'isFull', public.is_pickup_session_full(s.id),
    'players', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'name', p.name,
            'firstChoice', p.first_choice,
            'secondChoice', p.second_choice,
            'willingToSub', p.willing_to_sub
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

create function public.save_pickup_entry(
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

create function public.remove_pickup_entry(p_join_code text, p_device_token text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_session_id bigint;
begin
  select id into v_session_id
  from public.pickup_sessions
  where join_code = p_join_code and closes_at > now();
  if not found then
    raise exception 'session_unavailable';
  end if;

  delete from public.pickup_players
  where session_id = v_session_id
    and device_token_hash = sha256(convert_to(p_device_token, 'UTF8'));
end
$$;

grant execute on function
  public.create_pickup_session(),
  public.get_pickup_session(text, text),
  public.get_pickup_session_as_host(text),
  public.save_pickup_entry(text, text, text, text, text, boolean, boolean),
  public.remove_pickup_entry(text, text)
to anon;
