// Generates src/app/dark-palette.css: dark values for every light-only color utility the app uses.
const fs = require("fs");
const inv = fs.readFileSync(require("os").tmpdir() + "/hops-color-inventory.txt", "utf8").split("\n").map((l) => l.split("\t")[1]).filter(Boolean);
const NEUTRAL = ["gray", "neutral", "slate", "zinc", "stone"];
const HUES = ["red", "green", "amber", "yellow", "orange", "blue", "sky", "teal", "purple", "emerald", "indigo", "violet", "pink", "rose", "lime", "cyan", "fuchsia"];
// literal palette values (Tailwind v4 oklch) so this file does not depend on theme variables being emitted
const P = {
  red: { 200: "oklch(88.5% .062 18.334)", 300: "oklch(80.8% .114 19.571)", 400: "oklch(70.4% .191 22.216)", 500: "oklch(63.7% .237 25.331)", 700: "oklch(50.5% .213 27.518)" },
  green: { 200: "oklch(92.5% .084 155.995)", 300: "oklch(87.1% .15 154.449)", 400: "oklch(79.2% .209 151.711)", 500: "oklch(72.3% .219 149.579)", 700: "oklch(52.7% .154 150.069)" },
  amber: { 200: "oklch(92.4% .12 95.746)", 300: "oklch(87.9% .169 91.605)", 400: "oklch(82.8% .189 84.429)", 500: "oklch(76.9% .188 70.08)", 700: "oklch(55.5% .163 48.998)" },
  yellow: { 200: "oklch(94.5% .129 101.54)", 300: "oklch(90.5% .182 98.111)", 400: "oklch(85.2% .199 91.936)", 500: "oklch(79.5% .184 86.047)", 700: "oklch(55.4% .135 66.442)" },
  orange: { 200: "oklch(90.1% .076 70.697)", 300: "oklch(83.7% .128 66.29)", 400: "oklch(75% .183 55.934)", 500: "oklch(70.5% .213 47.604)", 700: "oklch(55.3% .195 38.402)" },
  blue: { 200: "oklch(88.2% .059 254.128)", 300: "oklch(80.9% .105 251.813)", 400: "oklch(70.7% .165 254.624)", 500: "oklch(62.3% .214 259.815)", 700: "oklch(48.8% .243 264.376)" },
  sky: { 200: "oklch(90.1% .058 230.902)", 300: "oklch(82.8% .111 230.318)", 400: "oklch(74.6% .16 232.661)", 500: "oklch(68.5% .169 237.323)", 700: "oklch(50% .134 242.749)" },
  teal: { 200: "oklch(91% .096 180.426)", 300: "oklch(85.5% .138 181.071)", 400: "oklch(77.7% .152 181.912)", 500: "oklch(70.4% .14 182.503)", 700: "oklch(51.1% .096 186.391)" },
  purple: { 200: "oklch(90.2% .063 306.703)", 300: "oklch(82.7% .119 306.383)", 400: "oklch(71.4% .203 305.504)", 500: "oklch(62.7% .265 303.9)", 700: "oklch(49.6% .265 301.924)" },
  emerald: { 200: "oklch(90.5% .093 164.15)", 300: "oklch(84.5% .143 164.978)", 400: "oklch(76.5% .177 163.223)", 500: "oklch(69.6% .17 162.48)", 700: "oklch(50.8% .118 165.612)" },
  indigo: { 200: "oklch(87% .065 274.039)", 300: "oklch(78.5% .115 274.713)", 400: "oklch(67.3% .182 276.935)", 500: "oklch(58.5% .233 277.117)", 700: "oklch(45.7% .24 277.023)" },
  violet: { 200: "oklch(89.4% .057 293.283)", 300: "oklch(81.1% .111 293.571)", 400: "oklch(70.2% .183 293.541)", 500: "oklch(60.6% .25 292.717)", 700: "oklch(49.1% .27 292.581)" },
  pink: { 200: "oklch(89.9% .061 343.231)", 300: "oklch(82.3% .12 346.018)", 400: "oklch(71.8% .202 349.761)", 500: "oklch(65.6% .241 354.308)", 700: "oklch(52.5% .223 3.958)" },
  rose: { 200: "oklch(89.2% .058 10.001)", 300: "oklch(81% .117 11.638)", 400: "oklch(71.2% .194 13.428)", 500: "oklch(64.5% .246 16.439)", 700: "oklch(51.4% .222 16.935)" },
  lime: { 200: "oklch(93.8% .127 124.321)", 300: "oklch(89.7% .196 126.665)", 400: "oklch(84.1% .238 128.85)", 500: "oklch(76.8% .233 130.85)", 700: "oklch(53.2% .157 131.589)" },
  cyan: { 200: "oklch(91.7% .08 205.041)", 300: "oklch(86.5% .127 207.078)", 400: "oklch(78.9% .154 211.53)", 500: "oklch(71.5% .143 215.221)", 700: "oklch(52% .105 223.128)" },
  fuchsia: { 200: "oklch(90.3% .076 319.62)", 300: "oklch(83.3% .145 321.434)", 400: "oklch(74% .238 322.16)", 500: "oklch(66.7% .295 322.15)", 700: "oklch(51.8% .253 323.949)" },
};
const mix = (c, pct) => `color-mix(in oklab, ${c} ${pct}%, transparent)`;
const ink = (a) => `rgb(var(--d-ink) / ${a})`;
const alphaOf = (a) => {
  if (a === undefined) return 1;
  if (a.startsWith("[")) return Number(a.slice(1, -1));
  return Number(a) / 100;
};
const r2 = (n) => String(Math.round(n * 1000) / 1000);

