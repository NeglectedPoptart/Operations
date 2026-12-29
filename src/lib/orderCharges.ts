// Sales-order money and automatic notes. No database here: the order window, the documents and the saving all use these.

export interface ChargeType {
  id: string;
  name: string;
  method: "flat" | "net";
  basis: "each" | "case" | "pallet";
  price: number;
  cost: number;
  needs_vendor: boolean;
  code: string | null;
  active: boolean;
}

export interface Warehouse {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  fax: string | null;
  directions: string | null;
  hours: string | null;
  is_default: boolean;
}

export interface WarehousePrice {
  warehouse_id: string;
  charge_type_id: string;
  cost: number;
}

export interface OrderCharge {
  charge_type_id: string | null;
  name: string;
  method: "flat" | "net";
  qty: number;
  price: number; // what we charge (flat) or take out of the delivered price (net), per unit of qty
  vendor: string | null;
  cost: number; // what we expect to pay, per unit of qty
  auto_key: string | null; // 'temp' | 'bags' | 'freight'
  applies_to: number[] | null; // line positions (from 1) a net charge comes out of; null = all
}

export interface OrderNote {
  text: string;
  cs: boolean; // confirmation of sale
  lc: boolean; // loading chart (the shed)
  bol: boolean; // bill of lading (the driver)
  fs: boolean; // freight sheet / rate con (the carrier)
  auto?: boolean;
}

export interface BagPlan {
  lines: number[]; // line positions being bagged
  pallets: number | null; // typed over, when the items don't say cases per pallet
  vendor: string | null;
}

export interface MoneyLine {
  position: number;
  product: string;
  cases: number;
  price: number | null; // delivered price on a delivered order, FOB price otherwise
  perPallet: number | null;
}

export const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function palletsFor(lines: MoneyLine[]): number {
  return lines.reduce((s, l) => s + (l.perPallet && l.perPallet > 0 ? Math.ceil(l.cases / l.perPallet) : 0), 0);
}

const casesFor = (lines: MoneyLine[], appliesTo: number[] | null) => lines.filter((l) => !appliesTo || appliesTo.includes(l.position)).reduce((s, l) => s + l.cases, 0);

// A net charge as a price per case, to the 4th decimal.
export function netPerCase(c: OrderCharge, lines: MoneyLine[]): number {
  if (c.method !== "net") return 0;
  const cases = casesFor(lines, c.applies_to);
  return cases > 0 ? round4((c.qty * c.price) / cases) : 0;
}

// The FOB price of a line on a delivered order: delivered price less the net charges on it.
export function fobPrice(line: MoneyLine, charges: OrderCharge[], lines: MoneyLine[]): number | null {
  if (line.price === null) return null;
  const net = charges.filter((c) => c.method === "net" && (!c.applies_to || c.applies_to.includes(line.position))).reduce((s, c) => s + netPerCase(c, lines), 0);
  return round4(line.price - net);
}

export const flatTotal = (charges: OrderCharge[]) => round2(charges.filter((c) => c.method === "flat").reduce((s, c) => s + c.qty * c.price, 0));
export const productTotal = (lines: MoneyLine[]) => round2(lines.reduce((s, l) => s + l.cases * (l.price ?? 0), 0));

// The charges HOPS adds from the order window's check boxes and freight fields.
export function autoCharges(input: {
  delivered: boolean;
  temp: "gps" | "nongps" | null;
  bags: BagPlan | null;
  freightVendor: string;
  freightCost: number | null;
  lines: MoneyLine[];
  types: ChargeType[];
}): OrderCharge[] {
  const { delivered, temp, bags, lines, types } = input;
  const method = delivered ? ("net" as const) : ("flat" as const);
  const out: OrderCharge[] = [];
  const type = (code: string) => types.find((t) => t.code === code);

  if (delivered && input.freightCost && input.freightCost > 0) {
    const t = type("freight");
    out.push({ charge_type_id: t?.id ?? null, name: "Freight", method: "net", qty: 1, price: input.freightCost, vendor: input.freightVendor.trim() || null, cost: input.freightCost, auto_key: "freight", applies_to: null });
  }
  if (temp) {
    const t = type(temp === "gps" ? "temp_gps" : "temp_nongps");
    // Recorders are bought by the box, so there is no one to pay per order.
    out.push({ charge_type_id: t?.id ?? null, name: t?.name ?? "Temp Recorder", method, qty: 1, price: Number(t?.price ?? (temp === "gps" ? 50 : 25)), vendor: null, cost: 0, auto_key: "temp", applies_to: null });
  }
  if (bags && bags.lines.length > 0) {
    const t = type("bags");
    const pallets = bags.pallets ?? palletsFor(lines.filter((l) => bags.lines.includes(l.position)));
    const cost = Number(t?.cost ?? 10);
    // FOB: we charge our flat rate. Delivered: what it costs us comes out of the price.
    out.push({ charge_type_id: t?.id ?? null, name: "Bags", method, qty: pallets, price: delivered ? cost : Number(t?.price ?? 15), vendor: bags.vendor, cost, auto_key: "bags", applies_to: bags.lines });
  }
  return out;
}

export function autoNotes(temp: "gps" | "nongps" | null, bags: BagPlan | null, lines: MoneyLine[]): OrderNote[] {
  const out: OrderNote[] = [];
  const note = (text: string): OrderNote => ({ text, cs: true, lc: true, bol: true, fs: false, auto: true });
  if (temp) out.push(note(`ADD Temperature recorder (${temp === "gps" ? "GPS" : "Non GPS"})`));
  if (bags && bags.lines.length > 0) out.push(note(`ADD BAGS to ${lines.filter((l) => bags.lines.includes(l.position)).map((l) => `${l.cases} cs ${l.product}`).join(", ")}`));
  return out;
}
