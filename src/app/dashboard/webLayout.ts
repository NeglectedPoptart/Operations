// Lays out the Web: a hub in the middle, a ring of section bubbles around it, and each section's pages fanned out
// beyond it. Pure geometry - the drawing is in WebMap.tsx.

export interface WebSection {
  label: string;
  // Set when the section is a single page of its own (Messages, Documents): the bubble opens that page.
  href?: string;
  items: { href: string; label: string }[];
}

export interface PlacedPage {
  href: string;
  label: string;
  x: number;
  y: number;
}

export interface PlacedSection {
  label: string;
  href?: string;
  hue: number;
  x: number;
  y: number;
  pages: PlacedPage[];
}

export interface WebLayout {
  sections: PlacedSection[];
  ringRadius: number;
  bounds: { x: number; y: number; w: number; h: number };
}

export const SECTION_R = 58;
export const PAGE_R = 35;
export const HUB_R = 50;

// Rings of pages around a section: radius, how many fit, and the angle between neighbours.
const RINGS = [
  { r: 112, cap: 6, step: 38 },
  { r: 182, cap: 8, step: 31 },
  { r: 252, cap: 10, step: 25 },
];

function ringCounts(m: number): number[] {
  const counts: number[] = [];
  let left = m;
  for (const ring of RINGS) {
    if (left <= 0) break;
    const take = Math.min(left, ring.cap);
    counts.push(take);
    left -= take;
  }
  return counts;
}

const PALETTE = [140, 205, 30, 265, 340, 175, 55, 300, 100, 225, 15, 190, 75, 320, 250, 0, 120, 160];

export function layoutWeb(sections: WebSection[]): WebLayout {
  const own = sections.map((s) => (s.href && s.items.length <= 1 ? [] : s.items));
  const reach = own.map((items) => {
    const counts = ringCounts(items.length);
    return counts.length === 0 ? SECTION_R + 12 : RINGS[counts.length - 1].r + PAGE_R + 8;
  });
  const widths = reach.map((r) => 2 * r * 0.82);
  const total = widths.reduce((a, b) => a + b, 0);
  const ringRadius = Math.max(total / (2 * Math.PI), 230);

  let cursor = 0;
  const placed: PlacedSection[] = sections.map((s, i) => {
    const theta = -Math.PI / 2 + (cursor + widths[i] / 2) / ringRadius;
    cursor += widths[i];
    const x = Math.cos(theta) * ringRadius;
    const y = Math.sin(theta) * ringRadius;
    const pages: PlacedPage[] = [];
    const counts = ringCounts(own[i].length);
    let at = 0;
    counts.forEach((count, k) => {
      const ring = RINGS[k];
      const span = Math.min(170, (count - 1) * ring.step);
      for (let j = 0; j < count; j++) {
        const phi = count === 1 ? theta : theta - (span / 2) * (Math.PI / 180) + (span * (Math.PI / 180) * j) / (count - 1);
        const item = own[i][at++];
        pages.push({ href: item.href, label: item.label, x: x + Math.cos(phi) * ring.r, y: y + Math.sin(phi) * ring.r });
      }
    });
    return { label: s.label, href: s.href, hue: PALETTE[i % PALETTE.length], x, y, pages };
  });

  relax(placed);

  let minX = -HUB_R, maxX = HUB_R, minY = -HUB_R, maxY = HUB_R;
  for (const s of placed) {
    for (const p of [{ x: s.x, y: s.y, r: SECTION_R }, ...s.pages.map((pg) => ({ x: pg.x, y: pg.y, r: PAGE_R }))]) {
      minX = Math.min(minX, p.x - p.r);
      maxX = Math.max(maxX, p.x + p.r);
      minY = Math.min(minY, p.y - p.r);
      maxY = Math.max(maxY, p.y + p.r);
    }
  }
  const pad = 50;
  // After relaxing, the ring is wherever the sections ended up (their average distance from the hub).
  const settledRing = placed.length > 0 ? placed.reduce((a, s) => a + Math.hypot(s.x, s.y), 0) / placed.length : ringRadius;
  return { sections: placed, ringRadius: settledRing, bounds: { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 } };
}

// Nudges bubbles apart until none overlap, while a gentle spring keeps every page near its place around its section
// and every section near the ring - so the web packs closer together and looks hand-arranged instead of ruled out.
function relax(sections: PlacedSection[]) {
  type Node = { x: number; y: number; r: number; hx: number; hy: number; k: number; ref: { x: number; y: number } };
  const nodes: Node[] = [];
  for (const s of sections) {
    nodes.push({ x: s.x, y: s.y, r: SECTION_R, hx: s.x, hy: s.y, k: 0.08, ref: s });
    for (const p of s.pages) nodes.push({ x: p.x, y: p.y, r: PAGE_R, hx: p.x, hy: p.y, k: 0.03, ref: p });
  }
  const GAP = 7;
  for (let iter = 0; iter < 220; iter++) {
    for (const a of nodes) {
      a.x += (a.hx - a.x) * a.k;
      a.y += (a.hy - a.y) * a.k;
      // keep clear of the hub
      const d = Math.hypot(a.x, a.y) || 1;
      const need = HUB_R + a.r + 14;
      if (d < need) {
        a.x = (a.x / d) * need;
        a.y = (a.y / d) * need;
      }
    }
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const min = a.r + b.r + GAP;
        if (dist < min) {
          const push = (min - dist) / 2;
          const ux = dx / dist, uy = dy / dist;
          a.x -= ux * push;
          a.y -= uy * push;
          b.x += ux * push;
          b.y += uy * push;
        }
      }
    }
  }
  for (const n of nodes) {
    n.ref.x = n.x;
    n.ref.y = n.y;
  }
}

// Splits a label into short lines to sit inside a bubble.
export function wrapLabel(label: string, maxChars: number, maxLines = 3): string[] {
  const words = label.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (line && (line + " " + w).length > maxChars) {
      lines.push(line);
      line = w;
    } else {
      line = line ? line + " " + w : w;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const rest = lines.splice(maxLines - 1).join(" ");
    lines.push(rest);
  }
  return lines;
}
