"use server";

import { revalidatePath } from "next/cache";
import { todayISO } from "@/lib/dates";
import { personName } from "@/lib/displayName";
import { graphConfigured, sendEmail } from "@/lib/agents/graph";
import { sendOrSchedule } from "@/lib/scheduledEmail";
import { buildRepackEmail, repackEmailSubject } from "@/lib/repackEmail";
import { REPACK_EMAILS_KEY, repackRequestTotal, sumQty, pushedToLabel, type RepackMaterial, type RepackRequestStatus, type RepackTag, type RepackTimelineEvent } from "@/lib/repackRequests";
import { createClient } from "@/lib/supabase/server";

function revalidateAll() {
  revalidatePath("/warehouse/repacks");
  revalidatePath("/warehouse/repack-inventory");
  revalidatePath("/meetings/weekly-company-call");
}

export interface RepackInput {
  id?: string;
  repack_date: string;
  product_in: string;
  qty_in: number | null;
  product_out: string;
  qty_out: number | null;
  cartons_used: number | null;
  carton_type: string;
  cost: number | null;
  notes: string;
  // Repack Inventory supplies used - taken off the shelf.
  supplies: { itemId: string; qty: number }[];
}

const MISSING = "Repacks aren't set up yet - ask the admin to run migration 157.";

// Saves a repack. Its supply lines become Repack Inventory usage tagged with the repack, so
// editing a repack swaps them out (the old ones are removed, which puts that stock back) and
// deleting it returns everything it used.
export async function saveRepack(input: RepackInput): Promise<{ ok: true; id: string } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  if (!input.repack_date) return { error: "Pick the date of the repack." };
  if (!input.product_in.trim() && !input.product_out.trim()) return { error: "Enter the product that went in or came out." };

  const row = {
    repack_date: input.repack_date,
    product_in: input.product_in.trim(),
    qty_in: input.qty_in,
    product_out: input.product_out.trim(),
    qty_out: input.qty_out,
    cartons_used: input.cartons_used,
    carton_type: input.carton_type.trim() || null,
    cost: input.cost,
    notes: input.notes.trim() || null,
  };

  let id = input.id;
  if (id) {
    const { error } = await supabase.from("repacks").update(row).eq("id", id);
    if (error) return { error: /repacks/.test(error.message) ? MISSING : error.message };
    // Put the old supplies back before applying the new ones.
    const { error: delError } = await supabase.from("repack_adjustments").delete().eq("repack_id", id);
    if (delError) return { error: delError.message };
  } else {
    const { data, error } = await supabase
      .from("repacks")
      .insert({ ...row, created_by: await personName(supabase, user) })
      .select("id")
      .single();
    if (error) return { error: /repacks/.test(error.message) ? MISSING : error.message };
    id = data.id as string;
  }

  const lines = input.supplies.filter((l) => l.itemId && Number.isFinite(l.qty) && l.qty > 0);
  if (lines.length > 0) {
    const label = [input.product_in.trim(), input.product_out.trim()].filter(Boolean).join(" -> ");
    const { error } = await supabase.from("repack_adjustments").insert(
      lines.map((l) => ({
        item_id: l.itemId,
        entry_date: input.repack_date,
        qty: -Math.abs(l.qty),
        notes: `Repack: ${label || "job"}`,
        repack_id: id,
      })),
    );
    if (error) return { error: error.message };
  }

  revalidateAll();
  return { ok: true, id: id! };
}

export async function deleteRepack(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  // Its supply usage goes with it (the database removes those lines, returning the stock).
  const { error } = await supabase.from("repacks").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidateAll();
  return { ok: true };
}

// ---- A new repack request entered in HOPS: saved, and emailed to the warehouse --------------------------

