-- Migration 190: ERP > Inventory - clear every on-hand quantity (the Phys and Rec columns come from these lots).
--
-- Nothing is deleted: the lots, items, vendors, inbounds and orders all stay, only the quantities on the lots go to 0.
-- The old numbers are copied to sr_inventory_lots_qty_backup_20261203 first, so this can be undone with the
-- restore statement at the bottom. Safe to re-run: the backup from the first run is kept, not replaced.

create table if not exists sr_inventory_lots_qty_backup_20261203 as
  select id, qty_received, qty_on_hand from sr_inventory_lots;

update sr_inventory_lots set qty_on_hand = 0, qty_received = 0
 where coalesce(qty_on_hand, 0) <> 0 or coalesce(qty_received, 0) <> 0;

-- To put the quantities back:
--   update sr_inventory_lots l set qty_on_hand = b.qty_on_hand, qty_received = b.qty_received
--     from sr_inventory_lots_qty_backup_20261203 b where b.id = l.id;
