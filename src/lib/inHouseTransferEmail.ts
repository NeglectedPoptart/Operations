// The email HOPS sends the warehouse (Envision) to approve an in-house transfer from Local Inbounds.

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function buildInHouseTransferEmail(i: { ourPo: string; theirPo: string; customerNo: string; approvedBy: string }): { subject: string; html: string; text: string } {
  const subject = `Approving transfer - Our PO ${i.ourPo} / Their PO ${i.theirPo}`;
  const text = ["Good afternoon,", "", "Approving in house transfer:", "", `Our PO: ${i.ourPo}`, `Your PO: ${i.theirPo}`, `Customer #: ${i.customerNo}`, "", "Thank you,", i.approvedBy, "Harvest Best Inc."].join("\n");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5">
<p>Good afternoon,</p>
<p>Approving in house transfer:</p>
<table style="border-collapse:collapse;margin:0 0 12px">
<tr><td style="padding:2px 14px 2px 0;color:#555">Our PO</td><td><b>${esc(i.ourPo)}</b></td></tr>
<tr><td style="padding:2px 14px 2px 0;color:#555">Your PO</td><td><b>${esc(i.theirPo)}</b></td></tr>
<tr><td style="padding:2px 14px 2px 0;color:#555">Customer #</td><td><b>${esc(i.customerNo)}</b></td></tr>
</table>
<p>Thank you,<br>${esc(i.approvedBy)}<br>Harvest Best Inc.</p>
</div>`;
  return { subject, html, text };
}
