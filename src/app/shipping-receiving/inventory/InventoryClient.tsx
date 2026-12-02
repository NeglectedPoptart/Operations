"use client";

import { useMemo, useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { daysSince } from "@/lib/dates";
import type { MxCommodity, SrInbound, SrInboundLine, SrInventoryLot, SrItem, SrLotStatus, SrPoLine, SrPurchaseOrder, SrSalesOrder, SrSoLine, SrVendor } from "@/lib/types";
import {
  addLot,
  addToProduce,
  createItem,
  createVendor,
  deleteItem,
  deleteLot,
  deleteVendor,
  updateItem,
  updateLot,
  updateVendor,
} from "./actions";
import InventoryGrid from "./InventoryGrid";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";

const LOT_STATUSES: { value: SrLotStatus; label: string }[] = [
  { value: "available", label: "Available" },
  { value: "committed", label: "Committed" },
  { value: "shipped", label: "Shipped" },
  { value: "adjusted", label: "Adjusted" },
];

const PACK_STYLES = ["Carton", "Sack", "Plastic", "Bin"];

function itemLabel(item: SrItem): string {
  return [item.name, item.pack_style, item.size].filter(Boolean).join(" - ");
}

export default function InventoryClient({
  initialItems,
  initialVendors,
  initialLots,
  purchaseOrders,
  poLines,
  salesOrders,
  soLines,
  inbounds,
  inboundLines,
  produce,
}: {
  initialItems: SrItem[];
  initialVendors: SrVendor[];
  initialLots: SrInventoryLot[];
  purchaseOrders: SrPurchaseOrder[];
  poLines: SrPoLine[];
  salesOrders: SrSalesOrder[];
  soLines: SrSoLine[];
  inbounds: SrInbound[];
  inboundLines: SrInboundLine[];
  produce: MxCommodity[];
}) {
  const confirm = useConfirm();
  const [items, setItems] = useState(initialItems);
  const [vendors, setVendors] = useState(initialVendors);
  const [lots, setLots] = useState(initialLots);
  const [addingItem, setAddingItem] = useState(false);
  const [addingVendor, setAddingVendor] = useState(false);
  const [addingLot, setAddingLot] = useState(false);
  const emptyItem = { commodity: "", variety: "", pack_style: "", label: "", size: "", grade: "", qty_per_pallet: "" };
  const [newItem, setNewItem] = useState(emptyItem);
  const [catalog, setCatalog] = useState(produce);

  // ---- the Produce list: commodity group -> varieties
  const lc = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
  const groupNames = useMemo(() => [...new Set(catalog.map((c) => (c.commodity_group ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [catalog]);
  const varietiesOf = (group: string | null | undefined) =>
    [...new Set(catalog.filter((c) => lc(c.commodity_group) === lc(group)).map((c) => (c.variety ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const inProduce = (commodity: string | null, variety: string | null) =>
    !commodity?.trim() || (groupNames.some((g) => lc(g) === lc(commodity)) && (!variety?.trim() || varietiesOf(commodity).some((v) => lc(v) === lc(variety))));
  const unmatched = useMemo(() => {
    const seen = new Map<string, { commodity: string; variety: string | null }>();
    for (const i of items) {
      if (!inProduce(i.commodity, i.variety)) seen.set(`${lc(i.commodity)}|${lc(i.variety)}`, { commodity: i.commodity!.trim(), variety: i.variety?.trim() || null });
    }
    return [...seen.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, catalog]);

  async function handleAddUnmatchedToProduce() {
    try {
      const added = (await addToProduce(unmatched)) as MxCommodity[];
      setCatalog((prev) => [...prev, ...added]);
    } catch {
      alert("Couldn't add them to the Produce list.");
    }
  }
  const [newVendorName, setNewVendorName] = useState("");

  async function handleAddItem() {
    const commodity = newItem.commodity.trim();
    if (!commodity) return;
    const varietyTrim = newItem.variety.trim();
    const text = (v: string) => v.trim() || null;
    // The item's name is built from its parts: Commodity Variety PStyle Label Size.
    const name = [commodity, newItem.variety, newItem.pack_style, newItem.label, newItem.size].map((v) => v.trim()).filter(Boolean).join(" ");
    setAddingItem(true);
    try {
      // A commodity or variety that isn't on the Produce list yet goes onto it.
      if (!inProduce(commodity, varietyTrim || null)) {
        const added = (await addToProduce([{ commodity, variety: varietyTrim || null }])) as MxCommodity[];
        setCatalog((prev) => [...prev, ...added]);
      }
      const row = (await createItem({
        name,
        commodity,
        variety: text(newItem.variety),
        pack_style: text(newItem.pack_style),
        label: text(newItem.label),
        size: text(newItem.size),
        grade: text(newItem.grade),
        qty_per_pallet: newItem.qty_per_pallet.trim() === "" ? null : Number(newItem.qty_per_pallet),
      })) as SrItem;
      setItems((prev) => [...prev, row].sort((a, b) => a.name.localeCompare(b.name)));
      setNewItem(emptyItem);
    } catch {
      alert(`Couldn't add "${name}" - an item with that name may already exist.`);
    } finally {
      setAddingItem(false);
    }
  }

  function handleItemSave(id: string, patch: Partial<SrItem>) {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
    updateItem(id, patch).catch(() => {});
  }

  async function handleItemDelete(id: string, name: string) {
    if (!(await confirm(`Delete item "${name}"? Any inventory lots or order lines referencing it will show no item.`))) return;
    setItems((prev) => prev.filter((i) => i.id !== id));
    await deleteItem(id).catch(() => {});
  }

  async function handleAddVendor() {
    const name = newVendorName.trim();
    if (!name) return;
    setAddingVendor(true);
    try {
      const row = (await createVendor(name)) as SrVendor;
      setVendors((prev) => [...prev, row].sort((a, b) => a.name.localeCompare(b.name)));
      setNewVendorName("");
    } catch {
      alert(`Couldn't add "${name}" - a vendor with that name may already exist.`);
    } finally {
      setAddingVendor(false);
    }
  }

  function handleVendorSave(id: string, patch: Partial<SrVendor>) {
    setVendors((prev) => prev.map((v) => (v.id === id ? { ...v, ...patch } : v)));
    updateVendor(id, patch).catch(() => {});
  }

  async function handleVendorDelete(id: string, name: string) {
    if (!(await confirm(`Delete vendor "${name}"?`))) return;
    setVendors((prev) => prev.filter((v) => v.id !== id));
    await deleteVendor(id).catch(() => {});
  }

  async function handleAddLot() {
    setAddingLot(true);
    try {
      const row = (await addLot()) as SrInventoryLot;
      setLots((prev) => [row, ...prev]);
    } finally {
      setAddingLot(false);
    }
  }

  function handleLotSave(id: string, patch: Partial<SrInventoryLot>) {
    setLots((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    updateLot(id, patch).catch(() => {});
  }

  async function handleLotDelete(id: string) {
    if (!(await confirm("Delete this inventory lot?"))) return;
    setLots((prev) => prev.filter((l) => l.id !== id));
    await deleteLot(id).catch(() => {});
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Inventory</h1>

      <InventoryGrid
        lots={lots}
        items={items}
        purchaseOrders={purchaseOrders}
        poLines={poLines}
        salesOrders={salesOrders}
        soLines={soLines}
        inbounds={inbounds}
        inboundLines={inboundLines}
        produce={catalog}
        onItemSave={handleItemSave}
      />

      <details className="rounded-lg border border-black/10 p-3 dark:border-white/10">
        <summary className="cursor-pointer text-sm font-semibold text-green-700 dark:text-green-400">Edit lots, items and vendors</summary>
        <div className="mt-4 space-y-6">
      {/* Inventory Lots ------------------------------------------------------ */}
      <section className="space-y-2">
        <h2 className="border-b-2 border-green-600 pb-1 text-lg font-bold text-green-700 dark:text-green-400">
          Manage Lots
        </h2>
        <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
          <table className="w-full text-sm">
            <thead className="bg-black/5 text-left dark:bg-white/5">
              <tr>
                <th className="px-2 py-2">Item</th>
                <th className="px-2 py-2">Lot #</th>
                <th className="px-2 py-2">Vendor</th>
                <th className="px-2 py-2">Received</th>
                <th className="px-2 py-2">Age</th>
                <th className="px-2 py-2">Qty Rec.</th>
                <th className="px-2 py-2">Qty On Hand</th>
                <th className="px-2 py-2">Unit Cost</th>
                <th className="px-2 py-2">Warehouse</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2">Notes</th>
                <th className="w-16 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {lots.map((lot) => (
                <tr key={lot.id} className="border-t border-black/10 dark:border-white/10">
                  <td className="min-w-[9rem] px-1 py-1">
                    <select
                      value={lot.item_id ?? ""}
                      onChange={(e) => handleLotSave(lot.id, { item_id: e.target.value || null })}
                      className={field}
                    >
                      <option value="">--</option>
                      {items.map((i) => (
                        <option key={i.id} value={i.id}>
                          {itemLabel(i)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="min-w-[6rem] px-1 py-1">
                    <input
                      defaultValue={lot.lot_number ?? ""}
                      onBlur={(e) => handleLotSave(lot.id, { lot_number: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[8rem] px-1 py-1">
                    <select
                      value={lot.vendor_id ?? ""}
                      onChange={(e) => handleLotSave(lot.id, { vendor_id: e.target.value || null })}
                      className={field}
                    >
                      <option value="">--</option>
                      {vendors.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-1 py-1">
                    <input
                      type="date"
                      defaultValue={lot.received_date ?? ""}
                      onBlur={(e) => handleLotSave(lot.id, { received_date: e.target.value || null })}
                      className={field}
                    />
                  </td>
                  <td className="px-2 py-1.5 text-black/60 dark:text-white/60">
                    {(() => {
                      const days = daysSince(lot.received_date);
                      return days === null ? "-" : `${days}d`;
                    })()}
                  </td>
                  <td className="min-w-[5rem] px-1 py-1">
                    <input
                      type="number"
                      step="any"
                      defaultValue={lot.qty_received ?? ""}
                      onBlur={(e) => handleLotSave(lot.id, { qty_received: e.target.value === "" ? null : Number(e.target.value) })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[5rem] px-1 py-1">
                    <input
                      type="number"
                      step="any"
                      defaultValue={lot.qty_on_hand ?? ""}
                      onBlur={(e) => handleLotSave(lot.id, { qty_on_hand: e.target.value === "" ? null : Number(e.target.value) })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[5rem] px-1 py-1">
                    <input
                      type="number"
                      step="any"
                      defaultValue={lot.unit_cost ?? ""}
                      onBlur={(e) => handleLotSave(lot.id, { unit_cost: e.target.value === "" ? null : Number(e.target.value) })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[6rem] px-1 py-1">
                    <input
                      defaultValue={lot.warehouse ?? ""}
                      onBlur={(e) => handleLotSave(lot.id, { warehouse: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[7rem] px-1 py-1">
                    <select
                      value={lot.status}
                      onChange={(e) => handleLotSave(lot.id, { status: e.target.value as SrLotStatus })}
                      className={field}
                    >
                      {LOT_STATUSES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="min-w-[8rem] px-1 py-1">
                    <input
                      defaultValue={lot.notes ?? ""}
                      onBlur={(e) => handleLotSave(lot.id, { notes: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <button onClick={() => handleLotDelete(lot.id)} className="text-xs font-medium text-red-600 hover:underline">
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {lots.length === 0 && (
                <tr>
                  <td colSpan={12} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                    No inventory lots yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <button
          onClick={handleAddLot}
          disabled={addingLot}
          className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
        >
          {addingLot ? "Adding..." : "+ Add Lot"}
        </button>
      </section>

      {/* Items ------------------------------------------------------------- */}
      <section className="space-y-2">
        <h2 className="border-b-2 border-green-600 pb-1 text-lg font-bold text-green-700 dark:text-green-400">Items</h2>
        {unmatched.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-black dark:bg-amber-900/20 dark:text-white">
            <span>
              <b>{unmatched.length}</b> commodity/variety combination{unmatched.length === 1 ? " isn't" : "s aren't"} on the Produce list:{" "}
              {unmatched.map((u) => [u.commodity, u.variety].filter(Boolean).join(" ")).join(", ")}. Pick the right one on each highlighted item, or add them to Produce.
            </span>
            <button onClick={handleAddUnmatchedToProduce} className="rounded-md bg-green-600 px-3 py-1 text-xs font-medium text-white hover:bg-green-700">
              Add them to Produce
            </button>
          </div>
        )}
        <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
          <table className="w-full text-sm">
            <thead className="bg-black/5 text-left dark:bg-white/5">
              <tr>
                <th className="px-2 py-2">Name</th>
                <th className="px-2 py-2">Commodity</th>
                <th className="px-2 py-2">Variety</th>
                <th className="px-2 py-2">Grade</th>
                <th className="px-2 py-2">Label</th>
                <th className="px-2 py-2">Pack Style</th>
                <th className="px-2 py-2">Size</th>
                <th className="px-2 py-2">Qty/Pallet</th>
                <th className="px-2 py-2">Unit</th>
                <th className="px-2 py-2">Category</th>
                <th className="px-2 py-2">Active</th>
                <th className="w-16 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className={`border-t border-black/10 dark:border-white/10 ${inProduce(item.commodity, item.variety) ? "" : "bg-amber-50 dark:bg-amber-900/10"}`}>
                  <td className="min-w-[8rem] px-1 py-1">
                    <input defaultValue={item.name} onBlur={(e) => handleItemSave(item.id, { name: e.target.value })} className={field} />
                  </td>
                  <td className="min-w-[8rem] px-1 py-1">
                    <select
                      value={item.commodity ?? ""}
                      onChange={(e) => handleItemSave(item.id, { commodity: e.target.value || null, variety: null })}
                      className={field}
                    >
                      <option value="">--</option>
                      {item.commodity && !groupNames.some((g) => lc(g) === lc(item.commodity)) && <option value={item.commodity}>{item.commodity} (not in Produce)</option>}
                      {groupNames.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="min-w-[8rem] px-1 py-1">
                    <select value={item.variety ?? ""} onChange={(e) => handleItemSave(item.id, { variety: e.target.value || null })} className={field}>
                      <option value="">--</option>
                      {item.variety && !varietiesOf(item.commodity).some((v) => lc(v) === lc(item.variety)) && <option value={item.variety}>{item.variety} (not in Produce)</option>}
                      {varietiesOf(item.commodity).map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="min-w-[5rem] px-1 py-1">
                    <input
                      defaultValue={item.grade ?? ""}
                      onBlur={(e) => handleItemSave(item.id, { grade: e.target.value || null })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[6rem] px-1 py-1">
                    <input
                      defaultValue={item.label ?? ""}
                      onBlur={(e) => handleItemSave(item.id, { label: e.target.value || null })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[6rem] px-1 py-1">
                    <select
                      value={item.pack_style ?? ""}
                      onChange={(e) => handleItemSave(item.id, { pack_style: e.target.value || null })}
                      className={field}
                    >
                      <option value="">--</option>
                      {PACK_STYLES.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="min-w-[5rem] px-1 py-1">
                    <input defaultValue={item.size ?? ""} onBlur={(e) => handleItemSave(item.id, { size: e.target.value })} className={field} />
                  </td>
                  <td className="min-w-[5rem] px-1 py-1">
                    <input
                      type="number"
                      step="1"
                      defaultValue={item.qty_per_pallet ?? ""}
                      onBlur={(e) => handleItemSave(item.id, { qty_per_pallet: e.target.value === "" ? null : Number(e.target.value) })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[5rem] px-1 py-1">
                    <input defaultValue={item.unit ?? ""} onBlur={(e) => handleItemSave(item.id, { unit: e.target.value })} className={field} />
                  </td>
                  <td className="min-w-[6rem] px-1 py-1">
                    <input
                      defaultValue={item.category ?? ""}
                      onBlur={(e) => handleItemSave(item.id, { category: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <input
                      type="checkbox"
                      checked={item.active}
                      onChange={(e) => handleItemSave(item.id, { active: e.target.checked })}
                      className="h-4 w-4"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <button onClick={() => handleItemDelete(item.id, item.name)} className="text-xs font-medium text-red-600 hover:underline">
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={12} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                    No items yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-black/60 dark:text-white/60">
            Commodity
            <select
              value={newItem.commodity === "" || groupNames.some((g) => g === newItem.commodity) ? newItem.commodity : "__new__"}
              onChange={(e) => setNewItem({ ...newItem, commodity: e.target.value === "__new__" ? " " : e.target.value, variety: "" })}
              className={`${field} mt-0.5 w-36`}
            >
              <option value="">--</option>
              {groupNames.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
              <option value="__new__">+ New commodity...</option>
            </select>
            {newItem.commodity !== "" && !groupNames.includes(newItem.commodity) && (
              <input value={newItem.commodity.trimStart()} onChange={(e) => setNewItem({ ...newItem, commodity: e.target.value || " " })} placeholder="Commodity name" className={`${field} mt-1 w-36`} />
            )}
          </label>
          <label className="text-xs font-medium text-black/60 dark:text-white/60">
            Variety
            <select
              value={newItem.variety === "" || varietiesOf(newItem.commodity).includes(newItem.variety) ? newItem.variety : "__new__"}
              onChange={(e) => setNewItem({ ...newItem, variety: e.target.value === "__new__" ? " " : e.target.value })}
              className={`${field} mt-0.5 w-32`}
            >
              <option value="">--</option>
              {varietiesOf(newItem.commodity).map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
              <option value="__new__">+ New variety...</option>
            </select>
            {newItem.variety !== "" && !varietiesOf(newItem.commodity).includes(newItem.variety) && (
              <input value={newItem.variety.trimStart()} onChange={(e) => setNewItem({ ...newItem, variety: e.target.value || " " })} placeholder="Variety name" className={`${field} mt-1 w-32`} />
            )}
          </label>
          <label className="text-xs font-medium text-black/60 dark:text-white/60">
            PStyle
            <select value={newItem.pack_style} onChange={(e) => setNewItem({ ...newItem, pack_style: e.target.value })} className={`${field} mt-0.5 w-28`}>
              <option value="">--</option>
              {PACK_STYLES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-black/60 dark:text-white/60">
            Qty per plt
            <input inputMode="numeric" value={newItem.qty_per_pallet} onChange={(e) => setNewItem({ ...newItem, qty_per_pallet: e.target.value.replace(/[^0-9]/g, "") })} placeholder="56" className={`${field} mt-0.5 w-20`} />
          </label>
          <label className="text-xs font-medium text-black/60 dark:text-white/60">
            Label
            <input value={newItem.label} onChange={(e) => setNewItem({ ...newItem, label: e.target.value })} placeholder="GEN" className={`${field} mt-0.5 w-20`} />
          </label>
          <label className="text-xs font-medium text-black/60 dark:text-white/60">
            Size
            <input value={newItem.size} onChange={(e) => setNewItem({ ...newItem, size: e.target.value })} placeholder="LGE" className={`${field} mt-0.5 w-20`} />
          </label>
          <label className="text-xs font-medium text-black/60 dark:text-white/60">
            Grade
            <input value={newItem.grade} onChange={(e) => setNewItem({ ...newItem, grade: e.target.value })} placeholder="NON" className={`${field} mt-0.5 w-20`} />
          </label>
          <button
            onClick={handleAddItem}
            disabled={addingItem || newItem.commodity.trim() === ""}
            className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
          >
            {addingItem ? "Adding..." : "+ Add Item"}
          </button>
        </div>
      </section>

      {/* Vendors ------------------------------------------------------------- */}
      <section className="space-y-2">
        <h2 className="border-b-2 border-green-600 pb-1 text-lg font-bold text-green-700 dark:text-green-400">Vendors</h2>
        <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
          <table className="w-full text-sm">
            <thead className="bg-black/5 text-left dark:bg-white/5">
              <tr>
                <th className="px-2 py-2">Name</th>
                <th className="px-2 py-2">Contact</th>
                <th className="px-2 py-2">Phone</th>
                <th className="px-2 py-2">Email</th>
                <th className="px-2 py-2">Notes</th>
                <th className="w-16 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {vendors.map((v) => (
                <tr key={v.id} className="border-t border-black/10 dark:border-white/10">
                  <td className="min-w-[8rem] px-1 py-1">
                    <input defaultValue={v.name} onBlur={(e) => handleVendorSave(v.id, { name: e.target.value })} className={field} />
                  </td>
                  <td className="min-w-[7rem] px-1 py-1">
                    <input
                      defaultValue={v.contact_name ?? ""}
                      onBlur={(e) => handleVendorSave(v.id, { contact_name: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[7rem] px-1 py-1">
                    <input defaultValue={v.phone ?? ""} onBlur={(e) => handleVendorSave(v.id, { phone: e.target.value })} className={field} />
                  </td>
                  <td className="min-w-[8rem] px-1 py-1">
                    <input defaultValue={v.email ?? ""} onBlur={(e) => handleVendorSave(v.id, { email: e.target.value })} className={field} />
                  </td>
                  <td className="min-w-[8rem] px-1 py-1">
                    <input defaultValue={v.notes ?? ""} onBlur={(e) => handleVendorSave(v.id, { notes: e.target.value })} className={field} />
                  </td>
                  <td className="px-2 py-1.5">
                    <button onClick={() => handleVendorDelete(v.id, v.name)} className="text-xs font-medium text-red-600 hover:underline">
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {vendors.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                    No vendors yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex items-center gap-2">
          <input
            value={newVendorName}
            onChange={(e) => setNewVendorName(e.target.value)}
            placeholder="Add a vendor..."
            className={`${field} max-w-xs`}
          />
          <button
            onClick={handleAddVendor}
            disabled={addingVendor || newVendorName.trim() === ""}
            className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
          >
            {addingVendor ? "Adding..." : "+ Add Vendor"}
          </button>
        </div>
      </section>
        </div>
      </details>
    </div>
  );
}
