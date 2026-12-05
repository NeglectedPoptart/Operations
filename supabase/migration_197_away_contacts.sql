-- Migration 197: out-of-office tracking for the price sheet emails.
--
-- When someone answers a Delivered or FOB price sheet with an out-of-office reply, HOPS notes their address and the day
-- they're back (read from the reply). The Delivered Price Sheets agent and the Email Campaigns (including the FOB Price
-- Sheet Email agent) leave that address out until the day they're back. Safe to re-run.

create table if not exists away_contacts (
  email text primary key,
  back_on date not null,
  noted_at timestamptz not null default now(),
  note text,
  source text
);

alter table away_contacts enable row level security;

drop policy if exists "authenticated full access" on away_contacts;
create policy "authenticated full access" on away_contacts
  for all to authenticated using (true) with check (true);
