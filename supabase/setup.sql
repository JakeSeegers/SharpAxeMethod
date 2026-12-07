-- Gesture Study: cloud save with one passphrase.
--
-- Paste this whole file into the Supabase SQL editor and select Run.
-- You can run it again; it does not erase data.
--
-- How the protection works:
--   * The table has row-level security and no policies. The publishable key
--     cannot read or write it directly.
--   * The pages call the functions below. Each function first compares the
--     passphrase with a bcrypt hash. A wrong passphrase gets an error after a
--     short delay.
--   * The first call of gesture_set_passphrase() stores the hash. After that,
--     nobody can set a new passphrase from a page.
--
-- To change or reset the passphrase, run this in the SQL editor, then set a
-- new one on the phone or display page:
--     delete from public.gesture_owner;

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.gesture_owner (
  id boolean primary key default true check (id),   -- one row only
  pass_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.gesture_files (
  name text primary key check (name ~ '^[a-z0-9._-]{1,64}$'),
  content text not null check (length(content) <= 5000000),
  updated_at timestamptz not null,   -- change time of the data (from the browser)
  saved_at timestamptz not null default now()
);

alter table public.gesture_owner enable row level security;
alter table public.gesture_files enable row level security;
revoke all on public.gesture_owner from anon, authenticated;
revoke all on public.gesture_files from anon, authenticated;

-- Internal check. Raises an error for a wrong passphrase.
create or replace function public.gesture_require(p_passphrase text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  h text;
begin
  select pass_hash into h from public.gesture_owner where id;
  if h is null then
    raise exception 'No passphrase is set. Set one first.' using errcode = 'P0002';
  end if;
  if p_passphrase is null or extensions.crypt(p_passphrase, h) <> h then
    perform pg_sleep(1);
    raise exception 'Wrong passphrase.' using errcode = '28P01';
  end if;
end;
$$;

-- Returns true when a passphrase is already set.
create or replace function public.gesture_has_passphrase()
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (select 1 from public.gesture_owner);
$$;

create or replace function public.gesture_set_passphrase(p_passphrase text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if length(coalesce(p_passphrase, '')) < 16 then
    raise exception 'The passphrase must have at least 16 characters.' using errcode = '22023';
  end if;
  insert into public.gesture_owner (pass_hash)
  values (extensions.crypt(p_passphrase, extensions.gen_salt('bf', 10)))
  on conflict (id) do nothing;
  if not found then
    raise exception 'A passphrase is already set.' using errcode = '23505';
  end if;
end;
$$;

create or replace function public.gesture_check(p_passphrase text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.gesture_require(p_passphrase);
  return true;
end;
$$;

-- Change time of a file, or null if there is no file.
create or replace function public.gesture_info(p_passphrase text, p_name text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  t timestamptz;
begin
  perform public.gesture_require(p_passphrase);
  select updated_at into t from public.gesture_files where name = p_name;
  return t;
end;
$$;

create or replace function public.gesture_load(p_passphrase text, p_name text)
returns table (content text, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.gesture_require(p_passphrase);
  return query select f.content, f.updated_at from public.gesture_files f where f.name = p_name;
end;
$$;

create or replace function public.gesture_save(p_passphrase text, p_name text, p_content text, p_updated_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.gesture_require(p_passphrase);
  insert into public.gesture_files (name, content, updated_at, saved_at)
  values (p_name, p_content, p_updated_at, now())
  on conflict (name) do update
    set content = excluded.content, updated_at = excluded.updated_at, saved_at = now();
end;
$$;

revoke all on function public.gesture_require(text) from public, anon, authenticated;
revoke all on function public.gesture_has_passphrase() from public;
revoke all on function public.gesture_set_passphrase(text) from public;
revoke all on function public.gesture_check(text) from public;
revoke all on function public.gesture_info(text, text) from public;
revoke all on function public.gesture_load(text, text) from public;
revoke all on function public.gesture_save(text, text, text, timestamptz) from public;

grant execute on function public.gesture_has_passphrase() to anon, authenticated;
grant execute on function public.gesture_set_passphrase(text) to anon, authenticated;
grant execute on function public.gesture_check(text) to anon, authenticated;
grant execute on function public.gesture_info(text, text) to anon, authenticated;
grant execute on function public.gesture_load(text, text) to anon, authenticated;
grant execute on function public.gesture_save(text, text, text, timestamptz) to anon, authenticated;
