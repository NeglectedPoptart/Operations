// The email builder: a campaign is a list of blocks, turned into table-based HTML that holds up in Outlook,
// Gmail and phones. Pure functions (no server-only imports) so the editor's live preview and the sender
// produce exactly the same thing.

export type Block =
  | { id: string; type: "header"; logoUrl: string }
  | { id: string; type: "heading"; eyebrow: string; title: string }
  | { id: string; type: "image"; url: string; alt: string; link: string }
  | { id: string; type: "text"; text: string }
  | { id: string; type: "columns"; items: ColumnItem[] }
  | { id: string; type: "button"; label: string; url: string; note: string }
  | { id: string; type: "divider" };

export interface ColumnItem {
  imageUrl: string;
  title: string;
  text: string;
}

export type BlockType = Block["type"];

export const BLOCK_LABELS: Record<BlockType, string> = {
  header: "Logo header",
  heading: "Heading",
  image: "Picture",
  text: "Text",
  columns: "Two-column cards",
  button: "Button",
  divider: "Divider line",
};

export const BRAND = {
  green: "#2d5a1e",
  darkGreen: "#1f3d17",
  gold: "#c9962b",
  page: "#f2f1ec",
};

export const FOOTER_DEFAULT = {
  company: "Harvest Best Inc.",
  dock: "Shipping dock: 1400 W Hi-Line Rd, Pharr, TX 78577",
  phone: "(210) 868-4628",
  email: "Sales@harvestbestinc.com",
  website: "harvestbestinc.com",
  mailing: "Harvest Best Inc, 24165 W Interstate 10 Ste 217 PMB 432, San Antonio, TX 78257-1160",
  reason: "You are receiving this because you are on the Harvest Best price sheet list.",
};

export function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function newBlock(type: BlockType, logoUrl = ""): Block {
  const id = newId();
  switch (type) {
    case "header":
      return { id, type, logoUrl };
    case "heading":
      return { id, type, eyebrow: "", title: "" };
    case "image":
      return { id, type, url: "", alt: "", link: "" };
    case "text":
      return { id, type, text: "" };
    case "columns":
      return { id, type, items: [emptyItem(), emptyItem()] };
    case "button":
      return { id, type, label: "Ask for availability", url: "mailto:Sales@harvestbestinc.com", note: "Or call (210) 868-4628 and talk to our sales desk." };
    case "divider":
      return { id, type };
  }
}

export function emptyItem(): ColumnItem {
  return { imageUrl: "", title: "", text: "" };
}

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Starting points the "New campaign" buttons use.
export function templateBlocks(kind: "blank" | "price-sheet" | "spotlight", logoUrl: string): Block[] {
  const header = { ...(newBlock("header", logoUrl) as Extract<Block, { type: "header" }>) };
  if (kind === "price-sheet") {
    return [
      header,
      { id: newId(), type: "heading", eyebrow: "FOB price sheet", title: "Today's FOB prices out of Pharr" },
      { id: newId(), type: "image", url: "", alt: "FOB price sheet", link: "" },
      { id: newId(), type: "text", text: "Prices are FOB Pharr, TX and subject to availability. Reply to this email or call (210) 868-4628 to book a load." },
      newBlock("button"),
    ];
  }
  if (kind === "spotlight") {
    return [
      header,
      { id: newId(), type: "heading", eyebrow: "New season", title: "" },
      { id: newId(), type: "image", url: "", alt: "", link: "" },
      { id: newId(), type: "text", text: "" },
      newBlock("columns"),
      { id: newId(), type: "text", text: "Tell us which varieties you need and how many cases a week, and we'll come back with availability and pricing." },
      newBlock("button"),
    ];
  }
  return [header, { id: newId(), type: "heading", eyebrow: "", title: "" }, { id: newId(), type: "text", text: "" }, newBlock("button")];
}

// ---- rendering -----------------------------------------------------------------------------------------------

const SERIF = "Georgia,'Times New Roman',serif";
const SANS = "Arial,Helvetica,sans-serif";

