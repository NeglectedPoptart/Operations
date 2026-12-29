-- Migration 243: charges counted by the hour. Envision overtime is $75 an hour.

alter table charge_types drop constraint if exists charge_types_basis_check;
alter table charge_types add constraint charge_types_basis_check check (basis in ('each', 'case', 'pallet', 'hour'));

update charge_types set basis = 'hour', price = 75 where code = 'overtime';

insert into warehouse_charge_prices (warehouse_id, charge_type_id, cost)
select w.id, c.id, 75 from warehouses w, charge_types c where w.name = 'Envision' and c.code = 'overtime'
on conflict (warehouse_id, charge_type_id) do update set cost = excluded.cost;
