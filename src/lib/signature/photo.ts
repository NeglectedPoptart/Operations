import { createClient } from "@/lib/supabase/client";

// Signature photos (browser only): each photo is cropped to a square around its centre and shrunk, so every person's
// comes out the same shape and small enough for an email, then goes to the public marketing-assets bucket.

const SIZE = 320;

export async function squarePhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - side) / 2;
  // People are usually in the upper part of a portrait, so crop a little higher than dead centre.
  const sy = bitmap.height > bitmap.width ? Math.max(0, (bitmap.height - side) / 2 - side * 0.08) : 0;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't resize pictures.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, SIZE, SIZE);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.88));
  if (!blob) throw new Error("Couldn't prepare that picture.");
  return blob;
}

export async function uploadSignaturePhoto(file: File, email: string): Promise<string> {
  let blob: Blob;
  try {
    blob = await squarePhoto(file);
  } catch {
    throw new Error(`${file.name}: couldn't read that picture (a JPG or PNG works; iPhone HEIC files need converting first).`);
  }
  const slug = email.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const path = `signature-photos/${slug}-${Date.now()}.jpg`;
  const supabase = createClient();
  const { error } = await supabase.storage.from("marketing-assets").upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000" });
  if (error) throw new Error(`${file.name}: ${error.message}`);
  return supabase.storage.from("marketing-assets").getPublicUrl(path).data.publicUrl;
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// Which person a picture belongs to, going by its file name: "Alex Rivera.jpg", "alex-rivera.png", "Rivera, Alex.jpg",
// "alex.rivera@harvestbestinc.com.jpg" or "alex.rivera.jpg". A name two people share is left unmatched.
export function matchPhotos<P extends { email: string; name: string }>(files: File[], people: P[]): { matched: { file: File; person: P }[]; unmatched: string[] } {
  const index = new Map<string, P[]>();
  const add = (k: string, p: P) => {
    if (!k) return;
    const list = index.get(k) ?? [];
    if (!list.includes(p)) list.push(p);
    index.set(k, list);
  };
  for (const p of people) {
    add(key(p.email), p);
    add(key(p.email.split("@")[0]), p);
    add(key(p.name), p);
    const words = p.name.trim().split(/\s+/).filter(Boolean);
    if (words.length >= 2) add(key(`${words[words.length - 1]}${words.slice(0, -1).join("")}`), p);
  }
  const matched: { file: File; person: P }[] = [];
  const unmatched: string[] = [];
  const used = new Set<string>();
  for (const file of files) {
    const base = file.name.replace(/\.[a-z0-9]+$/i, "");
    const hit = index.get(key(base));
    if (hit && hit.length === 1 && !used.has(hit[0].email)) {
      used.add(hit[0].email);
      matched.push({ file, person: hit[0] });
    } else {
      unmatched.push(file.name);
    }
  }
  return { matched, unmatched };
}
