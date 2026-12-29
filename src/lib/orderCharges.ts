// Sales-order money and automatic notes. No database here: the order window, the documents and the saving all use these.

export interface ChargeType {
  id: string;
  name: string;
  method: "flat" | "net";
  basis: "each" | "case" | "pallet" | "hour";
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
  split?: "pallets" | "cases"; // how a net charge is shared between the lines (freight goes by pallet)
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
  pallets?: number | null; // typed over
}

// The other orders sharing this one's truck.
export interface TruckShare {
  orders: number; // orders on the truck, this one included
  otherPallets: number;
  last: boolean; // the last drop: it gets the temperature recorder
}

export const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const linePallets = (l: MoneyLine) => l.pallets ?? (l.perPallet && l.perPallet > 0 ? Math.ceil(l.cases / l.perPallet) : 0);
export const palletsFor = (lines: MoneyLine[]) => lines.reduce((s, l) => s + linePallets(l), 0);

// A net charge line by line: what each carries, and that as a price per case (to the 4th decimal).
export function netShares(c: OrderCharge, lines: MoneyLine[]) {
  const on = c.method === "net" ? lines.filter((l) => !c.applies_to || c.applies_to.includes(l.position)) : [];
  const total = c.qty * c.price;
  const cases = on.reduce((s, l) => s + l.cases, 0);
  const pallets = c.split === "pallets" ? palletsFor(on) : 0;
  return on.map((line) => {
    // By pallet: so much a pallet, spread over that line's cases. Otherwise evenly over every case.
    const amount = pallets > 0 ? (total * linePallets(line)) / pallets : cases > 0 ? (total * line.cases) / cases : 0;
    return { line, pallets: linePallets(line), amount: round2(amount), perCase: line.cases > 0 ? round4(amount / line.cases) : 0 };
  });
}

// The FOB price of a line on a delivered order: delivered price less the net charges on it.
export function fobPrice(line: MoneyLine, charges: OrderCharge[], lines: MoneyLine[]): number | null {
  if (line.price === null) return null;
  const net = charges.reduce((s, c) => s + (netShares(c, lines).find((x) => x.line.position === line.position)?.perCase ?? 0), 0);
  return round4(line.price - net);
}

export const flatTotal = (charges: OrderCharge[]) => round2(charges.filter((c) => c.method === "flat").reduce((s, c) => s + c.qty * c.price, 0));
export const productTotal = (lines: MoneyLine[]) => round2(lines.reduce((s, l) => s + l.cases * (l.price ?? 0), 0));

// The charges HOPS adds from the order window's check boxes and freight fields. On a shared truck the freight goes by
// pallet across all its orders (freightCost is then the truck's total), and the recorder and dispatch are split evenly.
export function autoCharges(input: {
  delivered: boolean;
  temp: "gps" | "nongps" | null;
  bags: BagPlan | null;
  freightVendor: string;
  freightCost: number | null;
  lines: MoneyLine[];
  types: ChargeType[];
  truck?: TruckShare | null;
}): OrderCharge[] {
  const { delivered, temp, bags, lines, types, truck } = input;
  const method = delivered ? ("net" as const) : ("flat" as const);
  const orders = truck?.orders ?? 1;
  const out: OrderCharge[] = [];
  const type = (code: string) => types.find((t) => t.code === code);

  if (delivered && input.freightCost && input.freightCost > 0) {
    const t = type("freight");
    const mine = palletsFor(lines);
    const all = mine + (truck?.otherPallets ?? 0);
    const share = truck && all > 0 ? round4((input.freightCost * mine) / all) : input.freightCost;
    out.push({ charge_type_id: t?.id ?? null, name: "Freight", method: "net", qty: 1, price: share, vendor: input.freightVendor.trim() || null, cost: share, auto_key: "freight", applies_to: null, split: "pallets" });
  }
  if (delivered) {
    const t = type("dispatch");
    out.push({ charge_type_id: t?.id ?? null, name: "Dispatch", method: "net", qty: 1, price: round4(Number(t?.price ?? 27.5) / orders), vendor: null, cost: 0, auto_key: "dispatch", applies_to: null, split: "cases" });
  }
  if (temp) {
    const t = type(temp === "gps" ? "temp_gps" : "temp_nongps");
    // Recorders are bought by the box, so there is no one to pay per order.
    out.push({ charge_type_id: t?.id ?? null, name: t?.name ?? "Temp Recorder", method, qty: 1, price: round4(Number(t?.price ?? (temp === "gps" ? 50 : 25)) / orders), vendor: null, cost: 0, auto_key: "temp", applies_to: null, split: "cases" });
  }
  if (bags && bags.lines.length > 0) {
    const t = type("bags");
    const pallets = bags.pallets ?? palletsFor(lines.filter((l) => bags.lines.includes(l.position)));
    const cost = Number(t?.cost ?? 10);
    // FOB: we charge our flat rate. Delivered: what it costs us comes out of the price.
    out.push({ charge_type_id: t?.id ?? null, name: "Bags", method, qty: pallets, price: delivered ? cost : Number(t?.price ?? 15), vendor: bags.vendor, cost, auto_key: "bags", applies_to: bags.lines, split: "cases" });
  }
  return out;
}

