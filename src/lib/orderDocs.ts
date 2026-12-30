// The printed order documents (Confirmation of Sale, Bill of Lading), laid out once as text and lines and drawn
// either into a PDF or onto a canvas (preview / image). Positions are on a 935 x 1210 sheet (US Letter).
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

export type DocKind = "cs" | "bol" | "po";
export const DOC_NAMES: Record<DocKind, string> = { cs: "Confirmation of Sale", bol: "Bill of Lading", po: "Purchase Order" };
export const SHEET = { width: 935, height: 1210 };

export type DocOp =
  | { t: "text"; x: number; y: number; s: string; size: number; bold?: boolean; align?: "right" | "center" }
  | { t: "line"; x1: number; x2: number; y: number; light?: boolean };
export type DocPage = DocOp[];

export interface DocData {
  orderNumber: string;
  shipDate: string; // MM/DD/YYYY
  payTerms: string;
  salesperson: string;
  buyer: string;
  customerPo: string;
  delivered: boolean;
  soldTo: string[]; // name, then address lines
  soldPhone: string;
  shipTo: string[];
  warehouse: { name: string; address: string[]; phone: string; fax: string; directions: string; hours: string[] };
  lines: { description: string; cases: number; price: number | null }[];
  charges: { name: string; qty: number; price: number }[]; // flat charges only - net ones are inside the price
  notes: { cs: string[]; bol: string[]; po?: string[] };
  shipping: { loadTime?: string; broker?: string; truck?: string; trailer?: string; driver?: string; chep?: string; tempLow?: string; tempHigh?: string; recorder?: string; grossWeight?: string; productOf?: string; origin?: string };
}

const COMPANY = { name: "Harvest Best, Inc.", street: "24165 Interstate 10W Ste 217, PMB 432", city: "San Antonio, Texas 78257", phone: "(210) 868-4628", fax: "(210) 899-0965", email: "sales@harvestbestinc.com" };

const CS_TERMS =
  "Terms and Conditions: Good delivery standards apply EXCLUDING hollow stem and damage by hollow stem, bruising and or discoloration/discoloration following bruising and enlarged and open bud clusters on broccoli and lettuce. The Prices listed are our agreed upon terms, and discrepancy need to be reported within 24 hours. NO ADJUSTMENTS WILL BE GIVEN WITHOUT PROPER USDA INSPECTION.(NO EXCEPTIONS) Short pays will not be accepted without a revised Harvest Best Inc invoice reflecting adjustment. All Sales F.O.B. No Grade Contract. In the event any action or proceeding is commenced to enforce the terms of this transaction or seller’s PACA trust rights, buyer agrees to pay all past due balances, along with the following as additional sums owed in connection with this transaction: (a) all costs of enforcement, including all attorney’s fees, costs, and expenses. The perishable agricultural commodities listed on this invoice are sold subject to the statutory trust authorized by section 5(c) of the Perishable Agricultural Commodities Act, 1930 (7 U.S.C. 499e(c)). The seller of these commodities retains a trust claim over these commodities, all inventories of food or other products derived from these commodities, and any receivables or proceeds from the sale of these commodities until full payment is received.";

const BOL_QUALITY = "Terms and Conditions: Good delivery standards apply EXCLUDING hollow stem and damage by hollow stem, bruising and or discoloration/discoloration following bruising and enlarged and open bud clusters on broccoli and lettuce.";

const BOL_TERMS =
  "The perishable agricultural commodities listed on this bill of lading are sold and subject to statutory trust authorized by section 5c of the Perishable Agricultural Commodities Act, 1930 (7 U.S.C. 499e©). The seller of these commodities retains a trust claim over these commodities, all inventories of food or other products delivered from these commodities, and any receivables or proceeds from the sale of these commodities until full payment is received. NO CLAIMS ACCEPTED UNLESS SUPPORTED BY USDA INSPECTION WITHING 24 HOURS FROM ARRIVAL. TERMS AND CONDITIONS The carrier agrees to transport the property under protective service at the temperature specified between the origin and destination shown herein and deliver same to the consignee in good condition at the delivery time specified. In the event the carrier fails to so transport and deliver the property then the carrier agrees to pay the property the total invoice value of product at origin resulting from such failure. The carrier warrants and represents to shipper and consignee, or other owner of shipment, that the motor vehicle described in this contract is covered by a valid effective insurance policy, in at least the amounts prescribed by the federal government. It is further represented that this shipment is covered by a presently effective cargo insurance policy, in at least the amount of $25,000.00 Additional coverage will be obtained to convey the actual value of said shipment. All parties acknowledge that the Truck Broker, for compensation received from the Carrier, has acted as the Carrier’s agent. It is acknowledged that the shipper or consignee has relied on the Truck Broker in securing adequate and satisfactory transportation services, and that the Truck Broker and Carrier agrees to indemnify and hold harmless the shipper or consignee or other owners of the property transported from any loss due to the Carrier’s negligence, act of omission, or any failure to fully perform and comply with the terms of agreement. NOTE: Liability Limitation for loss or damage in this shipment may be applicable. See 49 U.S.C. 14706© (1) (A) and (B). Carrier Receipt: I have read the above delivery and reporting instructions, I am satisfied that the description is in good shipping condition. In a case of misunderstanding and/or failure to follow the temperature and delivery instructions, I will be responsible. Shipper Receipt: This is certifying that the above-named commodities are properly classified, packaged, marked and labeled. And are in proper condition for transportation according to the applicable regulations of the DOT. Freight to be paid to carrier by the party that hired it without recourse for non-payment against other parties listed on this bill of lading.";

