"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { sendScare } from "@/app/scare/actions";
import { formatTimestamp } from "@/lib/dates";
import { CAT_DEFAULT_EFFECTS, CAT_DEFAULT_SECONDS, CAT_EFFECTS, CAT_MAX_SECONDS, CAT_MIN_SECONDS, type CatEffect } from "@/lib/catEffects";

export interface ScarePerson {
  id: string;
  label: string;
}
export interface ScareRow {
  id: string;
  who: string;
  createdAt: string;
  shownAt: string | null;
  kind: string;
}

export default function ScareClient({ people, recent, notSetUp }: { people: ScarePerson[]; recent: ScareRow[]; notSetUp: boolean }) {
  const router = useRouter();
  const [userId, setUserId] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [seconds, setSeconds] = useState(CAT_DEFAULT_SECONDS);
  const [effects, setEffects] = useState<CatEffect[]>(CAT_DEFAULT_EFFECTS);
  const toggle = (k: CatEffect) => setEffects((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));

  function sendCat() {
    const who = people.find((p) => p.id === userId)?.label ?? "them";
    startTransition(async () => {
      const res = await sendScare(userId, { seconds, effects });
      if ("error" in res) {
        setMsg({ ok: false, text: res.error });
        return;
      }
      setMsg({ ok: true, text: `Cat sent. ${who} gets it within a few seconds if they have HOPS open.` });
      router.refresh();
    });
  }

  function previewCat() {
    window.dispatchEvent(new CustomEvent("hops-cat", { detail: { durationMs: seconds * 1000, effects } }));
  }

  function scare() {
    const who = people.find((p) => p.id === userId)?.label ?? "them";
    startTransition(async () => {
      const res = await sendScare(userId);
      if ("error" in res) {
        setMsg({ ok: false, text: res.error });
        return;
      }
      setMsg({ ok: true, text: `Sent. ${who} gets it within a few seconds if they have HOPS open.` });
      router.refresh();
    });
  }

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Scare</h1>
        <p className="text-sm text-black/60 dark:text-white/60">
          Pick someone and a huge jump scare (with a screech) lands on their screen while they&apos;re using HOPS. It shows once, goes away by itself after a few
          seconds, and they can tap it or press Esc to close it. If they don&apos;t have HOPS open it is dropped after 15 minutes.
        </p>
      </div>

      {notSetUp && <p className="rounded-md bg-amber-100 p-3 text-sm text-amber-900">Scare isn&apos;t set up yet - run migration 170 in the Supabase SQL Editor.</p>}

      <div className="space-y-3 rounded-lg border border-black/10 p-4 dark:border-white/10">
        <label className="block text-sm font-medium">
          Who gets scared?
          <select
            value={userId}
            onChange={(e) => {
              setUserId(e.target.value);
              setMsg(null);
            }}
            className="mt-1 block w-full rounded-md border border-black/15 bg-white px-3 py-2 text-sm dark:border-white/15 dark:bg-neutral-900"
          >
            <option value="">Select a person…</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={scare}
          disabled={!userId || pending || notSetUp}
          className="w-full rounded-lg bg-red-600 px-4 py-4 text-xl font-black tracking-wide text-white shadow hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {pending ? "Sending…" : "😱 SCARE THEM"}
        </button>
        {msg && <p className={`text-sm ${msg.ok ? "text-green-700 dark:text-green-400" : "text-red-600"}`}>{msg.text}</p>}
      </div>

      <div className="space-y-3 rounded-lg border border-black/10 p-4 dark:border-white/10">
        <div>
          <h2 className="text-lg font-bold">😺 Oo-ee-aa cat</h2>
          <p className="text-xs text-black/60 dark:text-white/60">
            A spinning cat sings oo-ee-aa on their screen (it uses the person picked above). Choose how long it stays and the effects. Tap or Esc closes it. To use a real
            cat GIF and song instead, put them in the app&apos;s public/oiia folder as cat.gif and oiia.mp3.
          </p>
        </div>
        <label className="block text-sm font-medium">
          How long: {seconds} seconds
          <input type="range" min={CAT_MIN_SECONDS} max={CAT_MAX_SECONDS} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} className="mt-1 block w-full" />
        </label>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
          {CAT_EFFECTS.map((e) => (
            <label key={e.key} className="flex items-center gap-2">
              <input type="checkbox" checked={effects.includes(e.key)} onChange={() => toggle(e.key)} />
              {e.label}
            </label>
          ))}
        </div>
        <div className="flex gap-2">
          <button onClick={sendCat} disabled={!userId || pending || notSetUp} className="flex-1 rounded-lg bg-orange-500 px-4 py-3 text-lg font-black text-white shadow hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-40">
            {pending ? "Sending…" : "🐱 SEND THE CAT"}
          </button>
          <button onClick={previewCat} className="rounded-lg border border-black/20 px-4 py-3 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
            Preview on my screen
          </button>
        </div>
      </div>

      {recent.length > 0 && (
        <div>
          <h2 className="mb-1 text-sm font-semibold">Recent scares</h2>
          <ul className="divide-y divide-black/10 rounded-lg border border-black/10 text-sm dark:divide-white/10 dark:border-white/10">
            {recent.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0 truncate">{r.who}{r.kind === "cat" ? " 🐱" : ""}</span>
                <span className="shrink-0 text-xs text-black/60 dark:text-white/60">
                  {formatTimestamp(r.createdAt)} · {r.shownAt ? "✅ seen" : "⏳ not seen yet"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
