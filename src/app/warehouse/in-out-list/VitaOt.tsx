"use client";

import { useEffect, useState } from "react";
import { buildVitaJobs, VITA_NAME, type VitaJob, type VitaLine } from "@/lib/vitaOt";
import { logVitaOt, vitaOtLog } from "./actions";

// OT for Vita Cold Storage: one WhatsApp message per truck, with its paperwork attached. The share sheet takes the files
// and the message together; where it can't, WhatsApp opens with the message and the files are downloaded to drag in.

type Sent = { at: string; by: string; label: string };

function Job({ job, sent, onSent }: { job: VitaJob; sent: Sent | undefined; onSent: () => void }) {
  const [text, setText] = useState(job.text);
  const [files, setFiles] = useState<Record<string, File[]>>({});
  const [status, setStatus] = useState<string | null>(null);
  const missing = job.papers.filter((p) => !files[p]?.length);
  // Named after the truck and the paper, so they read clearly in the chat.
  const all = job.papers.flatMap((p) =>
    (files[p] ?? []).map((f, i) => new File([f], `${job.title} - ${p}${i ? ` ${i + 1}` : ""}${f.name.match(/\.[^.]+$/)?.[0] ?? ""}`.replace(/[\\/:*?"<>|]+/g, "-"), { type: f.type })),
  );
  const canShare = typeof navigator !== "undefined" && typeof navigator.canShare === "function" && all.length > 0 && navigator.canShare({ files: all });

  async function share() {
    navigator.clipboard?.writeText(text).catch(() => {});
    try {
      await navigator.share({ text, files: all });
      setStatus(null);
      onSent();
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      setStatus("Couldn't open the share sheet. Use Open WhatsApp instead.");
    }
  }

  function openWhatsapp() {
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank");
    for (const file of all) {
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
    setStatus("WhatsApp is opening with the message. Pick the group, then drag in the downloaded files.");
    onSent();
  }

  return (
    <div className={`space-y-2 rounded-lg border p-3 ${sent ? "border-green-600 bg-green-50" : "border-black/20"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className={job.sunday ? "text-red-700" : ""}>
          {job.sunday ? "SUNDAY - " : ""}
          {job.title}
        </b>
        {sent && (
          <span className="text-xs font-semibold text-green-700">
            ✓ Sent {new Date(sent.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })} by {sent.by}
          </span>
        )}
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(12, text.split("\n").length + 1)} className="w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black" />
      <div className="grid gap-2 sm:grid-cols-2">
        {job.papers.map((p) => (
          <label key={p} className="block text-xs font-semibold">
            {p} {files[p]?.length ? <span className="text-green-700">✓</span> : <span className="text-red-600">(needed)</span>}
            <input type="file" multiple accept="application/pdf,image/*" onChange={(e) => setFiles((f) => ({ ...f, [p]: [...(e.target.files ?? [])] }))} className="mt-0.5 block w-full text-xs font-normal" />
          </label>
        ))}
      </div>
      {status && <p className="text-xs text-green-800">{status}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {canShare && (
          <button onClick={() => void share()} disabled={missing.length > 0} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-40">
            Share to WhatsApp
          </button>
        )}
        <button onClick={openWhatsapp} disabled={missing.length > 0} className="rounded-md border border-green-700 px-3 py-1.5 text-sm font-semibold text-green-700 hover:bg-green-50 disabled:opacity-40">
          Open WhatsApp + download files
        </button>
        {missing.length > 0 && <span className="text-xs text-black/60">Add the {missing.join(" and ").toLowerCase()} first.</span>}
      </div>
    </div>
  );
}

export default function VitaOt({ kind, rows, listDate, book }: { kind: "inbounds" | "orders"; rows: VitaLine[]; listDate: string; book?: "erp" }) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState<Sent[]>([]);
  const jobs = buildVitaJobs(kind, rows, listDate);

  useEffect(() => {
    let live = true;
    void vitaOtLog(kind, listDate, book).then((log) => live && setSent(log));
    return () => {
      live = false;
    };
  }, [kind, listDate, book]);

  if (jobs.length === 0) return null;
  const sentFor = (job: VitaJob) => [...sent].reverse().find((s) => s.label === job.title);
  const waiting = jobs.filter((j) => !sentFor(j)).length;

  return (
    <>
      <button onClick={() => setOpen(true)} className="rounded-md bg-green-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-green-700">
        Vita OT on WhatsApp ({waiting ? `${waiting} to send` : "all sent"})
      </button>
      {/* Kept in the page while closed, so attached files are still there when it is opened again. */}
      <div className={`fixed inset-0 z-50 items-start justify-center overflow-y-auto bg-black/50 p-4 pt-12 ${open ? "flex" : "hidden"}`} onClick={() => setOpen(false)}>
        <div className="w-full max-w-xl space-y-3 rounded-lg bg-white p-4 text-left font-normal text-black shadow-xl" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold">
              {VITA_NAME} OT - {kind === "inbounds" ? "inbounds" : "outbounds"}
            </h3>
            <button onClick={() => setOpen(false)} aria-label="Close" className="text-black/50 hover:text-black">
              ✕
            </button>
          </div>
          {jobs.map((job) => (
            <Job
              key={`${job.key}|${job.text}`}
              job={job}
              sent={sentFor(job)}
              onSent={() => void logVitaOt(kind, listDate, job.title, book).then(setSent)}
            />
          ))}
        </div>
      </div>
    </>
  );
}
