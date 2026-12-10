-- Local Inbounds: an inbound can be an in-house transfer (stock moving between customers at the warehouse).
-- Travis approves it from the page, which emails Envision with our PO, their PO and the customer #.
alter table local_inbounds add column if not exists in_house_transfer boolean not null default false;
alter table local_inbounds add column if not exists transfer_their_po text;
alter table local_inbounds add column if not exists transfer_customer_no text;
alter table local_inbounds add column if not exists transfer_approved_at timestamptz;
alter table local_inbounds add column if not exists transfer_approved_by text;
