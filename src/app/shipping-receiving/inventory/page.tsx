import { createClient } from "@/lib/supabase/server";
import type { ChargeType, OrderCharge, PoCharge, Warehouse, WarehousePrice } from "@/lib/orderCharges";
import type {
  Customer,
  MxCommodity,
  SrInbound,
  SrInboundLine,
  SrInventoryLot,
  SrCustomer,
  SrItem,
  SrSoLineLot,
  SrPoLine,
  SrPurchaseOrder,
  SrSalesOrder,
  SrSoLine,
  SrVendor,
} from "@/lib/types";
import type { LoadPlan } from "@/lib/loadPlan";
import InventoryClient from "./InventoryClient";

export const dynamic = "force-dynamic";

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ so?: string; po?: string }> }) {
  // Set when an order or PO number is clicked on Inbounds/Outbounds.
  const { so, po } = await searchParams;
  const supabase = await createClient();

  const [
    { data: items, error: itemsError },
    { data: vendors, error: vendorsError },
    { data: lots, error: lotsError },
    { data: purchaseOrders, error: posError },
    { data: poLines, error: poLinesError },
    { data: salesOrders, error: sosError },
    { data: soLines, error: soLinesError },
  ] = await Promise.all([
    supabase.from("sr_items").select("*").order("name", { ascending: true }),
    supabase.from("sr_vendors").select("*").order("name", { ascending: true }),
    supabase.from("sr_inventory_lots").select("*").order("received_date", { ascending: false }),
    supabase.from("sr_purchase_orders").select("*"),
    supabase.from("sr_po_lines").select("*"),
    supabase.from("sr_sales_orders").select("*"),
    supabase.from("sr_so_lines").select("*"),
  ]);
  // ERP > Inbounds (migration 183) - the grid still loads without it.
  const [{ data: inbounds }, { data: inboundLines }, { data: catalog }, { data: customers }, { data: lineLots }, { data: labelRows }] = await Promise.all([
    supabase.from("sr_inbounds").select("*"),
    supabase.from("sr_inbound_lines").select("*"),
    // The Produce list (Supreme > Produce): inventory items take their Commodity and Variety from it.
    supabase.from("mx_commodities").select("*").order("name", { ascending: true }),
    supabase.from("sr_customers").select("*").order("name", { ascending: true }),
    // Lots promised to orders (migration 211) - the grid still loads without it.
    supabase.from("sr_so_line_lots").select("*"),
    // Database > Produce > Labels.
    supabase.from("qc_field_options").select("value").eq("field_key", "product_label").order("value", { ascending: true }),
  ]);

  // Orders: customers, charges and warehouses (migration 240). The grid still loads without them.
  const [custRes, typesRes, houseRes, priceRes, brokerRes, chargeRes] = await Promise.all([
    supabase.from("customers").select("*").eq("active", true).order("name", { ascending: true }),
    supabase.from("charge_types").select("*").order("name", { ascending: true }),
    supabase.from("warehouses").select("*").order("name", { ascending: true }),
    supabase.from("warehouse_charge_prices").select("*"),
    supabase.from("brokers").select("name").order("name", { ascending: true }),
    supabase.from("sr_so_charges").select("*").order("position", { ascending: true }),
  ]);
  const truckRes = await supabase.from("sr_trucks").select("id, total_freight, load_plan");
  const poChargeRes = await supabase.from("sr_po_charges").select("*").order("position", { ascending: true });

  const error = itemsError ?? vendorsError ?? lotsError ?? posError ?? poLinesError ?? sosError ?? soLinesError;
  if (error) {
    return <p className="text-red-600">Failed to load Inventory: {error.message}</p>;
  }

  return (
    <InventoryClient
      initialItems={(items ?? []) as SrItem[]}
      initialVendors={(vendors ?? []) as SrVendor[]}
      initialLots={(lots ?? []) as SrInventoryLot[]}
      purchaseOrders={(purchaseOrders ?? []) as SrPurchaseOrder[]}
      poLines={(poLines ?? []) as SrPoLine[]}
      salesOrders={(salesOrders ?? []) as SrSalesOrder[]}
      soLines={(soLines ?? []) as SrSoLine[]}
      inbounds={(inbounds ?? []) as SrInbound[]}
      inboundLines={(inboundLines ?? []) as SrInboundLine[]}
      produce={(catalog ?? []) as MxCommodity[]}
      orderData={{
        customers: (custRes.data ?? []) as Customer[],
        chargeTypes: (typesRes.data ?? []) as ChargeType[],
        warehouses: (houseRes.data ?? []) as Warehouse[],
        warehousePrices: (priceRes.data ?? []) as WarehousePrice[],
        truckOrders: [],
        trucks: ((truckRes.data ?? []) as { id: string; total_freight: number; load_plan: LoadPlan | null }[]).map((t) => ({ id: t.id, total: Number(t.total_freight), plan: t.load_plan })),
        vendorNames: [...new Set([...(brokerRes.data ?? []), ...(vendors ?? [])].map((v) => v.name as string))].sort((a, b) => a.localeCompare(b)),
      }}
      poData={{
        chargeTypes: (typesRes.data ?? []) as ChargeType[],
        warehouses: (houseRes.data ?? []) as Warehouse[],
        warehousePrices: (priceRes.data ?? []) as WarehousePrice[],
        vendorNames: [...new Set([...(brokerRes.data ?? []), ...(vendors ?? [])].map((v) => v.name as string))].sort((a, b) => a.localeCompare(b)),
        poNumbers: (purchaseOrders ?? []).map((p) => p.po_number as string),
        poCharges: (poChargeRes.data ?? []) as (PoCharge & { po_id: string })[],
        produce: (catalog ?? []) as MxCommodity[],
        labels: (labelRows ?? []).map((l) => l.value as string),
      }}
      openSo={so ?? null}
      openPo={po ?? null}
      soCharges={(chargeRes.data ?? []) as (OrderCharge & { so_id: string })[]}
      customers={(customers ?? []) as SrCustomer[]}
      lineLots={(lineLots ?? []) as SrSoLineLot[]}
      labels={(labelRows ?? []).map((l) => l.value as string)}
    />
  );
}
