import type { SrItem } from "./types";

// How an item reads on a printed document.
export const itemDocName = (i: SrItem) => [i.commodity?.trim() || i.name, i.variety, i.pack_style, i.size, i.label, i.grade].map((v) => v?.trim()).filter(Boolean).join(" ");
