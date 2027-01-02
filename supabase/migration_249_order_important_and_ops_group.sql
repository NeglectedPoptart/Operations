-- Migration 249: mark an order Important on the In/Out List, and the "Ops" email group. Safe to re-run.
alter table daily_order_rows add column if not exists important boolean not null default false;
alter table erp_order_rows add column if not exists important boolean not null default false;

insert into email_groups (name, emails)
values ('Ops', array['ops@harvestbestinc.com', 'jromero@harvestbestinc.com', 'nhalim@harvestbestinc.com'])
on conflict (name) do update set emails = (select array(select distinct unnest(email_groups.emails || excluded.emails)));
