-- Migration 221: HBW lines added from the iSolve "Orders summary" PDF carry only a total and the cases, so the price per
-- case is worked out as total / cases. Four decimals can leave a line a cent or two off the iSolve total (e.g. $21.4914 x 290),
-- so the per-case price now keeps eight. Everything already on the sheet keeps its value.
alter table hbw_lines alter column price type numeric(14, 8);
