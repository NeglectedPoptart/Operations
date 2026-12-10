-- Migration 215: HBW's customer options.
-- An HBW customer (is_hbw) now carries the list of customers HBW sells to. On a load drop for HBW,
-- "Delivering to" is a drop-down of this list. Starts with Kroger and Weis Markets; edit the list on
-- Database > Customers > the HBW customer.
--
-- Safe to re-run.

alter table customers add column if not exists hbw_customers text[] not null default '{}';

update customers set hbw_customers = array['Kroger', 'Weis Markets']
where is_hbw and coalesce(array_length(hbw_customers, 1), 0) = 0;
