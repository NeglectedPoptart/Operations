-- Migration 244: an order line can take its lot from a purchase order that hasn't arrived yet.
-- When the PO is received, the pick moves onto the real lot.

alter table sr_so_line_lots alter column lot_id drop not null;
alter table sr_so_line_lots add column if not exists po_line_id uuid references sr_po_lines (id) on delete cascade;
create index if not exists sr_so_line_lots_po_line_idx on sr_so_line_lots (po_line_id);
alter table sr_so_line_lots drop constraint if exists sr_so_line_lots_source_check;
alter table sr_so_line_lots add constraint sr_so_line_lots_source_check check (lot_id is not null or po_line_id is not null);
