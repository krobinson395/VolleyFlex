-- Teams and invites. See docs/design/teams.md. Nobody can touch the tables. Signed-in
-- users can only run the functions granted at the end, which find the person from their
-- session and never from an argument.

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  -- The same rules as for a display name in profiles.
  name text not null
    constraint team_name_length check (char_length(name) between 1 and 40)
    constraint team_name_has_no_control_characters
      check (name !~ '[\u0001-\u001f\u007f-\u009f]')
    constraint team_name_has_a_letter_or_number
      check (name collate "und-x-icu" ~ '[[:alnum:]]'),
  time_zone text not null,
  captain_id uuid not null,
  -- 122 random bits as plain letters and digits, like the codes in pickup links.
  invite_code text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);

create table public.team_members (
  team_id uuid not null references public.teams (id),
  -- Only someone with a finished profile. Until accounts can be deleted, in step 4, this
  -- also stops the deletion of an account that is on a team.
  user_id uuid not null references public.profiles (user_id),
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

-- The captain is always one of the players. It is checked at the end of a transaction,
-- because a new team and its captain each need the other to be there first.
alter table public.teams
  add constraint team_captain_is_a_player foreign key (id, captain_id)
  references public.team_members (team_id, user_id)
  deferrable initially deferred;

create index on public.teams (captain_id);
create index on public.team_members (user_id);

alter table public.teams enable row level security;
alter table public.team_members enable row level security;

-- Only the functions below can run the next three.

-- Whoever is signed in. Refuses until they have finished signing up.
create function public.require_profile() returns uuid
language plpgsql stable set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in';
  end if;
  if not exists (select from public.profiles where user_id = auth.uid()) then
    raise exception 'no_profile';
  end if;
  return auth.uid();
end
$$;

create function public.is_team_full(p_team_id uuid) returns boolean
language sql stable set search_path = ''
as $$
  select count(*) >= 14 from public.team_members where team_id = p_team_id
$$;

-- What the rules of the table can't check, or not without searching a huge name.
create function public.check_team_details(p_name text, p_time_zone text) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if p_name is null or char_length(p_name) > 40 then
    raise exception 'invalid_name';
  end if;
  -- Postgres also takes offsets, such as UTC and even America/Denver7, but those always
  -- have a digit or no region.
  if p_time_zone is null or p_time_zone !~
    '^(Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific)(/[A-Z][A-Za-z_-]*)+$'
  then
    raise exception 'invalid_time_zone';
  end if;
  -- Refuses names that don't exist. Much faster than searching pg_timezone_names, which
  -- reads every time zone there is.
  perform now() at time zone p_time_zone;
exception
  when invalid_parameter_value then
    raise exception 'invalid_time_zone';
end
$$;

create function public.create_team(p_name text, p_time_zone text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_name text := btrim(p_name);
  v_team_id uuid;
begin
  perform public.check_team_details(v_name, p_time_zone);

  -- The lock makes teams that one person creates at the same moment take turns.
  -- Otherwise each could count before the others were there, and go over the limit.
  perform from public.profiles where user_id = v_user_id for no key update;
  if (select count(*) from public.teams where captain_id = v_user_id) >= 10 then
    raise exception 'too_many_teams';
  end if;

  insert into public.teams (name, time_zone, captain_id)
  values (v_name, p_time_zone, v_user_id)
  returning id into v_team_id;
  insert into public.team_members (team_id, user_id) values (v_team_id, v_user_id);
  return v_team_id;
exception
  when check_violation then
    raise exception 'invalid_name';
end
$$;

create function public.get_my_teams() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'name', t.name,
        'playerCount', (select count(*) from public.team_members where team_id = t.id),
        'isCaptain', t.captain_id = me.user_id
      )
      order by me.joined_at, t.id
    ),
    '[]'
  )
  from public.team_members me
  join public.teams t on t.id = me.team_id
  where me.user_id = auth.uid()
$$;

-- Null for anyone who isn't on the team, whether it exists or not.
create function public.get_team(p_team_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id,
    'name', t.name,
    'timeZone', t.time_zone,
    'isCaptain', t.captain_id = me.user_id,
    'inviteCode', case when t.captain_id = me.user_id then t.invite_code end,
    'players', (
      select jsonb_agg(
        jsonb_build_object(
          'name', p.display_name,
          'isCaptain', m.user_id = t.captain_id,
          'isYou', m.user_id = me.user_id
        )
        order by m.joined_at, m.user_id
      )
      from public.team_members m
      join public.profiles p on p.user_id = m.user_id
      where m.team_id = t.id
    )
  )
  from public.teams t
  join public.team_members me on me.team_id = t.id
  where t.id = p_team_id and me.user_id = auth.uid()
$$;

-- Null when the code is wrong or old. The ID is only for people who are on the team.
create function public.get_invite(p_code text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
begin
  return (
    select jsonb_build_object(
      'teamName', t.name,
      'captainName', captain.display_name,
      'isFull', public.is_team_full(t.id),
      'teamId', (
        select team_id from public.team_members where team_id = t.id and user_id = v_user_id
      )
    )
    from public.teams t
    join public.profiles captain on captain.user_id = t.captain_id
    where t.invite_code = p_code
  );
end
$$;

create function public.join_team(p_code text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_team_id uuid;
begin
  -- The lock makes people who join at the same moment take turns. Otherwise each could
  -- count the players before the others were added, and go over the limit. Someone who
  -- waits here while the link is reset is refused.
  select id into v_team_id from public.teams where invite_code = p_code for no key update;
  if not found then
    raise exception 'invite_unavailable';
  end if;

  if exists (
    select from public.team_members where team_id = v_team_id and user_id = v_user_id
  ) then
    return v_team_id;
  end if;
  if public.is_team_full(v_team_id) then
    raise exception 'team_full';
  end if;
  insert into public.team_members (team_id, user_id) values (v_team_id, v_user_id);
  return v_team_id;
end
$$;

create function public.save_team(p_team_id uuid, p_name text, p_time_zone text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_name text := btrim(p_name);
begin
  perform public.check_team_details(v_name, p_time_zone);
  update public.teams set name = v_name, time_zone = p_time_zone
  where id = p_team_id and captain_id = v_user_id;
  if not found then
    raise exception 'team_unavailable';
  end if;
exception
  when check_violation then
    raise exception 'invalid_name';
end
$$;

create function public.reset_invite(p_team_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
begin
  update public.teams set invite_code = default
  where id = p_team_id and captain_id = v_user_id;
  if not found then
    raise exception 'team_unavailable';
  end if;
end
$$;

grant execute on function
  public.create_team(text, text),
  public.get_my_teams(),
  public.get_team(uuid),
  public.get_invite(text),
  public.join_team(text),
  public.save_team(uuid, text, text),
  public.reset_invite(uuid)
to authenticated;
