"use client";

import { useEffect, useState } from "react";
import SendTimePicker from "@/components/SendTimePicker";
import type { EmailGroup } from "@/lib/emailGroups";
import { COLOURS, type Colour } from "@/lib/listEmail";
import { listEmailGroups, previewListEmail, sendListEmail, type ListEmailInput } from "./emailActions";

const COLOUR_LABEL: Record<Colour, string> = { yellow: "Yellow", green: "Green", black: "Black", none: "No colour" };
const DOT: Record<Colour, string> = { yellow: "bg-yellow-400", green: "bg-green-500", black: "bg-black", none: "bg-white" };

// The button and window that email the day's breakdown to email groups. Only rendered for the Supreme account.
export default function ListEmail({ listDate }: { listDate: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">
        Email breakdown
      </button>
      {open && <ListEmailWindow listDate={listDate} onClose={() => setOpen(false)} />}
    </>
  );
}

function ListEmailWindow({ listDate, onClose }: { listDate: string; onClose: () => void }) {
  const [groups, setGroups] = useState<EmailGroup[] | null>(null);
  const [input, setInput] = useState<ListEmailInput>({ listDate, orders: true, inbounds: true, colours: [...COLOURS], tomorrow: true, shipped: true, groupIds: [], message: "", sendAt: "" });
  const [preview, setPreview] = useState<{ subject: string; html: string; count: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ListEmailInput>) => setInput((p) => ({ ...p, ...patch }));
  const flip = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  useEffect(() => {
    void listEmailGroups().then((res) => ("error" in res ? setError(res.error) : setGroups(res.groups)));
  }, []);

  // The preview follows every choice (a moment after the last change, so typing doesn't ask on every letter).
  const { orders, inbounds, colours, tomorrow, shipped, message } = input;
  useEffect(() => {
    let stale = false;
    const t = setTimeout(async () => {
      const res = await previewListEmail({ listDate, orders, inbounds, colours, tomorrow, shipped, message, groupIds: [] });
      if (stale) return;
      if ("error" in res) {
        setPreview(null);
        setError(res.error);
      } else {
        setError(null);
        setPreview(res);
      }
    }, 400);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [listDate, orders, inbounds, colours, tomorrow, shipped, message]);

  const recipients = [...new Set((groups ?? []).filter((g) => input.groupIds.includes(g.id)).flatMap((g) => g.emails))];

  async function send() {
    setBusy(true);
    setError(null);
    const res = await sendListEmail(input);
    setBusy(false);
    if ("error" in res) setError(res.error);
    else setDone(res.scheduledFor ? `Scheduled for ${res.scheduledFor}.` : `Sent to ${res.sentTo.join(", ")}.`);
  }

  const check = (label: React.ReactNode, checked: boolean, onChange: () => void) => (
    <label className="flex cursor-pointer items-center gap-1.5">
      <input type="checkbox" checked={checked} onChange={onChange} className="h-4 w-4" />
      {label}
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-10" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-label="Email breakdown" className="w-full max-w-4xl space-y-3 rounded-lg bg-white p-4 text-sm text-black shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-base font-bold">Email breakdown</h3>
        {done ? (
          <>
            <p className="font-medium text-green-700">{done}</p>
            <div className="flex justify-end">
              <button onClick={onClose} className="rounded-md border border-black/20 px-3 py-1.5">
                Close
              </button>
            </div>
          </>
        ) : (
          <>
            <div>
              <div className="mb-1 text-xs font-semibold text-black/60">Send to</div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {groups === null ? <span className="text-black/50">Loading groups...</span> : groups.length === 0 ? <span className="text-black/50">No groups yet - add one in Database &gt; Email Groups.</span> : groups.map((g) => <span key={g.id}>{check(g.name, input.groupIds.includes(g.id), () => set({ groupIds: flip(input.groupIds, g.id) }))}</span>)}
              </div>
              {recipients.length > 0 && <div className="mt-1 break-words text-xs text-black/50">{recipients.join(", ")}</div>}
            </div>
            <div className="flex flex-wrap gap-x-8 gap-y-2">
              <div>
                <div className="mb-1 text-xs font-semibold text-black/60">Lists</div>
                <div className="flex gap-4">
                  {check("Orders", orders, () => set({ orders: !orders }))}
                  {check("Inbounds", inbounds, () => set({ inbounds: !inbounds }))}
                </div>
              </div>
              <div>
                <div className="mb-1 text-xs font-semibold text-black/60">Colours</div>
                <div className="flex flex-wrap items-center gap-3">
                  {COLOURS.map((c) => (
                    <span key={c}>
                      {check(
                        <span className="flex items-center gap-1">
                          <span className={`h-3.5 w-3.5 rounded-full border border-black/30 ${DOT[c]}`} />
                          {COLOUR_LABEL[c]}
                        </span>,
                        colours.includes(c),
                        () => set({ colours: flip(colours, c) }),
                      )}
                    </span>
                  ))}
                  <button onClick={() => set({ colours: [...COLOURS] })} className="text-xs font-medium text-blue-700 hover:underline">
                    Everything
                  </button>
                </div>
              </div>
              <div>
                <div className="mb-1 text-xs font-semibold text-black/60">Also include</div>
                <div className="flex gap-4">
                  {check("For tomorrow", tomorrow, () => set({ tomorrow: !tomorrow }))}
                  {check("Shipped", shipped, () => set({ shipped: !shipped }))}
                </div>
              </div>
            </div>
            <label className="block text-xs text-black/60">
              Message (optional)
              <textarea value={message} onChange={(e) => set({ message: e.target.value })} rows={2} className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1 text-sm text-black" />
            </label>
            <div>
              <div className="mb-1 text-xs font-semibold text-black/60">{preview ? `Preview - ${preview.subject} (${preview.count} line${preview.count === 1 ? "" : "s"})` : "Preview"}</div>
              <iframe title="Email preview" sandbox="" srcDoc={preview?.html ?? ""} className="h-[22rem] w-full rounded border border-black/20 bg-white" />
            </div>
            <SendTimePicker value={input.sendAt ?? ""} onChange={(v) => set({ sendAt: v })} disabled={busy} />
            {input.sendAt && <p className="text-xs text-black/50">A scheduled email goes out as the list looks now.</p>}
            {error && <p className="text-red-600">{error}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={onClose} disabled={busy} className="rounded-md border border-black/20 px-3 py-1.5">
                Cancel
              </button>
              <button disabled={busy || recipients.length === 0 || !preview || preview.count === 0} onClick={() => void send()} className="rounded-md bg-green-600 px-3 py-1.5 font-medium text-white disabled:opacity-50">
                {busy ? (input.sendAt ? "Scheduling..." : "Sending...") : input.sendAt ? "Schedule the email" : "Send now"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
