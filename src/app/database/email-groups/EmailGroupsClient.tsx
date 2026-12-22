"use client";

import { useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import type { EmailGroup } from "@/lib/emailGroups";
import { deleteEmailGroup, saveEmailGroup } from "./actions";

const input = "w-full rounded-md border border-black/20 bg-transparent px-2 py-1.5 text-sm dark:border-white/20";

function GroupForm({ group, onSaved, onDelete }: { group: EmailGroup | null; onSaved: (g: EmailGroup) => void; onDelete?: () => void }) {
  const [name, setName] = useState(group?.name ?? "");
  const [emails, setEmails] = useState((group?.emails ?? []).join("\n"));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ error: boolean; text: string } | null>(null);

  async function save() {
    setBusy(true);
    setNote(null);
    const res = await saveEmailGroup(group?.id ?? null, name, emails);
    setBusy(false);
    if ("error" in res) return setNote({ error: true, text: res.error });
    onSaved(res.group);
    if (group) {
      setEmails(res.group.emails.join("\n"));
      setNote({ error: false, text: "Saved." });
    } else {
      setName("");
      setEmails("");
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-black/10 p-4 dark:border-white/10">
      <h2 className="text-sm font-bold">{group ? group.name : "New group"}</h2>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Group name" className={input} />
      <textarea value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="Email addresses, one per line" rows={4} className={input} />
      {note && <p className={`text-sm ${note.error ? "text-red-600" : "text-green-600"}`}>{note.text}</p>}
      <div className="flex justify-between gap-2">
        <button onClick={save} disabled={busy} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60">
          {busy ? "Saving..." : group ? "Save" : "Add group"}
        </button>
        {onDelete && (
          <button onClick={onDelete} className="text-sm font-medium text-red-600 hover:underline">
            Delete
          </button>
        )}
      </div>
    </div>
  );
}

export default function EmailGroupsClient({ initialGroups }: { initialGroups: EmailGroup[] }) {
  const confirm = useConfirm();
  const [groups, setGroups] = useState(initialGroups);

  const upsert = (g: EmailGroup) => setGroups((list) => [...list.filter((x) => x.id !== g.id), g].sort((a, b) => a.name.localeCompare(b.name)));

  async function remove(g: EmailGroup) {
    if (!(await confirm(`Delete the group "${g.name}"?`))) return;
    const res = await deleteEmailGroup(g.id);
    if ("error" in res) return alert(res.error);
    setGroups((list) => list.filter((x) => x.id !== g.id));
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Email Groups</h1>
        <p className="text-sm text-black/60 dark:text-white/60">Named lists of people HOPS can email.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {groups.map((g) => (
          <GroupForm key={g.id} group={g} onSaved={upsert} onDelete={() => remove(g)} />
        ))}
        <GroupForm group={null} onSaved={upsert} />
      </div>
    </div>
  );
}
