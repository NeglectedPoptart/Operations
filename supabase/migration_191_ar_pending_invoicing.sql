alter table ar_invoices add column if not exists pending_invoicing boolean not null default false;
