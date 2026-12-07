"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { REPACK_WAREHOUSES, sumQty, type RepackTag } from "@/lib/repackRequests";
import { sendRepackRequest } from "./actions";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1.5 text-sm text-black placeholder:text-black/40";
const label = "block space-y-0.5 text-xs font-medium text-black/60 dark:text-white/60";
const emptyTag = (): { tag: string; document: string; description: string; size: string; qty: string } => ({ tag: "", document: "", description: "", size: "", qty: "" });

const toNum = (v: string): number | null => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));

// "New repack request": enter how the repack should be done and HOPS emails it to the warehouse, saves it under
// Repack requests, and the warehouse's price reply is added to it automatically.
export default function NewRepackRequest({ defaultTo }: { defaultTo: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(() => {
    const last = defaultTo.split(/[,;\s]+/).filter(Boolean).sort().join(",");
    const match = REPACK_WAREHOUSES.find((w) => [...w.emails].sort().join(",") === last);
    return (match ?? REPACK_WAREHOUSES[0]).emails.join(", ");
  });
  const [product, setProduct] = useState("");
  const [repackNo, setRepackNo] = useState("");
  const [orderNo, setOrderNo] = useState("");
  const [tags, setTags] = useState([emptyTag()]);
  const [totalCases, setTotalCases] = useState("");
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const parsedTags: RepackTag[] = tags.map((t) => ({ tag: t.tag.trim(), document: t.document.trim(), description: t.description.trim(), size: t.size.trim(), qty: toNum(t.qty) }));
  const tagSum = sumQty(parsedTags, "qty");

  function patchTag(i: number, patch: Partial<ReturnType<typeof emptyTag>>) {
    setTags((prev) => prev.map((t, n) => (n === i ? { ...t, ...patch } : t)));
  }

  function reset() {
    setProduct("");
    setRepackNo("");
    setOrderNo("");
    setTags([emptyTag()]);
    setTotalCases("");
    setInstructions("");
    setError(null);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const result = await sendRepackRequest({ to, product, repackNo, orderNo, tags: parsedTags, totalCases: toNum(totalCases), instructions });
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setSent(`Sent to ${result.sentTo.join(", ")}. It's listed below; the warehouse's price will be added when they reply.`);
      setOpen(false);
      reset();
      router.refresh();
    } catch {
      setError("Couldn't send that - try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => { setSent(null); setOpen(true); }} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">
          + New repack request
        </button>
        {sent && <span className="text-xs text-green-700 dark:text-green-400">{sent}</span>}
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-10" onClick={() => !busy && setOpen(false)}>
          <div className="w-full max-w-3xl space-y-4 rounded-xl bg-white p-5 text-black shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div>
              <h2 className="text-lg font-bold">New repack request</h2>
              <p className="text-xs text-black/60">Fill this in and HOPS emails it to the warehouse (you are copied). Their price reply is added to the request on this page.</p>
            </div>

            <label className={label}>
              Send to
              <select className={field} value={to} onChange={(e) => setTo(e.target.value)}>
                {REPACK_WAREHOUSES.map((w) => (
                  <option key={w.name} value={w.emails.join(", ")}>
                    {w.name}
                  </option>
                ))}
              </select>
              <span className="block text-[11px] font-normal text-black/50">{to.split(", ").join("; ")}</span>
            </label>

            <div className="grid gap-3 sm:grid-cols-3">
              <label className={`${label} sm:col-span-3`}>
                What is being repacked
                <input className={field} value={product} onChange={(e) => setProduct(e.target.value)} placeholder="e.g. 25lb Bell quality" />
              </label>
              <label className={label}>
                Repack # (REF from iSolve)
                <input className={field} value={repackNo} onChange={(e) => setRepackNo(e.target.value)} placeholder="e.g. 1840" inputMode="numeric" />
              </label>
              <label className={label}>
                Order # it loads on (optional)
                <input className={field} value={orderNo} onChange={(e) => setOrderNo(e.target.value)} placeholder="e.g. 0036283" />
              </label>
              <label className={label}>
                Total cases {tagSum !== null ? "(from the tags)" : ""}
                <input className={field} value={tagSum !== null ? String(tagSum) : totalCases} disabled={tagSum !== null} onChange={(e) => setTotalCases(e.target.value)} inputMode="numeric" />
              </label>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-black/60">Tags being repacked</p>
              <div className="hidden grid-cols-[1fr_1fr_1.4fr_.8fr_.7fr_24px] gap-2 text-[11px] font-medium text-black/50 sm:grid">
                <span>Tag</span>
                <span>Document</span>
                <span>Description</span>
                <span>Size</span>
                <span>Cases</span>
                <span />
              </div>
              {tags.map((t, i) => (
                <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1.4fr_.8fr_.7fr_24px]">
                  <input className={field} value={t.tag} onChange={(e) => patchTag(i, { tag: e.target.value })} placeholder="Tag" aria-label="Tag" />
                  <input className={field} value={t.document} onChange={(e) => patchTag(i, { document: e.target.value })} placeholder="Document" aria-label="Document" />
                  <input className={field} value={t.description} onChange={(e) => patchTag(i, { description: e.target.value })} placeholder="Description" aria-label="Description" />
                  <input className={field} value={t.size} onChange={(e) => patchTag(i, { size: e.target.value })} placeholder="Size" aria-label="Size" />
                  <input className={field} value={t.qty} onChange={(e) => patchTag(i, { qty: e.target.value })} placeholder="Cases" inputMode="numeric" aria-label="Cases" />
                  <button
                    onClick={() => setTags((prev) => (prev.length === 1 ? [emptyTag()] : prev.filter((_, n) => n !== i)))}
                    aria-label="Remove tag"
                    className="text-black/40 hover:text-red-600"
                  >
                    ×
                  </button>
                </div>
              ))}
              <button onClick={() => setTags((prev) => [...prev, emptyTag()])} className="rounded-md border border-black/20 px-2.5 py-1 text-xs font-medium hover:bg-black/5">
                + Add tag
              </button>
            </div>

            <label className={label}>
              How should it be repacked? (what to remove or dump, what must not change, when)
              <textarea className={field} rows={4} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. Remove all decay and re-pack into 25lb cartons. Do not change the label. Please do this first thing tomorrow." />
            </label>

            {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

            <div className="flex flex-wrap items-center gap-2">
              <button onClick={() => void submit()} disabled={busy} className="rounded-md bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50">
                {busy ? "Sending..." : "Email the warehouse"}
              </button>
              <button onClick={() => setOpen(false)} disabled={busy} className="rounded-md border border-black/20 px-4 py-2 text-sm font-medium hover:bg-black/5">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
