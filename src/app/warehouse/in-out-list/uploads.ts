"use client";

import { useSyncExternalStore } from "react";

// Screenshot uploads in progress. Kept outside the page components, so an upload carries on (and its result waits)
// while you are on the other tab.

export type UploadKind = "inbounds" | "orders";
export type UploadResult = { ok: true; rows: number; kept: number; skipped: number } | { error: string };
export type Upload = { kind: UploadKind; listDate: string; result: UploadResult | null }; // null while it is being read

const FAILED = "Couldn't read that - try again.";
let uploads: Record<string, Upload> = {};
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const publish = (next: Record<string, Upload>) => {
  uploads = next;
  listeners.forEach((l) => l());
};
const idOf = (kind: UploadKind, listDate: string) => `${kind}:${listDate}`;
const empty: Record<string, Upload> = {};

export function useUploads() {
  return useSyncExternalStore(subscribe, () => uploads, () => empty);
}

export function useUpload(kind: UploadKind, listDate: string): Upload | undefined {
  return useUploads()[idOf(kind, listDate)];
}

// Once its result has been shown.
export function clearUpload(kind: UploadKind, listDate: string) {
  const next = { ...uploads };
  delete next[idOf(kind, listDate)];
  publish(next);
}

export async function startUpload(kind: UploadKind, listDate: string, file: File) {
  const id = idOf(kind, listDate);
  // A second paste on a list that is still being read would put every line on it twice.
  if (uploads[id] && !uploads[id].result) return;
  publish({ ...uploads, [id]: { kind, listDate, result: null } });
  let result: UploadResult;
  try {
    const base64 = await new Promise<string>((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(",")[1] ?? "");
      fr.onerror = () => reject(new Error("read"));
      fr.readAsDataURL(file);
    });
    const res = await fetch("/api/in-out-upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, listDate, base64, mediaType: file.type }) });
    result = res.ok ? ((await res.json()) as UploadResult) : { error: FAILED };
  } catch {
    result = { error: FAILED };
  }
  publish({ ...uploads, [id]: { kind, listDate, result } });
}
