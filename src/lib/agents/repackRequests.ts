import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { repackRefsFromSubject, looksLikeRepackThread, repackRequestTotal, type RepackRequestStatus, type RepackTag, type RepackTimelineEvent } from "@/lib/repackRequests";
import { SUPREME_EMAIL } from "@/lib/roles";
import { listRepackImages, markRead, type InboxMessage } from "./graph";
import { claudeConfigured } from "./parseReply";
import type { Agent } from "./types";

// The Repack Requests agent. A repack request emailed to the warehouse with the HOP@ mailbox copied is entered on
// Warehouse > Repacks, and its next two emails move it along:
//   the request (a HOPS user)      -> requested   (repack #, order #, product, tags and cases, instructions)
//   the warehouse's price           -> priced      ($ per case, and the job total)
//   the HOPS user's "Confirmed"     -> confirmed
// Only a HOPS login can START a request. The warehouse's replies (anyone else) only ever update one that already
// exists. Emails that aren't one of those three are left alone for a person.

export interface RepackDeps {
  log: (agentId: string, kind: string, message: string) => Promise<void>;
  notify: (title: string, body: string) => Promise<void>;
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "repack_no", "order_no", "product", "total_cases", "tags", "instructions", "price_per_case", "note"],
  properties: {
    kind: {
      type: "string",
      enum: ["request", "price_quote", "confirmation", "cancellation", "other"],
      description:
        "request: Harvest Best asking the warehouse to repack. price_quote: the warehouse stating (or asking us to confirm) a price for the job. confirmation: Harvest Best agreeing / approving / telling them to go ahead. cancellation: the job is called off. other: anything else (scheduling chatter, thanks, questions).",
    },
    repack_no: { anyOf: [{ type: "string" }, { type: "null" }], description: "The repack (REF / To Repack No) number, digits only." },
    order_no: { anyOf: [{ type: "string" }, { type: "null" }], description: "The sales order the repacked product loads on, digits only, no leading zeros." },
    product: { anyOf: [{ type: "string" }, { type: "null" }], description: 'What is being repacked, short, e.g. "25lb Bell quality" or "Bell Pepper-Yellow BP25#56".' },
    total_cases: { anyOf: [{ type: "number" }, { type: "null" }], description: 'Total cases being repacked - the "Total Unpack" figure on the screenshot, else the sum of the tag quantities. Null if not shown.' },
    tags: {
      type: "array",
      description: "One entry per tag row on the screenshot of the repack screen. Empty if there is no screenshot.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["tag", "document", "description", "size", "qty"],
        properties: {
          tag: { type: "string" },
          document: { type: "string" },
          description: { type: "string" },
          size: { type: "string" },
          qty: {
            anyOf: [{ type: "number" }, { type: "null" }],
            description:
              'Cases on this tag: the number in the column headed exactly "Qty" (the column just before "Unit", which reads Ct). NOT the "Comm" column (usually 10) and NOT "Var" or "Gwr". The Qty figures add up to "Total Unpack".',
          },
        },
      },
    },
    instructions: { anyOf: [{ type: "string" }, { type: "null" }], description: "What to do, in a short plain sentence or two (what to remove/dump, what must not change, when to do it first). Null if none." },
    price_per_case: { anyOf: [{ type: "number" }, { type: "null" }], description: "The price per case, in dollars, ONLY when the new message states one. Null otherwise." },
    note: { type: "string", description: "One short sentence: what this message says." },
  },
} as const;

const SYSTEM = `You read emails in a repack thread between Harvest Best (a produce company) and its cold-storage warehouse. A repack is when the warehouse reworks product already in inventory (removing decay, re-sizing, re-packing). The subject looks like "Repack Request <product> // REF <repack number> // Order <order number>".

You are given the NEW text of one email (the quoted history below it is already removed), who sent it (Harvest Best staff or the warehouse), and sometimes a screenshot of Harvest Best's "To Repack" screen listing the tags being repacked. Classify the email and pull out the facts. Never invent anything that isn't in the email or the screenshot.`;

type Extract = {
  kind: "request" | "price_quote" | "confirmation" | "cancellation" | "other";
  repack_no: string | null;
  order_no: string | null;
  product: string | null;
  total_cases: number | null;
  tags: RepackTag[];
  instructions: string | null;
  price_per_case: number | null;
  note: string;
};

