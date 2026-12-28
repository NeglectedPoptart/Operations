"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { formatDateSlash } from "@/lib/dates";
import { money, qtyText } from "@/lib/repacks";
import {
  pushedToLabel,
  REPACK_REQUEST_STATUSES,
  repackRequestTotal,
  sumQty,
  type RepackMaterial,
  type RepackRequest,
  type RepackRequestStatus,
  type RepackTag,
} from "@/lib/repackRequests";
import type { RepackItem } from "@/lib/types";
import { cancelRepackRequest, completeRepackRequest, confirmRepackRequest, deleteRepackRequest, pushRepackRequest, reviseRepackRequest, updateRepackRequest } from "./actions";
import { readShot, type Shot } from "./NewRepackRequest";
import NewRepackRequest from "./NewRepackRequest";

const BADGE: Record<RepackRequestStatus, string> = {
  requested: "bg-yellow-100 text-yellow-800",
  priced: "bg-orange-100 text-orange-800",
  confirmed: "bg-green-100 text-green-800",
  completed: "bg-black/10 text-black/60",
  cancelled: "bg-black/10 text-black/40 line-through",
};

const field = "rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const smallBtn = "rounded-md border border-black/20 px-2 py-1 text-xs font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10";

const NAME_SUGGESTIONS = ["Dump decay and repack", "Re-size", "Re-label", "Re-pack to new case", "Re-sort / grade"];

const toNum = (v: string): number | null => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));

// Repack requests HOPS read from the emails (CC the HOP@ mailbox on the request to the warehouse). They stay up here
// until the OUT quantity and notes are in and "Done - log it as a repack" is pressed; then they move to the log below.
export default function RepackRequestsPanel({ requests, supplyItems, warehouseEmails }: { requests: RepackRequest[]; supplyItems: RepackItem[]; warehouseEmails: string }) {
  const [showDone, setShowDone] = useState(false);

  const shown = requests.filter((r) => showDone || (r.status !== "completed" && r.status !== "cancelled"));
  const waiting = requests.filter((r) => r.status === "priced").length;
  const toLog = requests.filter((r) => r.status === "confirmed" && !r.repack_id).length;

  return (
    <section className="space-y-2 rounded-lg border border-black/10 p-3 dark:border-white/10">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-bold">Repack requests</h2>
        <NewRepackRequest defaultTo={warehouseEmails} requests={requests} />
        <span className="text-xs text-black/50 dark:text-white/50">Start one here, or copy HOP@ on your own email to the warehouse - HOPS enters it, then the warehouse&apos;s price, then your confirmation.</span>
        {waiting > 0 && <span className="rounded bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-800">{waiting} priced - waiting on you</span>}
        {toLog > 0 && <span className="rounded bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">{toLog} confirmed - add OUT and log it</span>}
        <label className="ml-auto flex items-center gap-1.5 text-xs">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
          Show completed / cancelled
        </label>
      </div>
      {shown.length === 0 && <p className="py-3 text-sm text-black/50 dark:text-white/50">No open repack requests.</p>}
      <div className="space-y-1.5">
        {shown.map((r) => (
          <RequestCard key={r.id} r={r} supplyItems={supplyItems} warehouseEmails={warehouseEmails} />
        ))}
      </div>
    </section>
  );
}