// returns { prop, value } or null (leave alone)
function map(prefix, color, shade, alphaRaw) {
  const a = alphaOf(alphaRaw);
  const shadeN = shade ? Number(shade) : null;
  if (color === "transparent" || color === "brand" || color === "brand-dark" || color === "sidebar" || color === "background" || color === "foreground") return null;
  // ---- black ----
  if (color === "black") {
    if (prefix === "text") return { prop: "color", value: a === 1 ? "var(--d-text)" : ink(r2(a)) };
    if (prefix === "bg") return a <= 0.25 && alphaRaw ? { prop: "background-color", value: ink(r2(a)) } : null;
    if (prefix === "border") return alphaRaw ? { prop: "border-color", value: ink(r2(a)) } : null;
    if (prefix === "divide") return alphaRaw ? { prop: "border-color", value: ink(r2(a)) } : null;
    return null;
  }
  // ---- white ----
  if (color === "white") {
    if (prefix === "bg") return { prop: "background-color", value: a === 1 ? "var(--d-surface)" : `rgb(var(--d-surface-rgb) / ${r2(a)})` };
    return null;
  }
  // ---- neutrals ----
  if (NEUTRAL.includes(color)) {
    if (prefix === "bg") {
      const t = { 50: 0.04, 100: 0.07, 200: 0.1, 300: 0.14 }[shadeN];
      return t ? { prop: "background-color", value: ink(r2(t * a)) } : null;
    }
    if (prefix === "text") {
      const t = { 400: 0.5, 500: 0.6, 600: 0.7, 700: 0.8, 800: 0.9, 900: 1, 950: 1 }[shadeN];
      if (!t) return null;
      return { prop: "color", value: t === 1 ? "var(--d-text)" : ink(r2(t)) };
    }
    if (prefix === "border" || prefix === "divide") {
      const t = { 100: 0.08, 200: 0.12, 300: 0.18, 400: 0.28, 500: 0.35 }[shadeN];
      return t ? { prop: "border-color", value: ink(r2(t)) } : null;
    }
    return null;
  }
  // ---- hues ----
  if (HUES.includes(color)) {
    const pal = P[color];
    if (prefix === "text") {
      const to = { 600: 400, 700: 400, 800: 300, 900: 200, 950: 200 }[shadeN];
      if (!to) return null;
      return { prop: "color", value: a === 1 ? pal[to] : mix(pal[to], r2(a * 100)) };
    }
    if (prefix === "bg") {
      const pct = { 50: 10, 100: 16, 200: 24, 300: 32 }[shadeN];
      return pct ? { prop: "background-color", value: mix(pal[500], r2(pct * a)) } : null;
    }
    if (prefix === "border") {
      if (alphaRaw) return null;
      const to = { 100: 700, 200: 700, 300: 700, 400: 700 }[shadeN];
      return to ? { prop: "border-color", value: mix(pal[to], shadeN >= 300 ? 85 : 60) } : null;
    }
    if (prefix === "ring") {
      return [200, 300].includes(shadeN) ? { prop: "--tw-ring-color", value: pal[700] } : null;
    }
    return null;
  }
  return null;
}

const esc = (s) => s.replace(/([:/\[\].%])/g, "\\$1");
const rules = [];
const seen = new Set();
const re = /^((?:(?:hover|focus|disabled|placeholder|active):)*)(bg|text|border|ring|divide)-(white|black|[a-z]+)(?:-(\d{2,3}))?(?:\/(\d+|\[[^\]]+\]))?$/;
for (const tok of inv) {
  if (seen.has(tok)) continue;
  seen.add(tok);
  if (tok.startsWith("dark:") || tok.includes("print:") || tok.includes("group-") || tok.includes("peer-")) continue;
  const m = re.exec(tok);
  if (!m) continue;
  const [, variants, prefix, color, shade, alpha] = m;
  const out = map(prefix, color, shade, alpha);
  if (!out) continue;
  const vs = variants.split(":").filter(Boolean);
  const pseudoClasses = vs.filter((v) => v !== "placeholder").map((v) => `:${v}`).join("");
  const pseudoEl = vs.includes("placeholder") ? "::placeholder" : "";
  const excl = `${vs.map((v) => v + ":").join("")}${prefix}-`;
  const base = `.${esc(tok)}`;
  const guard = `:not([class*="dark:${excl}"])`;
  let sel;
  if (prefix === "divide") sel = `:where(.dark) ${base}${pseudoClasses}${guard} > :not(:last-child)`;
  else sel = `:where(.dark) ${base}${pseudoClasses}${guard}${pseudoEl}`;
  rules.push(`  ${sel} { ${out.prop}: ${out.value}; }`);
}
// Bright solid backgrounds keep dark text on them.
const brights = [];
for (const h of ["amber", "yellow", "orange", "lime", "sky", "cyan", "green"]) for (const s of [200, 300, 400, 500]) brights.push(`[class*="bg-${h}-${s}"]`);
const keepBlack = brights.map((b) => `  :where(.dark) .text-black${b}:not([class*="dark:text-"])`).join(",\n");
const css = `/* GENERATED by scripts/dark-palette-generate.cjs from every light-only color utility the app uses.
   Gives each one a dark value unless the same element already has its own dark: counterpart for that property
   (the :not([class*="dark:..."]) guard), so hand-written dark styles always win. Palette tokens live in globals.css. */
@media screen {
${rules.join("\n")}
${keepBlack} { color: #111; }
}
`;
fs.writeFileSync("src/app/dark-palette.css", css);
console.log(rules.length, "rules");
