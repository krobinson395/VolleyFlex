-- The lineup at lock. See "Part 1" in docs/design/lineups.md. When answers for a game close, a
-- job here asks the site for a lineup. The site runs the matching and saves the result with the
-- two functions for that at the end. Nothing happens while `lock_settings` has no address.
--
-- As before, nobody can touch the tables. What a player chose, why they got their place, their
-- miss points and their sub count are only for them and their captain (PREF-5). So the functions
-- leave those out for everyone else, and the site never gets to decide.

-- Runs jobs at set times, and sends requests to the site. pg_net lets every role use its schema
-- `net`, and only Supabase could take that back. A request waits there with its key until it's
-- sent. Visitors can't get to it, because the API only opens the schema `public`.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- One for each game that has locked. It has a lineup, or a stored "no lineup" (LOCK-5).
create table public.lineups (
  game_id uuid primary key,
  team_id uuid not null,
  -- New each time it's published.
  version uuid not null default gen_random_uuid(),
  has_lineup boolean not null,
  published_at timestamptz not null default now(),
  foreign key (game_id, team_id) references public.games (id, team_id) on delete cascade
);

-- One for each player who is coming, also without a lineup.
create table public.lineup_players (
  game_id uuid not null references public.lineups (game_id) on delete cascade,
  -- Empty for an open place, and once the account is deleted. Not tied to the team, because
  -- whoever leaves after the start stays in the lineup.
  user_id uuid references public.profiles (user_id) on delete set null,
  is_open boolean not null default false,
  -- As in game_answers.
  first_choice text not null,
  second_choice text,
  willing_to_sub boolean not null,
  -- Without a lineup, there is no position and no result.
  position text check (position in ('setter', 'outside', 'middle', 'opposite', 'libero')),
  is_sub boolean not null,
  -- By the captain.
  is_added boolean not null default false,
  is_place_chosen boolean not null default false,
  result text check (
    result in ('first_choice', 'moved_up_choice', 'second_choice', 'neither_choice', 'fill_alone')
  ),
  -- What the matching used. The totals are never stored: count_points adds them up.
  miss_points integer not null,
  sub_appearances integer not null,
  unique (game_id, user_id),
  check (user_id is null or not is_open)
);

create index on public.lineup_players (user_id);

-- Always one row.
create table public.lock_settings (
  is_only_row boolean primary key default true check (is_only_row),
  -- Where the site is, such as https://example.com. Without it, games don't lock by themselves.
  site_address text
    constraint site_address_is_only_the_start
      check (site_address ~ '^https?://[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]{1,5})?$')
);
insert into public.lock_settings default values;

-- The keys that the site can use right now.
create table public.lock_keys (
  -- The SHA-256 of the key, in lowercase hex.
  key_hash text primary key,
  expires_at timestamptz not null
);

alter table public.lineups enable row level security;
alter table public.lineup_players enable row level security;
alter table public.lock_settings enable row level security;
alter table public.lock_keys enable row level security;

-- How often the site has got this game to make a lineup for it.
alter table public.games
  add column lock_tries integer not null default 0;
-- When the site last got one of this team's games.
alter table public.teams
  add column last_lock_try_at timestamptz;

-- The games that need a lineup now. Only the functions below can read this.
create view public.due_games with (security_invoker = true) as
  select g.id, g.team_id, g.starts_at, g.created_at, g.lock_tries
  from public.games g
  where g.answers_close_at <= now() and g.starts_at > now() and g.cancelled_at is null
    and not exists (select from public.lineups where game_id = g.id);

-- Someone's place becomes open when they leave the team, are removed or delete their account
-- (LOCK-11), until the game starts. Everything that takes someone off a team ends up here.
--
-- Leaving and being removed take turns with saving a lineup, because both lock the team's row.
-- For deleting an account, see save_locked_lineup. Postgres runs triggers by name, so the
-- answers are deleted before this one, with a trigger of its own that starts with "RI_".
-- Moving a game also takes the answers first and then the lineup, so the two can't wait in a
-- circle.
create function public.open_places() returns trigger
language plpgsql set search_path = ''
as $$
begin
  update public.lineup_players p set user_id = null, is_open = true
  from public.games g
  where g.id = p.game_id and g.team_id = old.team_id and p.user_id = old.user_id
    and g.starts_at > now();
  return null;
