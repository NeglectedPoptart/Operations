// Which orders on the In/Out List's Orders tab belong to a load marked "Ready to load" on the Logistics List.

// Order numbers as written anywhere: "0036582", "36582" and "36575 / 36576" all compare by their digits without leading zeros.
export function orderNumbers(value: string | null | undefined): string[] {
  return (value ?? "").match(/\d{4,}/g)?.map((n) => n.replace(/^0+/, "")) ?? [];
}

const plainPo = (po: string | null | undefined) => (po ?? "").replace(/\s+/g, "").toUpperCase();

export interface ReadyKeys {
  orders: string[];
  pos: string[];
}

// The drops of the ready loads. A drop is matched by its order number; only a drop without one is matched by its PO.
export function readyKeys(stops: { order_number: string | null; po_number: string | null }[]): ReadyKeys {
  const orders = new Set<string>();
  const pos = new Set<string>();
  for (const s of stops) {
    const numbers = orderNumbers(s.order_number);
    numbers.forEach((n) => orders.add(n));
    const po = plainPo(s.po_number);
    if (numbers.length === 0 && po.length >= 5 && po !== "MISSING") pos.add(po);
  }
  return { orders: [...orders], pos: [...pos] };
}

export function isReadyOrder(keys: ReadyKeys, row: { order_no: string | null; po: string | null }): boolean {
  return orderNumbers(row.order_no).some((n) => keys.orders.includes(n)) || keys.pos.includes(plainPo(row.po));
}
