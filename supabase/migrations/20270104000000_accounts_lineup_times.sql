-- When lineups are generated: a default for each team, and a time of its own for a single game (LOCK-1,
-- LOCK-16). See "Part 3b" in docs/design/locking.md. Loading this changes no closing time, because
-- every team starts with the time that was fixed before.

-- Whether LOCK-1 allows this time. Never null.
create function public.is_lineup_time(p_when text, p_time time, p_hours integer) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(
    case
      when p_when in ('day', 'day_before')
        then p_hours is null
          -- Postgres has 24:00 too, for the end of a day.
          and p_time < '24:00'
          and extract(minute from p_time) = 0
          and extract(second from p_time) = 0
      when p_when = 'hours_before' then p_time is null and p_hours between 1 and 24
    end,
    false
  )
$$;

alter table public.teams
  add column lineup_when text not null default 'day',
  add column lineup_time time default '08:00',
  add column lineup_hours integer,
  add constraint teams_lineup_time_check
    check (public.is_lineup_time(lineup_when, lineup_time, lineup_hours));

-- All null means that the game follows its team.
alter table public.games
  add column lineup_when text,
  add column lineup_time time,
  add column lineup_hours integer,
  add constraint games_lineup_time_check check (
    (lineup_when is null and lineup_time is null and lineup_hours is null)
    or public.is_lineup_time(lineup_when, lineup_time, lineup_hours)
  );

-- As the pages get it. Null for a game that follows its team.
create function public.describe_lineup_time(p_when text, p_time time, p_hours integer) returns jsonb
language sql stable set search_path = ''
as $$
  select case
    when p_when is not null then jsonb_build_object(
      'when', p_when, 'time', to_char(p_time, 'HH24:MI'), 'hours', p_hours
    )
  end
$$;

-- The functions below get new arguments. Keeping the old ones too would make calls ambiguous.
drop function public.answers_close_at(date, time, text, timestamptz);
drop function public.save_game(uuid, uuid, date, time, text, text, text, boolean);
drop function public.save_team(uuid, text, text);

-- When answers for a game close (LOCK-1), seen from the moment p_now, with the time that counts for
-- this game. A time that is skipped when the clocks change counts as an hour later, and one that
-- happens twice as the second, because that is how Postgres reads them. The site has the same rule in
-- src/accounts/lineup-times.ts, for the text in the form.
create function public.answers_close_at(
  p_day date, p_start_time time, p_time_zone text, p_now timestamptz,
  p_lineup_when text, p_lineup_time time, p_lineup_hours integer
) returns timestamptz
language sql stable set search_path = ''
as $$
  select case
    when p_now < as_set and (
      as_set <= two_hours_before
      -- Only who chose 1 hour gets less than 2.
      or (p_lineup_when = 'hours_before' and p_lineup_hours = 1)
    ) then as_set
    else two_hours_before
  end
  from (
    select
      starts_at - interval '2 hours' as two_hours_before,
      case p_lineup_when
        when 'day' then (p_day + p_lineup_time) at time zone p_time_zone
        when 'day_before' then (p_day - 1 + p_lineup_time) at time zone p_time_zone
        when 'hours_before' then starts_at - make_interval(hours => p_lineup_hours)
      end as as_set
    from (select (p_day + p_start_time) at time zone p_time_zone as starts_at) starts
  ) moments
$$;

