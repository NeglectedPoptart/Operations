"use client";

import { useMemo, useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import type { Customer } from "@/lib/types";
import { addCustomer, deleteCustomer, mergeCustomers, updateCustomer, type CustomerPatch } from "./actions";

const input = "w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black placeholder:text-black/35";
const label = "text-xs font-medium text-black/60 dark:text-white/60";

export default function CustomersClient({ initialCustomers }: { initialCustomers: Customer[] }) {
  const confirm = useConfirm();
  const [customers, setCustomers] = useState(initialCustomers);
  const [query, setQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [newName, setNewName] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return customers.filter((c) => (showInactive || c.active) && (!q || `${c.name} ${c.to_emails ?? ""} ${c.contact_name ?? ""}`.toLowerCase().includes(q)));
  }, [customers, query, showInactive]);
  const noEmail = customers.filter((c) => c.active && !(c.to_emails ?? "").trim()).length;

  function patch(id: string, p: CustomerPatch) {
    setError("");
    startTransition(async () => {
      const r = await updateCustomer(id, p);
      if ("error" in r) return setError(r.error);
      setCustomers((prev) => prev.map((c) => (c.id === id ? r.customer : c)).sort((a, b) => a.name.localeCompare(b.name)));
    });
  }

  function add() {
    setError("");
    startTransition(async () => {
      const r = await addCustomer(newName);
      if ("error" in r) return setError(r.error);
      setCustomers((prev) => [...prev, r.customer].sort((a, b) => a.name.localeCompare(b.name)));
      setNewName("");
      setOpenId(r.customer.id);
    });
  }

  async function remove(c: Customer) {
    if (!(await confirm(`Delete ${c.name} from the database? Loads keep the name they already have. (Use Inactive to just hide it.)`))) return;
    startTransition(async () => {
      const r = await deleteCustomer(c.id);
      if ("error" in r) return setError(r.error);
      setCustomers((prev) => prev.filter((x) => x.id !== c.id));
    });
  }

  function merge(from: Customer, intoId: string) {
    const into = customers.find((c) => c.id === intoId);
    if (!into) return;
    void (async () => {
      if (!(await confirm(`Merge "${from.name}" into "${into.name}"? Their loads move to "${into.name}" and "${from.name}" is removed.`))) return;
      startTransition(async () => {
        const r = await mergeCustomers(from.id, intoId);
        if ("error" in r) return setError(r.error);
        setCustomers((prev) => prev.filter((c) => c.id !== r.removedId).map((c) => (c.id === r.into.id ? r.into : c)));
        setOpenId(r.into.id);
      });
    })();
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Customers</h1>
        <p className="text-sm text-black/60 dark:text-white/60">
          One list of customers for the whole app. The Customer ETA agent sends updates to the addresses here, and a customer typed on a load is added automatically.
          Mark a customer <b>HBW</b> (our sister company) and every load for them asks who HBW is selling to - we deliver to that name but still invoice HBW.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[14rem] flex-1">
          <label className={label}>Search</label>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, email or contact" className={input} />
        </div>
        <div className="flex items-end gap-2">
          <div>
            <label className={label}>Add a customer</label>
            <input value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && newName.trim() && add()} placeholder="Customer name" className={input} />
          </div>
          <button onClick={add} disabled={pending || !newName.trim()} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50">
            Add
          </button>
        </div>
        <label className="flex items-center gap-1.5 pb-1.5 text-xs">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show inactive
        </label>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <p className="text-xs text-black/50 dark:text-white/50">
        {visible.length} shown · {customers.filter((c) => c.active).length} active{noEmail > 0 ? ` · ${noEmail} with no ETA email yet` : ""}
      </p>

      <div className="divide-y divide-black/10 rounded-lg border border-black/10 dark:divide-white/10 dark:border-white/10">
        {visible.length === 0 && <p className="p-4 text-sm text-black/50">No customers match.</p>}
        {visible.map((c) => (
          <CustomerRow key={c.id} c={c} open={openId === c.id} onToggle={() => setOpenId(openId === c.id ? null : c.id)} others={customers.filter((o) => o.id !== c.id)} onPatch={(p) => patch(c.id, p)} onMerge={(into) => merge(c, into)} onDelete={() => void remove(c)} busy={pending} />
        ))}
      </div>
    </div>
  );
}

