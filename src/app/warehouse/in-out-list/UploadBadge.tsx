"use client";

import { useUploads, type UploadKind } from "./uploads";

// On a tab's name: its screenshot is still being read, or is done and hasn't been looked at.
export default function UploadBadge({ kind }: { kind: UploadKind }) {
  const mine = Object.values(useUploads()).filter((u) => u.kind === kind);
  if (mine.length === 0) return null;
  if (mine.some((u) => !u.result)) return <span className="ml-1.5 animate-pulse text-xs font-normal text-amber-600 dark:text-amber-400">reading…</span>;
  const failed = mine.some((u) => u.result && "error" in u.result);
  return <span className={`ml-1.5 text-xs font-normal ${failed ? "text-red-600" : "text-green-600"}`}>{failed ? "failed" : "✓"}</span>;
}
