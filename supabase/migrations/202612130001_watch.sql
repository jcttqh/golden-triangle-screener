begin;

create table if not exists public.watchlist (
  user_id uuid not null references auth.users (id) on delete cascade,
  code text not null check (code ~ '^(00|30|60|68)[0-9]{4}$'),
  group_name text not null default '' check (char_length(group_name) <= 20),
  note text not null default '' check (char_length(note) <= 300),
  -- Older guest lists only contain codes. Do not invent a date or price.
  added_on date check (isfinite(added_on)),
  added_price double precision check (added_price > 0 and added_price < 'Infinity'::float8),
  created_at timestamptz not null default now(),
  primary key (user_id, code)
);

-- Each edit replaces this value. Never put the prior note in a URL filter.
alter table public.watchlist
  add column if not exists revision uuid not null default gen_random_uuid();

create table if not exists public.screener_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  filters jsonb not null,
  constraint valid_filters check (
    jsonb_typeof(filters) = 'object'
    and filters ?& array['days','drop','position','volume','cap','excludeST']
    and (filters - array['days','drop','position','volume','cap','excludeST']) = '{}'::jsonb
    and jsonb_typeof(filters->'days') = 'number'
    and (filters->>'days')::numeric between 1 and 60
    and mod((filters->>'days')::numeric, 1) = 0
    and jsonb_typeof(filters->'drop') = 'number'
    and (filters->>'drop')::numeric between 0 and 100
    and jsonb_typeof(filters->'position') = 'number'
    and (filters->>'position')::numeric between 1 and 100
    and jsonb_typeof(filters->'volume') = 'number'
    and (filters->>'volume')::numeric between 0.1 and 5
    and jsonb_typeof(filters->'excludeST') = 'boolean'
    and (filters->'cap' = 'null'::jsonb or (
      jsonb_typeof(filters->'cap') = 'number'
      and (filters->>'cap')::numeric between 0.01 and 100000
    ))
  )
);

alter table public.watchlist enable row level security;
alter table public.screener_settings enable row level security;

-- Supabase projects can have different default privileges. Never grant TRUNCATE.
revoke all on public.watchlist, public.screener_settings from public, anon, authenticated;
grant select, insert, update, delete on public.watchlist, public.screener_settings to authenticated;

drop policy if exists watchlist_owner on public.watchlist;
create policy watchlist_owner on public.watchlist for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists screener_settings_owner on public.screener_settings;
create policy screener_settings_owner on public.screener_settings for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

commit;
