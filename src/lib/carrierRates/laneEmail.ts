// The "please send us your current rate on these lanes" email - one per carrier, sent from Freight Rates when staff
// pick lanes and hit Request rates. Same table layout / inline-style approach as the weekly rate email so it looks
// right in Outlook, Gmail and phones.

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface LaneRateRequestLane {
  label: string;
  // The carrier's most recent rate we have on file for the lane, if any.
  lastRate: number | null;
  lastWeek: string | null;
}

const weekShort = (weekStart: string) => new Date(`${weekStart}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function buildLaneRateEmail(input: {
  carrier: string;
  lanes: LaneRateRequestLane[];
  portalUrl: string;
  note?: string;
}): { subject: string; html: string } {
  const subject = input.lanes.length === 1 ? `Rate request - ${input.lanes[0].label} - Harvest Best` : `Rate request - ${input.lanes.length} lanes - Harvest Best`;
  const anyLast = input.lanes.some((l) => l.lastRate !== null);
  const rows = input.lanes
    .map(
      (l) => `<tr>
<td style="padding:10px 12px;border-top:1px solid #e5e7eb;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;color:#14532d;">${esc(l.label)}</td>
${
  anyLast
    ? `<td align="right" style="padding:10px 12px;border-top:1px solid #e5e7eb;font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#4b5563;">${
        l.lastRate !== null ? `$${l.lastRate.toLocaleString("en-US", { maximumFractionDigits: 2 })}${l.lastWeek ? ` <span style="color:#9ca3af;">(wk of ${esc(weekShort(l.lastWeek))})</span>` : ""}` : "&mdash;"
      }</td>`
    : ""
}
</tr>`,
    )
    .join("\n");
  const note = input.note?.trim()
    ? `<tr><td style="padding:0 28px 14px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#f0fdf4" style="border-left:5px solid #16a34a;border-radius:8px;padding:12px 14px;font-family:Arial,sans-serif;font-size:15px;line-height:22px;color:#14532d;white-space:pre-wrap;">${esc(input.note.trim())}</td></tr></table></td></tr>`
    : "";

  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#eef3ee;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef3ee"><tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.12);">
<tr><td bgcolor="#14532d" style="padding:18px 28px;font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:bold;color:#ffffff;">Harvest Best &mdash; Rate Request</td></tr>
<tr><td style="padding:24px 28px 10px;font-family:Arial,Helvetica,sans-serif;">
<div style="font-size:20px;font-weight:bold;color:#14532d;">Hi ${esc(input.carrier)} team,</div>
<div style="font-size:16px;line-height:24px;color:#1f2937;margin-top:10px;">We&rsquo;re updating our freight rates. Could you send us your best current rate on ${input.lanes.length === 1 ? "this lane" : "these lanes"}?</div>
</td></tr>
${note}
<tr><td style="padding:6px 28px 12px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e5e7eb;border-radius:10px;">
<tr><td bgcolor="#f3f4f6" style="padding:8px 12px;font-family:Arial,sans-serif;font-size:12px;font-weight:bold;color:#6b7280;text-transform:uppercase;">Lane</td>${anyLast ? `<td align="right" bgcolor="#f3f4f6" style="padding:8px 12px;font-family:Arial,sans-serif;font-size:12px;font-weight:bold;color:#6b7280;text-transform:uppercase;">Your last rate</td>` : ""}</tr>
${rows}
</table></td></tr>
<tr><td style="padding:6px 28px 8px;font-family:Arial,sans-serif;font-size:16px;line-height:24px;color:#1f2937;"><b>Just reply to this email</b> with your rate for each lane, or enter them in the Harvest Best rate portal:</td></tr>
<tr><td style="padding:10px 28px 6px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;"><tr><td align="center" bgcolor="#16a34a" style="border-radius:12px;border:3px solid #15803d;">
<a href="${esc(input.portalUrl)}" target="_blank" style="display:block;padding:16px 34px;font-family:Arial,Helvetica,sans-serif;font-size:18px;line-height:22px;font-weight:bold;color:#ffffff;text-decoration:none;">Open the Rate Portal &rarr;</a>
</td></tr></table></td></tr>
<tr><td align="center" style="padding:6px 28px 22px;font-family:Arial,sans-serif;font-size:12px;color:#6b7280;">You&rsquo;ll be asked to sign in first if you aren&rsquo;t already.</td></tr>
<tr><td bgcolor="#14532d" align="center" style="padding:16px 24px;font-family:Arial,sans-serif;font-size:12px;line-height:18px;color:#bbf7d0;">
<b style="color:#ffffff;font-size:14px;">Harvest Best Inc.</b><br>Thank you &mdash; questions? Just reply to this email.
</td></tr>
</table>
</td></tr></table>
</body></html>`;
  return { subject, html };
}