function CustomerRow({
  c,
  open,
  onToggle,
  others,
  onPatch,
  onMerge,
  onDelete,
  busy,
}: {
  c: Customer;
  open: boolean;
  onToggle: () => void;
  others: Customer[];
  onPatch: (p: CustomerPatch) => void;
  onMerge: (intoId: string) => void;
  onDelete: () => void;
  busy: boolean;
}) {
  const field = (k: "name" | "to_emails" | "cc_emails" | "contact_name" | "phone" | "email" | "terms", text: string, placeholder?: string, wide?: boolean) => (
    <div className={wide ? "sm:col-span-2" : ""}>
      <label className={label}>{text}</label>
      <input key={`${c.id}-${k}-${c[k] ?? ""}`} defaultValue={c[k] ?? ""} placeholder={placeholder} onBlur={(e) => e.target.value.trim() !== (c[k] ?? "").trim() && onPatch({ [k]: e.target.value })} className={input} />
    </div>
  );
  return (
    <div className={c.active ? "" : "opacity-60"}>
      <button onClick={onToggle} className="flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-left hover:bg-black/5 dark:hover:bg-white/5">
        <span className="font-medium">{c.name}</span>
        {c.is_hbw && <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[11px] font-semibold text-purple-800">HBW</span>}
        {!c.active && <span className="rounded bg-black/10 px-1.5 py-0.5 text-[11px]">Inactive</span>}
        <span className="truncate text-xs text-black/50 dark:text-white/50">{c.to_emails?.trim() ? c.to_emails : "no ETA email"}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-black/10 bg-black/[0.02] px-3 py-3 dark:border-white/10 dark:bg-white/[0.02]">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {field("name", "Name", undefined, true)}
            {field("to_emails", "ETA emails - To", "comma-separated")}
            {field("cc_emails", "ETA emails - CC", "comma-separated")}
            {field("contact_name", "Contact")}
            {field("phone", "Phone")}
            {field("email", "Contact email")}
            {field("terms", "Terms")}
            <div className="sm:col-span-2">
              <label className={label}>Notes</label>
              <textarea key={`${c.id}-notes-${c.notes ?? ""}`} defaultValue={c.notes ?? ""} rows={2} onBlur={(e) => e.target.value.trim() !== (c.notes ?? "").trim() && onPatch({ notes: e.target.value })} className={input} />
            </div>
          </div>
          {c.is_hbw && <HbwCustomersEditor list={c.hbw_customers ?? []} onChange={(l) => onPatch({ hbw_customers: l })} />}
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={c.is_hbw} onChange={(e) => onPatch({ is_hbw: e.target.checked })} /> HBW (sister company - loads ask who it is delivered to)
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={c.active} onChange={(e) => onPatch({ active: e.target.checked })} /> Active
            </label>
            <select
              value=""
              disabled={busy}
              onChange={(e) => e.target.value && onMerge(e.target.value)}
              className="rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-black"
            >
              <option value="">Merge into another customer…</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
            <button onClick={onDelete} className="text-xs font-medium text-red-600 hover:underline">
              Delete
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// The customers HBW sells to - the "Delivering to" drop-down on an HBW drop.
function HbwCustomersEditor({ list, onChange }: { list: string[]; onChange: (l: string[]) => void }) {
  const [name, setName] = useState("");
  function add() {
    const n = name.trim();
    if (!n || list.some((x) => x.toLowerCase() === n.toLowerCase())) return setName("");
    onChange([...list, n]);
    setName("");
  }
  return (
    <div className="space-y-1.5 rounded-md border border-purple-300/40 p-2">
      <label className={label}>HBW&apos;s customers - the choices for &quot;Delivering to&quot; on a load</label>
      <div className="flex flex-wrap items-center gap-1.5">
        {list.length === 0 && <span className="text-xs text-black/50 dark:text-white/50">None yet</span>}
        {list.map((n) => (
          <span key={n} className="inline-flex items-center gap-1 rounded bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-900">
            {n}
            <button onClick={() => onChange(list.filter((x) => x !== n))} className="text-purple-700 hover:text-red-600" aria-label={`Remove ${n}`}>
              ×
            </button>
          </span>
        ))}
        <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="Add a customer" className="w-40 rounded border border-gray-300 bg-white px-2 py-0.5 text-xs text-black" />
        <button onClick={add} disabled={!name.trim()} className="rounded bg-green-600 px-2 py-0.5 text-xs font-medium text-white disabled:opacity-50">
          Add
        </button>
      </div>
    </div>
  );
}
