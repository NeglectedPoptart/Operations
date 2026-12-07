// Email signatures: the design settings, the person they are filled in for, and the HTML that comes out. Pure functions
// (no server code) so the designer's live preview, the add-in's API and the test email all produce the very same HTML.
// Everything is inline-styled tables because that is what Outlook (all versions) and phone mail apps render reliably.

export type SignatureLayout = "classic" | "stacked" | "minimal";
export type SignatureFont = "Arial" | "Calibri" | "Segoe UI" | "Verdana" | "Georgia" | "Tahoma";
// What a reply or forward gets: the whole signature, a one-line version, or nothing.
export type ReplyMode = "full" | "compact" | "none";

export interface SignatureConfig {
  layout: SignatureLayout;
  accent: string;
  textColor: string;
  font: SignatureFont;
  logoUrl: string;
  logoWidth: number;
  company: string;
  website: string;
  address: string;
  mainPhone: string;
  tagline: string;
  bannerUrl: string;
  bannerLink: string;
  bannerAlt: string;
  bannerWidth: number;
  linkedin: string;
  facebook: string;
  instagram: string;
  disclaimer: string;
  replyMode: ReplyMode;
  // Show each person's photo (uploaded on the People tab) when they have one.
  showPhoto: boolean;
  photoSize: number;
  photoShape: "circle" | "rounded" | "square";
}

export interface SignaturePerson {
  name: string;
  title: string;
  department: string;
  email: string;
  phone: string;
  mobile: string;
  photoUrl?: string;
}

export const LAYOUTS: { value: SignatureLayout; label: string; hint: string }[] = [
  { value: "classic", label: "Classic", hint: "Logo on the left, details on the right" },
  { value: "stacked", label: "Stacked", hint: "Name and details on top, logo underneath" },
  { value: "minimal", label: "Minimal", hint: "Text only, no logo" },
];

export const FONTS: SignatureFont[] = ["Arial", "Calibri", "Segoe UI", "Verdana", "Georgia", "Tahoma"];

export const DEFAULT_CONFIG: SignatureConfig = {
  layout: "classic",
  accent: "#15803d",
  textColor: "#1f2937",
  font: "Arial",
  logoUrl: "",
  logoWidth: 130,
  company: "Harvest Best Inc.",
  website: "",
  address: "",
  mainPhone: "",
  tagline: "",
  bannerUrl: "",
  bannerLink: "",
  bannerAlt: "",
  bannerWidth: 420,
  linkedin: "",
  facebook: "",
  instagram: "",
  disclaimer: "",
  replyMode: "compact",
  showPhoto: true,
  photoSize: 90,
  photoShape: "circle",
};

// A grey placeholder head-and-shoulders so the designer can show where a photo goes (preview only - mail apps don't
// load data: images, and real photos are always https links).
const PLACEHOLDER_PHOTO = `data:image/svg+xml;base64,${typeof btoa === "function" ? btoa('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#d1d5db"/><circle cx="100" cy="78" r="38" fill="#9ca3af"/><ellipse cx="100" cy="190" rx="70" ry="58" fill="#9ca3af"/></svg>') : ""}`;

export const SAMPLE_PERSON: SignaturePerson = {
  name: "Alex Rivera",
  title: "Director of Operations",
  department: "Operations",
  email: "alex.rivera@harvestbestinc.com",
  phone: "(956) 555-0142",
  mobile: "(956) 555-0188",
  photoUrl: PLACEHOLDER_PHOTO,
};

