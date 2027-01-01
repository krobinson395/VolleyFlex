-- The captain generates a lineup before its time, and can undo that (LOCK-14, LOCK-15). See
-- "Part 3a" in docs/design/locking.md. This only closes and opens answers. The site makes the
-- lineup in between, with get_lineup_draft and publish_lineup.

-- When answers would have closed, if the captain closed them early. Null for every other game.
alter table public.games
  add column would_close_at timestamptz;

-- Closes answers for a game now. `p_day` is the day that the captain's page showed. Does nothing if
-- they are closed already, so trying again never changes until when it can be undone.
create function public.close_answers(p_game_id uuid, p_day date) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_game public.games;
  v_coming_count integer;
begin
  -- The team's row first, like everything that changes its games or players, so that they take
  -- turns. A game never moves to another team, so finding the team can come before the lock.
  perform from public.teams
  where id = (select team_id from public.games where id = p_game_id) and captain_id = v_user_id
  for no key update;
  if not found then
    raise exception 'game_unavailable';
  end if;
  select * into v_game from public.games where id = p_game_id;

  if v_game.cancelled_at is not null then
    raise exception 'game_cancelled';
  end if;
  -- Not `now()`, which stands still while this waits. The same further down.
  if v_game.starts_at <= clock_timestamp() then
    raise exception 'game_started';
  end if;
  if p_day is distinct from v_game.day then
    raise exception 'day_changed';
  end if;
  if v_game.answers_close_at <= clock_timestamp() then
    return;
  end if;
  select count(*) into v_coming_count
  from public.game_answers where game_id = p_game_id and is_coming;
  if v_coming_count < 5 then
    -- What the site needs for its message.
    raise exception 'too_few_players' using detail = v_coming_count::text;
  end if;

  update public.games set
    answers_close_at = clock_timestamp(),
    would_close_at = answers_close_at
  where id = p_game_id;
end
$$;

-- Undoes that, until answers would have closed anyway: removes the lineup, or a stored "no lineup",
-- and opens answers again. `p_version` is the one that the captain's page showed. Does nothing if
-- answers are open.
create function public.reopen_answers(p_game_id uuid, p_version uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_game public.games;
begin
  -- As above.
  perform from public.teams
  where id = (select team_id from public.games where id = p_game_id) and captain_id = v_user_id
  for no key update;
  if not found then
    raise exception 'game_unavailable';
  end if;
  select * into v_game from public.games where id = p_game_id;

  if v_game.cancelled_at is not null then
    raise exception 'game_cancelled';
  end if;
  if v_game.starts_at <= clock_timestamp() then
    raise exception 'game_started';
  end if;
  if v_game.answers_close_at > clock_timestamp() then
    return;
  end if;
  -- Also for a game that wasn't closed early.
  if v_game.would_close_at is null or v_game.would_close_at <= clock_timestamp() then
    raise exception 'too_late';
  end if;
  if p_version is distinct from (select version from public.lineups where game_id = p_game_id) then
    raise exception 'lineup_changed';
  end if;

  -- This also takes its places. Nobody's answer is touched.
  delete from public.lineups where game_id = p_game_id;
  update public.games set
    answers_close_at = would_close_at,
    would_close_at = null,
    lock_tries = 0
  where id = p_game_id;
end
$$;

-- As before, and the captain learns until when they can undo closing answers early.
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
        end
      )
    else '{}'
  end
  from public.games g
  join public.teams t on t.id = g.team_id
  join public.team_members me on me.team_id = t.id
  where g.id = p_game_id and me.user_id = auth.uid()
$$;

-- As before, and if the captain closed answers early, a new start moves the time until which that
-- can be undone. Another day clears it.
create or replace function public.save_game(
  p_team_id uuid,
  p_game_id uuid,
  p_day date,
  p_start_time time,
  p_location text,
  p_opponent text,
  p_notes text,
  p_clears_answers boolean default false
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
  v_would_close_at timestamptz;
  v_answer_count integer;
  v_has_lineup boolean;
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

  v_answers_close_at :=
    public.answers_close_at(p_day, v_start_time, v_time_zone, now());
  -- Once answers have closed, only another day opens them again (SCH-3). Not `now()`, because the
  -- captain can have closed them while this waited.
  if p_day = v_game.day and v_game.answers_close_at <= clock_timestamp() then
    -- The new time only counts for undoing, and only until the old one has passed.
    v_would_close_at := case
      when v_game.would_close_at > clock_timestamp() then v_answers_close_at
      else v_game.would_close_at
    end;
    v_answers_close_at := v_game.answers_close_at;
  end if;

  insert into public.games (
    id, team_id, day, start_time, starts_at, answers_close_at, would_close_at,
    location, opponent, notes
  )
  values (
    p_game_id, p_team_id, p_day, v_start_time, v_starts_at, v_answers_close_at, v_would_close_at,
    v_location, v_opponent, v_notes
  )
  on conflict (id) do update set
    day = excluded.day,
    start_time = excluded.start_time,
    starts_at = excluded.starts_at,
    answers_close_at = excluded.answers_close_at,
    would_close_at = excluded.would_close_at,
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

-- As before, and a new time zone also moves the time until which closing answers early can be undone.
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
        -- Not `now()`, because the captain can have closed them while this waited.
        when answers_close_at <= clock_timestamp() then answers_close_at
        else public.answers_close_at(day, start_time, p_time_zone, now())
      end,
      would_close_at = case
        when would_close_at > clock_timestamp()
          then public.answers_close_at(day, start_time, p_time_zone, now())
        else would_close_at
      end
    where team_id = p_team_id and starts_at > now();
  end if;
exception
  when check_violation then
    raise exception 'invalid_name';
end
$$;

grant execute on function
  public.close_answers(uuid, date),
  public.reopen_answers(uuid, uuid)
to authenticated;
