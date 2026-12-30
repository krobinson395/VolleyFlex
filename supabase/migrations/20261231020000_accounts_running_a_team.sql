-- Leaving a team, removing a player, handing over the captain role and deleting the team.
-- See docs/design/running-a-team.md. As before, signed-in users can only run the functions
-- granted at the end, which find the person from their session.
--
-- Every function that changes a team or its players locks the team's row first, so that
-- they take turns. Only then can one also lock a profile, so none can wait in a circle.

-- Tells the captain's functions which player is meant. Random, and new each time someone
-- joins, so it says nothing about the account.
alter table public.team_members
  add column player_id uuid not null unique default gen_random_uuid();

alter table public.team_members
  drop constraint team_members_team_id_fkey,
  add constraint team_members_team_id_fkey foreign key (team_id)
    references public.teams (id) on delete cascade;

-- As before, and with the ID of each other player for the captain.
create or replace function public.get_team(p_team_id uuid) returns jsonb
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
          'id', case
            when t.captain_id = me.user_id and m.user_id <> me.user_id then m.player_id
          end,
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

-- Only the functions below can run this one. Locks a team for its captain, and refuses
-- anyone else, also when someone else becomes the captain while this waits.
create function public.lock_own_team(p_team_id uuid, p_captain_id uuid) returns void
language plpgsql set search_path = ''
as $$
begin
  perform from public.teams where id = p_team_id and captain_id = p_captain_id
  for no key update;
  if not found then
    raise exception 'team_unavailable';
  end if;
end
$$;

create function public.leave_team(p_team_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_captain_id uuid;
begin
  select captain_id into v_captain_id from public.teams where id = p_team_id
  for no key update;
  if v_captain_id = v_user_id then
    raise exception 'is_captain';
  end if;
  delete from public.team_members where team_id = p_team_id and user_id = v_user_id;
  if not found then
    raise exception 'team_unavailable';
  end if;
end
$$;

create function public.remove_player(p_team_id uuid, p_player_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
begin
  perform public.lock_own_team(p_team_id, v_user_id);
  delete from public.team_members
  where team_id = p_team_id and player_id = p_player_id and user_id <> v_user_id;
  if not found then
    raise exception 'player_unavailable';
  end if;
  update public.teams set invite_code = default where id = p_team_id;
end
$$;

create function public.hand_over_team(p_team_id uuid, p_player_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_new_captain_id uuid;
begin
  perform public.lock_own_team(p_team_id, v_user_id);
  select user_id into v_new_captain_id from public.team_members
  where team_id = p_team_id and player_id = p_player_id and user_id <> v_user_id;
  if not found then
    raise exception 'player_unavailable';
  end if;

  -- The same lock and limit as in create_team, so that the new captain can't go over the
  -- limit by creating a team, or getting another one, at the same moment.
  perform from public.profiles where user_id = v_new_captain_id for no key update;
  if (select count(*) from public.teams where captain_id = v_new_captain_id) >= 10 then
    raise exception 'too_many_teams';
  end if;
  update public.teams set captain_id = v_new_captain_id where id = p_team_id;
end
$$;

-- The players' places on the team go with it.
create function public.delete_team(p_team_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
begin
  delete from public.teams where id = p_team_id and captain_id = v_user_id;
  if not found then
    raise exception 'team_unavailable';
  end if;
end
$$;

grant execute on function
  public.leave_team(uuid),
  public.remove_player(uuid, uuid),
  public.hand_over_team(uuid, uuid),
  public.delete_team(uuid)
to authenticated;
