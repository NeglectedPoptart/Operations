"use client";

import { useEffect, useState } from "react";
import DocumentsClient, { type DocOrder } from "./DocumentsClient";
import { loadDocument } from "./actions";

// The Documents tab of a sales order or purchase order window.
export default function DocumentTab({ type, id }: { type: "so" | "po"; id: string }) {
  const [state, setState] = useState<{ doc: DocOrder } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    loadDocument(type, id)
      .then((r) => live && setState(r))
      .catch(() => live && setState({ error: "Couldn't load the document - try again." }));
    return () => {
      live = false;
    };
  }, [type, id]);
  if (!state) return <p className="py-6 text-center text-sm text-black/50">Loading...</p>;
  if ("error" in state) return <p className="text-sm text-red-600">{state.error}</p>;
  return (
    <div className="space-y-2">
      <p className="text-xs text-black/50">Shows what was last saved - save your changes first.</p>
      <DocumentsClient embedded orders={[state.doc]} initialId={state.doc.order.id} />
    </div>
  );
}