export interface NewRepackRequestInput {
  to: string;
  // The kind of repack movement (saved as the request's name, so it lands in What we pay per service).
  movement: string;
  // What is being repacked.
  product: string;
  repackNo: string;
  orderNo: string;
  tags: RepackTag[];
  totalCases: number | null;
  // Cases needed OUT; null = run all of the IN (stop when it's all out).
  outTarget: number | null;
  instructions: string;
  // Screenshots of the tags, sent as base64 (no "data:" prefix) and shown in the email.
  screenshots?: { name: string; contentType: string; base64: string }[];
  // Time-release: company-time "YYYY-MM-DDTHH:mm" to send it later; empty = send now.
  sendAt?: string;
}

// Enters the request on Warehouse > Repacks and emails it to the warehouse (the signed-in user is copied). The
// warehouse's price reply comes back to HOP@ and the Repack Requests agent adds it to this request by its REF number.
export async function sendRepackRequest(input: NewRepackRequestInput): Promise<{ ok: true; sentTo: string[]; scheduledFor?: string } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  const to = [...new Set(input.to.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return { error: "Add the warehouse's email address." };
  const bad = to.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad) return { error: `"${bad}" isn't a valid email address.` };
  const movement = input.movement.trim();
  if (!movement) return { error: "Choose the kind of repack movement." };
  const product = input.product.trim();
  if (!product) return { error: "Enter a description of what is being repacked." };
  const screenshots = (input.screenshots ?? []).slice(0, 4).filter((f) => /^image\//.test(f.contentType) && f.base64);
  const repackNo = input.repackNo.replace(/\D/g, "");
  if (repackNo.length < 2) return { error: "Enter the repack number (the REF / To Repack No from iSolve) - the warehouse's reply is matched to it." };
  const orderNo = input.orderNo.trim();
  const tags = input.tags.filter((t) => t.tag.trim() || t.document.trim() || t.description.trim() || t.size.trim() || t.qty !== null);
  const totalCases = sumQty(tags, "qty") ?? (input.totalCases !== null && Number.isFinite(input.totalCases) ? input.totalCases : null);
  if (totalCases === null) return { error: "Enter the number of cases (on each tag, or the total)." };
  const outTarget = input.outTarget;
  if (outTarget !== null && (!Number.isFinite(outTarget) || outTarget <= 0)) return { error: "Enter the number of cases needed OUT, or untick the specific OUT quantity." };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };

  const { data: open, error: openError } = await supabase.from("repack_requests").select("id, status").eq("repack_no", repackNo).not("status", "in", "(completed,cancelled)").limit(1);
  if (openError) return { error: /repack_requests/.test(openError.message) ? REQUESTS_MISSING : openError.message };
  if ((open ?? []).length > 0) return { error: `There's already an open request for repack #${repackNo} on this page.` };

  const requestedBy = await personName(supabase, user);
  const instructions = input.instructions.trim() || null;
  const email = buildRepackEmail({ movement, product, repackNo, orderNo: orderNo || null, totalCases, outTarget, tags, instructions, requestedBy, screenshots: screenshots.map((f, n) => ({ name: f.name || `tags-${n + 1}.png`, contentType: f.contentType, data: new Uint8Array(Buffer.from(f.base64, "base64")) })) });
  const repackId = crypto.randomUUID();
  let sent: Awaited<ReturnType<typeof sendOrSchedule>>;
  try {
    sent = await sendOrSchedule(
      supabase,
      { to, cc: user.email && !to.includes(user.email.toLowerCase()) ? [user.email] : undefined, subject: email.subject, body: email.text, html: email.html, attachments: email.screenshots.map((f, n) => ({ ...f, contentId: `repack-tags-${n + 1}` })) },
      { sendAtLocal: input.sendAt, kind: "repack_request", ref: { repack_id: repackId }, createdBy: requestedBy },
    );
  } catch (err) {
    return { error: `Couldn't send the email: ${err instanceof Error ? err.message : "try again"}` };
  }

  const now = new Date().toISOString();
  const { error } = await supabase.from("repack_requests").insert({
    id: repackId,
    repack_no: repackNo,
    order_no: orderNo.replace(/^0+(?=\d)/, "") || null,
    name: movement,
    product,
    total_cases: totalCases,
    ...(outTarget !== null ? { out_qty_target: outTarget } : {}),
    tags,
    instructions,
    warehouse: null,
    requested_by: requestedBy,
    requested_on: todayISO(),
    status: "requested",
    timeline: [{ at: now, kind: "requested", by: requestedBy, text: sent.scheduled ? `Repack requested in HOPS - the email to ${to.join(", ")} is scheduled for ${sent.when}` : `Repack requested in HOPS and emailed to ${to.join(", ")}` }],
    conversation_id: sent.scheduled ? null : sent.conversationId,
    request_message_id: sent.scheduled ? null : sent.messageId,
  });
  if (error && sent.scheduled) await supabase.from("scheduled_emails").delete().eq("id", sent.id);
  if (error) return { error: sent.scheduled ? `The request couldn't be saved here: ${error.message}` : `The email went out, but the request couldn't be saved here: ${/repack_requests/.test(error.message) ? REQUESTS_MISSING : error.message}` };

  await supabase.from("agent_state").upsert({ key: REPACK_EMAILS_KEY, value: to.join(", "), updated_at: now });
  revalidateAll();
  return { ok: true, sentTo: to, ...(sent.scheduled ? { scheduledFor: sent.when } : {}) };
}