async function extract(msg: InboxMessage, fromStaff: boolean, images: { contentType: string; data: Buffer }[], context: string, model = "claude-haiku-4-5"): Promise<Extract> {
  const client = new Anthropic();
  const content: Anthropic.ContentBlockParam[] = images.map(
    (img) => ({ type: "image", source: { type: "base64", media_type: img.contentType as "image/png" | "image/jpeg" | "image/webp" | "image/gif", data: img.data.toString("base64") } }) as const,
  );
  content.push({
    type: "text",
    text: `Subject: ${msg.subject}\nSent by: ${fromStaff ? "Harvest Best staff" : "the warehouse"}\n${context ? `What HOPS already has on this repack: ${context}\n` : ""}\nNew text of the email:\n${msg.text.slice(0, 4000)}`,
  });
  const response = await client.messages.create({
    model,
    max_tokens: 1500,
    output_config: { format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: "user", content }],
  });
  const text = response.content.find((b) => b.type === "text");
  if (response.stop_reason === "refusal" || !text || text.type !== "text") throw new Error("Claude could not read the email");
  return JSON.parse(text.text) as Extract;
}

async function isStaff(db: SupabaseClient, from: string): Promise<boolean> {
  const email = from.trim().toLowerCase();
  if (!email) return false;
  if (email === SUPREME_EMAIL.toLowerCase()) return true;
  // Any HOPS login except a carrier's.
  const { data } = await db.from("profiles").select("email, role");
  return (data ?? []).some((p) => ((p.email as string | null) ?? "").trim().toLowerCase() === email && p.role !== "broker_carrier");
}

async function nameFor(db: SupabaseClient, email: string): Promise<string> {
  const { data } = await db.from("profiles").select("email, full_name").ilike("email", email).maybeSingle();
  return ((data as { full_name?: string | null } | null)?.full_name || email.split("@")[0]).trim();
}

