// Big phone photos are far too heavy for an email - shrink them before they go up. PNGs that are already small
// (a price sheet) are left exactly as they are so the text stays sharp.
export async function prepareImage(file: File): Promise<{ blob: Blob; ext: string; type: string }> {
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
  if (file.type === "image/gif" || (file.type === "image/png" && file.size <= 1_500_000)) return { blob: file, ext, type: file.type };
  try {
    const bitmap = await createImageBitmap(file);
    const maxW = 1400;
    const scale = Math.min(1, maxW / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.88));
    if (blob) return { blob, ext: "jpg", type: "image/jpeg" };
  } catch {
    // fall through to the original
  }
  return { blob: file, ext, type: file.type || "image/jpeg" };
}