// ---- Repack requests read from email (migration 184) ----------------------------------------------

const REQUESTS_MISSING = "Repack requests aren't set up yet - run migration 184.";

// Fixes what the email reading got wrong or adds what it couldn't know: status, the warehouse's price, the cases.
export async function updateRepackRequest(
  id: string,
  patch: {
    status?: "requested" | "priced" | "confirmed" | "completed" | "cancelled";
    price_per_case?: number | null;
    total_cases?: number | null;
    product?: string;
    order_no?: string | null;
    tags?: RepackTag[];
    name?: string | null;
    out_notes?: string | null;
    materials?: RepackMaterial[];
  },
): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { error } = await supabase.from("repack_requests").update(patch).eq("id", id);
  if (error) {
    if (/name|out_notes|materials/.test(error.message)) return { error: "Run migration 185 first (repack names, OUT quantities, materials)." };
    return { error: /repack_requests/.test(error.message) ? REQUESTS_MISSING : error.message };
  }
  revalidateAll();
  return { ok: true };
}

export async function deleteRepackRequest(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { error } = await supabase.from("repack_requests").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidateAll();
  return { ok: true };
}

// The job is done: logs it as a finished repack (the Repacks log below) with the warehouse's price as its cost, and
// marks the request completed.
export async function completeRepackRequest(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const { data: r, error } = await supabase.from("repack_requests").select("*").eq("id", id).maybeSingle();
  if (error || !r) return { error: error?.message ?? "That request isn't there any more." };
  if (r.repack_id) return { error: "This one is already logged as a repack." };
  const tags = ((r.tags as RepackTag[] | null) ?? []) as RepackTag[];
  const qtyIn = sumQty(tags, "qty") ?? (r.total_cases !== null ? Number(r.total_cases) : null);
  const qtyOut = sumQty(tags, "qty_out");
  if (qtyOut === null) return { error: "Enter the OUT quantity first (the OUT column), then log it." };
  const cost = r.price_per_case !== null && qtyIn !== null ? Math.round(Number(r.price_per_case) * qtyIn * 100) / 100 : null;
  const materials = ((r.materials as RepackMaterial[] | null) ?? []).filter((m) => m.itemId && Number(m.qty) > 0);
  // The repack log row + its materials (taken off the Repack Inventory shelf) go in through the same path as a hand-entered repack.
  const logged = await saveRepack({
    repack_date: todayISO(),
    product_in: r.product ?? "",
    qty_in: qtyIn,
    product_out: r.product ?? "",
    qty_out: qtyOut,
    cartons_used: null,
    carton_type: "",
    cost,
    notes: [r.name, `Repack #${r.repack_no ?? "?"}`, r.order_no ? `order ${r.order_no}` : null, r.instructions, r.out_notes].filter(Boolean).join(" - "),
    supplies: materials.map((m) => ({ itemId: m.itemId, qty: Number(m.qty) })),
  });
  if ("error" in logged) return logged;
  const { error: updateError } = await supabase.from("repack_requests").update({ status: "completed", repack_id: logged.id }).eq("id", id);
  if (updateError) return { error: updateError.message };
  revalidateAll();
  return { ok: true };
}

