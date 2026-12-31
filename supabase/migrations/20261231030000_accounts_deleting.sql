-- Deleting an account, and sign-ups that were never finished. See
-- docs/design/deleting-an-account.md.
--
-- Deleting locks the profile first, and never waits for a team's row. The functions that
-- lock a team's row can wait for a profile, so none can wait in a circle.

-- Only the owner and the functions below can run this one.
create function public.delete_account(p_user_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  -- Everything that makes someone a captain or a player locks their profile too. So that
  -- has either happened by now, or it has to wait and then finds that the profile is gone.
  perform from public.profiles where user_id = p_user_id for update;
  if exists (select from public.teams where captain_id = p_user_id) then
    raise exception 'is_captain';
  end if;
  delete from public.team_members where user_id = p_user_id;
  -- The profile, the sessions and what Google said about them go with it. This comes before
  -- the rest, so that two deletions of the same account take turns here.
  delete from auth.users where id = p_user_id;
  -- Supabase doesn't connect these to the account.
  delete from auth.flow_state where user_id = p_user_id;
  -- The ID is in a different place for each kind of entry.
  delete from auth.audit_log_entries where strpos(payload::text, p_user_id::text) > 0;
end
$$;

create function public.delete_my_account() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in';
  end if;
  perform public.delete_account(auth.uid());
end
$$;

-- Called once a day by the site. The ones that have waited longest go first.
create function public.delete_unfinished_sign_ups() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_ids uuid[];
begin
  -- From here on, these accounts can't get a profile. Skips the ones that are getting one or
  -- signing in right now.
  v_user_ids := array(
    select id from auth.users
    where coalesce(last_sign_in_at, created_at) < now() - interval '1 day'
      and not exists (select from public.profiles where user_id = users.id)
    order by coalesce(last_sign_in_at, created_at)
    limit 100
    for update skip locked
  );
  -- Looks for a profile again, because someone can have finished just before the lock.
  perform public.delete_account(due.id) from unnest(v_user_ids) due (id)
  where not exists (select from public.profiles where user_id = due.id);
end
$$;

-- As before, and refuses if the new captain's account has just been deleted.
create or replace function public.hand_over_team(p_team_id uuid, p_player_id uuid) returns void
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
  if not found then
    raise exception 'player_unavailable';
  end if;
  if (select count(*) from public.teams where captain_id = v_new_captain_id) >= 10 then
    raise exception 'too_many_teams';
  end if;
  update public.teams set captain_id = v_new_captain_id where id = p_team_id;
end
$$;

-- As before, null for someone who hasn't finished signing up. Refuses when the account is
-- gone, because a session can outlast it by up to an hour.
create or replace function public.get_my_profile() returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_display_name text;
begin
  select display_name into v_display_name from public.profiles where user_id = auth.uid();
  if not found and not exists (select from auth.users where id = auth.uid()) then
    raise exception 'not_signed_in';
  end if;
  return v_display_name;
end
$$;

grant execute on function public.delete_my_account() to authenticated;
grant execute on function public.delete_unfinished_sign_ups() to anon, authenticated;