const cleanNo = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").replace(/^0+(?=\d)/, "") || null;
const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Returns true when the email was part of a repack thread HOPS acted on (or deliberately skipped), false when it was
// something else and should be left to the other readers.
export async function handleRepackEmail(db: SupabaseClient, msg: InboxMessage, deps: RepackDeps): Promise<boolean> {
  if (!looksLikeRepackThread(msg.subject)) return false;
  const { data: agent } = await db.from("agents").select("*").eq("key", "repack_requests").maybeSingle<Agent>();
  if (!agent || !agent.enabled) return false;
  if (!claudeConfigured()) return false;

  // Each email once: the newest message is re-read on every inbox pass.
  const stateKey = `repack_email:${msg.id}`;
  const { data: seen } = await db.from("agent_state").select("key, value").eq("key", stateKey).maybeSingle();
  if (seen) return seen.value !== "ignored";
  const remember = (value: string) => db.from("agent_state").upsert({ key: stateKey, value, updated_at: new Date().toISOString() });

  const refs = repackRefsFromSubject(msg.subject);
  const staff = await isStaff(db, msg.fromEmail);

  const { data: byNo } = await db.from("repack_requests").select("*").eq("repack_no", refs.repackNo!).order("created_at", { ascending: false }).limit(1);
  const byConv = byNo?.[0] ? null : (await db.from("repack_requests").select("*").eq("conversation_id", msg.conversationId).limit(1)).data?.[0];
  const existing = (byNo?.[0] ?? byConv) as
    | { id: string; repack_no: string | null; order_no: string | null; product: string; total_cases: number | null; status: RepackRequestStatus; price_per_case: number | null; timeline: RepackTimelineEvent[] }
    | undefined;

  // A new request can only come from a HOPS user; the warehouse can only answer one that's already there.
  if (!existing && !staff) {
    await remember("ignored");
    return false;
  }
  if (existing && existing.status === "completed") {
    await remember("ignored");
    return false;
  }

  const context = existing
    ? `Repack #${existing.repack_no}${existing.order_no ? `, order ${existing.order_no}` : ""}, ${existing.product}, ${existing.total_cases ?? "?"} cases, status ${existing.status}${existing.price_per_case !== null ? `, price ${money(existing.price_per_case)} per case` : ""}.`
    : "";

  let result: Extract;
  try {
    const pictures = !existing && msg.hasInlineImages ? await listRepackImages(msg.id).catch(() => []) : [];
    result = await extract(msg, staff, pictures, context);
    // The tag quantities must add up to the screen's "Total Unpack". If they don't, the wrong column was read - try the
    // stronger model once, and flag it for a person if it still doesn't add up.
    const tagSum = (r: Extract) => r.tags.reduce((a, t) => a + (t.qty ?? 0), 0);
    if (pictures.length > 0 && result.tags.length > 0 && result.total_cases !== null && tagSum(result) !== result.total_cases) {
      const retry = await extract(msg, staff, pictures, context, "claude-sonnet-5-5").catch(() => null);
      if (retry && retry.tags.length > 0 && (retry.total_cases === null || tagSum(retry) === retry.total_cases)) result = retry;
      else result.note = `${result.note} (tag quantities don't add up to the ${result.total_cases} total - check the IN numbers)`;
    }
  } catch (err) {
    await deps.log(agent.id, "error", `Repack email "${msg.subject}" could not be read: ${err instanceof Error ? err.message : String(err)}`);
    return false; // not remembered - tried again next pass
  }

  const by = await nameFor(db, msg.fromEmail);
  const at = msg.receivedAt;
  const event = (kind: RepackTimelineEvent["kind"], text: string): RepackTimelineEvent => ({ at, kind, by: staff ? by : "Warehouse", text });
  const total = (cases: number | null, price: number | null) => (price !== null && cases !== null ? repackRequestTotal({ price_per_case: price, total_cases: cases }) : null);

  // ---- a new request
  if (!existing) {
    if (result.kind !== "request" && !refs.isRequest) {
      await remember("ignored");
      return false;
    }
    const row = {
      repack_no: refs.repackNo,
      order_no: refs.orderNo ?? cleanNo(result.order_no),
      product: (result.product || refs.product || "").trim(),
      total_cases: result.total_cases,
      tags: result.tags ?? [],
      instructions: result.instructions,
      warehouse: null as string | null,
      requested_by: by,
      requested_on: at.slice(0, 10),
      status: "requested" as const,
      price_per_case: result.price_per_case,
      timeline: [event("requested", result.note || "Repack requested")],
      conversation_id: msg.conversationId,
      request_message_id: msg.id,
    };
    const { error } = await db.from("repack_requests").insert(row);
    if (error) {
      await deps.log(agent.id, "error", `Repack #${refs.repackNo} could not be saved: ${/repack_requests/.test(error.message) ? "run migration 184" : error.message}`);
      return false;
    }
    await remember("handled");
    await deps.log(agent.id, "info", `Repack request #${refs.repackNo}${row.order_no ? ` (order ${row.order_no})` : ""} from ${msg.fromEmail} entered on Warehouse > Repacks: ${row.product || "product not stated"}, ${row.total_cases ?? "?"} cases.`);
    await markRead(msg.id).catch(() => {});
    return true;
  }

  // ---- an email on a request that already exists
  const timeline = [...(existing.timeline ?? [])];
  let status = existing.status;
  const patch: Record<string, unknown> = {};

  if (result.kind === "price_quote" && !staff && result.price_per_case !== null) {
    patch.price_per_case = result.price_per_case;
    if (status === "requested" || status === "priced") status = "priced";
    const t = total(existing.total_cases, result.price_per_case);
    timeline.push(event("priced", `Warehouse quoted ${money(result.price_per_case)} per case${t !== null ? ` (${money(t)} for ${existing.total_cases} cases)` : ""}`));
  } else if (result.kind === "confirmation" && staff) {
    if (status === "requested" || status === "priced") status = "confirmed";
    const t = total(existing.total_cases, existing.price_per_case);
    timeline.push(event("confirmed", `${by} confirmed${existing.price_per_case !== null ? ` at ${money(existing.price_per_case)} per case${t !== null ? ` (${money(t)})` : ""}` : ""}${result.instructions ? ` - ${result.instructions}` : ""}`));
  } else if (result.kind === "cancellation" && staff) {
    status = "cancelled";
    timeline.push(event("cancelled", result.note || "Cancelled"));
  } else if (staff && result.kind === "price_quote" && result.price_per_case !== null && existing.price_per_case === null) {
    // Staff stating the agreed price themselves.
    patch.price_per_case = result.price_per_case;
    if (status === "requested") status = "priced";
    timeline.push(event("priced", `${by} noted the price: ${money(result.price_per_case)} per case`));
  } else {
    await remember("ignored");
    return false;
  }

  patch.status = status;
  patch.timeline = timeline;
  const { error } = await db.from("repack_requests").update(patch).eq("id", existing.id);
  if (error) {
    await deps.log(agent.id, "error", `Repack #${existing.repack_no} could not be updated: ${error.message}`);
    return false;
  }
  await remember("handled");
  await deps.log(agent.id, "info", `Repack #${existing.repack_no}: ${timeline[timeline.length - 1].text}`);
  if (status === "priced" && !staff) await deps.notify("Repack priced", `#${existing.repack_no}: ${timeline[timeline.length - 1].text}`.slice(0, 220));
  await markRead(msg.id).catch(() => {});
  return true;
}
