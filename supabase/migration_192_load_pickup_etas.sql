-- Logistics: ETAs before the truck is on the road.
--   ready_eta   - when the load will be ready (staff enter it when the load isn't ready yet)
--   pickup_eta  - when the carrier's truck will get to the pickup (the carrier enters it on their Broker Pending List)
-- Once the load is On the Road the existing eta_note is the Delivery ETA.
alter table loads add column if not exists ready_eta text;
alter table loads add column if not exists pickup_eta text;
alter table loads add column if not exists pickup_eta_updated_at timestamptz;
alter table loads add column if not exists pickup_eta_updated_by text;
