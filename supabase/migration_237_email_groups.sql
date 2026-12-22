-- Migration 237: Email Groups (Database > Email Groups) - named lists of people an email can be sent to.
-- The first use is emailing Old Age (QC > Old Age > Email). Safe to re-run.

create table if not exists email_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  emails text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists email_groups_set_updated_at on email_groups;
create trigger email_groups_set_updated_at
  before update on email_groups
  for each row execute function set_updated_at();

alter table email_groups enable row level security;
drop policy if exists "authenticated full access" on email_groups;
create policy "authenticated full access" on email_groups
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

insert into email_groups (name, emails)
values ('HBI Sales', array['sales@harvestbestinc.com', 'ops@harvestbestinc.com'])
on conflict (name) do nothing;

select attach_change_log();
