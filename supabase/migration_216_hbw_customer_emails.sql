-- Migration 216: email contacts for HBW's customers.
-- On Database > Customers > the HBW customer, each of "HBW's customers" (Kroger, Weis Markets...) can now
-- carry its own To / CC addresses, stored as {"Kroger": {"to": "...", "cc": "..."}}. A drop for HBW whose
-- "Delivering to" is one of them sends the customer ETA / delivered emails to those addresses (e.g. the
-- Kroger buyer, with HBW's sales address on CC) instead of HBW's own. With no addresses saved it still
-- goes to HBW's.
--
-- Safe to re-run.

alter table customers add column if not exists hbw_customer_emails jsonb not null default '{}'::jsonb;