function RequestCard({ r, supplyItems, warehouseEmails }: { r: RepackRequest; supplyItems: RepackItem[]; warehouseEmails: string }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [tags, setTags] = useState<RepackTag[]>(r.tags ?? []);
  const [outNotes, setOutNotes] = useState(r.out_notes ?? "");
  const [materials, setMaterials] = useState<{ itemId: string; qty: string }[]>((r.materials ?? []).map((m) => ({ itemId: m.itemId, qty: String(m.qty) })));
  const [price, setPrice] = useState<string>(r.price_per_case !== null ? String(r.price_per_case) : "");
  const [dirty, setDirty] = useState(false);
  const [naming, setNaming] = useState(false);
  const [revising, setRevising] = useState(false);
  const [revShots, setRevShots] = useState<Shot[]>([]);
  const [revTotal, setRevTotal] = useState("");
  const [revTags, setRevTags] = useState<RepackTag[]>([]);
  const [revOut, setRevOut] = useState("");
  const [revNote, setRevNote] = useState("");
  const [revInstr, setRevInstr] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [pushing, setPushing] = useState(false);
  const [pushDate, setPushDate] = useState("");
  const [pushTime, setPushTime] = useState("");
  const [pushNote, setPushNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [confirmTo, setConfirmTo] = useState(warehouseEmails);
  const [confirmNotes, setConfirmNotes] = useState("");
  const [nameDraft, setNameDraft] = useState(r.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inTotal = sumQty(tags, "qty");
  const outTotal = sumQty(tags, "qty_out");
  const total = repackRequestTotal({ price_per_case: r.price_per_case, total_cases: inTotal ?? r.total_cases });
  const isActive = r.status !== "completed" && r.status !== "cancelled" && !r.repack_id;

  function setTag(i: number, patch: Partial<RepackTag>) {
    setTags((prev) => prev.map((t, j) => (j === i ? { ...t, ...patch } : t)));
    setDirty(true);
  }

  const materialsClean = (): RepackMaterial[] =>
    materials.filter((m) => m.itemId && Number(m.qty) > 0).map((m) => ({ itemId: m.itemId, qty: Number(m.qty) }));

  async function run(p: Promise<{ ok: true } | { error: string }>): Promise<boolean> {
    setError(null);
    setBusy(true);
    const res = await p;
    setBusy(false);
    if ("error" in res) {
      setError(res.error);
      return false;
    }
    router.refresh();
    return true;
  }

  const saveDraft = () =>
    updateRepackRequest(r.id, { tags, out_notes: outNotes.trim() || null, materials: materialsClean(), total_cases: inTotal ?? r.total_cases });

  async function save() {
    if (await run(saveDraft())) {
      setDirty(false);
      setEditing(false);
    }
  }

  async function finish() {
    if (outTotal === null) {
      setError("Enter the OUT quantity first (the OUT column), then log it.");
      return;
    }
    setError(null);
    setBusy(true);
    const saved = await saveDraft();
    if ("error" in saved) {
      setBusy(false);
      setError(saved.error);
      return;
    }
    setBusy(false);
    if (await run(completeRepackRequest(r.id))) setDirty(false);
  }

  async function saveWithName() {
    const name = nameDraft.trim();
    if (!name) return;
    const patch = { name, ...(price.trim() !== "" ? { price_per_case: Number(price) } : {}) };
    if (await run(updateRepackRequest(r.id, patch))) setNaming(false);
  }

  const label = r.name?.trim() || r.product;
  // The warehouse has priced it (or a price was entered) and we haven't confirmed yet.
  const canConfirm = isActive && (r.status === "priced" || r.status === "requested") && r.price_per_case !== null;

  function startRevise() {
    setError(null);
    setRevTags((r.tags ?? []).map((t) => ({ ...t, qty_out: null })));
    setRevOut(r.out_qty_target !== null && r.out_qty_target !== undefined ? String(r.out_qty_target) : "");
    setRevNote("");
    setRevShots([]);
    setRevTotal(r.total_cases !== null ? String(r.total_cases) : "");
    setRevInstr(r.instructions ?? "");
    setConfirmTo(warehouseEmails);
    setRevising(true);
  }

  async function addRevShots(files: File[]) {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (images.length === 0) return;
    try {
      const read = await Promise.all(images.map(readShot));
      setRevShots((prev) => [...prev, ...read].slice(0, 4));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read that image.");
    }
  }

  async function sendRevision() {
    if (await run(reviseRepackRequest(r.id, { to: confirmTo, note: revNote, tags: revTags, totalCases: toNum(revTotal), outTarget: toNum(revOut), instructions: revInstr, screenshots: revShots.map(({ name, contentType, base64 }) => ({ name, contentType, base64 })) }))) {
      setRevising(false);
      setTags(revTags);
      setDirty(false);
    }
  }

  const pushedTo = [...(r.timeline ?? [])].reverse().find((e) => e.kind === "pushed")?.pushed_to;

  async function sendPush() {
    if (await run(pushRepackRequest(r.id, { to: confirmTo, date: pushDate, time: pushTime, note: pushNote }))) {
      setPushing(false);
      setPushNote("");
    }
  }

  async function sendCancellation() {
    if (await run(cancelRepackRequest(r.id, { to: confirmTo, reason: cancelReason }))) {
      setCancelling(false);
      setCancelReason("");
    }
  }

  async function sendConfirmation() {
    if (await run(confirmRepackRequest(r.id, { to: confirmTo, notes: confirmNotes }))) {
      setConfirming(false);
      setConfirmNotes("");
    }
  }

  return (
    <div className="rounded-md border border-black/10 dark:border-white/10">
      <button onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left text-sm">
        <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${BADGE[r.status]}`}>{REPACK_REQUEST_STATUSES.find((s) => s.value === r.status)?.label}</span>
        <span className="rounded bg-blue-500/15 px-2 py-0.5 font-mono text-base font-bold text-blue-700 dark:text-blue-300">REF {r.repack_no ?? "?"}</span>
        {isActive && pushedTo && <span className="rounded bg-orange-500/20 px-2 py-0.5 text-xs font-bold text-orange-700 dark:text-orange-300">Pushed to {pushedToLabel(pushedTo)}</span>}
        {r.order_no && <span className="text-black/60 dark:text-white/60">order {r.order_no}</span>}
        <span className="font-medium">{label}</span>
        {r.name?.trim() && r.product && <span className="text-xs text-black/50 dark:text-white/50">{r.product}</span>}
        <span className="text-black/50 dark:text-white/50">
          {inTotal !== null || r.total_cases !== null ? `${qtyText(inTotal ?? r.total_cases ?? 0)} in` : ""}
          {outTotal !== null ? ` / ${qtyText(outTotal)} out` : ""}
        </span>
        {r.out_qty_target != null && r.out_qty_target > 0 ? (
          <span className="rounded bg-amber-300 px-2 py-0.5 text-xs font-bold text-amber-950">STOP AT {qtyText(r.out_qty_target)} OUT</span>
        ) : (
          <span className="text-xs text-black/50 dark:text-white/50">&#10003; run all the IN</span>
        )}
        <span className="ml-auto flex items-center gap-3 text-xs">
          {r.price_per_case !== null && (
            <span className="font-medium">
              {money(r.price_per_case)}/case{total !== null ? ` = ${money(total)}` : ""}
            </span>
          )}
          <span className="text-black/50 dark:text-white/50">{formatDateSlash(r.requested_on)}</span>
        </span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-black/10 px-3 py-3 text-sm dark:border-white/10">
          {r.instructions && <p className="text-xs">{r.instructions}</p>}

          {/* The breakdown: what went IN (editable) and what came OUT */}
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold">Breakdown</span>
              {isActive && (
                <button onClick={() => setEditing(!editing)} className={smallBtn}>
                  {editing ? "Stop editing IN" : "Edit"}
                </button>
              )}
              {dirty && <span className="text-xs text-orange-700">Unsaved changes</span>}
            </div>
            {tags.length === 0 && !editing && <p className="text-xs text-black/50 dark:text-white/50">No lines were read from the email - press Edit to add them.</p>}
            {(tags.length > 0 || editing) && (
              <div className="overflow-x-auto">
                <table className="text-xs">
                  <thead className="text-left text-black/50 dark:text-white/50">
                    <tr>
                      <th className="pr-3">Description</th>
                      <th className="pr-3">IN</th>
                      <th>OUT</th>
                      {editing && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {tags.map((t, i) => (
                      <tr key={i}>
                        {editing ? (
                          <>
                            <td className="pr-2 pb-1">
                              <input value={t.description} onChange={(e) => setTag(i, { description: e.target.value })} className={`${field} w-72`} />
                            </td>
                            <td className="pr-2 pb-1">
                              <input type="number" value={t.qty ?? ""} onChange={(e) => setTag(i, { qty: toNum(e.target.value) })} className={`${field} w-20`} />
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="pr-3">{t.description}</td>
                            <td className="pr-3 font-medium">{t.qty ?? ""}</td>
                          </>
                        )}
                        <td className="pb-1">
                          {isActive ? (
                            <input type="number" value={t.qty_out ?? ""} onChange={(e) => setTag(i, { qty_out: toNum(e.target.value) })} className={`${field} w-20`} placeholder="OUT" />
                          ) : (
                            <span className="font-medium">{t.qty_out ?? ""}</span>
                          )}
                        </td>
                        {editing && (
                          <td className="pb-1 pl-2">
                            <button
                              onClick={() => {
                                setTags((prev) => prev.filter((_, j) => j !== i));
                                setDirty(true);
                              }}
                              className="text-xs font-medium text-red-600 hover:underline"
                            >
                              Remove
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                    <tr className="border-t border-black/10 font-semibold dark:border-white/10">
                      <td className="pt-1 pr-3 text-right">
                        Total
                      </td>
                      <td className="pt-1 pr-3">{inTotal ?? ""}</td>
                      <td className="pt-1">{outTotal ?? ""}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
            {editing && (
              <button
                onClick={() => {
                  setTags((prev) => [...prev, { tag: "", document: "", description: r.product, size: "", qty: null, qty_out: null }]);
                  setDirty(true);
                }}
                className={smallBtn}
              >
                + Add line
              </button>
            )}
          </div>

          {/* Notes */}
          {isActive && (
            <label className="block text-xs font-semibold">
              Notes
              <textarea
                value={outNotes}
                onChange={(e) => {
                  setOutNotes(e.target.value);
                  setDirty(true);
                }}
                rows={2}
                placeholder="Anything to record about how it went (dumped cases, shrink, problems...)"
                className={`${field} mt-1 w-full font-normal`}
              />
            </label>
          )}
          {!isActive && r.out_notes && <p className="text-xs">Notes: {r.out_notes}</p>}

          {/* Materials used */}
          <div className="space-y-1">
            <span className="text-xs font-semibold">Materials used</span>
            {materials.length === 0 && <p className="text-xs text-black/50 dark:text-white/50">None.</p>}
            {materials.map((m, i) => (
              <div key={i} className="flex items-center gap-2">
                <select
                  value={m.itemId}
                  disabled={!isActive}
                  onChange={(e) => {
                    setMaterials((prev) => prev.map((x, j) => (j === i ? { ...x, itemId: e.target.value } : x)));
                    setDirty(true);
                  }}
                  className={`${field} min-w-48`}
                >
                  {supplyItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="0"
                  value={m.qty}
                  disabled={!isActive}
                  onChange={(e) => {
                    setMaterials((prev) => prev.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)));
                    setDirty(true);
                  }}
                  placeholder="How many"
                  className={`${field} w-24`}
                />
                {isActive && (
                  <button
                    onClick={() => {
                      setMaterials((prev) => prev.filter((_, j) => j !== i));
                      setDirty(true);
                    }}
                    className="text-xs font-medium text-red-600 hover:underline"
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            {isActive &&
              (supplyItems.length > 0 ? (
                <button
                  onClick={() => {
                    setMaterials((prev) => [...prev, { itemId: supplyItems[0].id, qty: "" }]);
                    setDirty(true);
                  }}
                  className={smallBtn}
                >
                  + Add material
                </button>
              ) : (
                <p className="text-xs text-black/50 dark:text-white/50">Add the materials (cartons, labels...) to Repack Inventory first and they will show here. What you use comes off that stock when the repack is logged.</p>
              ))}
          </div>

          {isActive && (
            <div>
              <button disabled={busy || !dirty} onClick={save} className={`${smallBtn} disabled:opacity-40`}>
                Save changes
              </button>
            </div>
          )}

          <ul className="space-y-0.5 text-xs">
            {r.timeline.map((e, i) => (
              <li key={i}>
                <span className="text-black/50 dark:text-white/50">{new Date(e.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span> - <b>{e.by}</b>: {e.text}
              </li>
            ))}
          </ul>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-xs">
              $ / case
              <input type="number" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} className={`${field} w-24`} />
            </label>
            <button
              onClick={() => {
                setNameDraft(r.name ?? "");
                setNaming(true);
              }}
              className={smallBtn}
            >
              Save price
            </button>
            <select disabled={busy} value={r.status} onChange={(e) => run(updateRepackRequest(r.id, { status: e.target.value as RepackRequestStatus }))} className={field}>
              {REPACK_REQUEST_STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            {isActive && (
              <button disabled={busy} onClick={startRevise} className={smallBtn}>
                Revise &amp; resend
              </button>
            )}
            {canConfirm && (
              <button disabled={busy} onClick={() => { setError(null); setConfirming(true); }} className="rounded-md bg-orange-500 px-3 py-1 text-xs font-medium text-white hover:bg-orange-600 disabled:opacity-50">
                Confirm with the warehouse
              </button>
            )}
            {isActive && (
              <button disabled={busy} onClick={finish} className="rounded-md bg-green-600 px-3 py-1 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50">
                Done - log it as a repack
              </button>
            )}
            {isActive && (
              <button
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setConfirmTo(warehouseEmails);
                  setPushDate("");
                  setPushTime("");
                  setPushing(true);
                }}
                className="rounded-md border border-orange-500 px-3 py-1 text-xs font-medium text-orange-600 hover:bg-orange-50 disabled:opacity-50"
              >
                Push to another day
              </button>
            )}
            {isActive && (
              <button
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setConfirmTo(warehouseEmails);
                  setCancelling(true);
                }}
                className="rounded-md border border-red-500 px-3 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
              >
                Cancel repack
              </button>
            )}
            <button
              onClick={async () => {
                if (await confirm(`Delete the repack request REF ${r.repack_no ?? "?"}?`)) await run(deleteRepackRequest(r.id));
              }}
              className="ml-auto text-xs font-medium text-red-600 hover:underline"
            >
              Delete
            </button>
          </div>
        </div>
      )}

      {revising && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-12" onClick={() => !busy && setRevising(false)}>
          <div
            className="w-full max-w-2xl space-y-3 rounded-lg bg-white p-4 text-black shadow-xl"
            onClick={(e) => e.stopPropagation()}
            onPaste={(e) => {
              const files = [...e.clipboardData.files];
              if (files.some((f) => f.type.startsWith("image/"))) {
                e.preventDefault();
                void addRevShots(files);
              }
            }}
          >
            <h3 className="text-base font-bold">Revise repack REF {r.repack_no ?? "?"} and resend it</h3>
            <p className="text-xs text-black/60">The warehouse gets the whole request again, marked REVISED, with what changed at the top. The request goes back to Requested so their new price is picked up.</p>
            <label className="block text-xs text-black/60">
              To
              <input value={confirmTo} onChange={(e) => setConfirmTo(e.target.value)} className={`${field} mt-0.5 w-full`} />
            </label>
            <label className="block text-xs font-semibold text-black/70">
              What changed (goes at the top of the email)
              <input autoFocus value={revNote} onChange={(e) => setRevNote(e.target.value)} placeholder="e.g. 2 pallets less - run 1,160 cases instead of 1,280" className={`${field} mt-0.5 w-full font-normal`} />
            </label>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <label className="cursor-pointer rounded-md border border-black/20 px-2.5 py-1 text-xs font-medium hover:bg-black/5">
                  + Add new tag screenshot
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void addRevShots([...(e.target.files ?? [])]);
                      e.target.value = "";
                    }}
                  />
                </label>
                <span className="text-[11px] text-black/50">or paste one here (Ctrl+V). It goes in the revised email.</span>
              </div>
              {revShots.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {revShots.map((sh, n) => (
                    <div key={n} className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={sh.url} alt="Tags screenshot" className="max-h-40 max-w-full rounded border border-black/20" />
                      <button onClick={() => setRevShots((prev) => prev.filter((_, i) => i !== n))} aria-label="Remove screenshot" className="absolute right-1 top-1 rounded bg-white/90 px-1.5 text-sm text-red-600 shadow">
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {revTags.length === 0 && (
              <label className="block text-xs text-black/60">
                Total cases IN
                <input type="number" value={revTotal} onChange={(e) => setRevTotal(e.target.value)} className={`${field} mt-0.5 block w-28`} />
              </label>
            )}
            <div className={revTags.length === 0 ? "hidden" : "overflow-x-auto"}>
              <table className="text-xs">
                <thead className="text-left text-black/50">
                  <tr>
                    <th className="pr-2">Tag</th>
                    <th className="pr-2">Document</th>
                    <th className="pr-2">Description</th>
                    <th className="pr-2">Size</th>
                    <th className="pr-2">Cases IN</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {revTags.map((t, i) => (
                    <tr key={i}>
                      <td className="pr-2 pb-1"><input value={t.tag} onChange={(e) => setRevTags((p) => p.map((x, j) => (j === i ? { ...x, tag: e.target.value } : x)))} className={`${field} w-20`} /></td>
                      <td className="pr-2 pb-1"><input value={t.document} onChange={(e) => setRevTags((p) => p.map((x, j) => (j === i ? { ...x, document: e.target.value } : x)))} className={`${field} w-32`} /></td>
                      <td className="pr-2 pb-1"><input value={t.description} onChange={(e) => setRevTags((p) => p.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} className={`${field} w-36`} /></td>
                      <td className="pr-2 pb-1"><input value={t.size} onChange={(e) => setRevTags((p) => p.map((x, j) => (j === i ? { ...x, size: e.target.value } : x)))} className={`${field} w-16`} /></td>
                      <td className="pr-2 pb-1"><input type="number" value={t.qty ?? ""} onChange={(e) => setRevTags((p) => p.map((x, j) => (j === i ? { ...x, qty: toNum(e.target.value) } : x)))} className={`${field} w-20`} /></td>
                      <td className="pb-1"><button onClick={() => setRevTags((p) => p.filter((_, j) => j !== i))} className="text-xs font-medium text-red-600 hover:underline">Remove</button></td>
                    </tr>
                  ))}
                  <tr className="border-t border-black/10 font-semibold">
                    <td colSpan={4} className="pt-1 pr-2 text-right">Total IN</td>
                    <td className="pt-1">{sumQty(revTags, "qty") ?? ""}{r.total_cases !== null && sumQty(revTags, "qty") !== null && sumQty(revTags, "qty") !== Number(r.total_cases) ? <span className="ml-1 font-normal text-orange-700">(was {r.total_cases})</span> : null}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs text-black/60">
                Cases needed OUT (blank = run all of the IN)
                <input type="number" value={revOut} onChange={(e) => setRevOut(e.target.value)} className={`${field} mt-0.5 block w-28`} />
              </label>
            </div>
            <label className="block text-xs text-black/60">
              Instructions
              <textarea value={revInstr} onChange={(e) => setRevInstr(e.target.value)} rows={2} className={`${field} mt-0.5 w-full`} />
            </label>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setRevising(false)} disabled={busy} className="rounded-md border border-black/20 px-3 py-1.5 text-sm">Cancel</button>
              <button disabled={busy || !confirmTo.trim() || !revNote.trim()} onClick={sendRevision} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                {busy ? "Sending..." : "Send revised request"}
              </button>
            </div>
          </div>
        </div>
      )}

      {pushing && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-16" onClick={() => !busy && setPushing(false)}>
          <div className="w-full max-w-lg space-y-3 rounded-lg bg-white p-4 text-black shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold">Push repack REF {r.repack_no ?? "?"} and tell the warehouse</h3>
            <label className="block text-xs text-black/60">
              To
              <input value={confirmTo} onChange={(e) => setConfirmTo(e.target.value)} className={`${field} mt-0.5 w-full`} />
            </label>
            <div className="flex flex-wrap gap-3">
              <label className="block text-xs font-semibold text-black/70">
                New day
                <input type="date" value={pushDate} onChange={(e) => setPushDate(e.target.value)} className={`${field} mt-0.5 block font-normal`} />
              </label>
              <label className="block text-xs font-semibold text-black/70">
                Time (optional)
                <input type="time" value={pushTime} onChange={(e) => setPushTime(e.target.value)} className={`${field} mt-0.5 block font-normal`} />
              </label>
            </div>
            <label className="block text-xs text-black/60">
              Note (optional)
              <textarea value={pushNote} onChange={(e) => setPushNote(e.target.value)} rows={2} className={`${field} mt-0.5 w-full`} />
            </label>
            {pushDate && (
              <div className="rounded border border-black/10 bg-black/[0.03] p-2 text-xs">
                <div className="font-semibold">Please push this repack to {pushedToLabel(pushTime ? `${pushDate}T${pushTime}` : pushDate)}.</div>
                <div>REF {r.repack_no ?? "?"} - {label}</div>
                {pushNote.trim() && <div className="mt-1 whitespace-pre-wrap">{pushNote.trim()}</div>}
              </div>
            )}
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setPushing(false)} disabled={busy} className="rounded-md border border-black/20 px-3 py-1.5 text-sm">
                Close
              </button>
              <button disabled={busy || !confirmTo.trim() || !pushDate} onClick={sendPush} className="rounded-md bg-orange-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                {busy ? "Sending..." : "Push and send email"}
              </button>
            </div>
          </div>
        </div>
      )}

      {cancelling && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-16" onClick={() => !busy && setCancelling(false)}>
          <div className="w-full max-w-lg space-y-3 rounded-lg bg-white p-4 text-black shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold">Cancel repack REF {r.repack_no ?? "?"} and tell the warehouse</h3>
            <label className="block text-xs text-black/60">
              To
              <input value={confirmTo} onChange={(e) => setConfirmTo(e.target.value)} className={`${field} mt-0.5 w-full`} placeholder="warehouse@example.com, another@example.com" />
            </label>
            <label className="block text-xs text-black/60">
              Reason (optional)
              <textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} rows={3} className={`${field} mt-0.5 w-full`} placeholder="e.g. Customer cancelled the order." />
            </label>
            <div className="rounded border border-black/10 bg-black/[0.03] p-2 text-xs leading-relaxed">
              <div className="mb-1 font-semibold text-black/60">The email says:</div>
              <div className="font-semibold text-red-700">Please do NOT run this repack - it has been CANCELLED.</div>
              <div className="mt-1">
                REF {r.repack_no ?? "?"}
                {r.order_no ? ` - Order ${r.order_no}` : ""} - {r.product}
                {r.total_cases !== null ? ` - ${r.total_cases} cases IN` : ""}
              </div>
              {cancelReason.trim() && <div className="mt-1 whitespace-pre-wrap">Reason: {cancelReason.trim()}</div>}
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setCancelling(false)} disabled={busy} className="rounded-md border border-black/20 px-3 py-1.5 text-sm">
                Keep the repack
              </button>
              <button disabled={busy || !confirmTo.trim()} onClick={sendCancellation} className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                {busy ? "Sending..." : "Cancel and send email"}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-16" onClick={() => !busy && setConfirming(false)}>
          <div className="w-full max-w-lg space-y-3 rounded-lg bg-white p-4 text-black shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold">Confirm repack REF {r.repack_no ?? "?"} with the warehouse</h3>
            <label className="block text-xs text-black/60">
              To
              <input value={confirmTo} onChange={(e) => setConfirmTo(e.target.value)} className={`${field} mt-0.5 w-full`} placeholder="warehouse@example.com, another@example.com" />
            </label>
            <label className="block text-xs text-black/60">
              Notes to add (optional)
              <textarea value={confirmNotes} onChange={(e) => setConfirmNotes(e.target.value)} rows={3} className={`${field} mt-0.5 w-full`} placeholder="e.g. Please run it tomorrow morning and hold the pallets in cooler 2." />
            </label>
            <div className="rounded border border-black/10 bg-black/[0.03] p-2 text-xs leading-relaxed">
              <div className="mb-1 font-semibold text-black/60">The email says:</div>
              <div>Confirmed - please go ahead with this repack at the price below.</div>
              <div className="mt-1">
                REF {r.repack_no ?? "?"}
                {r.order_no ? ` - Order ${r.order_no}` : ""} - {r.product}
                {r.total_cases !== null ? ` - ${r.total_cases} cases IN` : ""}
              </div>
              <div className="font-semibold">
                {money(r.price_per_case ?? 0)} per case{total !== null ? ` (${money(total)} total)` : ""}
              </div>
              {confirmNotes.trim() && <div className="mt-1 whitespace-pre-wrap">Notes: {confirmNotes.trim()}</div>}
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirming(false)} disabled={busy} className="rounded-md border border-black/20 px-3 py-1.5 text-sm">
                Cancel
              </button>
              <button disabled={busy || !confirmTo.trim()} onClick={sendConfirmation} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                {busy ? "Sending..." : "Send confirmation"}
              </button>
            </div>
          </div>
        </div>
      )}

      {naming && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-24" onClick={() => !busy && setNaming(false)}>
          <div className="w-full max-w-md space-y-3 rounded-lg bg-white p-4 text-black shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold">Name this repack</h3>
            <p className="text-xs text-black/60">
              REF {r.repack_no ?? "?"}
              {r.order_no ? ` - order ${r.order_no}` : ""} - {r.product}. Give the repack action a name so it is labeled correctly in the log.
            </p>
            <input
              autoFocus
              list={`repack-names-${r.id}`}
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveWithName();
              }}
              placeholder="e.g. Dump decay and repack"
              className={`${field} w-full`}
            />
            <datalist id={`repack-names-${r.id}`}>
              {NAME_SUGGESTIONS.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
            {price.trim() !== "" && <p className="text-xs text-black/60">Price: {money(Number(price))} per case.</p>}
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setNaming(false)} disabled={busy} className="rounded-md border border-black/20 px-3 py-1.5 text-sm">
                Cancel
              </button>
              <button disabled={busy || !nameDraft.trim()} onClick={saveWithName} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