export function autoNotes(temp: "gps" | "nongps" | null, bags: BagPlan | null, lines: MoneyLine[], truck?: TruckShare | null): OrderNote[] {
  const out: OrderNote[] = [];
  const note = (text: string): OrderNote => ({ text, cs: true, lc: true, bol: true, fs: false, auto: true });
  if (temp && (!truck || truck.last)) out.push(note(`ADD Temperature recorder (${temp === "gps" ? "GPS" : "Non GPS"})`));
  if (bags && bags.lines.length > 0) out.push(note(`ADD BAGS to ${lines.filter((l) => bags.lines.includes(l.position)).map((l) => `${l.cases} cs ${l.product}`).join(", ")}`));
  return out;
}

const nth = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

// What the shed and the carrier see on each order of a shared truck. The last drop is loaded first, in the nose.
export function truckNote(members: { orderNumber: string; drop: number }[], mine: string): OrderNote | null {
  if (members.length < 2) return null;
  const sorted = [...members].sort((a, b) => a.drop - b.drop);
  const me = sorted.find((m) => m.orderNumber === mine);
  if (!me) return null;
  const others = sorted.filter((m) => m.orderNumber !== mine).map((m) => m.orderNumber);
  const nose = sorted[sorted.length - 1].orderNumber;
  return { text: `Loading with ${others.join(", ")} - this order drops ${nth(me.drop)} (${nose === mine ? "THIS ORDER" : nose} IN THE NOSE)`, cs: false, lc: true, bol: false, fs: true, auto: true };
}

// Purchase orders: the charges are a cost, shared by pallet, and each line's cost price is its price plus its share.

export interface PoCharge {
  charge_type_id: string | null;
  name: string;
  vendor: string | null;
  qty: number;
  rate: number; // what we pay, per unit of qty
  auto_key: string | null; // 'inout'
}

export const PO_FIRST_NUMBER = 16230;
export const SO_FIRST_NUMBER = 36640;

// The next free number: one past the highest plain number in use, never below where the series starts.
export function nextNumber(existing: string[], first: number): string {
  let best = first - 1;
  for (const n of existing) if (/^\d+$/.test(n.trim())) best = Math.max(best, Number(n));
  return String(best + 1);
}

// Product going into a warehouse with an In and Out rate on its profile is charged it on every pallet.
export function inAndOut(warehouse: string, pallets: number, types: ChargeType[], houses: Warehouse[], prices: WarehousePrice[]): PoCharge | null {
  const t = types.find((x) => x.code === "inout");
  const house = houses.find((w) => w.name.toLowerCase() === warehouse.trim().toLowerCase());
  const price = prices.find((p) => p.warehouse_id === house?.id && p.charge_type_id === t?.id);
  if (!t || !house || !price || pallets <= 0 || Number(price.cost) <= 0) return null;
  return { charge_type_id: t.id, name: t.name, vendor: house.name, qty: pallets, rate: Number(price.cost), auto_key: "inout" };
}

export function poCost(lines: MoneyLine[], charges: PoCharge[]) {
  const shared = charges.map((c) => ({
    charge: c,
    shares: netShares({ charge_type_id: c.charge_type_id, name: c.name, method: "net", qty: c.qty, price: c.rate, vendor: c.vendor, cost: c.rate, auto_key: c.auto_key, applies_to: null, split: "pallets" }, lines),
  }));
  return lines.map((line) => {
    const parts = shared.flatMap((s) => s.shares.filter((x) => x.line.position === line.position).map((x) => ({ charge: s.charge, amount: x.amount, pallets: x.pallets, perCase: x.perCase })));
    const added = round4(parts.reduce((t, p) => t + p.perCase, 0));
    return { line, parts, added, costPrice: line.price === null && added === 0 ? null : round4((line.price ?? 0) + added) };
  });
}