// ---- Confirm the warehouse's price from HOPS ---------------------------------------------------------

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// What the confirmation email says, shown as a preview and sent as written: it repeats the price and the total back to the warehouse
// and adds any notes typed on the confirm window.
async function confirmationText(r: { repack_no: string | null; order_no: string | null; name: string | null; product: string; total_cases: number | null; price_per_case: number | null }, notes: string, by: string): Promise<string> {
  const total = repackRequestTotal(r);
  return [
    "Hi,",
    "",
    "Confirmed - please go ahead with this repack at the price below.",
    "",
    `Repack # (REF): ${r.repack_no ?? "?"}`,
    ...(r.order_no ? [`Order: ${r.order_no}`] : []),
    `Description: ${r.product}`,
    ...(r.total_cases !== null ? [`Total cases IN: ${r.total_cases}`] : []),
    `Price: ${r.price_per_case !== null ? usd(r.price_per_case) : "?"} per case${total !== null ? ` (${usd(total)} total)` : ""}`,
    ...(notes.trim() ? ["", "Notes:", notes.trim()] : []),
    "",
    "Thank you,",
    by,
    "Harvest Best Inc.",
  ].join("\n");
}

// "Confirm" on a priced request: emails the warehouse that we accept the price (repeating it, plus any notes), and marks the request confirmed.
export async function confirmRepackRequest(id: string, input: { to: string; notes: string }): Promise<{ ok: true; sentTo: string[] } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const to = [...new Set(input.to.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return { error: "Add the warehouse's email address." };
  const bad = to.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad) return { error: `"${bad}" isn't a valid email address.` };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };

  const { data: r, error } = await supabase.from("repack_requests").select("*").eq("id", id).maybeSingle();
  if (error || !r) return { error: error?.message ?? "That request isn't there any more." };
  const status = r.status as RepackRequestStatus;
  if (status === "completed" || status === "cancelled") return { error: "This request is already closed." };
  if (r.price_per_case === null) return { error: "Enter the warehouse's price first (Save price), then confirm." };
  if (!r.repack_no) return { error: "This request has no repack number (REF) - add it before confirming." };

  const by = await personName(supabase, user);
  const row = { repack_no: r.repack_no as string, order_no: (r.order_no as string | null) ?? null, name: (r.name as string | null) ?? null, product: (r.product as string) ?? "", total_cases: r.total_cases === null ? null : Number(r.total_cases), price_per_case: Number(r.price_per_case) };
  const notes = input.notes.trim();
  const text = await confirmationText(row, notes, by);
  const total = repackRequestTotal(row);
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#111">${text
    .split("\n")
    .map((l) => (l === "" ? "<br>" : `<div>${escHtml(l)}</div>`))
    .join("")}</div>`;
  const movement = row.name?.trim() || row.product;
  const subject = `Re: ${repackEmailSubject({ movement, repackNo: row.repack_no, orderNo: row.order_no })} - CONFIRMED`;
  try {
    await sendEmail({ to, cc: user.email && !to.includes(user.email.toLowerCase()) ? [user.email] : undefined, subject, body: text, html });
  } catch (err) {
    return { error: `Couldn't send the email: ${err instanceof Error ? err.message : "try again"}` };
  }

  const timeline: RepackTimelineEvent[] = [
    ...(((r.timeline as RepackTimelineEvent[] | null) ?? []) as RepackTimelineEvent[]),
    { at: new Date().toISOString(), kind: "confirmed", by, text: `${by} confirmed to ${to.join(", ")} at ${usd(row.price_per_case)} per case${total !== null ? ` (${usd(total)})` : ""}${notes ? ` - ${notes}` : ""}` },
  ];
  const { error: upError } = await supabase.from("repack_requests").update({ status: "confirmed", timeline }).eq("id", id);
  if (upError) return { error: `The confirmation went out, but the request couldn't be marked confirmed: ${upError.message}` };
  await supabase.from("agent_state").upsert({ key: REPACK_EMAILS_KEY, value: to.join(", "), updated_at: new Date().toISOString() });
  revalidateAll();
  return { ok: true, sentTo: to };
}

