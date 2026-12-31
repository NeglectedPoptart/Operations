"use client";

import { useState } from "react";
import SendTimePicker from "@/components/SendTimePicker";
import { IHT_TO, type IhtState } from "@/lib/ihtTransfer";
import { approveListTransfer } from "./actions";
import type { InboundListRow } from "./InboundListClient";

// The window behind a line's IHT button.
export default function TransferApproval({ row, state, onDone, onClose }: { row: InboundListRow; state?: IhtState; onDone: (po: string, state: IhtState) => void; onClose: () => void }) {
  const ourPo = (row.document ?? "").trim();
  const [theirPo, setTheirPo] = useState((row.truck_ref ?? "").trim().replace(/^iht\s*[-#:]?\s*/i, ""));
  const [sendAt, setSendAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function approve() {
    setBusy(true);
    setError(null);
    const res = await approveListTransfer(row.id, theirPo, sendAt);
    setBusy(false);
    if ("error" in res) return setError(res.error);
    onDone(res.po, res.state);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-12" onClick={() => !busy && onClose()}>
      <div className="w-full max-w-md space-y-3 rounded-lg bg-white p-4 text-black shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-base font-bold">In-house transfer - PO {ourPo}</h3>
        {state?.at ? (
          <p className="text-sm font-medium text-green-700">
            Approved by {state.by ?? "Travis"} on {new Date(state.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}. Emailed with their PO {state.theirPo}.
          </p>
        ) : state ? (
          <p className="text-sm font-medium text-blue-700">Approval email (their PO {state.theirPo}) scheduled for {state.scheduledFor}. Cancel it on SubManagement &gt; Scheduled Emails.</p>
        ) : (
          <>
            <label className="block text-xs text-black/60">
              Their PO
              <input autoFocus value={theirPo} onChange={(e) => setTheirPo(e.target.value)} className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1 text-sm text-black" />
            </label>
            <p className="text-xs text-black/60">
              Subject: Approving transfer - Our PO {ourPo} / Their PO {theirPo.trim() || "?"}
              <br />
              To: {IHT_TO.join(", ")}
            </p>
            <SendTimePicker value={sendAt} onChange={setSendAt} disabled={busy} />
          </>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="rounded-md border border-black/20 px-3 py-1.5 text-sm">
            Close
          </button>
          {!state && (
            <button onClick={() => void approve()} disabled={busy || !theirPo.trim()} className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
              {busy ? "Sending..." : sendAt ? "Schedule Approval" : "Approve Transfer"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
