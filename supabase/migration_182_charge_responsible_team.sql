-- Migration 182: which team is responsible for a charge Harvest Best absorbs (Load Charges).
--
-- Extra charges are never "expected", so the old Expected cost / Our error choice is replaced by the team the charge
-- belongs to: Sales, QC, Operations, Warehouse or Mexico (or "unknown" when it isn't clear yet - e.g. product bought
-- in AZ instead of TX). The old values stay valid so existing charges keep showing as they were.
--
-- Run migration 164 first. Safe to re-run.

alter table load_charges drop constraint if exists load_charges_cause_check;
alter table load_charges add constraint load_charges_cause_check
  check (cause is null or cause in ('expected', 'our_error', 'sales', 'qc', 'operations', 'warehouse', 'mexico', 'unknown'));
