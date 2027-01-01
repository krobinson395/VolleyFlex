-- The captain changes a lineup. See "Part 2" in docs/design/lineups.md. The site sends what should
-- be published, and everything that matters is checked or worked out again here.

-- What the captain's form starts with. Null for anyone else, while answers are open, and once the
-- game has started or was cancelled.
create function public.get_lineup_draft(p_game_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'version', l.version,
    'players', (
      select jsonb_agg(
        jsonb_build_object(
          'id', m.player_id,
          'name', profile.display_name,
          'isYou', m.user_id = t.captain_id,
          -- Once there is a lineup, or a stored "no lineup", it goes before the answers.
          'isComing', case
            when l.game_id is null then coalesce(a.is_coming, false) else p.game_id is not null
          end,
          'place', case when p.position is not null then
            jsonb_build_object('position', p.position, 'isSub', p.is_sub)
          end,
          'isPlaceChosen', coalesce(p.is_place_chosen, false),
          'answer', case when a.is_coming then public.describe_choices(a) end,
          'addedChoices', case when p.is_added then
            jsonb_build_object('firstChoice', p.first_choice, 'secondChoice', p.second_choice)
          end,
          'madeWith', case when p.game_id is not null then jsonb_build_object(
            'missPoints', p.miss_points, 'subAppearances', p.sub_appearances
          ) end
        ) || public.count_points(t.id, m.user_id, g)
        order by m.joined_at, m.user_id
      )
      from public.team_members m
      join public.profiles profile on profile.user_id = m.user_id
      left join public.game_answers a on a.game_id = g.id and a.user_id = m.user_id
      left join public.lineup_players p on p.game_id = g.id and p.user_id = m.user_id
      where m.team_id = t.id
    )
  )
  from public.games g
  join public.teams t on t.id = g.team_id
  left join public.lineups l on l.game_id = g.id
  where g.id = p_game_id and t.captain_id = auth.uid()
    and g.answers_close_at <= now() and g.starts_at > now() and g.cancelled_at is null
$$;

-- Only publish_lineup runs these two. They read one part of what was sent, which can be anything. A
-- few bytes of numbers can be very long once they are text, so only a text is ever read as text.

-- Null if it's missing. Empty for what isn't a text, which is never a right value.
create function public.sent_text(p_entry jsonb, p_key text) returns text
language sql immutable set search_path = ''
as $$
  select case coalesce(jsonb_typeof(p_entry -> p_key), 'null')
    when 'string' then p_entry ->> p_key
    when 'null' then null
    else ''
  end
$$;

-- Null for anything but a whole number from 0 to 1,000,000.
create function public.sent_number(p_entry jsonb, p_key text) returns integer
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(p_entry -> p_key) = 'number' then
    case when (p_entry -> p_key)::numeric between 0 and 1000000 then
      case when (p_entry -> p_key)::numeric = trunc((p_entry -> p_key)::numeric) then
        (p_entry -> p_key)::integer
      end
    end
  end
$$;

