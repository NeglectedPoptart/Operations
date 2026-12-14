-- Migration 219: carrier scorecards. A permanent log of the carrier events that the load rows overwrite
-- (rate con sent / signed / rate confirmed, a truck falling out). Update-email response times, cancels and PODs
-- are already on agent_threads / agent_replies / loads / load_documents, so the scorecard reads those directly.
create table if not exists carrier_events (
  id uuid primary key default gen_random_uuid(),
  broker_id uuid not null references brokers (id) on delete cascade,
  load_id uuid references loads (id) on delete set null,
  kind text not null check (kind in ('ratecon_sent', 'ratecon_signed', 'rate_confirmed', 'carrier_replaced')),
  occurred_at timestamptz not null default now(),
  meta jsonb not null default '{}'::jsonb
);
create index if not exists carrier_events_broker_idx on carrier_events (broker_id, occurred_at desc);
create index if not exists carrier_events_load_idx on carrier_events (load_id, kind, occurred_at);

alter table carrier_events enable row level security;
drop policy if exists "authenticated full access" on carrier_events;
create policy "authenticated full access" on carrier_events for all to authenticated using (true) with check (true);

-- History we already have, so the scorecards aren't empty on day one.
insert into carrier_events (broker_id, load_id, kind, occurred_at)
select l.broker_id, d.load_id, 'ratecon_sent', d.created_at
from load_documents d join loads l on l.id = d.load_id
where d.kind = 'ratecon' and l.broker_id is not null
  and not exists (select 1 from carrier_events e where e.load_id = d.load_id and e.kind = 'ratecon_sent' and e.occurred_at = d.created_at);

insert into carrier_events (broker_id, load_id, kind, occurred_at)
select l.broker_id, l.id, 'ratecon_signed', l.ratecon_signed_at
from loads l
where l.broker_id is not null and l.ratecon_signed_at is not null
  and not exists (select 1 from carrier_events e where e.load_id = l.id and e.kind = 'ratecon_signed' and e.occurred_at = l.ratecon_signed_at);

insert into carrier_events (broker_id, load_id, kind, occurred_at)
select l.broker_id, l.id, 'rate_confirmed', l.rate_confirmed_at
from loads l
where l.broker_id is not null and l.rate_confirmed_at is not null
  and not exists (select 1 from carrier_events e where e.load_id = l.id and e.kind = 'rate_confirmed' and e.occurred_at = l.rate_confirmed_at);
