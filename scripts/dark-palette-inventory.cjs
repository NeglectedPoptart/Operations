const fs = require("fs"), path = require("path");
// Step 1 of 2: lists every color utility used in src/. Run both with: node scripts/dark-palette-inventory.cjs && node scripts/dark-palette-generate.cjs
const root = "src";
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(tsx|ts|css)$/.test(e.name)) files.push(p); } })(root);
const COLORS = "white|black|gray|neutral|slate|zinc|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand|brand-dark|sidebar|background|foreground|transparent";
const re = new RegExp("(?<![\\w-])((?:[a-z0-9\\-\\[\\]&>*:]+:)*)(bg|text|border|border-[trblxy]|ring|divide|placeholder|from|to|via|fill|stroke|outline|accent|decoration|shadow|caret)-(" + COLORS + ")(?:-(\\d{2,3}))?(?:/(\\d+|\\[[^\\]]+\\]))?(?![\\w-])", "g");
const counts = {};
for (const f of files) {
  const s = fs.readFileSync(f, "utf8");
  let m;
  while ((m = re.exec(s))) {
    const key = m[0];
    counts[key] = (counts[key] || 0) + 1;
  }
}
const arr = Object.entries(counts).sort((a, b) => b[1] - a[1]);
fs.writeFileSync(require("os").tmpdir() + "/hops-color-inventory.txt", arr.map(([k, v]) => v + "\t" + k).join("\n"));
console.log(arr.length, "distinct;", arr.reduce((a, [, v]) => a + v, 0), "total");
