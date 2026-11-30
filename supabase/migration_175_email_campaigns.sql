-- Migration 175: email campaigns (replaces Mailchimp).
--
-- mail_contacts: the audience. One row per email address. `status` is what decides whether they get mail -
-- only 'subscribed' people are ever sent a campaign. Unsubscribes, bounces and spam complaints flip it
-- automatically and are never undone by an import. `unsub_token` is the secret in each email's unsubscribe link.
--
-- mail_campaigns: one row per email you build and send. `blocks` is the drag-and-drop layout (or `html` when
-- written by hand). `audience_tags` limits who gets it (empty = every subscribed contact).
--
-- mail_sends: one row per recipient per campaign - what happened to that person's copy (sent, opened, clicked,
-- bounced...). Acts as the send queue while a campaign is going out.
--
-- mail_events: opens, clicks and unsubscribes with timestamps, for the per-campaign report.
--
-- Images in campaigns reuse the existing public `marketing-assets` storage bucket (migration 046).
--
-- Safe to re-run.

create table if not exists mail_contacts (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  first_name text not null default '',
  last_name text not null default '',
  company text not null default '',
  tags text[] not null default '{}',
  status text not null default 'subscribed' check (status in ('subscribed', 'unsubscribed', 'bounced', 'complained')),
  status_at timestamptz,
  unsubscribed_campaign_id uuid,
  source text not null default 'manual',
  unsub_token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists mail_contacts_email_key on mail_contacts (lower(email));
create unique index if not exists mail_contacts_token_key on mail_contacts (unsub_token);
create index if not exists mail_contacts_status_idx on mail_contacts (status);

create table if not exists mail_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Untitled campaign',
  subject text not null default '',
  preview_text text not null default '',
  from_name text not null default 'Harvest Best',
  reply_to text not null default 'sales@harvestbestinc.com',
  mode text not null default 'blocks' check (mode in ('blocks', 'html')),
  blocks jsonb not null default '[]'::jsonb,
  html text not null default '',
  audience_tags text[] not null default '{}',
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'sending', 'sent', 'failed')),
  scheduled_at timestamptz,
  started_at timestamptz,
  sent_at timestamptz,
  total_count integer not null default 0,
  rendered_html text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mail_campaigns_status_idx on mail_campaigns (status);

create table if not exists mail_sends (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references mail_campaigns (id) on delete cascade,
  contact_id uuid references mail_contacts (id) on delete set null,
  email text not null,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'delivered', 'failed', 'bounced', 'complained')),
  claimed_at timestamptz,
  provider_id text,
  error text,
  sent_at timestamptz,
  first_opened_at timestamptz,
  open_count integer not null default 0,
  first_clicked_at timestamptz,
  click_count integer not null default 0,
  created_at timestamptz not null default now(),
  unique (campaign_id, contact_id)
);

create index if not exists mail_sends_campaign_idx on mail_sends (campaign_id, status);
create index if not exists mail_sends_provider_idx on mail_sends (provider_id);

create table if not exists mail_events (
  id bigint generated always as identity primary key,
  send_id uuid references mail_sends (id) on delete cascade,
  campaign_id uuid references mail_campaigns (id) on delete cascade,
  kind text not null,
  url text,
  created_at timestamptz not null default now()
);

create index if not exists mail_events_campaign_idx on mail_events (campaign_id, kind);

alter table mail_contacts enable row level security;
alter table mail_campaigns enable row level security;
alter table mail_sends enable row level security;
alter table mail_events enable row level security;

drop policy if exists "authenticated full access" on mail_contacts;
create policy "authenticated full access" on mail_contacts
  for all to authenticated using (true) with check (true);

drop policy if exists "authenticated full access" on mail_campaigns;
create policy "authenticated full access" on mail_campaigns
  for all to authenticated using (true) with check (true);

drop policy if exists "authenticated full access" on mail_sends;
create policy "authenticated full access" on mail_sends
  for all to authenticated using (true) with check (true);

drop policy if exists "authenticated full access" on mail_events;
create policy "authenticated full access" on mail_events
  for all to authenticated using (true) with check (true);

-- Per-campaign totals for the Campaigns list (runs as the signed-in user, so the table policies still apply).
create or replace view mail_campaign_stats with (security_invoker = true) as
select
  s.campaign_id,
  count(*) filter (where s.status in ('sent', 'delivered', 'bounced', 'complained')) as sent,
  count(*) filter (where s.status = 'failed') as failed,
  count(*) filter (where s.status in ('bounced', 'complained')) as bounced,
  count(*) filter (where s.first_opened_at is not null) as opened,
  count(*) filter (where s.first_clicked_at is not null) as clicked,
  (select count(*) from mail_contacts c where c.unsubscribed_campaign_id = s.campaign_id) as unsubscribed
from mail_sends s
group by s.campaign_id;

-- Outside (Broker/Carrier) logins get nothing from these tables (same rule as migration 180).
do $$
declare
  t text;
begin
  foreach t in array array['mail_contacts', 'mail_campaigns', 'mail_sends', 'mail_events']
  loop
    execute format('drop policy if exists "no carrier access" on public.%I', t);
    execute format('create policy "no carrier access" on public.%I as restrictive for all to authenticated using ((select not public.is_broker_carrier())) with check ((select not public.is_broker_carrier()))', t);
  end loop;
end $$;
