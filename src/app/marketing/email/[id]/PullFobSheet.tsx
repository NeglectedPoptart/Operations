"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { todayISO } from "@/lib/dates";
import { newId, type Block } from "@/lib/mail/blocks";
import { groupFobItems } from "@/lib/fobPricing";
import { buildCategoryBlocks, renderBrandedPriceSheetPng } from "@/lib/fobPriceSheetImage";
import type { FobItem } from "@/lib/types";

// One click: builds today's FOB Pharr price sheet picture (the same one "Copy as Image" makes on FOB Pharr) and puts it in
// this email - into the price sheet picture if there is one, otherwise as a new picture near the top.

const INTRO =
  "Please find our current price sheet attached for your review, If you have any questions or would like to discuss volume pricing or specific product needs please let us know!";

const money = (n: number | null) => (n === null ? "" : `$${Number(n).toFixed(2)}`);

export default function PullFobSheet({ blocks, onBlocks, onError }: { blocks: Block[]; onBlocks: (blocks: Block[]) => void; onError: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function pull() {
    setBusy(true);
    setDone(null);
    try {
      const supabase = createClient();
      const today = todayISO();
      const { data, error } = await supabase.from("fob_items").select("*").eq("entry_date", today).order("section", { ascending: true }).order("position", { ascending: true });
      if (error) throw new Error(error.message);
      const items = (data ?? []) as FobItem[];
      if (items.length === 0) throw new Error("There is no FOB sheet for today yet - open Sales > FOB Pharr once, enter the prices, then try again.");
      if (!items.some((i) => i.fob !== null)) throw new Error("Today's FOB sheet has no prices entered yet - fill them in on Sales > FOB Pharr first.");

      const priceValues = (item: FobItem) => [money(item.fob) || "CALL"];
      const sheet = [...buildCategoryBlocks(groupFobItems(items, "western_veg"), priceValues), ...buildCategoryBlocks(groupFobItems(items, "hot_house"), priceValues)];
      const blob = await renderBrandedPriceSheetPng({ subheaderText: "Texas F.O.B.", priceColumns: ["FOB"], subtitle: INTRO, blocks: sheet, showSoldOutSection: true });

      const path = `email/fob-${today}-${Date.now()}.png`;
      const { error: upErr } = await supabase.storage.from("marketing-assets").upload(path, blob, { contentType: "image/png", cacheControl: "31536000" });
      if (upErr) throw new Error(upErr.message);
      const url = supabase.storage.from("marketing-assets").getPublicUrl(path).data.publicUrl;

      const at = blocks.findIndex((b) => b.type === "image" && /price\s*sheet/i.test(b.alt));
      if (at >= 0) {
        onBlocks(blocks.map((b, i) => (i === at && b.type === "image" ? { ...b, url } : b)));
        setDone("Today's FOB sheet is in the price sheet picture.");
      } else {
        const lead = blocks.filter((b, i) => b.type === "header" && blocks.slice(0, i).every((x) => x.type === "header")).length;
        const next = [...blocks];
        next.splice(lead, 0, { id: newId(), type: "image", url, alt: "FOB price sheet", link: "" });
        onBlocks(next);
        setDone("Added today's FOB sheet as a picture near the top.");
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : "Couldn't pull today's sheet.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-green-700/30 bg-green-50/50 p-3 dark:bg-green-900/10">
      <button
        type="button"
        className="rounded bg-green-700 px-3 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
        disabled={busy}
        onClick={() => void pull()}
      >
        {busy ? "Building the sheet..." : "Pull today's FOB sheet"}
      </button>
      <span className="text-xs text-black/60 dark:text-white/60">Makes the picture from today&apos;s FOB Pharr prices and puts it in this email.</span>
      {done && <span className="w-full text-xs font-medium text-green-800">{done}</span>}
    </div>
  );
}