end
$$;

create trigger open_places after delete on public.team_members
  for each row execute function public.open_places();

-- Only the functions further down can run the next ones.

-- Which of their choices someone got (M-3, M-5). `p_size` is how many are playing. The same as
-- `choicesForGame` and `resultOf` in src/matching/rules.ts. A test compares the two.
create function public.lineup_result(
  p_first_choice text, p_second_choice text, p_position text, p_size integer
) returns text
language sql immutable set search_path = ''
as $$
  select case
    when first = p_position then 'first_choice'
    when first <> 'fill' then
      case when second in (p_position, 'fill') then 'second_choice' else 'neither_choice' end
    -- From here on, the second choice counts as the first.
    when second = 'fill' then 'fill_alone'
    when second = p_position then 'moved_up_choice'
    else 'second_choice'
  end
  from (
    -- A choice that isn't in the day's lineup counts as Fill.
    select
      case when p_first_choice = any (missing) then 'fill' else p_first_choice end as first,
      case when p_second_choice = any (missing) then 'fill'
        else coalesce(p_second_choice, 'fill') end as second
    from (
      select case
        when p_size < 6 then array['opposite', 'libero']
        when p_size < 7 then array['libero']
        else '{}'
      end as missing
    ) lineup
  ) counted
$$;

-- Someone's miss points and sub count on a team: before this game, or right now if it's null.
-- Before a game, all earlier ones in the schedule count, whether they have started or not (M-10).
-- Otherwise only the ones that have started (LOCK-9).
create function public.count_points(
  p_team_id uuid, p_user_id uuid, p_before public.games
) returns jsonb
language sql stable set search_path = ''
as $$
  with played as (
    -- The same order as in get_games.
    select p.result, p.is_sub, row_number() over (order by g.starts_at, g.created_at, g.id) as turn
    from public.lineup_players p
    join public.games g on g.id = p.game_id
    where p.user_id = p_user_id and g.team_id = p_team_id
      and p.result is not null and g.cancelled_at is null
      and case
        when p_before.id is null then g.starts_at <= now()
        else (g.starts_at, g.created_at, g.id)
          < (p_before.starts_at, p_before.created_at, p_before.id)
      end
  )
  select jsonb_build_object(
    -- They start again from 0 each time someone gets their first choice.
    'missPoints', coalesce(
      sum(case result when 'second_choice' then 1 when 'neither_choice' then 3 else 0 end)
        filter (
          where turn > coalesce((select max(turn) from played where result = 'first_choice'), 0)
        ),
      0
    ),
    'subAppearances', count(*) filter (where is_sub)
  )
  from played
$$;

-- The same as for an answer.
create function public.describe_choices(p_player public.lineup_players) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'firstChoice', p_player.first_choice,
    'secondChoice', p_player.second_choice,
    'willingToSub', p_player.willing_to_sub
  )
$$;

-- Everyone who is coming to a game that is due, as the matching needs them. No names and no
-- account IDs.
create function public.describe_due_players(p_game public.games) returns jsonb
language sql stable set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object('id', m.player_id)
        || public.describe_choices(a)
        || public.count_points(p_game.team_id, a.user_id, p_game)
      order by m.player_id
    ),
    '[]'
  )
  from public.game_answers a
  join public.team_members m on m.team_id = a.team_id and m.user_id = a.user_id
  where a.game_id = p_game.id and a.is_coming
$$;

