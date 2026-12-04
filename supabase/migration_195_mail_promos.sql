-- Email Campaigns: the promo banner library (the pictures you can drop above or below the price sheet).
-- The built-in banners ship with the app; the ones uploaded in the editor are listed here.
create table if not exists mail_promos (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  image_url text not null,
  created_by text,
  created_at timestamptz not null default now()
);

alter table mail_promos enable row level security;

drop policy if exists "authenticated full access" on mail_promos;
create policy "authenticated full access" on mail_promos
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Outside (Broker/Carrier) logins get nothing from this table (same rule as migration 180).
drop policy if exists "no carrier access" on public.mail_promos;
create policy "no carrier access" on public.mail_promos as restrictive for all to authenticated
  using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()));
