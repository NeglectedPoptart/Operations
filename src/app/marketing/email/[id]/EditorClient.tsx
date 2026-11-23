"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmProvider";
import { formatTimestamp } from "@/lib/dates";
import { createClient } from "@/lib/supabase/client";
import { applyMerge, BLOCK_LABELS, emptyItem, ensureCompliance, newBlock, renderBlocks, SAMPLE_VARS, type Block, type BlockType, type ColumnItem } from "@/lib/mail/blocks";
import type { Progress } from "@/lib/mail/send";
import { continueCampaign, countAudience, duplicateCampaign, launchCampaign, retryFailed, saveCampaign, sendTestEmail, unscheduleCampaign, type CampaignFields } from "../actions";

export interface EditorCampaign {
  id: string;
  name: string;
  subject: string;
  preview_text: string;
  from_name: string;
  reply_to: string;
  mode: "blocks" | "html";
  blocks: Block[];
  html: string;
  audience_tags: string[];
  status: "draft" | "scheduled" | "sending" | "sent" | "failed";
  scheduled_at: string | null;
  sent_at: string | null;
  total_count: number;
}

export interface EditorReport {
  stats: { sent: number; failed: number; bounced: number; opened: number; clicked: number; unsubscribed: number };
  topLinks: [string, number][];
  failed: { email: string; error: string | null }[];
}

const input = "w-full rounded border border-gray-300 bg-white px-2 py-1.5 text-sm text-black disabled:bg-gray-100";
const primary = "rounded bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50";
const secondary = "rounded border border-black/20 px-3 py-2 text-sm font-medium hover:bg-black/5 disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/10";
const card = "rounded-lg border border-black/10 p-4 dark:border-white/10";
const label = "block text-xs font-semibold uppercase tracking-wide text-black/60 dark:text-white/60";

// Big phone photos are far too heavy for an email - shrink them before they go up. PNGs that are already small
// (a price sheet) are left exactly as they are so the text stays sharp.
async function prepareImage(file: File): Promise<{ blob: Blob; ext: string; type: string }> {
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
  if (file.type === "image/gif" || (file.type === "image/png" && file.size <= 1_500_000)) return { blob: file, ext, type: file.type };
  try {
    const bitmap = await createImageBitmap(file);
    const maxW = 1400;
    const scale = Math.min(1, maxW / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.88));
    if (blob) return { blob, ext: "jpg", type: "image/jpeg" };
  } catch {
    // fall through to the original
  }
  return { blob: file, ext, type: file.type || "image/jpeg" };
}

