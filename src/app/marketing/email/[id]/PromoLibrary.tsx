"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmProvider";
import { createClient } from "@/lib/supabase/client";
import { newId, type Block } from "@/lib/mail/blocks";
import { prepareImage } from "@/lib/mail/prepareImage";
import type { Promo } from "@/lib/mail/promos";
import { addMailPromo, deleteMailPromo } from "../actions";

// The promo banner library in the email editor: ready-made pictures (grape tomatoes, broccoli, peppers...) that go above or
// below the price sheet in one click, and a place to upload more.

const secondary = "rounded border border-black/20 px-3 py-2 text-sm font-medium hover:bg-black/5 disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/10";
const small = "rounded border border-green-700 px-2 py-1 text-xs font-semibold text-green-800 hover:bg-green-50 disabled:opacity-50";

// Where the price sheet is: the picture block described as a price sheet. "Above" goes in front of its heading (so the
// heading stays with its picture); "below" goes after the picture and the note under it.
function priceSheetSpot(blocks: Block[]): { above: number; below: number } | null {
  const at = blocks.findIndex((b) => b.type === "image" && /price\s*sheet/i.test(b.alt));
  if (at < 0) return null;
  const above = at > 0 && blocks[at - 1].type === "heading" ? at - 1 : at;
  const below = at + 1 < blocks.length && blocks[at + 1].type === "text" ? at + 2 : at + 1;
  return { above, below };
}

export default function PromoLibrary({
  promos,
  setupMissing,
  blocks,
  onBlocks,
  onError,
}: {
  promos: Promo[];
  setupMissing: boolean;
  blocks: Block[];
  onBlocks: (blocks: Block[]) => void;
  onError: (msg: string) => void;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [placed, setPlaced] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function add(p: Promo, where: "above" | "below") {
    const block: Block = { id: newId(), type: "image", url: p.url, alt: p.name, link: "" };
    const spot = priceSheetSpot(blocks);
    let index: number;
    if (spot) index = where === "above" ? spot.above : spot.below;
    else if (where === "above") index = blocks.filter((b, i) => b.type === "header" && blocks.slice(0, i).every((x) => x.type === "header")).length;
    else index = blocks.length;
    const next = [...blocks];
    next.splice(index, 0, block);
    onBlocks(next);
    setPlaced(spot ? `Added ${where} the price sheet.` : `No price sheet picture found - added at the ${where === "above" ? "top" : "bottom"}.`);
  }

  async function upload(file: File) {
    const suggested = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
    setBusy(true);
    try {
      const { blob, ext, type } = await prepareImage(file);
      const path = `promos/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const supabase = createClient();
      const { error } = await supabase.storage.from("marketing-assets").upload(path, blob, { contentType: type, cacheControl: "31536000" });
      if (error) throw new Error(error.message);
      const url = supabase.storage.from("marketing-assets").getPublicUrl(path).data.publicUrl;
      const name = window.prompt("Name this promo (so you can find it later):", suggested) ?? suggested;
      const r = await addMailPromo(name || suggested, url);
      if ("error" in r) throw new Error(r.error);
      router.refresh();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove(p: Promo) {
    if (!(await confirm(`Delete "${p.name}" from the promo library? Campaigns that already use it keep their copy.`))) return;
    const r = await deleteMailPromo(p.id);
    if ("error" in r) onError(r.error);
    else router.refresh();
  }

  return (
    <div className="rounded-lg border border-green-700/30 bg-green-50/50 p-3 dark:bg-green-900/10">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="text-sm font-bold text-green-900 dark:text-green-300" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "▾" : "▸"} Promo banners ({promos.length})
        </button>
        <span className="text-xs text-black/60 dark:text-white/60">Ready-made pictures to put above or below the price sheet.</span>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        <button type="button" className={`${secondary} ml-auto`} disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? "Uploading..." : "+ Upload a promo"}
        </button>
      </div>
      {setupMissing && <p className="mt-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">Uploading needs migration 195 (<code>supabase/migration_195_mail_promos.sql</code>) run in Supabase. The built-in banners work now.</p>}
      {placed && <p className="mt-2 text-xs font-medium text-green-800">{placed}</p>}
      {open && (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {promos.map((p) => (
            <div key={p.id} className="rounded-lg border border-black/10 bg-white p-2 dark:border-white/10 dark:bg-transparent">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={p.name} className="aspect-[3/2] w-full rounded object-cover" loading="lazy" />
              <p className="mt-1 truncate text-sm font-semibold" title={p.name}>
                {p.name}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <button type="button" className={small} onClick={() => add(p, "above")}>
                  Add above price sheet
                </button>
                <button type="button" className={small} onClick={() => add(p, "below")}>
                  Add below price sheet
                </button>
                {!p.builtIn && (
                  <button type="button" className="ml-auto text-xs text-red-600 hover:underline" onClick={() => void remove(p)}>
                    Delete
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
