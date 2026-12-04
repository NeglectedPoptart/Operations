// Auto-saved draft of the New Inspection form, kept on the device (the text in localStorage, the photos in IndexedDB) so a
// refresh, a dropped connection or a crashed tab doesn't lose what has been entered. Browser-only.

export interface InspectionDraft {
  planId: string;
  inspectionTime: string;
  header: Record<string, string>;
  sampleSize: string;
  counts: Record<string, string>;
  samples: Record<string, string>[];
  notes1: string;
  notes2: string;
  result: string;
  reason: string;
  savedAt: number;
}

const KEY = "hops-qc-inspection-draft-v1";
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

export function loadDraft(): InspectionDraft | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as InspectionDraft;
    if (!d || typeof d.planId !== "string" || Date.now() - (d.savedAt ?? 0) > MAX_AGE_MS) {
      window.localStorage.removeItem(KEY);
      return null;
    }
    return d;
  } catch {
    return null;
  }
}

export function saveDraft(d: Omit<InspectionDraft, "savedAt">): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...d, savedAt: Date.now() }));
  } catch {
    // storage full or blocked - the form still works, it just isn't backed up
  }
}

export function clearDraft(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

// ---- photos ----------------------------------------------------------------------------------------------------

const DB = "hops-qc-draft";
const STORE = "photos";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadDraftPhotos(): Promise<{ id: string; blob: Blob }[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
      req.onsuccess = () => resolve(((req.result as { id: string; blob: Blob; order: number }[]) ?? []).sort((a, b) => a.order - b.order).map(({ id, blob }) => ({ id, blob })));
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

// Replaces the stored photos with exactly this list.
export async function saveDraftPhotos(photos: { id: string; blob: Blob }[]): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      store.clear();
      photos.forEach((p, order) => store.put({ id: p.id, blob: p.blob, order }));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    // ignore - photos just aren't backed up
  }
}
