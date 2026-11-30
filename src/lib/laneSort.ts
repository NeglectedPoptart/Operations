import type { Lane } from "./types";

// The order lanes are shown in: grouped by Source (from) with Pharr always first, then the other sources A-Z. Inside a
// source, lanes sort by how far the freight goes: same state first (Texas to Texas), then the Midwest / central
// states, then the East Coast, then the West Coast - and inside each of those by distance from the source, then by
// number of drops, then name. A multi-drop lane counts as its farthest drop.

type Pt = [number, number]; // latitude, longitude

// Approximate geographic centre of each state (good enough to rank distances).
const STATE: Record<string, Pt> = {
  AL: [32.8, -86.8], AK: [64.2, -149.5], AZ: [34.2, -111.7], AR: [34.9, -92.4], CA: [37.2, -119.5], CO: [39.0, -105.5],
  CT: [41.6, -72.7], DE: [39.0, -75.5], DC: [38.9, -77.0], FL: [28.6, -82.4], GA: [32.7, -83.4], HI: [20.8, -156.3],
  ID: [44.4, -114.6], IL: [40.0, -89.2], IN: [39.9, -86.3], IA: [42.1, -93.5], KS: [38.5, -98.4], KY: [37.5, -85.3],
  LA: [31.1, -92.0], ME: [45.4, -69.2], MD: [39.0, -76.8], MA: [42.3, -71.8], MI: [44.3, -85.4], MN: [46.3, -94.3],
  MS: [32.7, -89.7], MO: [38.4, -92.5], MT: [47.0, -109.6], NE: [41.5, -99.8], NV: [39.3, -116.6], NH: [43.7, -71.6],
  NJ: [40.1, -74.7], NM: [34.4, -106.1], NY: [42.9, -75.5], NC: [35.6, -79.4], ND: [47.5, -100.5], OH: [40.3, -82.8],
  OK: [35.6, -97.5], OR: [43.9, -120.6], PA: [40.9, -77.8], RI: [41.7, -71.5], SC: [33.9, -80.9], SD: [44.4, -100.2],
  TN: [35.9, -86.4], TX: [31.5, -99.3], UT: [39.3, -111.7], VT: [44.1, -72.7], VA: [37.5, -78.8], WA: [47.4, -120.5],
  WV: [38.6, -80.6], WI: [44.6, -89.9], WY: [43.0, -107.5],
};

// Texas cities that come up often, so Texas-to-Texas lanes order by real distance from Pharr.
const TX_CITY: Record<string, Pt> = {
  pharr: [26.19, -98.18], mcallen: [26.2, -98.23], edinburg: [26.3, -98.16], brownsville: [25.9, -97.5], harlingen: [26.19, -97.7],
  laredo: [27.5, -99.5], "corpus christi": [27.8, -97.4], "san antonio": [29.42, -98.49], austin: [30.27, -97.74],
  houston: [29.76, -95.37], temple: [31.1, -97.34], waco: [31.55, -97.15], dallas: [32.78, -96.8], denton: [33.21, -97.13],
  "fort worth": [32.75, -97.33], "el paso": [31.76, -106.49], lubbock: [33.58, -101.85], amarillo: [35.22, -101.83],
};

// Other cities that come up as destinations, so the order follows real distance (a state's centre can be well off:
// Miami is much farther from Pharr than the middle of Florida). Anything not listed falls back to its state's centre.
const CITY: Record<string, Pt> = {
  "miami,FL": [25.76, -80.19], "ocala,FL": [29.19, -82.14], "gainesville,FL": [29.65, -82.32], "orlando,FL": [28.54, -81.38],
  "tampa,FL": [27.95, -82.46], "jacksonville,FL": [30.33, -81.66], "atlanta,GA": [33.75, -84.39], "commerce,GA": [34.2, -83.46],
  "powder springs,GA": [33.86, -84.68], "savannah,GA": [32.08, -81.09], "greensboro,NC": [36.07, -79.79], "charlotte,NC": [35.23, -80.84],
  "raleigh,NC": [35.78, -78.64], "richmond,VA": [37.54, -77.44], "salem,VA": [37.29, -80.05], "jessup,MD": [39.15, -76.77],
  "lanham,MD": [38.97, -76.86], "baltimore,MD": [39.29, -76.61], "philadelphia,PA": [39.95, -75.17], "new york,NY": [40.71, -74.0],
  "boston,MA": [42.36, -71.06], "chicago,IL": [41.88, -87.63], "streetsboro,OH": [41.24, -81.35], "columbus,OH": [39.96, -83.0],
  "detroit,MI": [42.33, -83.05], "indianapolis,IN": [39.77, -86.16], "kansas city,MO": [39.1, -94.58], "st. louis,MO": [38.63, -90.2],
  "minneapolis,MN": [44.98, -93.27], "memphis,TN": [35.15, -90.05], "nashville,TN": [36.16, -86.78], "oklahoma city,OK": [35.47, -97.52],
  "denver,CO": [39.74, -104.99], "phoenix,AZ": [33.45, -112.07], "nogales,AZ": [31.34, -110.94], "las vegas,NV": [36.17, -115.14],
  "los angeles,CA": [34.05, -118.24], "mira loma,CA": [34.0, -117.54], "clements,CA": [38.19, -121.08], "stockton,CA": [37.96, -121.29],
  "fresno,CA": [36.74, -119.79], "clackamas,OR": [45.41, -122.57], "portland,OR": [45.52, -122.68], "seattle,WA": [47.61, -122.33],
};

