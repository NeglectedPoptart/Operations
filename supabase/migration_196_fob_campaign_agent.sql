-- Migration 196: FOB price sheet email agent (Submanagement > Agents).
--
-- Once today's FOB Pharr prices have been filled in (by the morning Availability email, or Apply now on FOB Pharr) -
-- the same moment the Delivered Price Sheets agent goes out - builds today's FOB price sheet picture and sends it as an
-- Email Campaign (Marketing > Email Campaigns): subject "HarvestBest Inc. - TEXAS FOB - Daily Price Sheet", the date as
-- the headline and as the grey preview text, the sheet between the date and the "Prices are FOB..." line. Once a day.
--
-- Starts switched OFF. Put your own address in "Test address" on the Agents page to try it first - it then goes only to you.
-- Run migrations 159 (FOB email imports) and 175 (Email Campaigns) first. Safe to re-run.

insert into agents (key, name, description, enabled, mode, interval_hours, active_start_hour, active_end_hour, config) values
  ('fob_campaign', 'FOB Price Sheet Email',
   'After the morning FOB prices are filled in, emails today''s FOB price sheet to the email campaign audience.',
   false, 'auto', 24, 0, 24,
   '{"read_replies": false, "audience_tags": []}'::jsonb)
on conflict (key) do nothing;
