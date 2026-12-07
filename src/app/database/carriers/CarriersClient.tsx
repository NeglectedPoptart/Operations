"use client";

import { useMemo, useState, useTransition } from "react";
import { formatDate } from "@/lib/dates";
import { BROKER_CATEGORIES, type Broker, type BrokerCategory } from "@/lib/types";
import { useConfirm } from "@/components/ConfirmProvider";
import { createCarrier, deleteCarrier, saveCarrierProfile, type CarrierProfileInput } from "./actions";

const input = "w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black placeholder:text-black/35";
const label = "block text-xs font-medium text-black/60";

function toForm(b: Broker): CarrierProfileInput {
  return {
    name: b.name,
    category: b.category,
    active: b.active,
    skip_rate_requests: Boolean(b.skip_rate_requests),
    mc_number: b.mc_number ?? "",
    dot_number: b.dot_number ?? "",
    payment_terms: b.payment_terms ?? "",
    broker_contact_name: b.broker_contact_name ?? "",
    followup_email: b.followup_email ?? "",
    broker_contact_phone: b.broker_contact_phone ?? "",
    accounting_contact_name: b.accounting_contact_name ?? "",
    accounting_contact_email: b.accounting_contact_email ?? "",
    accounting_contact_phone: b.accounting_contact_phone ?? "",
    location_address: b.location_address ?? "",
    location_city: b.location_city ?? "",
    location_state: b.location_state ?? "",
    location_zip: b.location_zip ?? "",
    billing_address: b.billing_address ?? "",
    billing_city: b.billing_city ?? "",
    billing_state: b.billing_state ?? "",
    billing_zip: b.billing_zip ?? "",
    profile_notes: b.profile_notes ?? "",
  };
}

const place = (city?: string | null, state?: string | null) => [city, state].filter(Boolean).join(", ");