// Fills in anything missing so an old or half-saved design still renders.
export function normalizeConfig(raw: unknown): SignatureConfig {
  const c = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof SignatureConfig, unknown>>;
  const str = (k: keyof SignatureConfig): string => (typeof c[k] === "string" ? (c[k] as string) : String(DEFAULT_CONFIG[k]));
  const num = (k: keyof SignatureConfig, lo: number, hi: number): number => {
    const n = Number(c[k]);
    return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : (DEFAULT_CONFIG[k] as number);
  };
  const layout = LAYOUTS.some((l) => l.value === c.layout) ? (c.layout as SignatureLayout) : DEFAULT_CONFIG.layout;
  const font = FONTS.includes(c.font as SignatureFont) ? (c.font as SignatureFont) : DEFAULT_CONFIG.font;
  const replyMode: ReplyMode = c.replyMode === "full" || c.replyMode === "none" || c.replyMode === "compact" ? c.replyMode : DEFAULT_CONFIG.replyMode;
  return {
    layout,
    font,
    replyMode,
    accent: color(str("accent"), DEFAULT_CONFIG.accent),
    textColor: color(str("textColor"), DEFAULT_CONFIG.textColor),
    logoUrl: str("logoUrl"),
    logoWidth: num("logoWidth", 40, 300),
    company: str("company"),
    website: str("website"),
    address: str("address"),
    mainPhone: str("mainPhone"),
    tagline: str("tagline"),
    bannerUrl: str("bannerUrl"),
    bannerLink: str("bannerLink"),
    bannerAlt: str("bannerAlt"),
    bannerWidth: num("bannerWidth", 100, 640),
    linkedin: str("linkedin"),
    facebook: str("facebook"),
    instagram: str("instagram"),
    disclaimer: str("disclaimer"),
    showPhoto: typeof c.showPhoto === "boolean" ? c.showPhoto : DEFAULT_CONFIG.showPhoto,
    photoSize: num("photoSize", 40, 200),
    photoShape: c.photoShape === "rounded" || c.photoShape === "square" || c.photoShape === "circle" ? c.photoShape : DEFAULT_CONFIG.photoShape,
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const color = (v: string, fallback: string) => (/^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim() : fallback);

// Only web addresses (a bare "harvestbest.com" gets https://) - never javascript: or anything else.
export function safeUrl(v: string): string {
  const t = v.trim();
  if (!t) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  return /^https?:\/\/[^\s"'<>]+$/i.test(withScheme) ? withScheme : "";
}

const telHref = (p: string) => `tel:${p.replace(/[^\d+]/g, "")}`;

function link(href: string, text: string, c: SignatureConfig): string {
  return `<a href="${esc(href)}" style="color:${c.accent};text-decoration:none">${esc(text)}</a>`;
}

function socials(c: SignatureConfig): string {
  const items = [
    ["LinkedIn", safeUrl(c.linkedin)],
    ["Facebook", safeUrl(c.facebook)],
    ["Instagram", safeUrl(c.instagram)],
  ].filter(([, u]) => u);
  return items.map(([label, u]) => `<a href="${esc(u)}" style="color:${c.accent};text-decoration:none">${label}</a>`).join(`<span style="color:#9ca3af"> &nbsp;|&nbsp; </span>`);
}

function contactLines(c: SignatureConfig, p: SignaturePerson): string[] {
  const label = (l: string) => `<span style="color:${c.accent};font-weight:bold">${l}</span>&nbsp;`;
  const lines: string[] = [];
  const phones: string[] = [];
  if (p.phone.trim()) phones.push(`${label("T")}${link(telHref(p.phone), p.phone.trim(), c)}`);
  if (p.mobile.trim()) phones.push(`${label("M")}${link(telHref(p.mobile), p.mobile.trim(), c)}`);
  if (phones.length === 0 && c.mainPhone.trim()) phones.push(`${label("T")}${link(telHref(c.mainPhone), c.mainPhone.trim(), c)}`);
  if (phones.length) lines.push(phones.join(`<span style="color:#9ca3af"> &nbsp;|&nbsp; </span>`));
  if (p.email.trim()) lines.push(`${label("E")}${link(`mailto:${p.email.trim()}`, p.email.trim(), c)}`);
  const site = safeUrl(c.website);
  if (site) lines.push(`${label("W")}${link(site, site.replace(/^https?:\/\//i, "").replace(/\/$/, ""), c)}`);
  return lines;
}

function nameBlock(c: SignatureConfig, p: SignaturePerson): string {
  const sub = p.title.trim() || p.department.trim();
  return [
    p.name.trim() ? `<div style="font-size:16px;font-weight:bold;color:${c.accent};line-height:1.25">${esc(p.name.trim())}</div>` : "",
    sub ? `<div style="font-size:13px;color:${c.textColor};line-height:1.35">${esc(sub)}</div>` : "",
    c.company.trim() ? `<div style="font-size:13px;font-weight:bold;color:${c.textColor};line-height:1.35">${esc(c.company.trim())}</div>` : "",
  ].join("");
}

function logoImg(c: SignatureConfig): string {
  const src = safeUrl(c.logoUrl);
  if (!src) return "";
  return `<img src="${esc(src)}" width="${c.logoWidth}" alt="${esc(c.company.trim() || "Logo")}" style="display:block;border:0;outline:none;width:${c.logoWidth}px;max-width:${c.logoWidth}px;height:auto">`;
}

// A person's photo: an https link (their upload), or the grey placeholder used in the designer preview.
function photoImg(c: SignatureConfig, p: SignaturePerson): string {
  if (!c.showPhoto) return "";
  const raw = (p.photoUrl ?? "").trim();
  const src = raw.startsWith("data:image/svg+xml;base64,") ? raw : safeUrl(raw);
  if (!src) return "";
  const radius = c.photoShape === "circle" ? "50%" : c.photoShape === "rounded" ? "12px" : "0";
  return `<img src="${esc(src)}" width="${c.photoSize}" height="${c.photoSize}" alt="${esc(p.name.trim() || "Photo")}" style="display:block;border:0;outline:none;width:${c.photoSize}px;height:${c.photoSize}px;border-radius:${radius}">`;
}

function banner(c: SignatureConfig): string {
  const src = safeUrl(c.bannerUrl);
  if (!src) return "";
  const img = `<img src="${esc(src)}" width="${c.bannerWidth}" alt="${esc(c.bannerAlt.trim())}" style="display:block;border:0;outline:none;width:${c.bannerWidth}px;max-width:100%;height:auto">`;
  const href = safeUrl(c.bannerLink);
  return `<tr><td colspan="2" style="padding:12px 0 0 0">${href ? `<a href="${esc(href)}" style="text-decoration:none">${img}</a>` : img}</td></tr>`;
}

function disclaimer(c: SignatureConfig): string {
  const t = c.disclaimer.trim();
  if (!t) return "";
  return `<tr><td colspan="2" style="padding:12px 0 0 0;font-size:10px;line-height:1.4;color:#6b7280">${esc(t).replace(/\n/g, "<br>")}</td></tr>`;
}

// The one-line version used on replies and forwards.
function compact(c: SignatureConfig, p: SignaturePerson): string {
  const parts = [
    p.name.trim() ? `<b style="color:${c.accent}">${esc(p.name.trim())}</b>` : "",
    p.title.trim() ? esc(p.title.trim()) : "",
    c.company.trim() ? esc(c.company.trim()) : "",
    (p.mobile.trim() || p.phone.trim() || c.mainPhone.trim()) ? link(telHref(p.mobile.trim() || p.phone.trim() || c.mainPhone.trim()), (p.mobile.trim() || p.phone.trim() || c.mainPhone.trim()), c) : "",
  ].filter(Boolean);
  return `<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:${c.font},Helvetica,sans-serif;font-size:12px;color:${c.textColor}"><tr><td>${parts.join(`<span style="color:#9ca3af"> &nbsp;|&nbsp; </span>`)}</td></tr></table>`;
}

// mode "compact" is what replies / forwards get when the design says so; the rest is the full signature.
export function renderSignature(config: SignatureConfig, person: SignaturePerson, mode: "full" | "compact" = "full"): string {
  const c = config;
  if (mode === "compact") return compact(c, person);

  const lines = contactLines(c, person);
  const detail = lines.map((l) => `<div style="font-size:12px;color:${c.textColor};line-height:1.6">${l}</div>`).join("");
  const addr = c.address.trim() ? `<div style="font-size:11px;color:#6b7280;line-height:1.5;padding-top:4px">${esc(c.address.trim()).replace(/\n/g, "<br>")}</div>` : "";
  const tag = c.tagline.trim() ? `<div style="font-size:12px;font-style:italic;color:${c.accent};padding-top:6px">${esc(c.tagline.trim())}</div>` : "";
  const soc = socials(c);
  const socRow = soc ? `<div style="font-size:12px;padding-top:6px">${soc}</div>` : "";
  const logo = logoImg(c);
  const photo = photoImg(c, person);
  const text = `${nameBlock(c, person)}<div style="height:6px;line-height:6px">&nbsp;</div>${detail}${addr}${tag}${socRow}`;

  let body: string;
  if (c.layout === "classic" && (logo || photo)) {
    // photo on top, logo underneath, then the divider and the details
    const left = [photo, logo].filter(Boolean).join(`<div style="height:10px;line-height:10px">&nbsp;</div>`);
    body = `<tr><td style="padding:0 16px 0 0;vertical-align:top;border-right:2px solid ${c.accent}">${left}</td><td style="padding:0 0 0 16px;vertical-align:top">${text}</td></tr>`;
  } else if (c.layout === "stacked") {
    body = `<tr><td style="vertical-align:top">${photo ? `<div style="padding-bottom:8px">${photo}</div>` : ""}${nameBlock(c, person)}<div style="height:6px;border-bottom:2px solid ${c.accent};line-height:6px;width:60px">&nbsp;</div><div style="height:6px;line-height:6px">&nbsp;</div>${detail}${addr}${tag}${socRow}${logo ? `<div style="padding-top:10px">${logo}</div>` : ""}</td></tr>`;
  } else if (photo) {
    // minimal with a photo: photo, then the details with the accent bar
    body = `<tr><td style="padding:0 12px 0 0;vertical-align:top">${photo}</td><td style="vertical-align:top;border-left:3px solid ${c.accent};padding-left:12px">${text}</td></tr>`;
  } else {
    // minimal, and classic when there is no logo or photo to put on the left
    body = `<tr><td style="vertical-align:top;${c.layout === "minimal" ? `border-left:3px solid ${c.accent};padding-left:12px` : ""}">${text}</td></tr>`;
  }

  return `<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:${c.font},Helvetica,sans-serif;font-size:13px;color:${c.textColor}">${body}${banner(c)}${disclaimer(c)}</table>`;
}

// A name to show when the person isn't on the People list: the sender's Outlook display name, else the start of the address.
export function fallbackPerson(email: string, displayName: string): SignaturePerson {
  const name = displayName.trim() || email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
  return { name, title: "", department: "", email, phone: "", mobile: "" };
}
