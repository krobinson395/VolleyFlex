-- The schedule: adding, changing, moving and cancelling games. See docs/design/schedule.md.
-- As before, signed-in users can only run the functions granted at the end, which find the
-- person from their session.
--
-- Every function that changes a team's games locks the team's row first, as the ones that
-- change its players do. So they take turns, and a game can't get the times of an old time
-- zone.

create table public.games (
  -- Comes from the form that adds the game, so that sending it again never adds a second one.
  id uuid primary key,
  team_id uuid not null references public.teams (id) on delete cascade,
  -- As on the clock where the team is.
  day date not null,
  start_time time not null,
  -- The exact moments, worked out from those two and the team's time zone.
  starts_at timestamptz not null,
  answers_close_at timestamptz not null,
  location text not null,
  opponent text,
  notes text,
  cancelled_at timestamptz,
  created_at timestamptz not null default now()
);

create index on public.games (team_id, starts_at);

alter table public.games enable row level security;

-- Only the functions below can run the next three.

-- When answers for a game close (LOCK-1), seen from the moment p_now. A time that is skipped
-- when the clocks change counts as an hour later, and one that happens twice as the second,
-- because that is how Postgres reads them.
create function public.answers_close_at(
  p_day date, p_start_time time, p_time_zone text, p_now timestamptz
) returns timestamptz
language sql stable set search_path = ''
as $$
  select case
    when p_start_time < '10:00' or p_now >= eight_am then two_hours_before
    else eight_am
  end
  from (
    select
      (p_day + time '08:00') at time zone p_time_zone as eight_am,
      (p_day + p_start_time) at time zone p_time_zone - interval '2 hours' as two_hours_before
  ) moments
$$;

-- Whether a location or an opponent can be saved: one line with a letter or number.
create function public.is_game_label(p_text text, p_max_length integer) returns boolean
language sql immutable set search_path = ''
as $$
  select case
    -- First, so that a huge text isn't searched.
    when char_length(p_text) > p_max_length then false
    else p_text !~ '[\u0001-\u001f\u007f-\u009f]'
      and p_text collate "und-x-icu" ~ '[[:alnum:]]'
  end
$$;

-- What the team sees of a game, both in the list and on its own page.
create function public.describe_game(p_game public.games) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_game.id,
    'day', to_char(p_game.day, 'YYYY-MM-DD'),
    'startTime', to_char(p_game.start_time, 'HH24:MI'),
    'startsAt', p_game.starts_at,
    'answersCloseAt', p_game.answers_close_at,
    'location', p_game.location,
    'opponent', p_game.opponent,
    'isCancelled', p_game.cancelled_at is not null,
    'hasStarted', p_game.starts_at <= now()
  )
$$;

-- Null for anyone who isn't on the team, whether it exists or not.
create function public.get_games(p_team_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (
      select jsonb_agg(public.describe_game(g) order by g.starts_at, g.created_at, g.id)
      from public.games g
      where g.team_id = me.team_id
    ),
    '[]'
  )
  from public.team_members me
  where me.team_id = p_team_id and me.user_id = auth.uid()
$$;

