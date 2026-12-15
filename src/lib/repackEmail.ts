import type { RepackTag } from "./repackRequests";

// The email HOPS sends the warehouse for a new repack request (Warehouse > Repacks > New repack request). The subject
// is the same shape people have always typed - "Repack Request <product> // REF <repack no> // Order <order no>" - so the
// Repack Requests agent matches the warehouse's price reply to the request by its REF number.

export interface RepackScreenshot {
  name: string;
  contentType: string;
  data: Uint8Array;
}

export interface RepackEmailInput {
  // The kind of repack movement (from What we pay per service) - it leads the subject.
  movement: string;
  // What is being repacked, in the body.
  product: string;
  repackNo: string;
  orderNo: string | null;
  totalCases: number | null;
  // Cases needed OUT - null means run all of the IN.
  outTarget: number | null;
  tags: RepackTag[];
  instructions: string | null;
  requestedBy: string;
  // Screenshots of the tags (the iSolve To Repack screen), shown in the body.
  screenshots?: RepackScreenshot[];
  // A revised request: what changed. The email leads with it and the subject starts REVISED.
  revisionNote?: string | null;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function repackEmailSubject(i: Pick<RepackEmailInput, "movement" | "repackNo" | "orderNo">): string {
  return `Repack Request - ${i.movement} // REF ${i.repackNo}${i.orderNo ? ` // Order ${i.orderNo}` : ""}`;
}

export function buildRepackEmail(i: RepackEmailInput): { subject: string; html: string; text: string; screenshots: RepackScreenshot[] } {
  const revised = i.revisionNote !== undefined && i.revisionNote !== null;
  const subject = revised ? `REVISED - ${repackEmailSubject(i)}` : repackEmailSubject(i);
  const tags = i.tags.filter((t) => t.tag || t.document || t.description || t.size || t.qty !== null);
  const shots = i.screenshots ?? [];
  const facts: [string, string][] = [
    ["Repack # (REF)", i.repackNo],
    ["Repack type", i.movement],
    ["Description", i.product],
    ...(i.orderNo ? ([["Order", i.orderNo]] as [string, string][]) : []),
    ...(i.totalCases !== null ? ([["Total cases IN", String(i.totalCases)]] as [string, string][]) : []),
    ...(i.outTarget !== null ? ([["Total cases needed OUT", String(i.outTarget)]] as [string, string][]) : []),
  ];

  const text = [
    "Hi,",
    "",
    ...(revised ? [`*** REVISED REQUEST - this replaces our earlier email for REF ${i.repackNo}. ${i.revisionNote?.trim() ? `CHANGE: ${i.revisionNote.trim()}` : ""}`.trim(), "Please use the numbers below and let us know your price per case again.", ""] : []),
    "Please repack the following for Harvest Best Inc.:",
    "",
    ...facts.map(([k, v]) => `${k}: ${v}`),
    "",
    ...(i.outTarget !== null
      ? ["[ ] Run all of the IN", `[X] RUN A SPECIFIC OUT QUANTITY - STOP AT ${i.outTarget} CASES OUT (of ${i.totalCases ?? "?"} in). Do not run more than ${i.outTarget} out.`]
      : [`[X] RUN ALL OF THE IN${i.totalCases !== null ? ` (${i.totalCases} cases)` : ""}`, "[ ] Run a specific OUT quantity"]),
    ...(tags.length > 0
      ? ["", "Tags:", ...tags.map((t, n) => `${n + 1}) ${[t.tag && `Tag ${t.tag}`, t.document && `Doc ${t.document}`, t.description, t.size, t.qty !== null && `${t.qty} cases`].filter(Boolean).join(" - ")}`)]
      : []),
    ...(shots.length > 0 ? ["", `Tags: see the attached screenshot${shots.length > 1 ? "s" : ""}.`] : []),
    ...(i.instructions ? ["", "Instructions:", i.instructions] : []),
    "",
    "Please reply with your price per case for this job. We will confirm before you start.",
    "",
    "Thank you,",
    i.requestedBy,
    "Harvest Best Inc.",
  ].join("\n");

  const cell = "padding:4px 10px;border:1px solid #d4d4d4;text-align:left;";
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5">
<p>Hi,</p>
${revised ? `<div style="margin:0 0 12px;padding:10px 14px;background:#fde8e8;border:2px solid #c81e1e;font-size:15px"><b>REVISED REQUEST</b> &mdash; this replaces our earlier email for REF ${esc(i.repackNo)}.${i.revisionNote?.trim() ? `<br><b>Change:</b> ${esc(i.revisionNote.trim())}` : ""}<br>Please use the numbers below and send your price per case again.</div>` : ""}
<p style="font-size:20px;margin:0 0 4px"><b>REF ${esc(i.repackNo)}</b>${i.orderNo ? `<span style="font-size:14px;color:#555"> &nbsp;Order ${esc(i.orderNo)}</span>` : ""}</p>
<p>Please repack the following for Harvest Best Inc.:</p>
<table style="border-collapse:collapse;margin:0 0 12px">${facts.map(([k, v]) => `<tr><td style="padding:2px 14px 2px 0;color:#555">${esc(k)}</td><td style="padding:2px 0"><b>${esc(v)}</b></td></tr>`).join("")}</table>
${
  tags.length > 0
    ? `<table style="border-collapse:collapse;margin:0 0 12px;font-size:13px"><tr style="background:#f3f4f6">${["Tag", "Document", "Description", "Size", "Cases"].map((h) => `<th style="${cell}">${h}</th>`).join("")}</tr>${tags
        .map((t) => `<tr><td style="${cell}">${esc(t.tag)}</td><td style="${cell}">${esc(t.document)}</td><td style="${cell}">${esc(t.description)}</td><td style="${cell}">${esc(t.size)}</td><td style="${cell}text-align:right">${t.qty ?? ""}</td></tr>`)
        .join("")}</table>`
    : ""
}
${
  i.outTarget !== null
    ? `<div style="margin:0 0 12px;padding:10px 14px;background:#fff3cd;border:2px solid #e0a800;font-size:16px"><div style="color:#555;font-size:13px">&#9744; Run all of the IN</div><div><b>&#9745; RUN A SPECIFIC OUT QUANTITY &mdash; STOP AT ${i.outTarget} CASES OUT</b>${i.totalCases !== null ? ` (${i.totalCases} cases in)` : ""}</div></div>`
    : `<div style="margin:0 0 12px;font-size:14px"><b>&#9745; Run all of the IN${i.totalCases !== null ? ` (${i.totalCases} cases)` : ""}</b><br><span style="color:#555">&#9744; Run a specific OUT quantity</span></div>`
}
${shots.map((_, n) => `<p style="margin:0 0 12px"><img src="cid:repack-tags-${n + 1}" alt="Tags" style="max-width:900px;border:1px solid #d4d4d4"></p>`).join("")}
${i.instructions ? `<p style="margin:0 0 12px"><b>Instructions</b><br>${esc(i.instructions).replace(/\n/g, "<br>")}</p>` : ""}
<p>Please reply with your price per case for this job. We will confirm before you start.</p>
<p>Thank you,<br>${esc(i.requestedBy)}<br>Harvest Best Inc.</p>
</div>`;

  return { subject, html, text, screenshots: shots };
}
