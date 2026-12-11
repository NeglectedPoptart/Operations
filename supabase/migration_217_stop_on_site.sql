-- Migration 217: "On site" - the truck is at a drop (checked in / on the door). Set by the carrier on their Broker Pending
-- List, by a carrier email ("on site", "checked in", "on door"), or by staff. While a drop is on site and not yet delivered,
-- the Load ETA agent stops asking that carrier for updates. It clears itself once the drop is delivered.
alter table load_stops add column if not exists on_site_at timestamptz;
alter table load_stops add column if not exists on_site_by text;
