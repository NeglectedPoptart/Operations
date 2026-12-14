-- Migration 220: time-release email. Any "send" button that offers Schedule saves the finished email here and the
-- 15-minute agent tick (pg_cron -> /api/agents/tick) sends it once its time arrives. Attachments wait in the
-- load-documents bucket under scheduled-email/ and are removed after the send.
create table if not exists scheduled_emails (
  id uuid primary key default gen_random_uuid(),
  send_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'sending', 'sent', 'failed', 'canceled')),
  -- What the email is for (repack_request, iht_approval, price_sheet, weekly_reports, qc_report) and what to update once it is out.
  kind text not null,
  ref jsonb not null default '{}'::jsonb,
  to_emails text[] not null default '{}',
  cc_emails text[] not null default '{}',
  bcc_emails text[] not null default '{}',
  reply_to text[] not null default '{}',
  subject text not null,
  body text not null default '',
  html text,
  -- [{name, contentType, path, contentId}]
  attachments jsonb not null default '[]'::jsonb,
  created_by text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  error text,
  message_id text,
  conversation_id text
);
create index if not exists scheduled_emails_due_idx on scheduled_emails (status, send_at);

alter table scheduled_emails enable row level security;
drop policy if exists "authenticated full access" on scheduled_emails;
create policy "authenticated full access" on scheduled_emails for all to authenticated using (true) with check (true);