-- Null for anyone who isn't on the game's team, whether it exists or not.
create function public.get_game(p_game_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select public.describe_game(g) || jsonb_build_object(
    'teamId', t.id,
    'teamName', t.name,
    'timeZone', t.time_zone,
    'isCaptain', t.captain_id = me.user_id,
    'areAnswersClosed', g.answers_close_at <= now(),
    'notes', g.notes
  )
  from public.games g
  join public.teams t on t.id = g.team_id
  join public.team_members me on me.team_id = t.id
  where g.id = p_game_id and me.user_id = auth.uid()
$$;

-- Adds a game, or changes it if the team already has the one with this ID.
create function public.save_game(
  p_team_id uuid,
  p_game_id uuid,
  p_day date,
  p_start_time time,
  p_location text,
  p_opponent text,
  p_notes text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_location text := btrim(p_location);
  v_opponent text := nullif(btrim(p_opponent), '');
  v_notes text := nullif(btrim(p_notes), '');
  v_time_zone text;
  v_game public.games;
  v_is_new boolean;
  v_start_time time;
  v_starts_at timestamptz;
  v_answers_close_at timestamptz;
begin
  perform public.lock_own_team(p_team_id, v_user_id);
  -- Only now, because it could have changed while this waited.
  select time_zone into v_time_zone from public.teams where id = p_team_id;
  select * into v_game from public.games where id = p_game_id;
  v_is_new := not found;
  if not v_is_new then
    if v_game.team_id <> p_team_id then
      raise exception 'game_unavailable';
    end if;
    if v_game.starts_at <= now() then
      raise exception 'game_started';
    end if;
    if v_game.cancelled_at is not null then
      raise exception 'game_cancelled';
    end if;
  end if;

  if p_game_id is null
    or p_day is null
    -- The API writes a day with 4 digits for the year. This also refuses "infinity".
    or p_day not between '0001-01-01' and '9999-12-31'
    or p_start_time is null
    -- Postgres has this time too, for the end of a day.
    or p_start_time = '24:00'
    or v_location is null
    or not public.is_game_label(v_location, 100)
    or not public.is_game_label(coalesce(v_opponent, 'none'), 40)
    or char_length(v_notes) > 500
  then
    raise exception 'invalid_game';
  end if;
  -- Notes can have several lines. Not above, where a huge text could be searched.
  if v_notes ~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f]' then
    raise exception 'invalid_game';
  end if;

  v_start_time := date_trunc('minute', p_start_time);
  v_starts_at := (p_day + v_start_time) at time zone v_time_zone;
  -- A game that isn't moved can be further ahead, by the hours of a new time zone.
  if v_is_new or (p_day, v_start_time) is distinct from (v_game.day, v_game.start_time) then
    if v_starts_at <= now() then
      raise exception 'start_in_past';
    end if;
    if v_starts_at > now() + interval '2 years' then
      raise exception 'start_too_far';
    end if;
  end if;

  if v_is_new then
    if (select count(*) from public.games where team_id = p_team_id) >= 500 then
      raise exception 'schedule_full';
    end if;
    if (
      select count(*) from public.games where team_id = p_team_id and starts_at > now()
    ) >= 50 then
      raise exception 'too_many_games';
    end if;
  end if;

  -- Once answers have closed, only another day opens them again (SCH-3).
  if p_day = v_game.day and v_game.answers_close_at <= now() then
    v_answers_close_at := v_game.answers_close_at;
  else
    v_answers_close_at :=
      public.answers_close_at(p_day, v_start_time, v_time_zone, now());
  end if;

  insert into public.games (
    id, team_id, day, start_time, starts_at, answers_close_at, location, opponent, notes
  )
  values (
    p_game_id, p_team_id, p_day, v_start_time, v_starts_at, v_answers_close_at,
    v_location, v_opponent, v_notes
  )
  on conflict (id) do update set
    day = excluded.day,
    start_time = excluded.start_time,
    starts_at = excluded.starts_at,
    answers_close_at = excluded.answers_close_at,
    location = excluded.location,
    opponent = excluded.opponent,
    notes = excluded.notes
  -- Another team can have added a game with this ID just now.
  where games.team_id = excluded.team_id;
  if not found then
    raise exception 'game_unavailable';
  end if;
end
$$;

-- Cancelling it twice changes nothing.
create function public.cancel_game(p_game_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
begin
  -- A game never moves to another team, so this can come before the lock.
  perform from public.teams
  where id = (select team_id from public.games where id = p_game_id) and captain_id = v_user_id
  for no key update;
  if not found then
    raise exception 'game_unavailable';
  end if;

  if exists (select from public.games where id = p_game_id and starts_at <= now()) then
    raise exception 'game_started';
  end if;
  update public.games set cancelled_at = now()
  where id = p_game_id and cancelled_at is null;
end
$$;

-- As before, and with a new time zone, games that haven't started keep their clock time
-- (TEAM-6). For each, that is like a new time on the same day.
create or replace function public.save_team(
  p_team_id uuid, p_name text, p_time_zone text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_name text := btrim(p_name);
  v_old_time_zone text;
begin
  perform public.check_team_details(v_name, p_time_zone);
  perform public.lock_own_team(p_team_id, v_user_id);
  select time_zone into v_old_time_zone from public.teams where id = p_team_id;
  update public.teams set name = v_name, time_zone = p_time_zone where id = p_team_id;

  if p_time_zone <> v_old_time_zone then
    update public.games set
      starts_at = (day + start_time) at time zone p_time_zone,
      answers_close_at = case
        when answers_close_at <= now() then answers_close_at
        else public.answers_close_at(day, start_time, p_time_zone, now())
      end
    where team_id = p_team_id and starts_at > now();
  end if;
exception
  when check_violation then
    raise exception 'invalid_name';
end
$$;

grant execute on function
  public.get_games(uuid),
  public.get_game(uuid),
  public.save_game(uuid, uuid, date, time, text, text, text),
  public.cancel_game(uuid)
to authenticated;