// ---- Cancel a repack request and tell the warehouse ---------------------------------------------------

// What the cancellation email says, shown as a preview and sent as written.
function cancellationText(r: { repack_no: string | null; order_no: string | null; name: string | null; product: string; total_cases: number | null }, reason: string, by: string): string {
  return [
    "Hi,",
    "",
    "Please do NOT run this repack - it has been CANCELLED.",
    "",
    `Repack # (REF): ${r.repack_no ?? "?"}`,
    ...(r.order_no ? [`Order: ${r.order_no}`] : []),
    `Description: ${r.product}`,
    ...(r.total_cases !== null ? [`Total cases IN: ${r.total_cases}`] : []),
    ...(reason.trim() ? ["", "Reason:", reason.trim()] : []),
    "",
    "Please leave the product as it is and let us know if any work was already started.",
    "",
    "Thank you,",
    by,
    "Harvest Best Inc.",
  ].join("\n");
}

// "Cancel repack": emails the warehouse that the repack is off (with the reason), and marks the request cancelled so it drops
// out of the open list and the price tracker. A repack that is already logged as done can't be cancelled.
export async function cancelRepackRequest(id: string, input: { to: string; reason: string }): Promise<{ ok: true; sentTo: string[] } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const to = [...new Set(input.to.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return { error: "Add the warehouse's email address." };
  const bad = to.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad) return { error: `"${bad}" isn't a valid email address.` };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };

  const { data: r, error } = await supabase.from("repack_requests").select("*").eq("id", id).maybeSingle();
  if (error || !r) return { error: error?.message ?? "That request isn't there any more." };
  const status = r.status as RepackRequestStatus;
  if (status === "completed" || r.repack_id) return { error: "This repack is already logged as done, so it can't be cancelled." };
  if (status === "cancelled") return { error: "This request is already cancelled." };

  const by = await personName(supabase, user);
  const reason = input.reason.trim();
  const row = { repack_no: (r.repack_no as string | null) ?? null, order_no: (r.order_no as string | null) ?? null, name: (r.name as string | null) ?? null, product: (r.product as string) ?? "", total_cases: r.total_cases === null ? null : Number(r.total_cases) };
  const text = cancellationText(row, reason, by);
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#111">${text
    .split("\n")
    .map((l) => (l === "" ? "<br>" : `<div>${escHtml(l)}</div>`))
    .join("")}</div>`;
  const movement = row.name?.trim() || row.product;
  const subject = `Re: ${repackEmailSubject({ movement, repackNo: row.repack_no ?? "?", orderNo: row.order_no })} - CANCELLED`;
  try {
    await sendEmail({ to, cc: user.email && !to.includes(user.email.toLowerCase()) ? [user.email] : undefined, subject, body: text, html });
  } catch (err) {
    return { error: `Couldn't send the email: ${err instanceof Error ? err.message : "try again"}` };
  }

  const timeline: RepackTimelineEvent[] = [
    ...(((r.timeline as RepackTimelineEvent[] | null) ?? []) as RepackTimelineEvent[]),
    { at: new Date().toISOString(), kind: "cancelled", by, text: `${by} cancelled the repack and emailed ${to.join(", ")}${reason ? ` - ${reason}` : ""}` },
  ];
  const { error: upError } = await supabase.from("repack_requests").update({ status: "cancelled", timeline }).eq("id", id);
  if (upError) return { error: `The cancellation went out, but the request couldn't be marked cancelled: ${upError.message}` };
  await supabase.from("agent_state").upsert({ key: REPACK_EMAILS_KEY, value: to.join(", "), updated_at: new Date().toISOString() });
  revalidateAll();
  return { ok: true, sentTo: to };
}