// Plain text -> HTML: blank line = new paragraph, **bold**, [label](url), bare links, {{merge tags}} left as they are.
export function textToHtml(text: string, color = "#333333", size = 15): string {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  return paragraphs
    .map((p) => {
      let h = esc(p);
      h = h.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
      h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+|tel:[^\s)]+)\)/g, `<a href="$2" style="color:${BRAND.green};text-decoration:underline;">$1</a>`);
      h = h.replace(/(^|[\s>])(https?:\/\/[^\s<]+)/g, `$1<a href="$2" style="color:${BRAND.green};text-decoration:underline;">$2</a>`);
      h = h.replace(/\n/g, "<br>");
      return `<p style="margin:0 0 14px 0;font-family:${SANS};font-size:${size}px;line-height:1.55;color:${color};">${h}</p>`;
    })
    .join("");
}

function imgTag(url: string, alt: string, width: number, extra = ""): string {
  return `<img src="${esc(url)}" alt="${esc(alt)}" width="${width}" style="display:block;width:100%;max-width:${width}px;height:auto;border:0;border-radius:6px;${extra}">`;
}

function renderBlock(b: Block): string {
  switch (b.type) {
    case "header":
      return `<tr><td align="center" style="background:#ffffff;padding:26px 20px 18px 20px;border-bottom:3px solid ${BRAND.gold};">${
        b.logoUrl ? `<img src="${esc(b.logoUrl)}" alt="Harvest Best" width="230" style="display:block;width:230px;max-width:70%;height:auto;border:0;">` : `<span style="font-family:${SERIF};font-size:26px;font-weight:bold;color:${BRAND.green};">Harvest Best</span>`
      }</td></tr>`;
    case "heading":
      if (!b.eyebrow && !b.title) return "";
      return `<tr><td style="padding:24px 30px 4px 30px;">${
        b.eyebrow ? `<div style="font-family:${SANS};font-size:12px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:${BRAND.gold};margin:0 0 8px 0;">${esc(b.eyebrow)}</div>` : ""
      }${b.title ? `<h1 style="margin:0;font-family:${SERIF};font-size:28px;line-height:1.25;color:${BRAND.darkGreen};">${esc(b.title)}</h1>` : ""}</td></tr>`;
    case "image": {
      if (!b.url) return "";
      const img = imgTag(b.url, b.alt, 540);
      return `<tr><td style="padding:16px 30px;">${b.link ? `<a href="${esc(b.link)}" style="text-decoration:none;">${img}</a>` : img}</td></tr>`;
    }
    case "text": {
      if (!b.text.trim()) return "";
      return `<tr><td style="padding:10px 30px 0 30px;">${textToHtml(b.text)}</td></tr>`;
    }
    case "columns": {
      const items = b.items.filter((i) => i.imageUrl || i.title || i.text);
      if (items.length === 0) return "";
      const rows: ColumnItem[][] = [];
      for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
      const cell = (it: ColumnItem | undefined, last: boolean) => {
        if (!it) return `<td class="col" width="50%" valign="top" style="padding:0;"></td>`;
        return `<td class="col" width="50%" valign="top" style="padding:0 ${last ? "0" : "8px"} 18px ${last ? "8px" : "0"};">${
          it.imageUrl ? `<div style="margin:0 0 10px 0;">${imgTag(it.imageUrl, it.title, 260)}</div>` : ""
        }${it.title ? `<div style="font-family:${SERIF};font-size:16px;font-weight:bold;color:${BRAND.green};margin:0 0 4px 0;">${esc(it.title)}</div>` : ""}${
          it.text ? textToHtml(it.text, "#333333", 14) : ""
        }</td>`;
      };
      return `<tr><td style="padding:16px 30px 0 30px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows
        .map((r) => `<tr>${cell(r[0], false)}${cell(r[1], true)}</tr>`)
        .join("")}</table></td></tr>`;
    }
    case "button": {
      if (!b.label || !b.url) return "";
      return `<tr><td align="center" style="padding:20px 30px 8px 30px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="${BRAND.green}" style="background:${BRAND.green};border-radius:4px;"><a href="${esc(b.url)}" style="display:inline-block;padding:14px 32px;font-family:${SANS};font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;">${esc(b.label)}</a></td></tr></table>${
        b.note ? `<p style="margin:12px 0 0 0;font-family:${SANS};font-size:13px;color:#555555;">${esc(b.note)}</p>` : ""
      }</td></tr>`;
    }
    case "divider":
      return `<tr><td style="padding:14px 30px;"><div style="border-top:1px solid #e4e2d8;line-height:1px;font-size:1px;">&nbsp;</div></td></tr>`;
  }
}

