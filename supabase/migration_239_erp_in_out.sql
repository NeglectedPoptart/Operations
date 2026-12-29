-- Migration 239: ERP > Inbounds/Outbounds - the same Orders and Inbounds lists as Warehouse > In/Out List, filled from what is entered
-- on ERP > Inventory instead of pasted screenshots. Marks and notes are kept here; "source_key" says which order / PO a line is.
create table if not exists erp_inbound_rows (like daily_inbound_rows including all);
create table if not exists erp_order_rows (like daily_order_rows including all);

alter table erp_inbound_rows add column if not exists source_key text;
alter table erp_inbound_rows add column if not exists hidden boolean not null default false;
alter table erp_order_rows add column if not exists source_key text;
alter table erp_order_rows add column if not exists hidden boolean not null default false;
create unique index if not exists erp_inbound_rows_source_idx on erp_inbound_rows (list_date, source_key);
create unique index if not exists erp_order_rows_source_idx on erp_order_rows (list_date, source_key);

do $$
declare t text;
begin
  foreach t in array array['erp_inbound_rows', 'erp_order_rows'] loop
    execute format('drop trigger if exists %I on %I', t || '_set_updated_at', t);
    execute format('create trigger %I before update on %I for each row execute function set_updated_at()', t || '_set_updated_at', t);
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "staff full access" on %I', t);
    execute format('create policy "staff full access" on %I for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()))', t);
    execute format('drop policy if exists "no carrier access" on %I', t);
    execute format('create policy "no carrier access" on %I as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()))', t);
  end loop;
end $$;

select attach_change_log();