// ---- Push a repack to another day ----------------------------------------------------------------------

export async function pushRepackRequest(id: string, input: { to: string; date: string; time: string; note: string }): Promise<{ ok: true; sentTo: string[] } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const to = [...new Set(input.to.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return { error: "Add the warehouse's email address." };
  const bad = to.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad) return { error: `"${bad}" isn't a valid email address.` };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return { error: "Pick the day the repack is moving to." };
  if (input.time && !/^\d{2}:\d{2}$/.test(input.time)) return { error: "Enter the time, or leave it blank." };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };

  const { data: r, error } = await supabase.from("repack_requests").select("*").eq("id", id).maybeSingle();
  if (error || !r) return { error: error?.message ?? "That request isn't there any more." };
  const status = r.status as RepackRequestStatus;
  if (status === "completed" || status === "cancelled" || r.repack_id) return { error: "This request is already closed." };

  const by = await personName(supabase, user);
  const when = input.time ? `${input.date}T${input.time}` : input.date;
  const label = pushedToLabel(when);
  const note = input.note.trim();
  const product = (r.product as string) ?? "";
  const movement = ((r.name as string | null) ?? "").trim() || product;
  const repackNo = (r.repack_no as string | null) ?? "?";
  const orderNo = (r.order_no as string | null) ?? null;
  const text = [
    "Hi,",
    "",
    `Please push this repack to ${label}.`,
    "",
    `REF ${repackNo}${orderNo ? ` // Order ${orderNo}` : ""}`,
    movement,
    ...(r.total_cases !== null ? [`${Number(r.total_cases)} cases IN`] : []),
    ...(note ? ["", note] : []),
    "",
    "Please reply to confirm.",
    "",
    "Thank you,",
    by,
    "Harvest Best Inc.",
  ].join("\n");
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#111">${text
    .split("\n")
    .map((l) => (l === "" ? "<br>" : `<div>${escHtml(l)}</div>`))
    .join("")}</div>`;
  const subject = `Re: ${repackEmailSubject({ movement, repackNo, orderNo })} - PUSHED to ${label}`;
  try {
    await sendEmail({ to, cc: user.email && !to.includes(user.email.toLowerCase()) ? [user.email] : undefined, subject, body: text, html });
  } catch (err) {
    return { error: `Couldn't send the email: ${err instanceof Error ? err.message : "try again"}` };
  }

  const timeline: RepackTimelineEvent[] = [
    ...(((r.timeline as RepackTimelineEvent[] | null) ?? []) as RepackTimelineEvent[]),
    { at: new Date().toISOString(), kind: "pushed", by, pushed_to: when, text: `${by} pushed the repack to ${label} and emailed ${to.join(", ")}${note ? ` - ${note}` : ""}` },
  ];
  const { error: upError } = await supabase.from("repack_requests").update({ timeline }).eq("id", id);
  if (upError) return { error: `The email went out, but the request couldn't be updated: ${upError.message}` };
  await supabase.from("agent_state").upsert({ key: REPACK_EMAILS_KEY, value: to.join(", "), updated_at: new Date().toISOString() });
  revalidateAll();
  return { ok: true, sentTo: to };
}

// ---- Revise a repack request and resend it ------------------------------------------------------------

