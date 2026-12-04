"use client";

import { useState } from "react";
import { getInspectionSamples, saveInspectionSamples, type InspectionSamples } from "./reportActions";

// On a saved inspection: open the sample boxes, fix a number, or add more boxes (go back later and keep adding).

const btn = "rounded-md border border-black/20 px-3 py-2 text-sm font-semibold hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10";
const input = "w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black";

export default function SamplesEditor({ inspectionId }: { inspectionId: string }) {
  const [data, setData] = useState<InspectionSamples | null>(null);
  const [samples, setSamples] = useState<Record<string, string>[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function openEditor() {
    setBusy(true);
    setMsg(null);
    try {
      const d = await getInspectionSamples(inspectionId);
      if (!d) throw new Error("Couldn't load the samples.");
      setData(d);
      setSamples(d.samples);
      setOpen(true);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Couldn't load the samples.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setMsg(null);
    const r = await saveInspectionSamples(inspectionId, samples);
    setBusy(false);
    if ("error" in r) setMsg(r.error);
    else {
      setMsg("Samples saved.");
      setOpen(false);
    }
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void openEditor()} disabled={busy} className={btn}>
          {busy ? "Opening..." : "Samples: view / add more"}
        </button>
        {msg && <span className="text-sm text-black/60 dark:text-white/60">{msg}</span>}
      </div>
    );
  }

  const fields = data?.fields ?? [];
  const setField = (i: number, key: string, value: string) => setSamples((prev) => prev.map((s, j) => (j === i ? { ...s, [key]: value } : s)));

  return (
    <div className="space-y-3 rounded-lg border border-black/10 p-3 dark:border-white/10">
      <p className="text-sm font-semibold">Samples ({samples.length})</p>
      {fields.length === 0 ? (
        <p className="text-sm text-black/50">This inspection&apos;s plan has no sample fields.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {samples.map((sample, i) => (
            <section key={i} className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border border-black/10 p-3 dark:border-white/10">
              <h3 className="col-span-2 font-bold">Sample {i + 1}</h3>
              {fields.map((f) => (
                <label key={f.key} className="block text-xs font-medium text-black/70 dark:text-white/70">
                  {f.label}
                  {f.unit && <span className="ml-1 text-black/40">({f.unit})</span>}
                  {f.type === "select" ? (
                    <select value={sample[f.key] ?? ""} onChange={(e) => setField(i, f.key, e.target.value)} className={`${input} mt-1`}>
                      <option value=""></option>
                      {(f.options ?? []).map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={f.type === "number" ? "number" : "text"}
                      inputMode={f.type === "number" ? "decimal" : undefined}
                      step={f.type === "number" ? "any" : undefined}
                      value={sample[f.key] ?? ""}
                      onChange={(e) => setField(i, f.key, e.target.value)}
                      className={`${input} mt-1`}
                    />
                  )}
                </label>
              ))}
            </section>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {fields.length > 0 && (
          <button type="button" onClick={() => setSamples((prev) => [...prev, {}])} className={btn}>
            + Add another sample box
          </button>
        )}
        <button type="button" onClick={() => void save()} disabled={busy} className={`${btn} bg-green-600 text-white hover:bg-green-700`}>
          {busy ? "Saving..." : "Save samples"}
        </button>
        <button type="button" onClick={() => setOpen(false)} disabled={busy} className="text-sm text-black/60 hover:underline dark:text-white/60">
          Cancel
        </button>
        {msg && <span className="text-sm text-red-600">{msg}</span>}
      </div>
    </div>
  );
}