-- Publishes a lineup, or "no lineup" with fewer than 5 players (LOCK-6, LOCK-10). `p_version` is
-- the one that the captain's form started with.
create function public.publish_lineup(p_game_id uuid, p_version uuid, p_players jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := public.require_profile();
  v_game public.games;
  -- What was sent, with only what is needed from it. It stays empty for something that is never
  -- read, and then that is refused.
  v_sent jsonb := '[]';
  v_is_readable boolean := false;
  v_size integer;
  v_ids text[];
  v_players public.lineup_players[];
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

  -- Only for the captain, and first the length, which takes no time. A team has at most 14
  -- players. In steps, because Postgres can look at both sides of an `and` in any order.
  if jsonb_typeof(p_players) = 'array' then
    if jsonb_array_length(p_players) <= 14 then
      select
        coalesce(
          jsonb_agg(
            jsonb_build_object(
              'playerId', public.sent_text(one, 'playerId'),
              'position', public.sent_text(one, 'position'),
              'isSub', is_sub,
              'isPlaceChosen', is_place_chosen,
              'firstChoice', public.sent_text(one, 'firstChoice'),
              'secondChoice', public.sent_text(one, 'secondChoice'),
              'missPoints', miss_points,
              'subAppearances', sub_appearances
            )
          ),
          '[]'
        ),
        -- Whether everything that can't be missing is there. Whether it is a lineup comes later.
        coalesce(
          bool_and(
            num_nulls(is_sub, is_place_chosen, miss_points, sub_appearances) = 0
          ),
          true
        )
      into v_sent, v_is_readable
      from jsonb_array_elements(p_players) one
      cross join lateral (
        select
          case when jsonb_typeof(one -> 'isSub') = 'boolean' then
            (one -> 'isSub')::boolean
          end as is_sub,
          case when jsonb_typeof(one -> 'isPlaceChosen') = 'boolean' then
            (one -> 'isPlaceChosen')::boolean
          end as is_place_chosen,
          public.sent_number(one, 'missPoints') as miss_points,
          public.sent_number(one, 'subAppearances') as sub_appearances
      ) needed;
    end if;
  end if;
  v_size := jsonb_array_length(v_sent);
  v_ids := array(select one ->> 'playerId' from jsonb_array_elements(v_sent) one);

  -- Then the profiles of everyone who is sent, and only after that this reads who is on the team.
  -- See save_locked_lineup. Here, a deletion can also be busy with someone who isn't sent, and
  -- have their place in the old lineup. This then waits for it below. It needs nothing else that
  -- is locked here, so the two still can't wait in a circle.
  perform from public.profiles
  where user_id in (
    select user_id from public.team_members
    where team_id = v_game.team_id and player_id::text = any (v_ids)
  )
  order by user_id
  for key share;

  if v_game.cancelled_at is not null then
    raise exception 'game_cancelled';
  end if;
  -- Not `now()`, which stands still while this waits.
  if v_game.starts_at <= clock_timestamp() then
    raise exception 'game_started';
  end if;
  if v_game.answers_close_at > clock_timestamp() then
    raise exception 'answers_open';
  end if;

  if v_is_readable then
    -- What would be stored, in the order of the table's columns. Whoever answered that they're
    -- coming has their own choices, whatever is sent. The others were added by the captain.
    v_players := array(
      select row(
        p_game_id, m.user_id, false, choices.first, choices.second,
        coalesce(a.willing_to_sub, false),
        one ->> 'position', (one ->> 'isSub')::boolean,
        a.user_id is null, (one ->> 'isPlaceChosen')::boolean,
        case when v_size >= 5 then
          public.lineup_result(choices.first, choices.second, one ->> 'position', v_size)
        end,
        (one ->> 'missPoints')::integer, (one ->> 'subAppearances')::integer
      )::public.lineup_players
      from jsonb_array_elements(v_sent) one
      join public.team_members m
        on m.team_id = v_game.team_id and m.player_id::text = one ->> 'playerId'
      left join public.game_answers a
        on a.game_id = p_game_id and a.user_id = m.user_id and a.is_coming
      cross join lateral (
        select
          case when a.user_id is null then coalesce(one ->> 'firstChoice', 'fill')
            else a.first_choice end as first,
          case when a.user_id is null then one ->> 'secondChoice'
            else a.second_choice end as second
      ) choices
      order by m.user_id
    );
    -- Trying again after a lost answer changes nothing. Places that are open now differ.
    if cardinality(v_players) = v_size
      and exists (select from public.lineups where game_id = p_game_id)
      and v_players = array(
        select p from public.lineup_players p where p.game_id = p_game_id order by p.user_id
      )
    then
      return;
    end if;
  end if;

  if p_version is distinct from (select version from public.lineups where game_id = p_game_id)
    or exists (
      select from unnest(v_ids) id
      where id not in (
        select player_id::text from public.team_members where team_id = v_game.team_id
      )
    )
  then
    raise exception 'lineup_changed';
  end if;

  if not v_is_readable
    -- Someone without an ID, or twice.
    or cardinality(v_players) <> v_size
    or (select count(distinct id) from unnest(v_ids) id) <> v_size
    or exists (
      select from unnest(v_players) p
      where p.is_added and not (
        -- The same rules as for an answer.
        p.first_choice in ('setter', 'outside', 'middle', 'opposite', 'libero', 'fill')
        and case
          when p.first_choice = 'fill' then p.second_choice is null
          else p.second_choice is not null and p.second_choice <> p.first_choice
            and p.second_choice in ('setter', 'outside', 'middle', 'opposite', 'libero', 'fill')
        end
      )
    )
    or (case
      when v_size < 5 then
        exists (select from unnest(v_players) p where p.position is not null or p.is_sub)
      else not public.is_valid_lineup(
        (select jsonb_agg(jsonb_build_object('id', id)) from unnest(v_ids) id), v_sent
      )
    end)
  then
    raise exception 'lineup_invalid';
  end if;

  -- This also takes the places of the old one.
  delete from public.lineups where game_id = p_game_id;
  insert into public.lineups (game_id, team_id, has_lineup)
  values (p_game_id, v_game.team_id, v_size >= 5);
  insert into public.lineup_players select * from unnest(v_players);
end
$$;

grant execute on function
  public.get_lineup_draft(uuid),
  public.publish_lineup(uuid, uuid, jsonb)
to authenticated;

-- Only the functions below can run this. Whether the lineup of a game that hasn't started was made
-- with other miss points or sub counts than are expected now (LOCK-12).
create function public.have_numbers_changed(p_game public.games) returns boolean
language sql stable set search_path = ''
as $$
  select p_game.starts_at > now() and p_game.cancelled_at is null and exists (
    select from public.lineups l
    join public.lineup_players p on p.game_id = l.game_id
    where l.game_id = p_game.id and l.has_lineup and p.user_id is not null
      and public.count_points(p_game.team_id, p.user_id, p_game) <> jsonb_build_object(
        'missPoints', p.miss_points, 'subAppearances', p.sub_appearances
      )
  )
$$;

-- As before, and your own place says whether the captain chose it or added you.
create or replace function public.describe_lineup(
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
      jsonb_build_object(
        'isAdded', p.is_added, 'isPlaceChosen', p.is_place_chosen
      ) as by_captain,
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
      select seat || choices || result || by_captain from players where user_id = p_reader_id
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

-- As before, and the captain learns whether the numbers have changed since the lineup was made.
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
      then jsonb_build_object('haveNumbersChanged', public.have_numbers_changed(g))
    else '{}'
  end
  from public.games g
  join public.teams t on t.id = g.team_id
  join public.team_members me on me.team_id = t.id
  where g.id = p_game_id and me.user_id = auth.uid()
$$;
