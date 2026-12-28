-- Apex Proving Grounds 3D: Supabase Auth Profiles Schema
-- Run this script in your Supabase project's SQL Editor.
-- Safe to re-run and safe to run when public.profiles or auth.users already contain rows.

-- 1. Create public.profiles (linked 1-to-1 with auth.users) if it does not exist yet
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null,
  username_lower text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Upgrade an existing profiles table without losing data
alter table public.profiles add column if not exists username text;
alter table public.profiles add column if not exists username_lower text;
alter table public.profiles add column if not exists created_at timestamptz not null default now();
alter table public.profiles add column if not exists updated_at timestamptz not null default now();

-- Ensure any existing auth.users rows that have a valid metadata username get a profile row
do $$
declare
  u record;
  candidate text;
begin
  for u in
    select au.id, trim(coalesce(au.raw_user_meta_data ->> 'username', '')) as meta_username
    from auth.users au
    left join public.profiles p on p.id = au.id
    where p.id is null
  loop
    candidate := u.meta_username;
    if candidate ~ '^[a-zA-Z0-9_-]{3,20}$' then
      -- Skip if another profile already claimed this username (ignoring capitalization)
      if not exists (
        select 1 from public.profiles
        where lower(trim(coalesce(username_lower, username, ''))) = lower(candidate)
      ) then
        insert into public.profiles (id, username, username_lower)
        values (u.id, candidate, lower(candidate))
        on conflict (id) do nothing;
      else
        raise notice 'Skipped backfill for auth user %: username "%" is already claimed case-insensitively.', u.id, candidate;
      end if;
    end if;
  end loop;
end;
$$;

-- 2. Normalize existing usernames and backfill username_lower
update public.profiles
set
  username = trim(username),
  username_lower = lower(trim(username))
where username is not null
  and (
    username is distinct from trim(username)
    or username_lower is distinct from lower(trim(username))
  );

-- Apply NOT NULL to username_lower only when no existing rows are null
do $$
begin
  if not exists (select 1 from public.profiles where username_lower is null) then
    alter table public.profiles alter column username_lower set not null;
  else
    raise notice 'Some existing profiles rows have NULL username_lower; fill them in before adding NOT NULL.';
  end if;
end;
$$;

-- Check for existing case-insensitive duplicates before creating the unique index
do $$
declare
  dup_list text;
begin
  select string_agg(username_lower, ', ')
  into dup_list
  from (
    select username_lower
    from public.profiles
    where username_lower is not null
    group by username_lower
    having count(*) > 1
  ) dups;

  if dup_list is not null then
    raise exception 'Cannot enforce case-insensitive uniqueness yet. Duplicate usernames exist (resolve them first): %', dup_list;
  end if;
end;
$$;

-- Add username format and normalization check constraints idempotently.
-- Using NOT VALID keeps pre-existing legacy rows intact while enforcing rules on all new inserts/updates.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_username_format'
  ) then
    alter table public.profiles
      add constraint profiles_username_format
      check (username ~ '^[a-zA-Z0-9_-]{3,20}$') not valid;
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'profiles_username_lower_match'
  ) then
    alter table public.profiles
      add constraint profiles_username_lower_match
      check (username_lower = lower(username)) not valid;
  end if;
end;
$$;

-- Enforce case-insensitive uniqueness at the database level
create unique index if not exists profiles_username_lower_unique_idx
  on public.profiles (username_lower);

-- 3. Automatic normalization & updated_at trigger on profiles
create or replace function public.normalize_profile_before_write()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.username is not null then
    new.username := trim(new.username);
    new.username_lower := lower(new.username);
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
drop trigger if exists trg_profiles_normalize on public.profiles;
create trigger trg_profiles_normalize
  before insert or update on public.profiles
  for each row
  execute function public.normalize_profile_before_write();

-- 4. Enable Row Level Security (RLS) and scope access to the owning user
alter table public.profiles enable row level security;

drop policy if exists "Users can read their own profile" on public.profiles;
create policy "Users can read their own profile"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile"
  on public.profiles
  for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

revoke all on public.profiles from anon;
grant select, insert, update on public.profiles to authenticated;

-- 5. Signup profile trigger: creates profile and atomically blocks case-insensitive duplicate usernames
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  raw_username text;
begin
  raw_username := trim(coalesce(new.raw_user_meta_data ->> 'username', ''));
  if raw_username !~ '^[a-zA-Z0-9_-]{3,20}$' then
    raise exception 'Invalid username format. Use 3-20 characters: letters, numbers, _ or -.';
  end if;

  -- ON CONFLICT (id) ignores duplicate PK only; a username_lower collision still raises unique_violation
  insert into public.profiles (id, username, username_lower)
  values (new.id, raw_username, lower(raw_username))
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- 6. Safe case-insensitive duplicate-username check RPC (returns boolean only; exposes no user data)
create or replace function public.is_username_taken(p_username text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where username_lower = lower(trim(coalesce(p_username, '')))
  );
$$;

revoke all on function public.is_username_taken(text) from public;
grant execute on function public.is_username_taken(text) to anon, authenticated;
