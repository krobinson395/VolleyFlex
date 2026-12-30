-- Accounts: the display name and the age confirmation. See docs/design/accounts.md.
-- Nobody can touch the table. Signed-in users can only run the two functions granted
-- at the end, which find the person from their session and never from an argument.

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- The same rules as for a name in pickup_players.
  display_name text not null
    constraint display_name_length check (char_length(display_name) between 1 and 40)
    constraint display_name_has_no_control_characters
      check (display_name !~ '[\u0001-\u001f\u007f-\u009f]')
    -- The collation makes this cover every alphabet, whatever the database's own.
    constraint display_name_has_a_letter_or_number
      check (display_name collate "und-x-icu" ~ '[[:alnum:]]'),
  confirmed_adult_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Null for someone who hasn't finished signing up.
create function public.get_my_profile() returns text
language sql stable security definer set search_path = ''
as $$
  select display_name from public.profiles where user_id = auth.uid()
$$;

create function public.save_my_profile(p_display_name text, p_is_adult boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_display_name text := btrim(p_display_name);
begin
  if v_user_id is null then
    raise exception 'not_signed_in';
  end if;
  -- Here too, so that the table's rules never search through a huge name.
  if v_display_name is null or char_length(v_display_name) > 40 then
    raise exception 'invalid_name';
  end if;

  update public.profiles set display_name = v_display_name where user_id = v_user_id;
  if found then
    return;
  end if;

  if p_is_adult is not true then
    raise exception 'not_adult';
  end if;
  insert into public.profiles (user_id, display_name, confirmed_adult_at)
  values (v_user_id, v_display_name, now())
  -- When the form is sent twice at the same moment.
  on conflict (user_id) do update set display_name = excluded.display_name;
exception
  when check_violation then
    raise exception 'invalid_name';
  -- A session can outlast its account by up to an hour.
  when foreign_key_violation then
    raise exception 'not_signed_in';
end
$$;

grant execute on function
  public.get_my_profile(),
  public.save_my_profile(text, boolean)
to authenticated;