-- As before, and the captain learns when lineups are generated.
create or replace function public.get_team(p_team_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id,
    'name', t.name,
    'timeZone', t.time_zone,
    'isCaptain', t.captain_id = me.user_id,
    'inviteCode', case when t.captain_id = me.user_id then t.invite_code end,
    'lineupTime', case
      when t.captain_id = me.user_id
        then public.describe_lineup_time(t.lineup_when, t.lineup_time, t.lineup_hours)
    end,
    'players', (
      select jsonb_agg(
        jsonb_build_object(
          'id', case
            when t.captain_id = me.user_id and m.user_id <> me.user_id then m.player_id
          end,
          'name', p.display_name,
          'isCaptain', m.user_id = t.captain_id,
          'isYou', m.user_id = me.user_id
        ) || case
          when me.user_id in (t.captain_id, m.user_id) and (
            exists (select from public.lock_settings where site_address is not null)
            or exists (select from public.lineups where team_id = t.id)
          )
            then public.count_points(t.id, m.user_id, null)
          else '{}'
        end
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

-- As before, and the captain learns the game's own time and the team's.
create or replace function public.get_game(p_game_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select public.describe_game(g) || public.describe_place(g, me.user_id) || jsonb_build_object(
    'teamId', t.id,
    'teamName', t.name,
    'timeZone', t.time_zone,
    'isCaptain', t.captain_id = me.user_id,
    'areAnswersClosed', g.answers_close_at <= now(),
    'notes', g.notes,
    'myAnswer', (
      select jsonb_build_object('isComing', a.is_coming) || public.describe_choices(a)
      from public.game_answers a
      where a.game_id = g.id and a.user_id = me.user_id
    ),
    -- What their next answer can start with.
    'lastChoices', (
      select public.describe_choices(a)
      from public.game_answers a
      where a.team_id = t.id and a.user_id = me.user_id and a.is_coming
      order by a.answered_at desc
      limit 1
    )
  ) || (
    select jsonb_build_object(
      'playerCount', count(*),
      'coming', coalesce(
        jsonb_agg(
          player || case
            when t.captain_id = me.user_id then public.describe_choices(a)
            else '{}'
          end
          order by m.joined_at, m.user_id
        ) filter (where a.is_coming),
        '[]'
      ),
      'notComing', coalesce(
        jsonb_agg(player order by m.joined_at, m.user_id) filter (where not a.is_coming),
        '[]'
      ),
      'noAnswer', coalesce(
        jsonb_agg(player order by m.joined_at, m.user_id) filter (where a.is_coming is null),
        '[]'
      )
    )
    from public.team_members m
    join public.profiles p on p.user_id = m.user_id
    left join public.game_answers a on a.game_id = g.id and a.user_id = m.user_id
    cross join lateral jsonb_build_object(
      'name', p.display_name, 'isYou', m.user_id = me.user_id
    ) player
    where m.team_id = t.id
  ) || case
    when exists (select from public.lineups where game_id = g.id)
      then public.describe_lineup(g, me.user_id, t.captain_id = me.user_id)
    else '{"lineup": null}'
  end || case
    when t.captain_id = me.user_id
      then jsonb_build_object(
        'haveNumbersChanged', public.have_numbers_changed(g),
        'undoUntil', case
          when g.would_close_at > now() and g.cancelled_at is null then g.would_close_at
        end,
        'lineupTime', public.describe_lineup_time(g.lineup_when, g.lineup_time, g.lineup_hours),
        'teamLineupTime',
          public.describe_lineup_time(t.lineup_when, t.lineup_time, t.lineup_hours)
      )
    else '{}'
  end
  from public.games g
  join public.teams t on t.id = g.team_id
  join public.team_members me on me.team_id = t.id
  where g.id = p_game_id and me.user_id = auth.uid()
$$;

-- As before, and it can set the game's own time, or 'team' to follow the team. Without the new
-- arguments, that stays as it is. Games that have locked stay locked (LOCK-16).
create function public.save_game(
  p_team_id uuid,
  p_game_id uuid,
  p_day date,
  p_start_time time,
  p_location text,
  p_opponent text,
  p_notes text,
  p_clears_answers boolean default false,
  p_lineup_when text default null,
  p_lineup_time time default null,
  p_lineup_hours integer default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_location text := btrim(p_location);
  v_opponent text := nullif(btrim(p_opponent), '');
  v_notes text := nullif(btrim(p_notes), '');
  v_now timestamptz;
  v_team public.teams;
  v_game public.games;
  v_is_new boolean;
  v_start_time time;
  v_starts_at timestamptz;
  v_answers_close_at timestamptz;
  v_would_close_at timestamptz;
  v_answer_count integer;
  v_has_lineup boolean;
begin
  perform public.lock_own_team(p_team_id, v_user_id);
  -- Only now, because both could have changed while this waited. `now()` stands still.
  v_now := clock_timestamp();
  select * into v_team from public.teams where id = p_team_id;
  select * into v_game from public.games where id = p_game_id;
  v_is_new := not found;
  if not v_is_new then
    if v_game.team_id <> p_team_id then
      raise exception 'game_unavailable';
    end if;
    if v_game.starts_at <= v_now then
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
    or (
      p_lineup_when <> 'team'
      and not public.is_lineup_time(p_lineup_when, p_lineup_time, p_lineup_hours)
    )
  then
    raise exception 'invalid_game';
  end if;
  -- Notes can have several lines. Not above, where a huge text could be searched.
  if v_notes ~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f]' then
    raise exception 'invalid_game';
  end if;

  v_start_time := date_trunc('minute', p_start_time);
  v_starts_at := (p_day + v_start_time) at time zone v_team.time_zone;
  -- A game that isn't moved can be further ahead, by the hours of a new time zone.
  if v_is_new or (p_day, v_start_time) is distinct from (v_game.day, v_game.start_time) then
    if v_starts_at <= v_now then
      raise exception 'start_in_past';
    end if;
    if v_starts_at > v_now + interval '2 years' then
      raise exception 'start_too_far';
    end if;
  end if;

  if v_is_new then
    if (select count(*) from public.games where team_id = p_team_id) >= 500 then
      raise exception 'schedule_full';
    end if;
    if (
      select count(*) from public.games where team_id = p_team_id and starts_at > v_now
    ) >= 50 then
      raise exception 'too_many_games';
    end if;
  end if;

  if p_day <> v_game.day then
    -- No new ones can come in, because saving an answer or a lineup locks the team's row too.
    select count(*) into v_answer_count from public.game_answers where game_id = p_game_id;
    v_has_lineup := exists (
      select from public.lineups l
      join public.lineup_players p on p.game_id = l.game_id
      where l.game_id = p_game_id and l.has_lineup and p.user_id is not null
    );
    if p_clears_answers is not true and (v_answer_count > 0 or v_has_lineup) then
      -- What the site needs for its question.
      raise exception 'clears_answers' using detail = jsonb_build_object(
        'answerCount', v_answer_count, 'hasLineup', v_has_lineup
      );
    end if;
    -- The answers first, as when someone leaves. See open_places.
    delete from public.game_answers where game_id = p_game_id;
    delete from public.lineups where game_id = p_game_id;
    update public.games set lock_tries = 0 where id = p_game_id;
  end if;

  -- The game's own time. All null for a new game, and for one that follows the team.
  if p_lineup_when = 'team' then
    v_game.lineup_when := null;
    v_game.lineup_time := null;
    v_game.lineup_hours := null;
  elsif p_lineup_when is not null then
    v_game.lineup_when := p_lineup_when;
    v_game.lineup_time := p_lineup_time;
    v_game.lineup_hours := p_lineup_hours;
  end if;
  v_answers_close_at := case
    when v_game.lineup_when is null then public.answers_close_at(
      p_day, v_start_time, v_team.time_zone, v_now,
      v_team.lineup_when, v_team.lineup_time, v_team.lineup_hours
    )
    else public.answers_close_at(
      p_day, v_start_time, v_team.time_zone, v_now,
      v_game.lineup_when, v_game.lineup_time, v_game.lineup_hours
    )
  end;
  -- Once answers have closed, only another day opens them again (SCH-3).
  if p_day = v_game.day and v_game.answers_close_at <= v_now then
    -- The new time only counts for undoing, and only until the old one has passed.
    v_would_close_at := case
      when v_game.would_close_at > v_now then v_answers_close_at
      else v_game.would_close_at
    end;
    v_answers_close_at := v_game.answers_close_at;
  end if;

  insert into public.games (
    id, team_id, day, start_time, starts_at, answers_close_at, would_close_at,
    location, opponent, notes, lineup_when, lineup_time, lineup_hours
  )
  values (
    p_game_id, p_team_id, p_day, v_start_time, v_starts_at, v_answers_close_at, v_would_close_at,
    v_location, v_opponent, v_notes,
    v_game.lineup_when, v_game.lineup_time, v_game.lineup_hours
  )
  on conflict (id) do update set
    day = excluded.day,
    start_time = excluded.start_time,
    starts_at = excluded.starts_at,
    answers_close_at = excluded.answers_close_at,
    would_close_at = excluded.would_close_at,
    location = excluded.location,
    opponent = excluded.opponent,
    notes = excluded.notes,
    lineup_when = excluded.lineup_when,
    lineup_time = excluded.lineup_time,
    lineup_hours = excluded.lineup_hours
  -- Another team can have added a game with this ID just now.
  where games.team_id = excluded.team_id;
  if not found then
    raise exception 'game_unavailable';
  end if;
end
$$;

-- As before, and it can set when lineups are generated. Without the new arguments, that stays as it
-- is. Games that have locked stay locked (LOCK-16).
create function public.save_team(
  p_team_id uuid,
  p_name text,
  p_time_zone text,
  p_lineup_when text default null,
  p_lineup_time time default null,
  p_lineup_hours integer default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_name text := btrim(p_name);
  v_now timestamptz;
  v_old public.teams;
  v_new public.teams;
begin
  perform public.check_team_details(v_name, p_time_zone);
  if p_lineup_when is not null
    and not public.is_lineup_time(p_lineup_when, p_lineup_time, p_lineup_hours)
  then
    raise exception 'invalid_lineup_time';
  end if;
  perform public.lock_own_team(p_team_id, v_user_id);
  -- Only now, because both could have changed while this waited. `now()` stands still.
  v_now := clock_timestamp();
  select * into v_old from public.teams where id = p_team_id;
  update public.teams set
    name = v_name,
    time_zone = p_time_zone,
    lineup_when = coalesce(p_lineup_when, lineup_when),
    lineup_time = case when p_lineup_when is null then lineup_time else p_lineup_time end,
    lineup_hours = case when p_lineup_when is null then lineup_hours else p_lineup_hours end
  where id = p_team_id
  returning * into v_new;

  if (v_new.time_zone, v_new.lineup_when, v_new.lineup_time, v_new.lineup_hours)
    is distinct from (v_old.time_zone, v_old.lineup_when, v_old.lineup_time, v_old.lineup_hours)
  then
    update public.games g set
      starts_at = (g.day + g.start_time) at time zone v_new.time_zone,
      answers_close_at = case
        when g.answers_close_at <= v_now then g.answers_close_at
        else moments.closes_at
      end,
      would_close_at = case
        when g.would_close_at > v_now then moments.closes_at
        else g.would_close_at
      end
    from (
      select id, case
        when lineup_when is null then public.answers_close_at(
          day, start_time, v_new.time_zone, v_now,
          v_new.lineup_when, v_new.lineup_time, v_new.lineup_hours
        )
        else public.answers_close_at(
          day, start_time, v_new.time_zone, v_now, lineup_when, lineup_time, lineup_hours
        )
      end as closes_at
      from public.games
      where team_id = p_team_id and starts_at > v_now
        -- A new time zone moves all of these. A new time only those that it applies to.
        and (
          v_new.time_zone <> v_old.time_zone
          or (lineup_when is null and cancelled_at is null)
        )
    ) moments
    where g.id = moments.id;
  end if;
exception
  when check_violation then
    raise exception 'invalid_name';
end
$$;

-- Dropping the old ones took their grants along.
grant execute on function
  public.save_game(
    uuid, uuid, date, time, text, text, text, boolean, text, time, integer
  ),
  public.save_team(uuid, text, text, text, time, integer)
to authenticated;