export function footerHtml(): string {
  const f = FOOTER_DEFAULT;
  const link = (href: string, label: string) => `<a href="${href}" style="color:#ffffff;text-decoration:underline;">${label}</a>`;
  return `<tr><td align="center" style="background:${BRAND.darkGreen};padding:22px 24px;font-family:${SANS};font-size:12px;line-height:1.6;color:#e7efe2;">
<div style="font-weight:bold;color:#ffffff;">${esc(f.company)}</div>
<div>${esc(f.dock)}</div>
<div>${link("tel:" + f.phone.replace(/[^\d]/g, ""), esc(f.phone))} &nbsp;|&nbsp; ${link("mailto:" + f.email, esc(f.email))} &nbsp;|&nbsp; ${link("https://" + f.website, esc(f.website))}</div>
<div style="margin-top:12px;color:#b9c9b3;">${esc(f.reason)}<br>${esc(f.mailing)}<br><a href="{{unsubscribe_url}}" style="color:#b9c9b3;text-decoration:underline;">Unsubscribe</a></div>
</td></tr>`;
}

export function wrapEmail(inner: string, preheader: string, title = ""): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title>
<style>@media only screen and (max-width:520px){.col{display:block!important;width:100%!important;padding:0 0 16px 0!important;}}</style></head>
<body style="margin:0;padding:0;background:${BRAND.page};">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${BRAND.page};">${esc(preheader)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${BRAND.page}" style="background:${BRAND.page};"><tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden;">
${inner}
</table></td></tr></table></body></html>`;
}

// Merge tags stay as {{first_name}} etc. in what this returns - they're filled in per person at send time
// (or with sample values in the preview).
export function renderBlocks(blocks: Block[], preheader: string, title = ""): string {
  const body = blocks.map(renderBlock).join("\n");
  return wrapEmail(`${body}\n${footerHtml()}`, preheader, title);
}

// Hand-written HTML still has to carry the unsubscribe link and the mailing address.
export function ensureCompliance(html: string): string {
  if (/\{\{\s*unsubscribe_url\s*\}\}/.test(html)) return html;
  const f = FOOTER_DEFAULT;
  const block = `<div style="text-align:center;font-family:${SANS};font-size:12px;color:#666666;padding:20px;">${esc(f.mailing)}<br><a href="{{unsubscribe_url}}" style="color:#666666;">Unsubscribe</a></div>`;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${block}</body>`) : html + block;
}

export interface MergeVars {
  first_name: string;
  last_name: string;
  company: string;
  email: string;
  unsubscribe_url: string;
}

export function applyMerge(html: string, vars: MergeVars): string {
  return html.replace(/\{\{\s*(first_name|last_name|company|email|unsubscribe_url)(?:\|([^}]*))?\s*\}\}/g, (_m, key: keyof MergeVars, fallback: string | undefined) => {
    const v = vars[key];
    if (key === "unsubscribe_url") return v;
    return esc(v || fallback?.trim() || "");
  });
}

export function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => {
      const t = label.replace(/<[^>]+>/g, "").trim();
      return t && t !== href ? `${t} (${href})` : href;
    })
    .replace(/<(br|\/p|\/div|\/h1|\/tr)\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export const SAMPLE_VARS: MergeVars = { first_name: "Alex", last_name: "Rivera", company: "Sample Produce Co.", email: "alex@example.com", unsubscribe_url: "#" };
