// The warehouse every lot is in. Real names are used instead of codes ("01" is Envision Cold Storage).
export const DEFAULT_WAREHOUSE = "Envision";

export function warehouseName(w: string | null | undefined): string {
  const t = (w ?? "").trim();
  if (!t || t === "01" || /^unassigned$/i.test(t)) return DEFAULT_WAREHOUSE;
  return t;
}
