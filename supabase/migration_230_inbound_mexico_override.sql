-- Migration 230: Inbound List - move a line between the Purchases and Mexico tables by hand.
-- null = automatic (a document starting G + 3 digits, like G103.CNAV-01, is Mexico), true = Mexico, false = Purchases.
alter table daily_inbound_rows add column if not exists mexico_override boolean;
