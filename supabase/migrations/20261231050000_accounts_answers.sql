-- Players' answers: whether they're coming to a game, and what they'd like to play. See "Part 2"
-- in docs/design/schedule.md. As before, signed-in users can only run the functions granted at
-- the end, which find the person from their session.
--
-- Only a player and their captain may know what the player chose (PREF-5). So the functions
-- leave it out for everyone else, and the site never gets to decide.

-- So that an answer can point to a game and its team together. The team never changes.
alter table public.games
  add constraint games_id_team_id_key unique (id, team_id);

create table public.game_answers (
  game_id uuid not null,
  team_id uuid not null,
  user_id uuid not null,
  is_coming boolean not null,
  -- The same rules as in pickup_players, but only for someone who is coming.
  first_choice text
    check (first_choice in ('setter', 'outside', 'middle', 'opposite', 'libero', 'fill')),
  second_choice text
    check (second_choice in ('setter', 'outside', 'middle', 'opposite', 'libero', 'fill')),
  willing_to_sub boolean not null,
  answered_at timestamptz not null default now(),
  primary key (game_id, user_id),
  foreign key (game_id, team_id) references public.games (id, team_id) on delete cascade,
  -- Answers go when someone leaves, is removed or deletes their account.
  foreign key (team_id, user_id) references public.team_members (team_id, user_id)
    on delete cascade,
  constraint choices_go_together check (
    case
      when not is_coming then
        first_choice is null and second_choice is null and not willing_to_sub
      when first_choice is null then false
      when first_choice = 'fill' then second_choice is null
      else second_choice is not null and second_choice <> first_choice
    end
  )
);

create index on public.game_answers (team_id, user_id);

alter table public.game_answers enable row level security;

-- Only the functions below can run this one. What someone who is coming chose, for themselves
-- and their captain.
create function public.describe_choices(p_answer public.game_answers) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'firstChoice', p_answer.first_choice,
    'secondChoice', p_answer.second_choice,
    'willingToSub', p_answer.willing_to_sub
  )
$$;

-- As before, and with your own answer and how many are coming.
create or replace function public.get_games(p_team_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (
      select jsonb_agg(
        public.describe_game(g) || jsonb_build_object(
          'isComing', (
            select is_coming from public.game_answers
            where game_id = g.id and user_id = me.user_id
          ),
          'comingCount', (
            select count(*) from public.game_answers where game_id = g.id and is_coming
          )
        )
        order by g.starts_at, g.created_at, g.id
      )
      from public.games g
      where g.team_id = me.team_id
    ),
    '[]'
  )
  from public.team_members me
  where me.team_id = p_team_id and me.user_id = auth.uid()
$$;

-- As before, and with the time zone and the next game: the first one in the schedule that
-- hasn't started and isn't cancelled.
create or replace function public.get_my_teams() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'name', t.name,
        'playerCount', (select count(*) from public.team_members where team_id = t.id),
        'isCaptain', t.captain_id = me.user_id,
        'timeZone', t.time_zone,
        'nextGame', (
          select jsonb_build_object(
            'id', g.id,
            'day', to_char(g.day, 'YYYY-MM-DD'),
            'startTime', to_char(g.start_time, 'HH24:MI'),
            'location', g.location,
            'opponent', g.opponent,
            'isComing', a.is_coming
          )
          from public.games g
          left join public.game_answers a on a.game_id = g.id and a.user_id = me.user_id
          where g.team_id = t.id and g.starts_at > now() and g.cancelled_at is null
          -- The same order as in get_games.
          order by g.starts_at, g.created_at, g.id
          limit 1
        )
      )
      order by me.joined_at, t.id
    ),
    '[]'
  )
  from public.team_members me
  join public.teams t on t.id = me.team_id
  where me.user_id = auth.uid()
$$;

-- As before, and with who has answered. Only the captain gets what others chose.
create or replace function public.get_game(p_game_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select public.describe_game(g) || jsonb_build_object(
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
  )
  from public.games g
  join public.teams t on t.id = g.team_id
  join public.team_members me on me.team_id = t.id
  where g.id = p_game_id and me.user_id = auth.uid()
$$;

-- Not "create or replace", which would leave the old one beside it. The API couldn't choose
-- between the two when the last argument is missing.
drop function public.save_game(uuid, uuid, date, time, text, text, text);

-- As before, and moving a game to another day clears its answers (SCH-3), but only when the
-- last argument says that the captain knows.
create function public.save_game(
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
    -- No new ones can come in, because save_answer locks the team's row too.
    if p_clears_answers is not true
      and exists (select from public.game_answers where game_id = p_game_id)
    then
      raise exception 'clears_answers';
    end if;
    delete from public.game_answers where game_id = p_game_id;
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

-- Saves your own answer for a game, for the day you saw it on. Refuses it from the moment that
-- answers close (PREF-4).
create function public.save_answer(
  p_game_id uuid,
  p_day date,
  p_is_coming boolean,
  p_first_choice text,
  p_second_choice text,
  p_willing_to_sub boolean
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_game public.games;
  v_has_subs boolean;
begin
  -- The team's row first, like everything that changes its games or players, so that they take
  -- turns. A game never moves to another team, so finding the team can come before the lock.
  perform from public.teams t
  join public.team_members m on m.team_id = t.id and m.user_id = v_user_id
  where t.id = (select team_id from public.games where id = p_game_id)
  for no key update of t;
  if not found then
    raise exception 'game_unavailable';
  end if;

  -- Then the player's own row, because deleting an account doesn't wait for the team's. Either
  -- the row is gone by now, or the deletion waits and then takes this answer along. The profile
  -- can't be locked here: the deletion holds it, and could be waiting for this row.
  perform from public.team_members m
  join public.games g on g.team_id = m.team_id
  where g.id = p_game_id and m.user_id = v_user_id
  for key share of m;
  if not found then
    raise exception 'game_unavailable';
  end if;

  select * into v_game from public.games where id = p_game_id;
  if v_game.cancelled_at is not null then
    raise exception 'game_cancelled';
  end if;
  -- This is always before the start. Not `now()`, which stands still from the beginning of the
  -- request, so that an answer that waited above until after this time would still get in.
  if v_game.answers_close_at <= clock_timestamp() then
    raise exception 'answers_closed';
  end if;
  if p_day is distinct from v_game.day then
    raise exception 'day_changed';
  end if;

  -- 7 players fill every place, so there are only subs above that (PREF-3).
  v_has_subs :=
    (select count(*) from public.team_members where team_id = v_game.team_id) > 7;
  -- The table's own rules decide whether the answer is allowed.
  insert into public.game_answers (
    game_id, team_id, user_id, is_coming, first_choice, second_choice, willing_to_sub
  )
  values (
    p_game_id, v_game.team_id, v_user_id, p_is_coming,
    case when p_is_coming then p_first_choice end,
    case when p_is_coming then p_second_choice end,
    case when p_is_coming and v_has_subs then p_willing_to_sub else false end
  )
  on conflict (game_id, user_id) do update set
    is_coming = excluded.is_coming,
    first_choice = excluded.first_choice,
    second_choice = excluded.second_choice,
    willing_to_sub = excluded.willing_to_sub,
    answered_at = excluded.answered_at;
exception
  when check_violation or not_null_violation then
    raise exception 'invalid_answer';
end
$$;

grant execute on function
  public.save_game(uuid, uuid, date, time, text, text, text, boolean),
  public.save_answer(uuid, date, boolean, text, text, boolean)
to authenticated;
