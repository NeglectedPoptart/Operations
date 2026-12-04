// The promo banners that ship with the app (public/promos/*.jpg). Pictures the team uploads in the editor are stored in
// the mail_promos table (migration 195) and listed next to these.

export interface Promo {
  id: string;
  name: string;
  url: string;
  builtIn: boolean;
}

const BUILT_IN: { id: string; name: string; file: string }[] = [
  { id: "builtin-grape-tomatoes", name: "Grape Tomatoes - clam shell and bulk", file: "grape-tomatoes.jpg" },
  { id: "builtin-broccoli-fresh", name: "Asian Cut Broccoli - fresh & ready to ship", file: "asian-cut-broccoli-fresh.jpg" },
  { id: "builtin-broccoli-crowns", name: "Asian Cut Broccoli - #2 crowns", file: "asian-cut-broccoli-crowns.jpg" },
  { id: "builtin-bell-peppers", name: "Premium Bell Peppers", file: "premium-bell-peppers.jpg" },
];

// baseUrl is the app's address - an email's pictures must be full web addresses.
export function builtInPromos(baseUrl: string): Promo[] {
  return BUILT_IN.map((p) => ({ id: p.id, name: p.name, url: `${baseUrl.replace(/\/$/, "")}/promos/${p.file}`, builtIn: true }));
}
