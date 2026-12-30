-- Migration 247: saved workbooks, shared with chosen teammates.
create table if not exists workbooks (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  data jsonb not null default '{"sheets": []}'::jsonb,
  owner_id uuid not null default auth.uid(),
  owner_email text,
  member_ids uuid[] not null default '{}',   -- teammates who can open and edit it
  version integer not null default 1,        -- goes up on every save, so nobody overwrites anybody
  updated_at timestamptz not null default now(),
  updated_by_email text,
  created_at timestamptz not null default now()
);

alter table workbooks enable row level security;
drop policy if exists "workbook open" on workbooks;
create policy "workbook open" on workbooks for select to authenticated
  using ((owner_id = auth.uid() or auth.uid() = any (member_ids)) and (select not public.is_broker_carrier()));
drop policy if exists "workbook create" on workbooks;
create policy "workbook create" on workbooks for insert to authenticated
  with check (owner_id = auth.uid() and (select not public.is_broker_carrier()));
drop policy if exists "workbook edit" on workbooks;
create policy "workbook edit" on workbooks for update to authenticated
  using ((owner_id = auth.uid() or auth.uid() = any (member_ids)) and (select not public.is_broker_carrier()))
  with check (owner_id = auth.uid() or auth.uid() = any (member_ids));
drop policy if exists "workbook delete" on workbooks;
create policy "workbook delete" on workbooks for delete to authenticated using (owner_id = auth.uid());

-- Only the owner changes the name or who it is shared with.
create or replace function workbooks_owner_only() returns trigger language plpgsql as $$
begin
  if auth.uid() is distinct from old.owner_id and
     (new.owner_id, new.member_ids, new.name) is distinct from (old.owner_id, old.member_ids, old.name) then
    raise exception 'Only the owner can rename or share this workbook';
  end if;
  return new;
end $$;
drop trigger if exists workbooks_owner_only on workbooks;
create trigger workbooks_owner_only before update on workbooks for each row execute function workbooks_owner_only();

-- Saves happen every few seconds: leave workbooks out of Change History.
create or replace function attach_change_log() returns integer language plpgsql as $$
declare t text; n integer := 0;
  skip text[] := array[
    'change_log', 'audit_log', 'agent_state', 'agent_events', 'agent_replies', 'agent_threads',
    'page_status_log', 'security_events', 'notifications', 'push_tokens', 'devices', 'ui_layouts', 'dashboard_layouts',
    'chat_messages', 'chat_members', 'chat_conversations', 'mail_events', 'mail_sends', 'whatsapp_events',
    'scheduled_emails', 'report_sends', 'carrier_events', 'local_freight_cost_log', 'pas_file_log', 'workbooks'
  ];
begin
  for t in
    select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and c.relkind = 'r' and c.relname <> all (skip) and c.relname not like '%\_backup\_%'
  loop
    execute format('drop trigger if exists zz_change_log on public.%I', t);
    execute format('create trigger zz_change_log after insert or update or delete on public.%I for each row execute function log_row_change()', t);
    n := n + 1;
  end loop;
  return n;
end $$;

select attach_change_log();