// Regions, by rank. 0 = same state as the source is handled separately.
const EAST = new Set(["FL", "GA", "SC", "NC", "VA", "WV", "MD", "DE", "DC", "PA", "NJ", "NY", "CT", "RI", "MA", "VT", "NH", "ME", "AL", "MS", "TN", "KY"]);
const WEST = new Set(["CA", "OR", "WA", "NV", "AZ", "UT", "ID", "MT", "WY", "CO", "NM", "AK", "HI"]);
// Everything else is the Midwest / central: IL OH IN MI WI MN IA MO KS NE SD ND OK AR LA.

function regionRank(state: string, sourceState: string | null): number {
  if (state === sourceState) return 0;
  if (WEST.has(state)) return 3;
  if (EAST.has(state)) return 2;
  if (STATE[state]) return 1;
  return 4;
}

function km(a: Pt, b: Pt): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

interface Drop {
  state: string;
  city: string;
}

// "Los Angeles, CA & Houston, TX (2 Drop)" -> [{LA, CA}, {Houston, TX}]
function drops(destination: string): Drop[] {
  const out: Drop[] = [];
  for (const part of destination.split("&")) {
    const m = part.match(/^\s*(.*?)\s*,\s*([A-Za-z]{2})\b/);
    if (m) out.push({ city: m[1].toLowerCase(), state: m[2].toUpperCase() });
  }
  return out;
}

function sourceOrigin(hub: string): { point: Pt; state: string | null } {
  const m = hub.match(/,\s*([A-Za-z]{2})\b/);
  const state = m ? m[1].toUpperCase() : null;
  const city = hub.split(",")[0].trim().toLowerCase();
  const point = (state === "TX" ? TX_CITY[city] : undefined) ?? (state ? (CITY[`${city},${state}`] ?? STATE[state]) : undefined) ?? TX_CITY.pharr;
  return { point, state };
}

interface Key {
  region: number;
  distance: number;
  drops: number;
}

const keyCache = new Map<string, Key>();
function keyOf(from: string, destination: string): Key {
  const id = `${from}|${destination}`;
  const hit = keyCache.get(id);
  if (hit) return hit;
  const origin = sourceOrigin(from);
  const list = drops(destination);
  let region = list.length === 0 ? 4 : 0;
  let distance = 0;
  for (const d of list) {
    region = Math.max(region, regionRank(d.state, origin.state));
    const where = (d.state === "TX" ? TX_CITY[d.city] : undefined) ?? CITY[`${d.city},${d.state}`] ?? STATE[d.state];
    if (where) distance = Math.max(distance, km(origin.point, where));
  }
  const key = { region, distance, drops: Math.max(1, list.length) };
  keyCache.set(id, key);
  return key;
}

type SortableLane = Pick<Lane, "from_hub" | "destination" | "position">;

export function compareLanes(a: SortableLane, b: SortableLane): number {
  const rank = (hub: string) => (hub.trim().toLowerCase().startsWith("pharr") ? 0 : 1);
  const r = rank(a.from_hub) - rank(b.from_hub);
  if (r !== 0) return r;
  const hub = a.from_hub.trim().toLowerCase().localeCompare(b.from_hub.trim().toLowerCase());
  if (hub !== 0) return hub;
  const ka = keyOf(a.from_hub, a.destination);
  const kb = keyOf(b.from_hub, b.destination);
  if (ka.region !== kb.region) return ka.region - kb.region;
  if (Math.abs(ka.distance - kb.distance) > 1) return ka.distance - kb.distance;
  if (ka.drops !== kb.drops) return ka.drops - kb.drops;
  const dest = a.destination.toLowerCase().localeCompare(b.destination.toLowerCase());
  if (dest !== 0) return dest;
  return (a.position ?? 0) - (b.position ?? 0);
}