// The built-in PDF fonts only hold Latin-1 and a few curly marks.
const clean = (s: string) => s.replace(/→/g, "->").replace(/[^\n\x20-\x7E\xA0-\xFF‘’“”–—•…]/g, "?");

const num = (n: number, places = 2) => n.toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places });
const int = (n: number) => n.toLocaleString("en-US");

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
}

function wrap(fonts: Fonts, s: string, size: number, width: number, bold = false): string[] {
  const font = bold ? fonts.bold : fonts.regular;
  const out: string[] = [];
  for (const part of clean(s).split("\n")) {
    let line = "";
    for (const word of part.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(next, size) > width) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

function sheet(fonts: Fonts) {
  const pages: DocPage[] = [[]];
  const push = (op: DocOp) => pages[pages.length - 1].push(op);
  const text = (x: number, y: number, s: string, size = 11, o: { bold?: boolean; align?: "right" | "center" } = {}) => push({ t: "text", x, y, s: clean(s), size, ...o });
  const line = (y: number, x1 = 27, x2 = 908, light = false) => push({ t: "line", x1, x2, y, light });
  // Wrapped text from y down; returns the y after it.
  const para = (x: number, y: number, s: string, size: number, width: number, gap = size * 1.3, bold = false) => {
    for (const l of wrap(fonts, s, size, width, bold)) {
      text(x, y, l, size, { bold });
      y += gap;
    }
    return y;
  };
  return { pages, text, line, para, newPage: () => pages.push([]) };
}

function confirmation(d: DocData, fonts: Fonts): DocPage[] {
  const s = sheet(fonts);
  const { text, line, para } = s;
  const header = () => {
    text(449, 43, "Confirmation of Sale", 20, { bold: true, align: "center" });
    [COMPANY.name, COMPANY.street, COMPANY.city, `Phone: ${COMPANY.phone}`].forEach((l, i) => text(449, [65, 85, 101, 125][i], l, 12, { align: "center" }));
    text(905, 52, COMPANY.email, 9.5, { align: "right" });
    text(805, 104, `Order No:`, 19, { bold: true, align: "right" });
    text(810, 104, d.orderNumber, 19, { bold: true });
    text(800, 121, "Ship:", 12, { align: "right" });
    text(805, 121, d.shipDate, 12);
    text(800, 141, "Pay Terms:", 12, { align: "right" });
    para(805, 141, d.payTerms, 12, 105, 16);
  };
  header();

  text(26, 192, "Sold To", 12, { bold: true });
  text(26, 287, "Ship To", 12, { bold: true });
  let y = 192;
  for (const l of d.soldTo.slice(0, 5)) y = para(94, y, l, 12, 380, 15.5);
  if (d.soldPhone) text(94, y, `Phone: ${d.soldPhone}`, 12);
  y = Math.max(286, y + 30);
  for (const l of d.shipTo.slice(0, 5)) y = para(94, y, l, 12, 380, 15.5);
  (
    [
      ["Salesperson:", d.salesperson],
      ["Cust. PO:", d.customerPo],
      ["Buyer:", d.buyer],
      ["Sales Type:", "Normal"],
      ["Ship Terms:", d.delivered ? "Delivered" : "F.O.B."],
      ["Shipped From:", d.shipping.origin ?? ""],
    ] as const
  ).forEach(([k, v], i) => {
    text(730, 192 + i * 19.8, k, 12, { align: "right" });
    text(736, 192 + i * 19.8, v, 12);
  });

  const tableHead = (at: number) => {
    line(at);
    text(26, at + 15, "Description", 11, { bold: true });
    text(621, at + 15, "Quantity", 11, { bold: true, align: "right" });
    text(646, at + 15, "Unit", 11, { bold: true });
    text(775, at + 15, "Price", 11, { bold: true, align: "right" });
    text(905, at + 15, "Amount", 11, { bold: true, align: "right" });
    line(at + 20);
    return at + 34;
  };
  y = tableHead(Math.max(378, y + 20));
  const room = (need: number) => {
    if (y + need <= 1150) return;
    s.newPage();
    header();
    y = tableHead(200);
  };
  text(26, y, "Product", 10.5, { bold: true });
  y += 19;
  let cases = 0;
  let total = 0;
  const row = (desc: string, qty: number, unit: string, price: number | null, places: number) => {
    const parts = wrap(fonts, desc, 10.5, 500);
    room(parts.length * 14 + 4);
    text(621, y, int(qty), 10.5, { align: "right" });
    text(650, y, unit, 10.5);
    if (price !== null) {
      text(777, y, num(price, places), 10.5, { align: "right" });
      text(905, y, num(qty * price), 10.5, { align: "right" });
      total += Math.round(qty * price * 100) / 100;
    }
    for (const p of parts) {
      text(26, y, p, 10.5);
      y += 14;
    }
    y += 4;
  };
  for (const l of d.lines) {
    cases += l.cases;
    row(l.description, l.cases, "ctn", l.price, 4);
  }
  if (d.charges.length) {
    room(40);
    text(26, y, "Charges", 10.5, { bold: true });
    y += 19;
    for (const c of d.charges) row(c.name, c.qty, "", c.price, 2);
  }
  room(30);
  line(y - 8);
  text(26, y + 9, "Order Total", 10.5, { bold: true });
  text(621, y + 9, int(cases), 10.5, { bold: true, align: "right" });
  text(905, y + 9, num(total), 10.5, { bold: true, align: "right" });
  y += 50;

  // Messages, then the terms and the warehouse block pinned to the foot of the last page.
  room(40);
  text(37, y, "Messages", 12, { bold: true });
  y += 26;
  for (const n of d.notes.cs) {
    room(30);
    y = para(37, y, n, 10.5, 860, 14) + 14;
  }
  if (y > 710) {
    s.newPage();
    header();
  }
  line(722, 24, 905, true);
  para(24, 737, CS_TERMS, 9, 885, 11.2);
  text(38, 922, "Warehouse Name & Address:", 12.5, { bold: true });
  text(332, 922, "Directions", 12.5, { bold: true });
  text(626, 922, "Hours of Operation", 12.5, { bold: true });
  let a = 944;
  for (const l of [d.warehouse.name, ...d.warehouse.address]) a = para(39, a, l, 10.5, 270, 14.5);
  if (d.warehouse.phone) text(39, a + 11, `${d.warehouse.phone}  - Phone`, 10.5);
  if (d.warehouse.fax) text(39, a + 31, `${d.warehouse.fax}  - Fax`, 10.5);
  para(332, 944, d.warehouse.directions, 10.5, 270, 14.5);
  let h = 944;
  for (const l of d.warehouse.hours) h = para(626, h, l, 10.5, 280, 14.5);
  return s.pages;
}

function billOfLading(d: DocData, fonts: Fonts): DocPage[] {
  const s = sheet(fonts);
  const { text, line, para } = s;
  const sh = d.shipping;
  const header = () => {
    text(822, 89, `BILL OF LADING NO.: ${d.orderNumber}`, 19, { bold: true, align: "right" });
    (
      [
        ["SHIPPED DATE:", d.shipDate, 115],
        ["LOAD TIME:", sh.loadTime ?? "", 130],
        ["BROKER:", sh.broker ?? "", 150],
        ["SALESPERSON:", d.salesperson, 170],
        ["P.O. NO.:", d.customerPo, 189],
        ["SALES TERMS:", d.payTerms, 209],
        ["SHIP TERMS:", d.delivered ? "Delivered" : "F.O.B.", 229],
      ] as const
    ).forEach(([k, v, at]) => {
      text(714, at, k, 11.5, { bold: true, align: "right" });
      para(721, at, v, 11.5, 205, 14);
    });
    text(714, 249, "SHIP FROM:", 11.5, { bold: true, align: "right" });
    let f = 249;
    for (const l of d.warehouse.address) f = para(721, f, l, 11.5, 200, 15.5);
    text(64, 150, COMPANY.name, 11.5, { bold: true });
    text(93, 175, COMPANY.street, 12);
    text(93, 192, COMPANY.city, 12);
    text(64, 219, "PH", 11.5, { bold: true });
    text(93, 219, COMPANY.phone, 12);
    text(233, 219, "FAX", 11.5, { bold: true });
    text(270, 219, COMPANY.fax, 12);
  };
  header();

  text(64, 282, "SOLD TO:", 11.5, { bold: true });
  text(471, 282, "SHIP TO:", 11.5, { bold: true });
  let l1 = 301;
  for (const l of d.soldTo.slice(0, 5)) l1 = para(89, l1, l, 12, 360, 16);
  if (d.soldPhone) text(89, l1, `Phone: ${d.soldPhone}`, 12);
  let l2 = 301;
  for (const l of d.shipTo.slice(0, 5)) l2 = para(511, l2, l, 12, 390, 16);

  const tableHead = (at: number) => {
    line(at, 48, 882);
    text(142, at + 17, "SHIPPED", 11.5, { bold: true, align: "right" });
    text(178, at + 17, "DESCRIPTION", 11.5, { bold: true });
    text(876, at + 17, "GROSS WEIGHT", 11.5, { bold: true, align: "right" });
    line(at + 25, 48, 882);
    return at + 43;
  };
  let y = tableHead(Math.max(367, l1 + 20, l2 + 10));
  let cases = 0;
  for (const l of d.lines) {
    const parts = wrap(fonts, sh.productOf ? `${l.description}  [ Product of ${sh.productOf} ]` : l.description, 12, 590);
    if (y + parts.length * 16 > 700) {
      s.newPage();
      header();
      y = tableHead(367);
    }
    text(142, y, int(l.cases), 12, { align: "right" });
    cases += l.cases;
    for (const p of parts) {
      text(178, y, p, 12);
      y += 16;
    }
    y += 5;
  }
  line(y - 8, 48, 888, true);
  text(142, y + 10, int(cases), 12, { bold: true, align: "right" });
  if (sh.grossWeight) text(876, y + 10, sh.grossWeight, 12, { bold: true, align: "right" });

  let m = Math.max(y + 50, 620);
  text(69, m + 3, "Messages", 12, { bold: true });
  m += 20;
  for (const n of d.notes.bol) m = para(69, m, n, 10.5, 830, 14) + 5;
  if (m > 795) {
    s.newPage();
    header();
  }
  line(804, 58, 882, true);
  const pair = (k: string, v: string, x: number, vx: number, at: number) => {
    text(x, at, k, 11.5, { bold: true });
    text(vx, at, v, 12);
  };
  pair("TRUCK:", sh.truck ?? "", 63, 143, 821);
  pair("TRAILER LIC:", sh.trailer ?? "", 277, 363, 821);
  pair("DRIVER:", sh.driver ?? "", 507, 561, 821);
  pair("CHEP PALLETS:", sh.chep ?? "0", 729, 830, 821);
  pair("TEMPERATURE (F):", `LOW: ${sh.tempLow ?? ""}    HIGH: ${sh.tempHigh ?? ""}`, 262, 395, 841);
  pair("TEMPERATURE RECORDER:", sh.recorder ?? "0", 660, 835, 841);
  para(43, 861, BOL_QUALITY, 8, 850, 10);
  para(43, 887, BOL_TERMS, 8, 850, 9.6);
  text(198, 1048, "RELEASED BY", 10.5, { align: "center" });
  text(710, 1048, "DRIVER'S SIGNATURE", 10.5, { align: "center" });
  line(1157, 39, 363, true);
  line(1147, 556, 884, true);
  text(200, 1175, d.warehouse.name, 12, { align: "center" });
  text(720, 1162, "Received above in good condition and verified count", 9.5, { align: "center" });
  text(720, 1185, sh.driver ?? "", 12, { align: "center" });
  return s.pages;
}

// Our purchase order to the vendor: soldTo is the vendor, shipTo where it is going, prices are what we pay.
function purchaseOrder(d: DocData, fonts: Fonts): DocPage[] {
  const s = sheet(fonts);
  const { text, line, para } = s;
  const header = () => {
    text(449, 43, "Purchase Order", 20, { bold: true, align: "center" });
    [COMPANY.name, COMPANY.street, COMPANY.city, `Phone: ${COMPANY.phone}`].forEach((l, i) => text(449, [65, 85, 101, 125][i], l, 12, { align: "center" }));
    text(805, 104, "PO No:", 19, { bold: true, align: "right" });
    text(810, 104, d.orderNumber, 19, { bold: true });
    text(800, 121, "Date:", 12, { align: "right" });
    text(805, 121, d.shipDate, 12);
  };
  header();
  text(26, 192, "Vendor", 12, { bold: true });
  text(471, 192, "Ship To", 12, { bold: true });
  let v = 192;
  for (const l of d.soldTo.slice(0, 5)) v = para(94, v, l, 12, 360, 15.5);
  let w = 192;
  for (const l of d.shipTo.slice(0, 5)) w = para(539, w, l, 12, 360, 15.5);

  const tableHead = (at: number) => {
    line(at);
    text(26, at + 15, "Description", 11, { bold: true });
    text(621, at + 15, "Quantity", 11, { bold: true, align: "right" });
    text(775, at + 15, "Price", 11, { bold: true, align: "right" });
    text(905, at + 15, "Amount", 11, { bold: true, align: "right" });
    line(at + 20);
    return at + 38;
  };
  let y = tableHead(Math.max(300, v + 20, w + 20));
  const room = (need: number) => {
    if (y + need <= 1150) return;
    s.newPage();
    header();
    y = tableHead(200);
  };
  let cases = 0;
  let total = 0;
  for (const l of d.lines) {
    const parts = wrap(fonts, l.description, 10.5, 500);
    room(parts.length * 14 + 4);
    cases += l.cases;
    text(621, y, int(l.cases), 10.5, { align: "right" });
    if (l.price !== null) {
      text(777, y, num(l.price, 2), 10.5, { align: "right" });
      text(905, y, num(l.cases * l.price), 10.5, { align: "right" });
      total += Math.round(l.cases * l.price * 100) / 100;
    }
    for (const p of parts) {
      text(26, y, p, 10.5);
      y += 14;
    }
    y += 4;
  }
  room(30);
  line(y - 8);
  text(26, y + 9, "PO Total", 10.5, { bold: true });
  text(621, y + 9, int(cases), 10.5, { bold: true, align: "right" });
  text(905, y + 9, num(total), 10.5, { bold: true, align: "right" });
  y += 50;
  for (const n of d.notes.po ?? []) {
    room(30);
    y = para(37, y, n, 10.5, 860, 14) + 8;
  }
  return s.pages;
}

async function fontsFor(pdf: PDFDocument): Promise<Fonts> {
  return { regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
}

export async function layoutDoc(kind: DocKind, data: DocData): Promise<DocPage[]> {
  const fonts = await fontsFor(await PDFDocument.create());
  return kind === "cs" ? confirmation(data, fonts) : kind === "po" ? purchaseOrder(data, fonts) : billOfLading(data, fonts);
}

export async function docsToPdf(docs: DocPage[][]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fonts = await fontsFor(pdf);
  const k = 612 / SHEET.width;
  for (const ops of docs.flat()) {
    const page = pdf.addPage([612, 792]);
    for (const op of ops) {
      if (op.t === "line") {
        page.drawLine({ start: { x: op.x1 * k, y: 792 - op.y * k }, end: { x: op.x2 * k, y: 792 - op.y * k }, thickness: op.light ? 0.5 : 0.8, color: op.light ? rgb(0.6, 0.6, 0.6) : rgb(0, 0, 0) });
        continue;
      }
      const font = op.bold ? fonts.bold : fonts.regular;
      const width = font.widthOfTextAtSize(op.s, op.size);
      const x = op.align === "right" ? op.x - width : op.align === "center" ? op.x - width / 2 : op.x;
      page.drawText(op.s, { x: x * k, y: 792 - op.y * k, size: op.size * k, font });
    }
  }
  return pdf.save();
}

// Draws one page on a 2x canvas (preview and "save as image").
export function drawPage(canvas: HTMLCanvasElement, ops: DocPage) {
  canvas.width = SHEET.width * 2;
  canvas.height = SHEET.height * 2;
  const g = canvas.getContext("2d")!;
  g.scale(2, 2);
  g.fillStyle = "#fff";
  g.fillRect(0, 0, SHEET.width, SHEET.height);
  for (const op of ops) {
    if (op.t === "line") {
      g.strokeStyle = op.light ? "#999" : "#000";
      g.lineWidth = op.light ? 0.75 : 1.2;
      g.beginPath();
      g.moveTo(op.x1, op.y);
      g.lineTo(op.x2, op.y);
      g.stroke();
      continue;
    }
    g.fillStyle = "#000";
    g.font = `${op.bold ? "bold " : ""}${op.size}px Helvetica, Arial, sans-serif`;
    g.textAlign = op.align ?? "left";
    g.fillText(op.s, op.x, op.y);
  }
}