// A change to a repack that is already out (say, two pallets less): saves the new tags / cases, emails the warehouse the full request again
// marked REVISED with what changed, and puts the request back to "Requested" so their new price is picked up when they reply.
export async function reviseRepackRequest(
  id: string,
  input: { to: string; note: string; tags: RepackTag[]; totalCases?: number | null; outTarget: number | null; instructions: string; screenshots?: { name: string; contentType: string; base64: string }[] },
): Promise<{ ok: true; sentTo: string[] } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const to = [...new Set(input.to.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return { error: "Add the warehouse's email address." };
  const bad = to.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad) return { error: `"${bad}" isn't a valid email address.` };
  const note = input.note.trim();
  if (!note) return { error: "Say what changed (for example: 2 pallets less) - it goes at the top of the email." };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };

  const { data: r, error } = await supabase.from("repack_requests").select("*").eq("id", id).maybeSingle();
  if (error || !r) return { error: error?.message ?? "That request isn't there any more." };
  const status = r.status as RepackRequestStatus;
  if (status === "completed" || status === "cancelled" || r.repack_id) return { error: "This request is already closed." };
  if (!r.repack_no) return { error: "This request has no repack number (REF) - add it before revising." };

  const tags = input.tags.filter((t) => t.tag.trim() || t.document.trim() || t.description.trim() || t.size.trim() || t.qty !== null);
  const typedTotal = input.totalCases !== undefined && input.totalCases !== null && Number.isFinite(input.totalCases) ? input.totalCases : null;
  const totalCases = sumQty(tags, "qty") ?? typedTotal ?? (r.total_cases === null ? null : Number(r.total_cases));
  if (totalCases === null) return { error: "Enter the number of cases (on each tag, or the total)." };
  const screenshots = (input.screenshots ?? []).slice(0, 4).filter((f) => /^image\//.test(f.contentType) && f.base64);
  const outTarget = input.outTarget;
  if (outTarget !== null && (!Number.isFinite(outTarget) || outTarget <= 0)) return { error: "Enter the cases needed OUT, or leave it blank to run all of the IN." };

  const by = await personName(supabase, user);
  const instructions = input.instructions.trim() || null;
  const movement = ((r.name as string | null) ?? "").trim() || ((r.product as string) ?? "");
  const email = buildRepackEmail({ movement, product: (r.product as string) ?? "", repackNo: r.repack_no as string, orderNo: (r.order_no as string | null) ?? null, totalCases, outTarget, tags, instructions, requestedBy: by, revisionNote: note, screenshots: screenshots.map((f, n) => ({ name: f.name || `tags-${n + 1}.png`, contentType: f.contentType, data: new Uint8Array(Buffer.from(f.base64, "base64")) })) });
  try {
    await sendEmail({ to, cc: user.email && !to.includes(user.email.toLowerCase()) ? [user.email] : undefined, subject: email.subject, body: email.text, html: email.html, attachments: email.screenshots.map((f, n) => ({ ...f, contentId: `repack-tags-${n + 1}` })) });
  } catch (err) {
    return { error: `Couldn't send the email: ${err instanceof Error ? err.message : "try again"}` };
  }

  const was = r.price_per_case !== null ? ` (was priced ${usd(Number(r.price_per_case))} per case)` : "";
  const timeline: RepackTimelineEvent[] = [
    ...(((r.timeline as RepackTimelineEvent[] | null) ?? []) as RepackTimelineEvent[]),
    { at: new Date().toISOString(), kind: "requested", by, text: `${by} revised the request and re-sent it to ${to.join(", ")}: ${note}. Now ${totalCases} cases IN${outTarget !== null ? `, ${outTarget} OUT` : ""}${was}` },
  ];
  const { error: upError } = await supabase
    .from("repack_requests")
    .update({ tags, total_cases: totalCases, instructions, status: "requested", price_per_case: null, timeline, ...(outTarget !== null || r.out_qty_target !== null ? { out_qty_target: outTarget } : {}) })
    .eq("id", id);
  if (upError) return { error: `The revised email went out, but the request couldn't be updated: ${upError.message}` };
  await supabase.from("agent_state").upsert({ key: REPACK_EMAILS_KEY, value: to.join(", "), updated_at: new Date().toISOString() });
  revalidateAll();
  return { ok: true, sentTo: to };
}
