"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import SendTimePicker from "@/components/SendTimePicker";
import type { EmailGroup } from "@/lib/emailGroups";
import { emailOldAge, type OldAgeEmailWhat } from "./emailActions";

// The picture is drawn at twice its size so it stays sharp; the email shows it at this fraction.
const DRAW_SCALE = 2;

export default function EmailOldAge({
  groups,
  hasCashList,
  renderImage,
  onClose,
}: {
  groups: EmailGroup[];
  hasCashList: boolean;
  renderImage: (what: OldAgeEmailWhat) => Promise<Blob>;
  onClose: () => void;
}) {
  const [what, setWhat] = useState<OldAgeEmailWhat>("all");
  const [groupId, setGroupId] = useState((groups.find((g) => g.name === "HBI Sales") ?? groups[0])?.id ?? "");
  const [note, setNote] = useState("");
  const [sendAt, setSendAt] = useState("");
  const [picture, setPicture] = useState<{ what: OldAgeEmailWhat; blob: Blob; url: string; width: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ error: boolean; text: string } | null>(null);
  const group = groups.find((g) => g.id === groupId);
  const ready = picture?.what === what;

  useEffect(() => {
    let gone = false;
    let url = "";
    renderImage(what)
      .then(async (blob) => {
        const bitmap = await createImageBitmap(blob);
        if (gone) return;
        url = URL.createObjectURL(blob);
        setPicture({ what, blob, url, width: bitmap.width / DRAW_SCALE });
      })
      .catch(() => !gone && setResult({ error: true, text: "Could not create the picture - close this and try again." }));
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
    // Drawn once per choice; the list behind the window doesn't change while it's open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [what]);

  async function send() {
    if (!picture || !ready) return;
    setBusy(true);
    setResult(null);
    const form = new FormData();
    form.set("image", picture.blob, "old-age.png");
    form.set("width", String(picture.width));
    form.set("what", what);
    form.set("groupId", groupId);
    form.set("note", note);
    form.set("sendAt", sendAt);
    try {
      const res = await emailOldAge(form);
      setResult("error" in res ? { error: true, text: res.error } : { error: false, text: res.message });
    } catch {
      setResult({ error: true, text: "The email didn't send - try again." });
    }
    setBusy(false);
  }

  const sent = result !== null && !result.error;
  const choice = (value: OldAgeEmailWhat, label: string, disabled = false) => (
    <button
      type="button"
      disabled={disabled || busy || sent}
      onClick={() => setWhat(value)}
      className={`rounded-md border px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${what === value ? "border-green-600 bg-green-600 text-white" : "border-black/20 dark:border-white/20"}`}
    >
      {label}
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col gap-3 overflow-y-auto rounded-lg border border-black/10 bg-white p-4 text-black dark:border-white/10 dark:bg-neutral-900 dark:text-white">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">Email Old Age</h2>
          <button onClick={onClose} className="text-sm font-medium hover:underline">
            Close
          </button>
        </div>
        <div className="flex gap-2">
          {choice("all", "Whole Old Age")}
          {choice("cash", "Cash List only", !hasCashList)}
        </div>
        <label className="block text-sm">
          Send to
          <select value={groupId} disabled={busy || sent} onChange={(e) => setGroupId(e.target.value)} className="mt-1 w-full rounded-md border border-black/20 bg-white px-2 py-1.5 text-black dark:border-white/20">
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <p className="text-xs text-black/60 dark:text-white/60">
          {group ? group.emails.join(", ") : "No email groups yet."}{" "}
          <Link href="/database/email-groups" className="font-medium text-green-600 hover:underline">
            Manage groups
          </Link>
        </p>
        <textarea value={note} disabled={busy || sent} onChange={(e) => setNote(e.target.value)} placeholder="Message above the picture (optional)" rows={2} className="rounded-md border border-black/20 bg-transparent px-2 py-1.5 text-sm dark:border-white/20" />
        <div className="max-h-72 min-h-24 overflow-auto rounded border border-black/10 bg-neutral-100 dark:border-white/10">
          {ready && picture ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={picture.url} alt="What will be sent" className="w-full" />
          ) : (
            <p className="p-4 text-center text-sm text-black/50">Drawing the picture...</p>
          )}
        </div>
        <SendTimePicker value={sendAt} onChange={setSendAt} disabled={busy || sent} />
        {result && <p className={`text-sm font-medium ${result.error ? "text-red-600" : "text-green-600"}`}>{result.text}</p>}
        {!sent && (
          <button onClick={send} disabled={busy || !ready || !group} className="rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60">
            {busy ? "Sending..." : sendAt ? "Schedule email" : "Send email"}
          </button>
        )}
      </div>
    </div>
  );
}