-- Whether these places are a lineup for these players: everyone exactly once (M-1), every
-- starting place filled, and subs within the limits (M-2).
create function public.is_valid_lineup(p_players jsonb, p_placements jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select
    (
      select count(distinct place ->> 'playerId') = jsonb_array_length(p_players)
      from jsonb_array_elements(p_placements) place
      where place ->> 'playerId' in (
        select player ->> 'id' from jsonb_array_elements(p_players) player
      )
    )
    -- Also refuses a second place for someone, an unknown position, and not saying who is a sub.
    and sum(taken.starters + taken.subs) = jsonb_array_length(p_players)
    and sum(taken.starters + taken.subs) = jsonb_array_length(p_placements)
    and bool_and(
      taken.starters = case
        when jsonb_array_length(p_players) < places.min_players then 0 else places.starters
      end
      and taken.subs <= places.max_subs
    )
  -- The table "Lineup places" and the limits in docs/MATCHING.md. With 7 players or fewer, the
  -- starters are already everyone.
  from (values
    ('setter', 1, 0, 5), ('outside', 2, 3, 5), ('middle', 2, 3, 5), ('opposite', 1, 1, 6),
    ('libero', 1, 1, 7)
  ) places (position, starters, max_subs, min_players)
  cross join lateral (
    select
      count(*) filter (where place -> 'isSub' = 'false') as starters,
      count(*) filter (where place -> 'isSub' = 'true') as subs
    from jsonb_array_elements(p_placements) place
    where place ->> 'position' = places.position
  ) taken
$$;

create function public.check_lock_key(p_key text) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if not exists (
    select from public.lock_keys
    where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex') and expires_at > now()
  ) then
    raise exception 'key_invalid';
  end if;
end
$$;

-- What the lists of games say about a game's lineup, and this person's place in it.
create function public.describe_place(p_game public.games, p_user_id uuid) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'lineupState', state,
    'myPlace', case when state = 'published' then (
      select jsonb_build_object('position', position, 'isSub', is_sub)
      from public.lineup_players where game_id = p_game.id and user_id = p_user_id
    ) end
  )
  from (
    select case
      when p_game.cancelled_at is not null then null
      when exists (select from public.lineups where game_id = p_game.id and has_lineup)
        then 'published'
      when exists (select from public.lineups where game_id = p_game.id) then 'none'
      when p_game.answers_close_at > now() or p_game.starts_at <= now() then null
      when exists (select from public.lock_settings where site_address is not null)
        then 'waiting'
      else 'off'
    end as state
  ) lineup
$$;

-- What a game's page shows once it has locked. The lists of names are then by who is in the
-- lineup, not by the answers.
create function public.describe_lineup(
  p_game public.games, p_reader_id uuid, p_is_captain boolean
) returns jsonb
language sql stable set search_path = ''
as $$
  with players as (
    select
      p.position, p.is_sub, p.is_open, p.user_id,
      -- No name for an open place or a deleted account. Neither has anything for the captain.
      jsonb_build_object(
        'name', profile.display_name, 'isYou', p.user_id is not distinct from p_reader_id
      ) as player,
      jsonb_build_object('position', p.position, 'isSub', p.is_sub) as seat,
      jsonb_build_object('result', p.result) as result,
      public.describe_choices(p) as choices,
      p_is_captain and p.user_id is not null as sees_all,
      -- By when they joined, then whoever has left the team, by name, then deleted accounts, and
      -- then open places. Postgres puts what is missing last.
      row_number() over (
        order by p.is_open, m.joined_at, m.user_id, profile.display_name, p.user_id
      ) as turn
    from public.lineup_players p
    left join public.profiles profile on profile.user_id = p.user_id
    left join public.team_members m on m.team_id = p_game.team_id and m.user_id = p.user_id
    where p.game_id = p_game.id
  )
  select jsonb_build_object(
    'lineup', case when is_shown then (
      select jsonb_agg(
        player || seat || jsonb_build_object('isOpen', p.is_open)
          || case when sees_all then choices || result else '{}' end
        order by
          array_position(
            array['setter', 'outside', 'middle', 'opposite', 'libero'], p.position
          ),
          p.is_sub, turn
      )
      from players p
    ) end,
    'myPlace', case when is_shown then (
      select seat || choices || result from players where user_id = p_reader_id
    ) end,
    'coming', (
      select coalesce(
        jsonb_agg(player || case when sees_all then choices else '{}' end order by turn), '[]'
      )
      from players where not is_open
    ),
    'notComing', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object('name', profile.display_name, 'isYou', m.user_id = p_reader_id)
          order by m.joined_at, m.user_id
        ),
        '[]'
      )
      from public.team_members m
      join public.profiles profile on profile.user_id = m.user_id
      where m.team_id = p_game.team_id
        and m.user_id not in (select user_id from players where user_id is not null)
    ),
    'noAnswer', '[]'::jsonb
  )
  from (
    select has_lineup and p_game.cancelled_at is null as is_shown
    from public.lineups where game_id = p_game.id
  ) lineup
