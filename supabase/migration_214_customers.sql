-- Migration 214: Customers in the Database (Database > Customers).
--
-- One master list of customers. Seeded from everything we already have, de-duplicated by name_key
-- (the name lower-cased with only letters and numbers, so "WinCo Foods, LLC" and "Winco Foods LLC"
-- are one customer):
--   1. customer_emails - the list the Customer ETA agent sends updates to (its addresses come across)
--   2. load_stops.client_name - every customer ever on the Logistics list
--   3. sr_customers - the old ERP customer list (contact, phone, email, terms, notes)
-- From here on the agent reads its ETA addresses from this table, and a customer typed on a load
-- is added here automatically.
--
-- HBW (Harvest West Best, our sister company) is flagged is_hbw. On a load stop whose customer is
-- an HBW customer, HOPS asks who HBW is selling to - saved on the stop as deliver_to. Dispatch and
-- our own views show deliver_to; invoicing stays with HBW (client_name is unchanged).
--
-- Safe to re-run.

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text not null unique,
  -- who the Customer ETA emails go to (comma-separated)
  to_emails text,
  cc_emails text,
  contact_name text,
  phone text,
  email text,
  terms text,
  notes text,
  -- a sister-company account: loads for it must say who it is really being delivered to
  is_hbw boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists customers_set_updated_at on customers;
create trigger customers_set_updated_at
  before update on customers
  for each row execute function set_updated_at();

alter table customers enable row level security;
drop policy if exists "authenticated full access" on customers;
create policy "authenticated full access" on customers
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

alter table load_stops add column if not exists deliver_to text;

-- 1. the Customer ETA agent's list
do $$
begin
  if to_regclass('public.customer_emails') is not null then
    insert into customers (name, name_key, to_emails, cc_emails)
    select name, name_key, to_emails, cc_emails from customer_emails
    on conflict (name_key) do nothing;
  end if;
end $$;

-- 2. every customer on the Logistics list (the most-used spelling of each)
insert into customers (name, name_key)
select distinct on (k) nm, k
from (
  select trim(client_name) as nm,
         regexp_replace(lower(client_name), '[^a-z0-9]+', '', 'g') as k,
         count(*) as n
  from load_stops
  where nullif(trim(coalesce(client_name, '')), '') is not null
  group by trim(client_name), regexp_replace(lower(client_name), '[^a-z0-9]+', '', 'g')
) s
where k <> ''
order by k, n desc
on conflict (name_key) do nothing;

-- 3. the old ERP customer list
do $$
begin
  if to_regclass('public.sr_customers') is not null then
    insert into customers (name, name_key, contact_name, phone, email, terms, notes)
    select trim(name), regexp_replace(lower(name), '[^a-z0-9]+', '', 'g'), contact_name, phone, email, terms, notes
    from sr_customers
    where regexp_replace(lower(name), '[^a-z0-9]+', '', 'g') <> ''
    on conflict (name_key) do update set
      contact_name = coalesce(customers.contact_name, excluded.contact_name),
      phone = coalesce(customers.phone, excluded.phone),
      email = coalesce(customers.email, excluded.email),
      terms = coalesce(customers.terms, excluded.terms),
      notes = coalesce(customers.notes, excluded.notes);
  end if;
end $$;

-- HBW, the sister company
update customers set is_hbw = true
where name_key like 'harvestwestbest%' or name_key like 'harvestbestwest%' or name_key = 'hbw';
