-- Migration 180: security hardening for outside (Broker/Carrier) logins.
--
-- 1. A Broker/Carrier login can no longer read or write ANY table or file straight from the database except the
--    few its portal needs (its own carrier row and rates, the lane list and week status to read, the role list
--    middleware reads). Before this, most tables allowed "any signed-in user", which a carrier could reach by calling
--    the database API directly with their own login, bypassing the pages. Done with RESTRICTIVE policies on top of
--    the existing ones, so nothing staff do changes.
-- 2. security_events: the log of logins, failed logins, blocked page attempts and alerts (read by the Supreme >
--    Security page only).
-- 3. security_settings: the emergency switches (freeze outside logins, full lockdown, disabled logins).
--
-- Run migration 049 (is_broker_carrier) first. Safe to re-run.
--
-- The LAST result of this script lists any table in the public schema that has row-level security switched OFF.
-- That list should be empty - anything in it is open to the public internet and needs RLS turned on.

-- ---------------------------------------------------------------------------
-- 1. Lock carrier logins out of everything they don't need
do $$
declare
  t text;
  -- these already scope carriers to their own rows (migrations 049 / 010 / 017)
  skip_tables text[] := array['profiles', 'brokers', 'broker_rate_entries'];
  -- carriers may READ these (the rate entry page and the login check need them) but never change them
  read_only_tables text[] := array['lanes', 'rate_submissions', 'roles'];
begin
  for t in select tablename from pg_tables where schemaname = 'public' and rowsecurity loop
    if t = any (skip_tables) then
      continue;
    end if;

    if t = any (read_only_tables) then
      execute format('drop policy if exists "no carrier writes (insert)" on public.%I', t);
      execute format('create policy "no carrier writes (insert)" on public.%I as restrictive for insert to authenticated with check ((select not public.is_broker_carrier()))', t);
      execute format('drop policy if exists "no carrier writes (update)" on public.%I', t);
      execute format('create policy "no carrier writes (update)" on public.%I as restrictive for update to authenticated using ((select not public.is_broker_carrier()))', t);
      execute format('drop policy if exists "no carrier writes (delete)" on public.%I', t);
      execute format('create policy "no carrier writes (delete)" on public.%I as restrictive for delete to authenticated using ((select not public.is_broker_carrier()))', t);
    else
      execute format('drop policy if exists "no carrier access" on public.%I', t);
      execute format('create policy "no carrier access" on public.%I as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()))', t);
    end if;
  end loop;
end $$;

-- Files: a carrier can never list, read or write a stored file straight from storage (carrier uploads and
-- downloads go through short-lived signed links the server hands out per load).
drop policy if exists "no carrier access to files" on storage.objects;
create policy "no carrier access to files" on storage.objects
  as restrictive for all to authenticated
  using ((select not public.is_broker_carrier()))
  with check ((select not public.is_broker_carrier()));

-- ---------------------------------------------------------------------------
-- 2. The security log (no policies: only the server's service role can read or write it)
create table if not exists security_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  -- info = routine (a login), warn = worth a look (blocked page, failed login), alert = something odd that was
  -- also sent to the owner
  severity text not null default 'info' check (severity in ('info', 'warn', 'alert')),
  kind text not null,
  user_id uuid,
  email text,
  role text,
  ip text,
  country text,
  user_agent text,
  path text,
  detail jsonb
);
create index if not exists security_events_created_idx on security_events (created_at desc);
create index if not exists security_events_user_idx on security_events (user_id, created_at desc);
create index if not exists security_events_kind_idx on security_events (kind, created_at desc);
alter table security_events enable row level security;

-- ---------------------------------------------------------------------------
-- 3. The emergency switches (one row; service role only)
create table if not exists security_settings (
  id int primary key default 1 check (id = 1),
  -- every Broker/Carrier login is blocked
  external_frozen boolean not null default false,
  -- everyone except the owner account is blocked (HOPS shows a "temporarily offline" page)
  full_lockdown boolean not null default false,
  -- individual logins switched off (user ids)
  disabled_user_ids uuid[] not null default '{}',
  message text,
  changed_by text,
  changed_at timestamptz not null default now()
);
insert into security_settings (id) values (1) on conflict (id) do nothing;
alter table security_settings enable row level security;

-- ---------------------------------------------------------------------------
-- Check: tables with row-level security OFF (should return no rows)
select tablename as "TABLE WITH RLS OFF - fix this" from pg_tables where schemaname = 'public' and not rowsecurity order by tablename;
