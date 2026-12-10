"use client";

import { useEffect, useState } from "react";
import { customerKey } from "@/lib/agents/customerKey";
import { listCustomerOptions, type CustomerOption } from "@/app/database/customers/actions";

// The customer list from Database > Customers, loaded once and shared by every drop editor on the page.
let cache: Promise<CustomerOption[]> | null = null;
function loadCustomers(): Promise<CustomerOption[]> {
  if (!cache) cache = listCustomerOptions().catch(() => []);
  return cache;
}

export function useCustomers(): CustomerOption[] {
  const [list, setList] = useState<CustomerOption[]>([]);
  useEffect(() => {
    let live = true;
    void loadCustomers().then((l) => live && setList(l));
    return () => {
      live = false;
    };
  }, []);
  return list;
}

export function isHbwName(name: string, customers: CustomerOption[]): boolean {
  const key = customerKey(name);
  if (!key) return false;
  return customers.some((c) => c.is_hbw && customerKey(c.name) === key);
}

const OTHER = "__other__";

// A drop's customer + (for HBW) who it is really being delivered to. Used by the Add/Edit Load drops and the
// rate-confirmation import, so both behave the same.
export default function CustomerFields({
  clientName,
  deliverTo,
  onClient,
  onDeliverTo,
  inputClass,
  labelClass,
  clientLabel = "Client Name",
  idPrefix,
}: {
  clientName: string;
  deliverTo: string;
  onClient: (v: string) => void;
  onDeliverTo: (v: string) => void;
  inputClass: string;
  labelClass: string;
  clientLabel?: string;
  idPrefix: string;
}) {
  const customers = useCustomers();
  const hbw = isHbwName(clientName, customers);
  const [other, setOther] = useState(false);
  // HBW's own list of customers (Database > Customers) is the drop-down; "Other" lets a one-off be typed.
  const hbwKey = customerKey(clientName);
  const options = customers.find((c) => c.is_hbw && customerKey(c.name) === hbwKey)?.hbw_customers ?? [];
  const inList = options.includes(deliverTo);
  const clientList = `${idPrefix}-customers`;
  const toList = `${idPrefix}-deliver-to`;
  return (
    <>
      <div className="col-span-2">
        <label className={labelClass}>{clientLabel}</label>
        <input value={clientName} onChange={(e) => onClient(e.target.value)} list={clientList} className={inputClass} />
        <datalist id={clientList}>
          {customers.map((c) => (
            <option key={c.name} value={c.name} />
          ))}
        </datalist>
      </div>
      {hbw && (
        <div className="col-span-2">
          <label className={labelClass}>
            Delivering to <span className="font-normal text-purple-700">(who HBW is selling to - we still invoice HBW)</span>
          </label>
          {options.length > 0 && (
            <select
              value={inList ? deliverTo : other || deliverTo.trim() ? OTHER : ""}
              onChange={(e) => {
                if (e.target.value === OTHER) {
                  setOther(true);
                  if (inList) onDeliverTo("");
                } else {
                  setOther(false);
                  onDeliverTo(e.target.value);
                }
              }}
              className={`${inputClass} ${deliverTo.trim() === "" && !other ? "border-red-400" : ""}`}
            >
              <option value="">Pick HBW&apos;s customer…</option>
              {options.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
              <option value={OTHER}>Other…</option>
            </select>
          )}
          {(options.length === 0 || (!inList && (other || deliverTo.trim() !== ""))) && (
            <input
              value={deliverTo}
              onChange={(e) => onDeliverTo(e.target.value)}
              list={toList}
              placeholder="HBW's customer"
              className={`${inputClass} ${options.length > 0 ? "mt-1" : ""} ${deliverTo.trim() === "" ? "border-red-400" : ""}`}
            />
          )}
          <datalist id={toList}>
            {customers
              .filter((c) => !c.is_hbw)
              .map((c) => (
                <option key={c.name} value={c.name} />
              ))}
          </datalist>
        </div>
      )}
    </>
  );
}