$$;

-- As before, and with the lineup and your own place. Once a game has locked, whoever is in it is
-- coming.
create or replace function public.get_games(p_team_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (
      select jsonb_agg(
        public.describe_game(g) || public.describe_place(g, me.user_id) || jsonb_build_object(
          'isComing', (
            select is_coming from public.game_answers
            where game_id = g.id and user_id = me.user_id
          ),
          'comingCount', case
            when exists (select from public.lineups where game_id = g.id) then (
              select count(*) from public.lineup_players where game_id = g.id and not is_open
            )
            else (
              select count(*) from public.game_answers where game_id = g.id and is_coming
            )
          end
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

-- As before, and with the lineup of the next game and your own place in it.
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
          ) || public.describe_place(g, me.user_id)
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

-- As before, and with the lineup. Once the game has locked, that also decides the lists of names,
-- and `myPlace` says why.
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
  end
  from public.games g
  join public.teams t on t.id = g.team_id
  join public.team_members me on me.team_id = t.id
  where g.id = p_game_id and me.user_id = auth.uid()
$$;

-- As before, and with miss points and sub counts: your own, and everyone's for the captain. Nobody
-- gets them while games don't lock by themselves and the team has no lineup.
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

-- As before, and moving a game to another day also removes its lineup, so that it locks again on
-- the new day (SCH-3). A stored "no lineup" goes without a question.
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

-- Asks the site for lineups if any game needs one. Only the job below runs this.
create function public.ask_for_lineups() returns void
language plpgsql set search_path = ''
as $$
declare
  v_site_address text := (select site_address from public.lock_settings);
  -- 244 random bits.
  v_key text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if v_site_address is null or not exists (select from public.due_games) then
    return;
  end if;
  delete from public.lock_keys where expires_at <= now();
  insert into public.lock_keys (key_hash, expires_at)
  values (encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), now() + interval '5 minutes');
  -- As JSON. It is sent once this is stored, so the key works by then.
  perform net.http_post(
    url := v_site_address || '/api/lock-games',
    body := jsonb_build_object('key', v_key),
    timeout_milliseconds := 30000
  );
end
$$;

-- The next game that needs a lineup, or null. Games that were given back before go behind the
-- others, so one that keeps failing never holds them up. A team's later game waits for its
-- earlier one (M-10), but not after 3 tries.
create function public.get_due_game(p_key text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_team_id uuid;
  v_game public.games;
  v_players jsonb;
begin
  perform public.check_lock_key(p_key);
  -- It only has to pick again if someone else changed the team in between. 20 times in a row
  -- won't happen, but this way it surely ends. The next minute then goes on.
  for attempt in 1..20 loop
    -- A team without a turn goes by its age, so new ones join at the back.
    select t.id into v_team_id
    from public.teams t
    where exists (select from public.due_games due where due.team_id = t.id)
    order by coalesce(t.last_lock_try_at, t.created_at), t.id
    limit 1;
    if not found then
      return null;
    end if;

    begin
      -- The team's row first, like saving a lineup, leaving, moving a game and deleting the
      -- team. Only then this picks the game, so it's surely still there and due. What it writes
      -- after that belongs to the team, and others only change that with the team's row too.
      -- Deleting an account doesn't take that row, but it touches neither the team nor its games.
      perform from public.teams where id = v_team_id for no key update;
      -- The earliest one, so that a later one waits for it (M-10), but only until it has been
      -- fetched 5 times. From then on it's behind the others, and those with the fewest tries
      -- come first.
      update public.games set lock_tries = lock_tries + 1
      where id = (
        select due.id from public.due_games due
        where due.team_id = v_team_id
        order by greatest(due.lock_tries, 4), due.starts_at, due.created_at, due.id
        limit 1
      )
      returning * into strict v_game;
      -- Not `now()`, so that two turns at the same moment still have an order.
      update public.teams set last_lock_try_at = clock_timestamp() where id = v_team_id;
      v_players := public.describe_due_players(v_game);
      return jsonb_build_object(
        'id', v_game.id, 'stamp', md5(v_players::text), 'players', v_players
      );
    exception
      -- Nothing is due in this team anymore, so another one is next. This also lets go of the
      -- team's row. So it never holds anything while it waits for another team's, and can't be
      -- part of a circle.
      when no_data_found then null;
    end;
  end loop;
  return null;
end
$$;

-- Saves the lineup that the site made for a due game (LOCK-4). An empty list means "no lineup",
-- for fewer than 5 players (LOCK-5). Works out by itself who got which choice.
create function public.save_locked_lineup(
  p_key text, p_game_id uuid, p_stamp text, p_placements jsonb
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_game public.games;
  v_players jsonb;
  v_size integer;
begin
  perform public.check_lock_key(p_key);
  -- The team's row first, like everything that changes its games or players, so that they take
  -- turns. A game never moves to another team, so finding the team can come before the lock.
  perform from public.teams
  where id = (select team_id from public.games where id = p_game_id)
  for no key update;
  -- Locking a game twice changes nothing (LOCK-3).
  if exists (select from public.lineups where game_id = p_game_id) then
    return;
  end if;

  -- Deleting an account doesn't wait for the team's row, but starts with a lock on the profile.
  -- So this locks the profiles of everyone who is coming, and only then reads who that is. Either
  -- a deletion is done by now, and this no longer finds the player. Or it waits until the lineup
  -- is saved, and then opens the place. A deletion that this waits for holds only its own profile
  -- and needs nothing that is locked here, so the two can't wait in a circle.
  perform from public.profiles
  where user_id in (
    select user_id from public.game_answers where game_id = p_game_id and is_coming
  )
  for key share;

  select g.* into v_game
  from public.games g
  join public.due_games due on due.id = g.id
  where g.id = p_game_id
    -- Not `now()`, which stands still while this waits.
    and g.starts_at > clock_timestamp();
  if not found then
    raise exception 'lineup_changed';
  end if;
  v_players := public.describe_due_players(v_game);
  if p_stamp is distinct from md5(v_players::text) then
    raise exception 'lineup_changed';
  end if;

  v_size := jsonb_array_length(v_players);
  if jsonb_typeof(p_placements) is distinct from 'array' then
    raise exception 'lineup_invalid';
  end if;
  if not (
    case when v_size < 5 then p_placements = '[]'
    else public.is_valid_lineup(v_players, p_placements) end
  ) then
    raise exception 'lineup_invalid';
  end if;

  insert into public.lineups (game_id, team_id, has_lineup)
  values (p_game_id, v_game.team_id, v_size >= 5);
  insert into public.lineup_players (
    game_id, user_id, first_choice, second_choice, willing_to_sub, position, is_sub, result,
    miss_points, sub_appearances
  )
  select
    p_game_id, m.user_id, player."firstChoice", player."secondChoice", player."willingToSub",
    place ->> 'position',
    coalesce((place ->> 'isSub')::boolean, false),
    case when v_size >= 5 then public.lineup_result(
      player."firstChoice", player."secondChoice", place ->> 'position', v_size
    ) end,
    player."missPoints", player."subAppearances"
  from jsonb_to_recordset(v_players) player (
    id uuid, "firstChoice" text, "secondChoice" text, "willingToSub" boolean,
    "missPoints" integer, "subAppearances" integer
  )
  join public.team_members m on m.player_id = player.id
  left join jsonb_array_elements(p_placements) place on place ->> 'playerId' = player.id::text;
end
$$;

-- The site isn't signed in when it runs these two. Without a key they do nothing.
grant execute on function
  public.get_due_game(text),
  public.save_locked_lineup(text, uuid, text, jsonb)
to anon, authenticated;

select cron.schedule('ask-for-lineups', '* * * * *', 'select public.ask_for_lineups()');
-- Nothing else deletes the job's own log, and it grows by a row a minute.
select cron.schedule(
  'delete-job-log', '30 9 * * *',
  $$delete from cron.job_run_details where start_time < now() - interval '2 days'$$
);