function ImageField({ value, onChange, onError }: { value: string; onChange: (url: string) => void; onError: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(file: File) {
    setBusy(true);
    try {
      const { blob, ext, type } = await prepareImage(file);
      const path = `email/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const supabase = createClient();
      const { error } = await supabase.storage.from("marketing-assets").upload(path, blob, { contentType: type, cacheControl: "31536000" });
      if (error) throw new Error(error.message);
      onChange(supabase.storage.from("marketing-assets").getPublicUrl(path).data.publicUrl);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="flex items-center gap-2">
      {value ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={value} alt="" className="h-12 w-16 shrink-0 rounded border border-black/10 object-cover" />
      ) : (
        <div className="flex h-12 w-16 shrink-0 items-center justify-center rounded border border-dashed border-black/20 text-[10px] text-black/40">No picture</div>
      )}
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      <button type="button" className={secondary} disabled={busy} onClick={() => fileRef.current?.click()}>
        {busy ? "Uploading..." : value ? "Replace" : "Upload picture"}
      </button>
      {value && (
        <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => onChange("")}>
          Remove
        </button>
      )}
    </div>
  );
}

function pct(n: number, of: number): string {
  return of > 0 ? `${((n / of) * 100).toFixed(1)}%` : "-";
}

export default function EditorClient({
  campaign,
  tagCounts,
  subscribed,
  sendingReady,
  defaultTestEmail,
  report,
}: {
  campaign: EditorCampaign;
  tagCounts: Record<string, number>;
  subscribed: number;
  sendingReady: boolean;
  defaultTestEmail: string;
  report: EditorReport | null;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [f, setF] = useState<CampaignFields>({
    name: campaign.name,
    subject: campaign.subject,
    preview_text: campaign.preview_text,
    from_name: campaign.from_name,
    reply_to: campaign.reply_to,
    mode: campaign.mode,
    blocks: campaign.blocks ?? [],
    html: campaign.html,
    audience_tags: campaign.audience_tags ?? [],
  });
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [testTo, setTestTo] = useState(defaultTestEmail);
  const [scheduleAt, setScheduleAt] = useState("");
  const [tagAudience, setTagAudience] = useState<number | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [wide, setWide] = useState(true);
  const resumed = useRef(false);

  const locked = campaign.status === "sent" || campaign.status === "sending";
  const tagNames = Object.keys(tagCounts).sort((a, b) => a.localeCompare(b));

  function set<K extends keyof CampaignFields>(key: K, value: CampaignFields[K]) {
    setF((cur) => ({ ...cur, [key]: value }));
    setDirty(true);
  }

  function setBlocks(blocks: Block[]) {
    set("blocks", blocks);
  }

  function patchBlock(id: string, patch: Partial<Block>) {
    setBlocks(f.blocks.map((b) => (b.id === id ? ({ ...b, ...patch } as Block) : b)));
  }

  function move(index: number, dir: -1 | 1) {
    const next = [...f.blocks];
    const j = index + dir;
    if (j < 0 || j >= next.length) return;
    [next[index], next[j]] = [next[j], next[index]];
    setBlocks(next);
  }

  const tagKey = f.audience_tags.join("|");
  useEffect(() => {
    if (f.audience_tags.length === 0) return;
    let live = true;
    countAudience(f.audience_tags).then((n) => live && setTagAudience(n));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagKey]);
  const audience = f.audience_tags.length === 0 ? subscribed : (tagAudience ?? subscribed);

  const previewHtml = useMemo(() => {
    const compiled = f.mode === "html" ? ensureCompliance(f.html) : renderBlocks(f.blocks, f.preview_text, f.subject);
    return applyMerge(compiled, SAMPLE_VARS);
  }, [f.mode, f.html, f.blocks, f.preview_text, f.subject]);

  async function save(): Promise<boolean> {
    setBusy("save");
    const r = await saveCampaign(campaign.id, f);
    setBusy(null);
    if ("error" in r) {
      setNotice({ kind: "err", text: r.error });
      return false;
    }
    setDirty(false);
    setNotice({ kind: "ok", text: "Saved." });
    return true;
  }

  async function test() {
    setBusy("test");
    setNotice(null);
    const r = await sendTestEmail(f, testTo);
    setBusy(null);
    setNotice("error" in r ? { kind: "err", text: r.error } : { kind: "ok", text: r.message ?? "Test sent." });
  }

  // Keeps a campaign moving and shows progress. Safe to leave and come back - reopening resumes it.
  async function drive(first?: Progress) {
    let p = first ?? null;
    let stalls = 0;
    setBusy("send");
    for (;;) {
      if (p && (p.status !== "sending" || p.queued === 0)) break;
      const before = p ? p.sent + p.failed : -1;
      const r = await continueCampaign(campaign.id);
      if ("error" in r) {
        setNotice({ kind: "err", text: r.error });
        break;
      }
      p = r.progress ?? null;
      setProgress(p);
      if (p && p.sent + p.failed === before && ++stalls >= 3) {
        setNotice({ kind: "err", text: "Sending isn't making progress - check the email service connection, then reopen this page to continue." });
        break;
      }
    }
    setBusy(null);
    router.refresh();
  }

  useEffect(() => {
    if (campaign.status === "sending" && !resumed.current) {
      resumed.current = true;
      void drive();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function sendNow() {
    if (!(await save())) return;
    if (!(await confirm(`Send "${f.subject || f.name}" to ${audience.toLocaleString()} ${audience === 1 ? "person" : "people"} now? This can't be undone.`))) return;
    setBusy("send");
    setNotice(null);
    const r = await launchCampaign(campaign.id, null);
    if ("error" in r) {
      setBusy(null);
      setNotice({ kind: "err", text: r.error });
      return;
    }
    setProgress(r.progress ?? null);
    await drive(r.progress);
  }

  async function schedule() {
    if (!scheduleAt) {
      setNotice({ kind: "err", text: "Pick a date and time first." });
      return;
    }
    if (!(await save())) return;
    setBusy("schedule");
    const r = await launchCampaign(campaign.id, new Date(scheduleAt).toISOString());
    setBusy(null);
    if ("error" in r) setNotice({ kind: "err", text: r.error });
    else {
      setNotice({ kind: "ok", text: "Scheduled." });
      router.refresh();
    }
  }

  async function unschedule() {
    setBusy("schedule");
    const r = await unscheduleCampaign(campaign.id);
    setBusy(null);
    if ("error" in r) setNotice({ kind: "err", text: r.error });
    else router.refresh();
  }

  async function duplicate() {
    setBusy("dup");
    const r = await duplicateCampaign(campaign.id);
    setBusy(null);
    if ("error" in r) setNotice({ kind: "err", text: r.error });
    else router.push(`/marketing/email/${r.id}`);
  }

  async function retry() {
    setBusy("send");
    const r = await retryFailed(campaign.id);
    if ("error" in r) {
      setBusy(null);
      setNotice({ kind: "err", text: r.error });
      return;
    }
    await drive();
  }

  const imgErr = (msg: string) => setNotice({ kind: "err", text: msg });

  function renderBlockEditor(b: Block, index: number) {
    return (
      <div key={b.id} className="rounded-lg border border-black/15 bg-white/50 p-3 dark:border-white/15 dark:bg-white/5">
        <div className="mb-2 flex items-center gap-2">
          <span className="text-sm font-bold">{BLOCK_LABELS[b.type]}</span>
          <span className="ml-auto flex gap-1">
            <button type="button" className="rounded border border-black/20 px-2 text-sm hover:bg-black/5 disabled:opacity-30" disabled={index === 0} onClick={() => move(index, -1)} aria-label="Move up">
              ↑
            </button>
            <button type="button" className="rounded border border-black/20 px-2 text-sm hover:bg-black/5 disabled:opacity-30" disabled={index === f.blocks.length - 1} onClick={() => move(index, 1)} aria-label="Move down">
              ↓
            </button>
            <button type="button" className="rounded border border-red-300 px-2 text-sm text-red-600 hover:bg-red-50" onClick={() => setBlocks(f.blocks.filter((x) => x.id !== b.id))} aria-label="Remove">
              ✕
            </button>
          </span>
        </div>
        {b.type === "header" && (
          <div>
            <span className={label}>Logo</span>
            <ImageField value={b.logoUrl} onChange={(url) => patchBlock(b.id, { logoUrl: url })} onError={imgErr} />
          </div>
        )}
        {b.type === "heading" && (
          <div className="space-y-2">
            <label className="block">
              <span className={label}>Small gold line above (optional)</span>
              <input className={input} value={b.eyebrow} onChange={(e) => patchBlock(b.id, { eyebrow: e.target.value })} placeholder="LETTUCE, NEW SEASON" />
            </label>
            <label className="block">
              <span className={label}>Headline</span>
              <input className={input} value={b.title} onChange={(e) => patchBlock(b.id, { title: e.target.value })} placeholder="Five lettuces. One label. Packed in León." />
            </label>
          </div>
        )}
        {b.type === "image" && (
          <div className="space-y-2">
            <ImageField value={b.url} onChange={(url) => patchBlock(b.id, { url })} onError={imgErr} />
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block">
                <span className={label}>Describe the picture</span>
                <input className={input} value={b.alt} onChange={(e) => patchBlock(b.id, { alt: e.target.value })} placeholder="FOB price sheet" />
              </label>
              <label className="block">
                <span className={label}>Clicking it opens (optional)</span>
                <input className={input} value={b.link} onChange={(e) => patchBlock(b.id, { link: e.target.value })} placeholder="https://" />
              </label>
            </div>
          </div>
        )}
        {b.type === "text" && (
          <label className="block">
            <span className={label}>Text</span>
            <textarea className={`${input} min-h-28`} value={b.text} onChange={(e) => patchBlock(b.id, { text: e.target.value })} placeholder="Leave a blank line between paragraphs. **bold**, [link text](https://...) and {{first_name}} work." />
          </label>
        )}
        {b.type === "columns" && (
          <div className="space-y-3">
            {b.items.map((it, i) => {
              const update = (patch: Partial<ColumnItem>) => patchBlock(b.id, { items: b.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) } as Partial<Block>);
              return (
                <div key={i} className="rounded border border-black/10 p-2 dark:border-white/10">
                  <div className="mb-1 flex items-center">
                    <span className="text-xs font-semibold">Card {i + 1}</span>
                    <button type="button" className="ml-auto text-xs text-red-600 hover:underline" onClick={() => patchBlock(b.id, { items: b.items.filter((_, j) => j !== i) } as Partial<Block>)}>
                      Remove card
                    </button>
                  </div>
                  <ImageField value={it.imageUrl} onChange={(url) => update({ imageUrl: url })} onError={imgErr} />
                  <input className={`${input} mt-2`} value={it.title} onChange={(e) => update({ title: e.target.value })} placeholder="Title (Iceberg)" />
                  <textarea className={`${input} mt-2 min-h-16`} value={it.text} onChange={(e) => update({ text: e.target.value })} placeholder="Short description" />
                </div>
              );
            })}
            <button type="button" className={secondary} onClick={() => patchBlock(b.id, { items: [...b.items, emptyItem()] } as Partial<Block>)}>
              + Add card
            </button>
          </div>
        )}
        {b.type === "button" && (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className={label}>Button text</span>
              <input className={input} value={b.label} onChange={(e) => patchBlock(b.id, { label: e.target.value })} />
            </label>
            <label className="block">
              <span className={label}>Opens (link or mailto:)</span>
              <input className={input} value={b.url} onChange={(e) => patchBlock(b.id, { url: e.target.value })} />
            </label>
            <label className="block sm:col-span-2">
              <span className={label}>Small line under the button</span>
              <input className={input} value={b.note} onChange={(e) => patchBlock(b.id, { note: e.target.value })} />
            </label>
          </div>
        )}
        {b.type === "divider" && <p className="text-xs text-black/50 dark:text-white/50">A thin line between sections.</p>}
      </div>
    );
  }

  const s = report?.stats;

  return (
    <div className="mt-3 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold">{f.name || "Untitled campaign"}</h1>
        <span className="rounded bg-black/10 px-2 py-0.5 text-xs font-semibold capitalize dark:bg-white/15">{campaign.status}</span>
        {dirty && !locked && <span className="text-xs font-medium text-amber-700">Unsaved changes</span>}
        <span className="ml-auto flex gap-2">
          <button className={secondary} disabled={busy !== null} onClick={duplicate}>
            Duplicate
          </button>
          {!locked && (
            <button className={primary} disabled={busy !== null || !dirty} onClick={save}>
              {busy === "save" ? "Saving..." : "Save"}
            </button>
          )}
        </span>
      </div>

      {notice && <p className={`rounded px-3 py-2 text-sm ${notice.kind === "ok" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-700"}`}>{notice.text}</p>}

      {campaign.status === "scheduled" && campaign.scheduled_at && (
        <div className="flex items-center gap-3 rounded bg-blue-50 px-3 py-2 text-sm text-blue-900">
          Goes out {formatTimestamp(campaign.scheduled_at)} to {audience.toLocaleString()} people.
          <button className="ml-auto rounded border border-blue-300 px-2 py-1 text-xs font-semibold hover:bg-blue-100" disabled={busy !== null} onClick={unschedule}>
            Cancel schedule
          </button>
        </div>
      )}

      {(campaign.status === "sending" || progress) && (
        <section className={card}>
          <p className="text-sm font-semibold">{(progress?.status ?? campaign.status) === "sent" ? "Sent" : "Sending..."}</p>
          {progress && progress.total > 0 && (
            <>
              <div className="mt-2 h-3 overflow-hidden rounded bg-black/10">
                <div className="h-full bg-green-600 transition-all" style={{ width: `${Math.min(100, ((progress.sent + progress.failed) / progress.total) * 100)}%` }} />
              </div>
              <p className="mt-1 text-xs text-black/60 dark:text-white/60">
                {progress.sent.toLocaleString()} of {progress.total.toLocaleString()} sent{progress.failed > 0 ? ` · ${progress.failed} failed` : ""}. You can leave this page - it keeps going.
              </p>
            </>
          )}
        </section>
      )}

      {report && s && (
        <section className={card}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              ["Sent", s.sent.toLocaleString(), ""],
              ["Opened", s.opened.toLocaleString(), pct(s.opened, s.sent)],
              ["Clicked", s.clicked.toLocaleString(), pct(s.clicked, s.sent)],
              ["Unsubscribed", String(s.unsubscribed), pct(s.unsubscribed, s.sent)],
              ["Bounced", String(s.bounced), pct(s.bounced, s.sent)],
            ].map(([k, v, p]) => (
              <div key={k} className="rounded bg-black/5 p-3 text-center dark:bg-white/10">
                <div className="text-2xl font-bold tabular-nums">{v}</div>
                <div className="text-xs text-black/60 dark:text-white/60">
                  {k}
                  {p ? ` · ${p}` : ""}
                </div>
              </div>
            ))}
          </div>
          {report.topLinks.length > 0 && (
            <div className="mt-3">
              <p className={label}>Most clicked links</p>
              <ul className="mt-1 space-y-0.5 text-sm">
                {report.topLinks.map(([url, n]) => (
                  <li key={url} className="flex gap-3">
                    <span className="w-8 shrink-0 text-right font-semibold tabular-nums">{n}</span>
                    <span className="truncate text-black/70 dark:text-white/70">{url}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {s.failed > 0 && (
            <div className="mt-3">
              <p className="text-sm font-semibold text-red-700">{s.failed} didn&apos;t send</p>
              <ul className="mt-1 max-h-40 overflow-y-auto text-xs text-black/70 dark:text-white/70">
                {report.failed.map((x) => (
                  <li key={x.email}>
                    {x.email} - {x.error}
                  </li>
                ))}
              </ul>
              <button className={`${secondary} mt-2`} disabled={busy !== null} onClick={retry}>
                Retry the failed ones
              </button>
            </div>
          )}
        </section>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,640px)]">
        <div className="space-y-4">
          <fieldset disabled={locked} className="space-y-4">
            <section className={`${card} space-y-3`}>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className={label}>Campaign name (only you see this)</span>
                  <input className={input} value={f.name} onChange={(e) => set("name", e.target.value)} />
                </label>
                <label className="block">
                  <span className={label}>From name</span>
                  <input className={input} value={f.from_name} onChange={(e) => set("from_name", e.target.value)} />
                </label>
              </div>
              <label className="block">
                <span className={label}>Subject line</span>
                <input className={input} value={f.subject} onChange={(e) => set("subject", e.target.value)} placeholder="Five lettuces. One label. Packed in León." />
              </label>
              <label className="block">
                <span className={label}>Preview text (the grey line after the subject in the inbox)</span>
                <input className={input} value={f.preview_text} onChange={(e) => set("preview_text", e.target.value)} />
              </label>
              <label className="block">
                <span className={label}>Replies go to</span>
                <input className={input} value={f.reply_to} onChange={(e) => set("reply_to", e.target.value)} />
              </label>
            </section>

            <section className={`${card} space-y-2`}>
              <p className={label}>Send to</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={`rounded border px-3 py-1 text-sm ${f.audience_tags.length === 0 ? "border-green-700 bg-green-700 text-white" : "border-black/20"}`} onClick={() => set("audience_tags", [])}>
                  Everyone subscribed ({subscribed.toLocaleString()})
                </button>
                {tagNames.map((t) => {
                  const on = f.audience_tags.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      className={`rounded border px-3 py-1 text-sm ${on ? "border-green-700 bg-green-700 text-white" : "border-black/20"}`}
                      onClick={() => set("audience_tags", on ? f.audience_tags.filter((x) => x !== t) : [...f.audience_tags, t])}
                    >
                      {t} ({tagCounts[t]})
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-black/60 dark:text-white/60">
                {audience.toLocaleString()} {audience === 1 ? "person" : "people"} will get this. Unsubscribed and bounced addresses are always left out.
              </p>
            </section>

            <section className={`${card} space-y-3`}>
              <div className="flex items-center gap-2">
                <p className={label}>Content</p>
                <span className="ml-auto flex overflow-hidden rounded border border-black/20 text-xs font-semibold">
                  <button type="button" className={`px-3 py-1 ${f.mode === "blocks" ? "bg-green-700 text-white" : ""}`} onClick={() => set("mode", "blocks")}>
                    Builder
                  </button>
                  <button type="button" className={`px-3 py-1 ${f.mode === "html" ? "bg-green-700 text-white" : ""}`} onClick={() => set("mode", "html")}>
                    HTML
                  </button>
                </span>
              </div>

              {f.mode === "blocks" ? (
                <>
                  {f.blocks.map((b, i) => renderBlockEditor(b, i))}
                  <div className="flex flex-wrap gap-2 border-t border-black/10 pt-3 dark:border-white/10">
                    <span className="self-center text-xs font-semibold">Add:</span>
                    {(Object.keys(BLOCK_LABELS) as BlockType[]).map((t) => (
                      <button key={t} type="button" className={secondary} onClick={() => setBlocks([...f.blocks, newBlock(t)])}>
                        {BLOCK_LABELS[t]}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <label className="block">
                  <span className="text-xs text-black/60 dark:text-white/60">Paste a complete email. {"{{first_name}}"} and {"{{unsubscribe_url}}"} work; an unsubscribe link and mailing address are added automatically if you leave them out.</span>
                  <textarea className={`${input} mt-1 min-h-96 font-mono text-xs`} value={f.html} onChange={(e) => set("html", e.target.value)} />
                </label>
              )}
            </section>
          </fieldset>

          {!locked && (
            <section className={`${card} space-y-3`}>
              <div>
                <span className={label}>Send a test first</span>
                <div className="mt-1 flex gap-2">
                  <input className={input} value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@harvestbestinc.com, another@..." />
                  <button className={secondary} disabled={busy !== null} onClick={test}>
                    {busy === "test" ? "Sending..." : "Send test"}
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-3 border-t border-black/10 pt-3 dark:border-white/10">
                <button className={primary} disabled={busy !== null || !sendingReady} onClick={sendNow}>
                  {busy === "send" ? "Sending..." : `Send now to ${audience.toLocaleString()}`}
                </button>
                <div className="flex items-end gap-2">
                  <label className="block">
                    <span className={label}>Or schedule</span>
                    <input type="datetime-local" className={input} value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)} />
                  </label>
                  <button className={secondary} disabled={busy !== null || !sendingReady} onClick={schedule}>
                    Schedule
                  </button>
                </div>
              </div>
              {!sendingReady && <p className="text-xs text-amber-800">Sending to the list isn&apos;t connected yet - finish the setup checklist on the Campaigns page. Tests still work.</p>}
            </section>
          )}
        </div>

        <div className="xl:sticky xl:top-4 xl:self-start">
          <div className="mb-2 flex items-center gap-2">
            <p className={label}>Preview</p>
            <span className="ml-auto flex overflow-hidden rounded border border-black/20 text-xs font-semibold">
              <button type="button" className={`px-3 py-1 ${wide ? "bg-green-700 text-white" : ""}`} onClick={() => setWide(true)}>
                Desktop
              </button>
              <button type="button" className={`px-3 py-1 ${!wide ? "bg-green-700 text-white" : ""}`} onClick={() => setWide(false)}>
                Phone
              </button>
            </span>
          </div>
          <iframe title="Email preview" sandbox="" srcDoc={previewHtml} className="mx-auto block h-[80vh] w-full rounded border border-black/15 bg-white" style={{ maxWidth: wide ? 640 : 380 }} />
        </div>
      </div>
    </div>
  );
}
