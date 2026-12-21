-- Migration 234: company-wide change history.
--
-- Every create, edit and delete on every business table is recorded by the database itself (a trigger), so it works
-- for every page and every server action without each one having to remember to log. Each entry has who, when, the
-- table, the row, and the old -> new value of every column that changed.
--
-- * Append-only: nobody can edit or delete entries through the app; only the Supreme account can read them.
-- * Automation (agents, cron, imports run with the service key) is recorded as "system".
-- * It never blocks a save: if logging itself ever fails, the original change still goes through.
-- * New tables: run  select attach_change_log();  at the end of any future migration that creates a table.
-- * Long text is cut to 300 characters and file/base64 blobs are not stored.

create table if not exists change_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  table_name text not null,
  row_id text,
  label text,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  user_id uuid,
  user_email text not null default 'system',
  -- UPDATE: { column: [old, new] }   INSERT: { column: value }   DELETE: { column: value }
  changes jsonb not null default '{}'::jsonb,
  search_text text
);
create index if not exists change_log_at_idx on change_log (at desc);
create index if not exists change_log_table_idx on change_log (table_name, at desc);
create index if not exists change_log_row_idx on change_log (table_name, row_id);
create index if not exists change_log_user_idx on change_log (user_email, at desc);

alter table change_log enable row level security;
drop policy if exists "supreme reads change log" on change_log;
create policy "supreme reads change log" on change_log
  for select to authenticated using ((auth.jwt() ->> 'email') = 'tcamph@harvestbestinc.com');
-- No insert / update / delete policies: only the trigger (security definer) writes, and nobody edits history.

create or replace function change_log_trim(v jsonb) returns jsonb language plpgsql immutable as $$
declare t text;
begin
  if v is null then return null; end if;
  if jsonb_typeof(v) = 'string' then
    t := v #>> '{}';
    if length(t) > 300 then return to_jsonb(left(t, 300) || '... (' || length(t) || ' chars)'); end if;
    return v;
  end if;
  if jsonb_typeof(v) in ('object', 'array') and length(v::text) > 600 then
    return to_jsonb('[large value, ' || length(v::text) || ' chars]');
  end if;
  return v;
end $$;

create or replace function change_log_row(r jsonb) returns jsonb language plpgsql immutable as $$
declare k text; res jsonb := '{}'::jsonb;
begin
  for k in select key from jsonb_each(r) loop
    if k in ('created_at', 'updated_at', 'last_seen_at') then continue; end if;
    if r -> k is null or r -> k = 'null'::jsonb then continue; end if;
    res := res || jsonb_build_object(k, change_log_trim(r -> k));
  end loop;
  return res;
end $$;

create or replace function log_row_change() returns trigger language plpgsql security definer set search_path = public, auth as $$
declare
  o jsonb; n jsonb; k text; diff jsonb := '{}'::jsonb; rid text; uid uuid; uemail text; lbl text;
begin
  begin
    uid := auth.uid();
    uemail := coalesce(nullif(auth.jwt() ->> 'email', ''), 'system');
    if TG_OP = 'INSERT' then
      n := to_jsonb(NEW);
      rid := n ->> 'id';
      diff := change_log_row(n);
    elsif TG_OP = 'DELETE' then
      o := to_jsonb(OLD);
      rid := o ->> 'id';
      diff := change_log_row(o);
    else
      o := to_jsonb(OLD);
      n := to_jsonb(NEW);
      rid := n ->> 'id';
      for k in select key from jsonb_each(n) loop
        if k in ('updated_at', 'last_seen_at') then continue; end if;
        if (o -> k) is distinct from (n -> k) then
          diff := diff || jsonb_build_object(k, jsonb_build_array(change_log_trim(o -> k), change_log_trim(n -> k)));
        end if;
      end loop;
      if diff = '{}'::jsonb then return NEW; end if;
    end if;
    -- A human-readable name for the row, when it has one.
    n := coalesce(n, o);
    lbl := left(coalesce(
      nullif(n ->> 'name', ''), nullif(n ->> 'po_number', ''), nullif(n ->> 'order_number', ''), nullif(n ->> 'order_no', ''),
      nullif(n ->> 'invoice_number', ''), nullif(n ->> 'invoice_no', ''), nullif(n ->> 'load_number', ''), nullif(n ->> 'title', ''),
      nullif(n ->> 'subject', ''), nullif(n ->> 'document', ''), nullif(n ->> 'commodity', ''), nullif(n ->> 'email', '')), 120);
    insert into change_log (table_name, row_id, label, action, user_id, user_email, changes, search_text)
    values (TG_TABLE_NAME, rid, lbl, TG_OP, uid, lower(uemail), diff,
            left(TG_TABLE_NAME || ' ' || coalesce(lbl, '') || ' ' || coalesce(rid, '') || ' ' || diff::text, 4000));
  exception when others then
    null; -- never block the real change because the log failed
  end;
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end $$;

-- Puts the trigger on every business table (safe to run again; skips tables it shouldn't watch).
create or replace function attach_change_log() returns integer language plpgsql as $$
declare t text; n integer := 0;
  skip text[] := array[
    'change_log', 'audit_log', 'agent_state', 'agent_events', 'agent_replies', 'agent_threads',
    'page_status_log', 'security_events', 'notifications', 'push_tokens', 'devices', 'ui_layouts', 'dashboard_layouts',
    'chat_messages', 'chat_members', 'chat_conversations', 'mail_events', 'mail_sends', 'whatsapp_events',
    'scheduled_emails', 'report_sends', 'carrier_events', 'local_freight_cost_log', 'pas_file_log'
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