export default function CarriersClient({
  initialCarriers,
  openLoads,
  pendingInvoices,
}: {
  initialCarriers: Broker[];
  openLoads: Record<string, number>;
  pendingInvoices: Record<string, number>;
}) {
  const [carriers, setCarriers] = useState<Broker[]>(initialCarriers);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<"" | BrokerCategory>("");
  const [showInactive, setShowInactive] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState<BrokerCategory>("otr");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return carriers.filter((c) => {
      if (!showInactive && !c.active) return false;
      if (category && c.category !== category) return false;
      if (!q) return true;
      return [c.name, c.broker_contact_name, c.followup_email, c.accounting_contact_name, c.accounting_contact_email, c.location_city, c.mc_number, c.dot_number].some((v) => (v ?? "").toLowerCase().includes(q));
    });
  }, [carriers, search, category, showInactive]);

  const open = carriers.find((c) => c.id === openId) ?? null;

  function add() {
    setError("");
    startTransition(async () => {
      const r = await createCarrier(newName, newCategory);
      if ("error" in r) return setError(r.error);
      setCarriers((prev) => [...prev, r.broker].sort((a, b) => a.name.localeCompare(b.name)));
      setAdding(false);
      setNewName("");
      setOpenId(r.broker.id);
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Carriers</h1>
          <p className="text-sm text-black/60 dark:text-white/60">Every carrier&apos;s profile in one place. Click a carrier to see and edit all of it.</p>
        </div>
        <button onClick={() => setAdding((v) => !v)} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">
          + Add Carrier
        </button>
      </div>

      {adding && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-black/10 p-3 dark:border-white/10">
          <input className={`${input} max-w-xs`} placeholder="Carrier name" value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
          <select className={`${input} w-auto`} value={newCategory} onChange={(e) => setNewCategory(e.target.value as BrokerCategory)}>
            {BROKER_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <button disabled={pending || !newName.trim()} onClick={add} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50">
            Create and open
          </button>
          {error && <span className="text-sm text-red-600">{error}</span>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input className={`${input} w-64`} placeholder="Search name, contact, city, MC or DOT" value={search} onChange={(e) => setSearch(e.target.value)} />
        {[{ value: "", label: "All" }, ...BROKER_CATEGORIES].map((c) => (
          <button
            key={c.value}
            onClick={() => setCategory(c.value as "" | BrokerCategory)}
            className={`rounded-md border px-3 py-1.5 text-sm font-medium ${category === c.value ? "border-green-600 bg-green-600 text-white" : "border-black/15 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"}`}
          >
            {c.label}
          </button>
        ))}
        <label className="ml-2 flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          Show inactive
        </label>
        <span className="ml-auto text-sm text-black/50 dark:text-white/50">
          {visible.length} carrier{visible.length === 1 ? "" : "s"}
        </span>
      </div>

      {visible.length === 0 ? (
        <p className="py-6 text-sm text-black/50 dark:text-white/50">No carriers match.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((c) => (
            <CarrierCard key={c.id} c={c} loads={openLoads[c.id] ?? 0} invoices={pendingInvoices[c.id] ?? 0} onOpen={() => setOpenId(c.id)} />
          ))}
        </div>
      )}

      {open && (
        <ProfileModal
          key={open.id}
          carrier={open}
          onClose={() => setOpenId(null)}
          onDeleted={(id) => {
            setCarriers((prev) => prev.filter((c) => c.id !== id));
            setOpenId(null);
          }}
          onSaved={(b) => setCarriers((prev) => prev.map((c) => (c.id === b.id ? b : c)).sort((a, b2) => a.name.localeCompare(b2.name)))}
        />
      )}
    </div>
  );
}

function CarrierCard({ c, loads, invoices, onOpen }: { c: Broker; loads: number; invoices: number; onOpen: () => void }) {
  const catLabel = BROKER_CATEGORIES.find((x) => x.value === c.category)?.label ?? c.category;
  const hasAccounting = Boolean(c.accounting_contact_email?.trim());
  const brokerLine = [c.broker_contact_name, c.broker_contact_phone].filter(Boolean).join(" · ");
  const acctLine = [c.accounting_contact_name, c.accounting_contact_phone].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`rounded-lg border p-3 text-left shadow-sm transition hover:border-green-500 hover:shadow ${c.active ? "border-black/10 dark:border-white/10" : "border-black/10 opacity-60 dark:border-white/10"}`}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 font-semibold">{c.name}</p>
        <div className="flex shrink-0 flex-wrap justify-end gap-1">
          <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-800 dark:bg-blue-900/40 dark:text-blue-200">{catLabel}</span>
          {c.skip_rate_requests && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">No rate requests</span>}
          {!c.active && <span className="rounded bg-black/10 px-1.5 py-0.5 text-[11px] font-medium dark:bg-white/15">Inactive</span>}
          {c.needs_review && <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[11px] font-medium text-purple-800 dark:bg-purple-900/40 dark:text-purple-200">Needs review</span>}
        </div>
      </div>

      <div className="mt-2 space-y-1.5 text-xs">
        <div>
          <p className="font-medium text-black/50 dark:text-white/50">Broker contact</p>
          {c.followup_email || brokerLine ? (
            <>
              {brokerLine && <p>{brokerLine}</p>}
              {c.followup_email && <p className="truncate text-black/70 dark:text-white/70">{c.followup_email}</p>}
            </>
          ) : (
            <p className="text-red-600 dark:text-red-400">Not set</p>
          )}
        </div>
        <div>
          <p className="font-medium text-black/50 dark:text-white/50">Accounting contact</p>
          {hasAccounting || acctLine ? (
            <>
              {acctLine && <p>{acctLine}</p>}
              {c.accounting_contact_email && <p className="truncate text-black/70 dark:text-white/70">{c.accounting_contact_email}</p>}
            </>
          ) : (
            <p className="text-amber-700 dark:text-amber-400">Not set - statement requests go to the broker contact</p>
          )}
        </div>
        {(place(c.location_city, c.location_state) || place(c.billing_city, c.billing_state)) && (
          <p className="text-black/60 dark:text-white/60">
            {place(c.location_city, c.location_state) && <>Located in {place(c.location_city, c.location_state)}</>}
            {place(c.location_city, c.location_state) && place(c.billing_city, c.billing_state) && " · "}
            {place(c.billing_city, c.billing_state) && <>Pay to {place(c.billing_city, c.billing_state)}</>}
          </p>
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 border-t border-black/10 pt-2 text-[11px] text-black/55 dark:border-white/10 dark:text-white/55">
        <span>{loads} open load{loads === 1 ? "" : "s"}</span>
        <span>{invoices} pending invoice{invoices === 1 ? "" : "s"}</span>
        <span>{c.last_statement_checked_at ? `Statement ${formatDate(c.last_statement_checked_at.slice(0, 10))}` : "No statement yet"}</span>
        {c.mc_number && <span>MC {c.mc_number}</span>}
      </div>
    </button>
  );
}

function Section({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) {
  return (
    <section className="space-y-2">
      <div className="border-b border-black/10 pb-1">
        <h3 className="text-sm font-bold text-green-700">{title}</h3>
        {hint && <p className="text-xs text-black/50">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function ProfileModal({ carrier, onClose, onSaved, onDeleted }: { carrier: Broker; onClose: () => void; onSaved: (b: Broker) => void; onDeleted: (id: string) => void }) {
  const confirm = useConfirm();
  const [f, setF] = useState<CarrierProfileInput>(() => toForm(carrier));
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const set = <K extends keyof CarrierProfileInput>(k: K, v: CarrierProfileInput[K]) => {
    setF((prev) => ({ ...prev, [k]: v }));
    setSaved(false);
  };
  const text = (k: keyof CarrierProfileInput, placeholder?: string, type = "text") => (
    <input type={type} className={input} value={String(f[k])} placeholder={placeholder} onChange={(e) => set(k, e.target.value as never)} />
  );

  async function remove() {
    if (!(await confirm(`Delete ${carrier.name}? This removes their rate history and their whole Invoicing list too - it deletes everywhere. Past loads keep showing but lose the carrier tag. To keep the history, uncheck Active instead.`))) return;
    setError("");
    startTransition(async () => {
      const r = await deleteCarrier(carrier.id);
      if ("error" in r) return setError(r.error);
      onDeleted(carrier.id);
    });
  }

  function save() {
    setError("");
    startTransition(async () => {
      const r = await saveCarrierProfile(carrier.id, f);
      if ("error" in r) return setError(r.error);
      onSaved(r.broker);
      setSaved(true);
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-3 sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-3xl space-y-5 rounded-xl bg-white p-5 text-black shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">{carrier.name}</h2>
            <p className="text-xs text-black/50">
              {carrier.last_statement_checked_at ? `Last statement ${formatDate(carrier.last_statement_checked_at.slice(0, 10))}` : "No statement yet"}
              {carrier.last_activity_at ? ` · Last activity ${formatDate(carrier.last_activity_at.slice(0, 10))}` : ""}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-md px-2 py-1 text-xl leading-none text-black/50 hover:bg-black/5">
            ×
          </button>
        </div>

        <Section title="Carrier">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={`${label} sm:col-span-2`}>
              Name
              {text("name")}
            </label>
            <label className={label}>
              Type
              <select className={input} value={f.category} onChange={(e) => set("category", e.target.value as BrokerCategory)}>
                {BROKER_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 self-end pb-1.5 text-sm">
              <input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} />
              Active (we use this carrier)
            </label>
            <label className="flex items-center gap-2 self-end pb-1.5 text-sm sm:col-span-2">
              <input type="checkbox" checked={f.skip_rate_requests} onChange={(e) => set("skip_rate_requests", e.target.checked)} />
              Don&apos;t send rate request emails (weekly or on the spot)
            </label>
            <label className={label}>
              MC number
              {text("mc_number")}
            </label>
            <label className={label}>
              DOT number
              {text("dot_number")}
            </label>
            <label className={`${label} sm:col-span-2`}>
              Payment terms
              {text("payment_terms", "e.g. Net 30, quick pay")}
            </label>
          </div>
        </Section>

        <Section title="Broker contact" hint="Who we deal with on loads. Their email is where load emails, ETA requests and rejections go. tcamph@ and ops@ are copied on all of them automatically - don't add them here.">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className={label}>
              Name
              {text("broker_contact_name")}
            </label>
            <label className={label}>
              Email (several allowed, comma separated)
              {text("followup_email", "dispatch@carrier.com")}
            </label>
            <label className={label}>
              Phone
              {text("broker_contact_phone")}
            </label>
          </div>
        </Section>

        <Section title="Accounting contact" hint="Statement requests go here. If this is empty they go to the broker contact.">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className={label}>
              Name
              {text("accounting_contact_name")}
            </label>
            <label className={label}>
              Email (several allowed, comma separated)
              {text("accounting_contact_email", "accounting@carrier.com")}
            </label>
            <label className={label}>
              Phone
              {text("accounting_contact_phone")}
            </label>
          </div>
        </Section>

        <Section title="Location" hint="Where the carrier is based.">
          <div className="grid gap-3 sm:grid-cols-6">
            <label className={`${label} sm:col-span-6`}>
              Street address
              {text("location_address")}
            </label>
            <label className={`${label} sm:col-span-3`}>
              City
              {text("location_city")}
            </label>
            <label className={`${label} sm:col-span-1`}>
              State
              {text("location_state")}
            </label>
            <label className={`${label} sm:col-span-2`}>
              ZIP
              {text("location_zip")}
            </label>
          </div>
        </Section>

        <Section title="Billing address" hint="Where we send payments.">
          <button
            type="button"
            onClick={() => {
              setF((p) => ({ ...p, billing_address: p.location_address, billing_city: p.location_city, billing_state: p.location_state, billing_zip: p.location_zip }));
              setSaved(false);
            }}
            className="rounded-md border border-black/20 px-2.5 py-1 text-xs font-medium hover:bg-black/5"
          >
            Same as location
          </button>
          <div className="grid gap-3 sm:grid-cols-6">
            <label className={`${label} sm:col-span-6`}>
              Street address
              {text("billing_address")}
            </label>
            <label className={`${label} sm:col-span-3`}>
              City
              {text("billing_city")}
            </label>
            <label className={`${label} sm:col-span-1`}>
              State
              {text("billing_state")}
            </label>
            <label className={`${label} sm:col-span-2`}>
              ZIP
              {text("billing_zip")}
            </label>
          </div>
        </Section>

        <Section title="Notes">
          <textarea className={`${input} min-h-20`} value={f.profile_notes} onChange={(e) => set("profile_notes", e.target.value)} placeholder="Anything worth knowing about this carrier" />
        </Section>

        <div className="flex flex-wrap items-center gap-3 border-t border-black/10 pt-3">
          <button disabled={pending} onClick={save} className="rounded-md bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50">
            {pending ? "Saving..." : "Save"}
          </button>
          <button onClick={onClose} className="rounded-md border border-black/20 px-4 py-2 text-sm font-medium hover:bg-black/5">
            Close
          </button>
          <button disabled={pending} onClick={() => void remove()} className="ml-auto rounded-md border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">
            Delete carrier
          </button>
          {saved && <span className="text-sm font-medium text-green-700">Saved</span>}
          {error && <span className="text-sm text-red-600">{error}</span>}
        </div>
      </div>
    </div>
  );
}
