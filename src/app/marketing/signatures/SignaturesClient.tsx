"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { matchPhotos, uploadSignaturePhoto } from "@/lib/signature/photo";
import { DEFAULT_CONFIG, FONTS, LAYOUTS, SAMPLE_PERSON, fallbackPerson, renderSignature, type ReplyMode, type SignatureConfig, type SignaturePerson } from "@/lib/signature/render";
import { deletePerson, deleteTemplate, importHopsUsers, savePerson, saveTemplate, sendSignatureTest, setDefaultTemplate, syncFromMicrosoft, type SignaturePersonRow, type SignatureTemplate } from "./actions";

const input = "w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black placeholder:text-black/35";
const labelCls = "block space-y-0.5 text-xs font-medium text-black/60 dark:text-white/60";
type Tab = "designs" | "people" | "deploy";

// The photo a person gets: their own upload here, else the one on their Employee File.
function photoFor(p: SignaturePersonRow, employeePhotos: Record<string, string>): string {
  return p.photo_url || employeePhotos[p.email.toLowerCase()] || employeePhotos[`name:${p.name.trim().toLowerCase()}`] || "";
}

export default function SignaturesClient({ initialTemplates, initialPeople, employeePhotos, base }: { initialTemplates: SignatureTemplate[]; initialPeople: SignaturePersonRow[]; employeePhotos: Record<string, string>; base: string }) {
  const [tab, setTab] = useState<Tab>("designs");
  const [templates, setTemplates] = useState(initialTemplates);
  const [people, setPeople] = useState(initialPeople);
  const tabCls = (on: boolean) => `rounded-t px-4 py-2 text-sm font-semibold ${on ? "border-b-2 border-green-700 text-green-800 dark:text-green-400" : "text-black/60 hover:text-black dark:text-white/60 dark:hover:text-white"}`;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Email Signatures</h1>
        <p className="text-sm text-black/60 dark:text-white/60">Design the company signature once. An Outlook add-in puts it on everyone&apos;s new messages, replies and forwards - Outlook on the web, new and classic Outlook, Mac, and the phone apps.</p>
      </div>
      <div className="flex gap-1 border-b border-black/10 dark:border-white/10">
        <button onClick={() => setTab("designs")} className={tabCls(tab === "designs")}>
          Designs
        </button>
        <button onClick={() => setTab("people")} className={tabCls(tab === "people")}>
          People <span className="font-mono text-xs font-normal text-black/50 dark:text-white/50">{people.length}</span>
        </button>
        <button onClick={() => setTab("deploy")} className={tabCls(tab === "deploy")}>
          Deploy
        </button>
      </div>
      {tab === "designs" && <Designs templates={templates} setTemplates={setTemplates} people={people} employeePhotos={employeePhotos} />}
      {tab === "people" && <People people={people} setPeople={setPeople} templates={templates} employeePhotos={employeePhotos} />}
      {tab === "deploy" && <Deploy people={people} base={base} />}
    </div>
  );
}

// ---- Designs -------------------------------------------------------------------------------------------------------

function previewDoc(html: string): string {
  return `<!doctype html><html><body style="margin:0;padding:16px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111"><p style="margin:0 0 18px">Thanks - talk tomorrow.</p>${html}</body></html>`;
}

function Designs({ templates, setTemplates, people, employeePhotos }: { templates: SignatureTemplate[]; setTemplates: (f: (p: SignatureTemplate[]) => SignatureTemplate[]) => void; people: SignaturePersonRow[]; employeePhotos: Record<string, string> }) {
  const confirm = useConfirm();
  const [selectedId, setSelectedId] = useState<string | "new">(templates.find((t) => t.is_default)?.id ?? templates[0]?.id ?? "new");
  const selected = templates.find((t) => t.id === selectedId) ?? null;
  const [name, setName] = useState(selected?.name ?? "New design");
  const [cfg, setCfg] = useState<SignatureConfig>(selected?.config ?? DEFAULT_CONFIG);
  const [previewAs, setPreviewAs] = useState("sample");
  const [previewMode, setPreviewMode] = useState<"full" | "compact">("full");
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [pending, startTransition] = useTransition();

  const dirty = !selected || selected.name !== name || JSON.stringify(selected.config) !== JSON.stringify(cfg);
  const person: SignaturePerson = useMemo(() => {
    if (previewAs === "sample") return SAMPLE_PERSON;
    const p = people.find((x) => x.email === previewAs);
    return p ? { name: p.name, title: p.title, department: p.department, email: p.email, phone: p.phone, mobile: p.mobile, photoUrl: photoFor(p, employeePhotos) } : fallbackPerson(previewAs, "");
  }, [previewAs, people, employeePhotos]);
  const html = useMemo(() => renderSignature(cfg, person, previewMode), [cfg, person, previewMode]);
  const set = <K extends keyof SignatureConfig>(k: K, v: SignatureConfig[K]) => setCfg((prev) => ({ ...prev, [k]: v }));
  const note = (text: string, ok = true) => setMessage({ text, ok });

  function pick(id: string | "new") {
    const t = templates.find((x) => x.id === id);
    setSelectedId(id);
    setName(t?.name ?? "New design");
    setCfg(t?.config ?? DEFAULT_CONFIG);
    setMessage(null);
  }

  function save() {
    startTransition(async () => {
      const r = await saveTemplate(selected?.id ?? null, name, cfg);
      if ("error" in r) return note(r.error, false);
      setTemplates((prev) => (selected ? prev.map((t) => (t.id === r.template.id ? r.template : t)) : [...prev, r.template]));
      setSelectedId(r.template.id);
      note("Saved. New messages pick it up right away.");
    });
  }

  function duplicate() {
    startTransition(async () => {
      const r = await saveTemplate(null, `${name} copy`, cfg);
      if ("error" in r) return note(r.error, false);
      setTemplates((prev) => [...prev, r.template]);
      setSelectedId(r.template.id);
      setName(r.template.name);
      setCfg(r.template.config);
      note("Duplicated.");
    });
  }

  function makeDefault() {
    if (!selected) return;
    startTransition(async () => {
      const r = await setDefaultTemplate(selected.id);
      if ("error" in r) return note(r.error, false);
      setTemplates((prev) => prev.map((t) => ({ ...t, is_default: t.id === selected.id })));
      note("This is now the default - everyone without their own design gets it.");
    });
  }

  async function remove() {
    if (!selected) return;
    if (!(await confirm(`Delete the "${selected.name}" design? People assigned to it go back to the default.`))) return;
    startTransition(async () => {
      const r = await deleteTemplate(selected.id);
      if ("error" in r) return note(r.error, false);
      const rest = templates.filter((t) => t.id !== selected.id);
      setTemplates(() => rest);
      pick(rest.find((t) => t.is_default)?.id ?? rest[0]?.id ?? "new");
    });
  }

  function test() {
    startTransition(async () => {
      const r = await sendSignatureTest(cfg, person);
      if ("error" in r) return note(r.error, false);
      note(`Test email sent to ${r.to}. Open it in Outlook and on your phone.`);
    });
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[14rem_1fr]">
      <div className="space-y-2">
        {templates.map((t) => (
          <button key={t.id} onClick={() => pick(t.id)} className={`block w-full rounded-lg border px-3 py-2 text-left text-sm ${t.id === selectedId ? "border-green-600 bg-green-600/10" : "border-black/10 hover:bg-black/5 dark:border-white/10 dark:hover:bg-white/5"}`}>
            <span className="font-medium">{t.name}</span>
            {t.is_default && <span className="ml-2 rounded bg-green-600/20 px-1.5 py-0.5 text-[11px] font-semibold text-green-700 dark:text-green-400">Default</span>}
          </button>
        ))}
        <button onClick={() => pick("new")} className={`block w-full rounded-lg border border-dashed px-3 py-2 text-left text-sm ${selectedId === "new" ? "border-green-600" : "border-black/20 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/5"}`}>
          + New design
        </button>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-4">
          <label className={labelCls}>
            Design name
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} />
          </label>

          <Group title="Layout">
            <div className="grid grid-cols-3 gap-2">
              {LAYOUTS.map((l) => (
                <button key={l.value} onClick={() => set("layout", l.value)} title={l.hint} className={`rounded-md border px-2 py-2 text-left text-xs ${cfg.layout === l.value ? "border-green-600 bg-green-600/10" : "border-black/10 hover:bg-black/5 dark:border-white/10 dark:hover:bg-white/5"}`}>
                  <span className="block text-sm font-medium">{l.label}</span>
                  <span className="text-black/50 dark:text-white/50">{l.hint}</span>
                </button>
              ))}
            </div>
          </Group>

          <Group title="Style">
            <div className="grid grid-cols-3 gap-3">
              <label className={labelCls}>
                Accent color
                <div className="flex items-center gap-1.5">
                  <input type="color" value={cfg.accent} onChange={(e) => set("accent", e.target.value)} className="h-8 w-9 cursor-pointer rounded border border-gray-300 bg-white p-0.5" aria-label="Accent color" />
                  <input className={input} value={cfg.accent} onChange={(e) => set("accent", e.target.value)} />
                </div>
              </label>
              <label className={labelCls}>
                Text color
                <div className="flex items-center gap-1.5">
                  <input type="color" value={cfg.textColor} onChange={(e) => set("textColor", e.target.value)} className="h-8 w-9 cursor-pointer rounded border border-gray-300 bg-white p-0.5" aria-label="Text color" />
                  <input className={input} value={cfg.textColor} onChange={(e) => set("textColor", e.target.value)} />
                </div>
              </label>
              <label className={labelCls}>
                Font
                <select className={input} value={cfg.font} onChange={(e) => set("font", e.target.value as SignatureConfig["font"])}>
                  {FONTS.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </label>
            </div>
          </Group>

          <Group title="Photo" hint="Each person's own photo, uploaded on the People tab. People without one just show the rest of the signature.">
            <div className="grid grid-cols-3 gap-3">
              <label className="flex items-center gap-2 self-end pb-1.5 text-sm">
                <input type="checkbox" checked={cfg.showPhoto} onChange={(e) => set("showPhoto", e.target.checked)} />
                Show photos
              </label>
              <label className={labelCls}>
                Size (px)
                <input className={input} type="number" min={40} max={200} value={cfg.photoSize} onChange={(e) => set("photoSize", Number(e.target.value) || 90)} />
              </label>
              <label className={labelCls}>
                Shape
                <select className={input} value={cfg.photoShape} onChange={(e) => set("photoShape", e.target.value as SignatureConfig["photoShape"])}>
                  <option value="circle">Circle</option>
                  <option value="rounded">Rounded square</option>
                  <option value="square">Square</option>
                </select>
              </label>
            </div>
          </Group>

          <Group title="Logo" hint="Needs a public https link to the image. The Harvest Best logo is already hosted by HOPS.">
            <div className="grid grid-cols-[1fr_6rem] gap-3">
              <label className={labelCls}>
                Logo image link
                <input className={input} value={cfg.logoUrl} onChange={(e) => set("logoUrl", e.target.value)} placeholder="https://..." />
              </label>
              <label className={labelCls}>
                Width (px)
                <input className={input} type="number" min={40} max={300} value={cfg.logoWidth} onChange={(e) => set("logoWidth", Number(e.target.value) || 130)} />
              </label>
            </div>
          </Group>

          <Group title="Company lines" hint="Printed for everyone. Each person's name, title, phone and email come from the People tab.">
            <div className="grid grid-cols-2 gap-3">
              <label className={labelCls}>
                Company name
                <input className={input} value={cfg.company} onChange={(e) => set("company", e.target.value)} />
              </label>
              <label className={labelCls}>
                Website
                <input className={input} value={cfg.website} onChange={(e) => set("website", e.target.value)} placeholder="harvestbest.com" />
              </label>
              <label className={labelCls}>
                Main phone (when someone has none)
                <input className={input} value={cfg.mainPhone} onChange={(e) => set("mainPhone", e.target.value)} />
              </label>
              <label className={labelCls}>
                Tagline
                <input className={input} value={cfg.tagline} onChange={(e) => set("tagline", e.target.value)} />
              </label>
              <label className={`${labelCls} col-span-2`}>
                Address
                <textarea className={input} rows={2} value={cfg.address} onChange={(e) => set("address", e.target.value)} />
              </label>
            </div>
          </Group>

          <Group title="Banner" hint="A promo image under the signature (a new product, a trade show). Leave the link empty to hide it.">
            <div className="grid grid-cols-[1fr_6rem] gap-3">
              <label className={labelCls}>
                Banner image link
                <input className={input} value={cfg.bannerUrl} onChange={(e) => set("bannerUrl", e.target.value)} placeholder="https://..." />
              </label>
              <label className={labelCls}>
                Width (px)
                <input className={input} type="number" min={100} max={640} value={cfg.bannerWidth} onChange={(e) => set("bannerWidth", Number(e.target.value) || 420)} />
              </label>
              <label className={labelCls}>
                Click goes to
                <input className={input} value={cfg.bannerLink} onChange={(e) => set("bannerLink", e.target.value)} placeholder="https://..." />
              </label>
              <label className={labelCls}>
                Alt text
                <input className={input} value={cfg.bannerAlt} onChange={(e) => set("bannerAlt", e.target.value)} />
              </label>
            </div>
          </Group>

          <Group title="Social links">
            <div className="grid grid-cols-3 gap-3">
              <label className={labelCls}>
                LinkedIn
                <input className={input} value={cfg.linkedin} onChange={(e) => set("linkedin", e.target.value)} />
              </label>
              <label className={labelCls}>
                Facebook
                <input className={input} value={cfg.facebook} onChange={(e) => set("facebook", e.target.value)} />
              </label>
              <label className={labelCls}>
                Instagram
                <input className={input} value={cfg.instagram} onChange={(e) => set("instagram", e.target.value)} />
              </label>
            </div>
          </Group>

          <Group title="Replies and forwards">
            <label className={labelCls}>
              What a reply or forward gets
              <select className={input} value={cfg.replyMode} onChange={(e) => set("replyMode", e.target.value as ReplyMode)}>
                <option value="compact">One line (name, title, company, phone)</option>
                <option value="full">The full signature</option>
                <option value="none">No signature</option>
              </select>
            </label>
          </Group>

          <Group title="Legal footer">
            <textarea className={input} rows={3} value={cfg.disclaimer} onChange={(e) => set("disclaimer", e.target.value)} placeholder="Confidentiality notice (optional)" />
          </Group>
        </div>

        <div className="space-y-3 xl:sticky xl:top-4 xl:self-start">
          <div className="flex flex-wrap items-center gap-2">
            <select className={`${input} max-w-[14rem]`} value={previewAs} onChange={(e) => setPreviewAs(e.target.value)} aria-label="Preview as">
              <option value="sample">Preview as: sample person</option>
              {people.map((p) => (
                <option key={p.email} value={p.email}>
                  Preview as: {p.name || p.email}
                </option>
              ))}
            </select>
            <div className="flex overflow-hidden rounded-md border border-black/20 text-xs dark:border-white/20">
              <button onClick={() => setPreviewMode("full")} className={`px-2.5 py-1.5 ${previewMode === "full" ? "bg-green-600 text-white" : "hover:bg-black/5 dark:hover:bg-white/5"}`}>
                New message
              </button>
              <button onClick={() => setPreviewMode("compact")} className={`px-2.5 py-1.5 ${previewMode === "compact" ? "bg-green-600 text-white" : "hover:bg-black/5 dark:hover:bg-white/5"}`}>
                Reply (one line)
              </button>
            </div>
          </div>
          <iframe title="Signature preview" sandbox="" srcDoc={previewDoc(html)} className="h-80 w-full rounded-lg border border-black/10 bg-white dark:border-white/10" />
          <div className="flex flex-wrap items-center gap-2">
            <button disabled={pending || !dirty} onClick={save} className="rounded-md bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50">
              {pending ? "Working..." : selected ? "Save changes" : "Save design"}
            </button>
            {selected && !selected.is_default && (
              <button disabled={pending} onClick={makeDefault} className="rounded-md border border-black/20 px-3 py-2 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/5">
                Make default
              </button>
            )}
            {selected && (
              <button disabled={pending} onClick={duplicate} className="rounded-md border border-black/20 px-3 py-2 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/5">
                Duplicate
              </button>
            )}
            <button disabled={pending} onClick={test} className="rounded-md border border-black/20 px-3 py-2 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/5">
              Email me a test
            </button>
            {selected && !selected.is_default && (
              <button disabled={pending} onClick={() => void remove()} className="ml-auto rounded-md border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10">
                Delete
              </button>
            )}
          </div>
          {dirty && selected && <p className="text-xs text-amber-600 dark:text-amber-400">Unsaved changes.</p>}
          {message && <p className={`text-sm ${message.ok ? "text-green-700 dark:text-green-400" : "text-red-600"}`}>{message.text}</p>}
        </div>
      </div>
    </div>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-lg border border-black/10 p-3 dark:border-white/10">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="text-xs text-black/50 dark:text-white/50">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

// ---- People --------------------------------------------------------------------------------------------------------

function ago(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} d ago`;
}

function People({ people, setPeople, templates, employeePhotos }: { people: SignaturePersonRow[]; setPeople: React.Dispatch<React.SetStateAction<SignaturePersonRow[]>>; templates: SignatureTemplate[]; employeePhotos: Record<string, string> }) {
  const confirm = useConfirm();
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [newEmail, setNewEmail] = useState("");
  const [query, setQuery] = useState("");
  const [pending, startTransition] = useTransition();

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? people.filter((p) => `${p.name} ${p.email} ${p.title} ${p.department}`.toLowerCase().includes(q)) : people;
  }, [people, query]);

  function patch(email: string, change: Partial<SignaturePersonRow>) {
    const p = people.find((x) => x.email === email);
    if (!p) return;
    const next = { ...p, ...change };
    setPeople((prev) => prev.map((x) => (x.email === email ? next : x)));
    startTransition(async () => {
      const r = await savePerson({ email, name: next.name, title: next.title, department: next.department, phone: next.phone, mobile: next.mobile, photo_url: next.photo_url, template_id: next.template_id, active: next.active });
      if ("error" in r) {
        setPeople((prev) => prev.map((x) => (x.email === email ? p : x)));
        return setMessage({ text: r.error, ok: false });
      }
      setPeople((prev) => prev.map((x) => (x.email === email ? r.person : x)));
      setMessage(null);
    });
  }

  function add() {
    const email = newEmail.trim().toLowerCase();
    if (!email) return;
    startTransition(async () => {
      const name = email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
      const r = await savePerson({ email, name, title: "", department: "", phone: "", mobile: "", photo_url: "", template_id: null, active: true });
      if ("error" in r) return setMessage({ text: r.error, ok: false });
      setPeople((prev) => [...prev.filter((p) => p.email !== r.person.email), r.person].sort((a, b) => a.name.localeCompare(b.name)));
      setNewEmail("");
      setMessage(null);
    });
  }

  async function remove(p: SignaturePersonRow) {
    if (!(await confirm(`Remove ${p.name || p.email}? They'll still get a basic signature (name only) until you turn theirs off.`))) return;
    startTransition(async () => {
      const r = await deletePerson(p.email);
      if ("error" in r) return setMessage({ text: r.error, ok: false });
      setPeople((prev) => prev.filter((x) => x.email !== p.email));
    });
  }

  const bulkRef = useRef<HTMLInputElement>(null);

  async function onePhoto(p: SignaturePersonRow, file: File) {
    setMessage({ text: `Uploading ${file.name}...`, ok: true });
    try {
      const url = await uploadSignaturePhoto(file, p.email);
      patch(p.email, { photo_url: url });
      setMessage({ text: `Photo set for ${p.name || p.email}.`, ok: true });
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : "Upload failed.", ok: false });
    }
  }

  // Several pictures at once: each is matched to a person by its file name (e.g. "Alex Rivera.jpg").
  async function bulkUpload(files: File[], input: HTMLInputElement) {
    input.value = "";
    if (files.length === 0) return;
    const { matched, unmatched } = matchPhotos(files, people);
    let done = 0;
    const errors: string[] = [];
    for (const { file, person } of matched) {
      setMessage({ text: `Uploading ${done + 1} of ${matched.length}: ${person.name || person.email}...`, ok: true });
      try {
        const url = await uploadSignaturePhoto(file, person.email);
        const r = await savePerson({ email: person.email, name: person.name, title: person.title, department: person.department, phone: person.phone, mobile: person.mobile, photo_url: url, template_id: person.template_id, active: person.active });
        if ("error" in r) throw new Error(r.error);
        setPeople((prev) => prev.map((x) => (x.email === r.person.email ? r.person : x)));
        done++;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `${file.name} failed`);
      }
    }
    const parts = [`${done} photo${done === 1 ? "" : "s"} uploaded.`];
    if (unmatched.length > 0) parts.push(`No match for: ${unmatched.join(", ")} (name the file like the person - "Alex Rivera.jpg" - or use the photo box on their row).`);
    if (errors.length > 0) parts.push(errors.join(" "));
    setMessage({ text: parts.join(" "), ok: unmatched.length === 0 && errors.length === 0 });
  }

  function reload() {
    window.location.reload();
  }

  function sync() {
    setMessage({ text: "Reading the Microsoft 365 directory...", ok: true });
    startTransition(async () => {
      const r = await syncFromMicrosoft();
      if ("error" in r) return setMessage({ text: r.error, ok: false });
      setMessage({ text: `Synced from Microsoft 365: ${r.added} added, ${r.updated} updated.`, ok: true });
      setTimeout(reload, 900);
    });
  }

  function importHops() {
    startTransition(async () => {
      const r = await importHopsUsers();
      if ("error" in r) return setMessage({ text: r.error, ok: false });
      setMessage({ text: `${r.added} HOPS user${r.added === 1 ? "" : "s"} added.`, ok: true });
      if (r.added > 0) setTimeout(reload, 900);
    });
  }

  const cell = "w-full rounded border border-transparent bg-transparent px-1.5 py-1 text-sm hover:border-gray-300 focus:border-green-600 focus:bg-white focus:text-black";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${input} max-w-xs`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people" aria-label="Search people" />
        <button disabled={pending} onClick={sync} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50">
          Sync from Microsoft 365
        </button>
        <button disabled={pending} onClick={importHops} className="rounded-md border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/5">
          Add HOPS users
        </button>
        <button disabled={pending} onClick={() => bulkRef.current?.click()} className="rounded-md border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/5">
          Upload photos
        </button>
        <input ref={bulkRef} type="file" accept="image/*" multiple hidden onChange={(e) => void bulkUpload(Array.from(e.target.files ?? []), e.target)} />
        <span className="ml-auto flex items-center gap-1.5">
          <input className={`${input} w-56`} value={newEmail} onChange={(e) => setNewEmail(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="someone@harvestbestinc.com" aria-label="Add a person by email" />
          <button disabled={pending} onClick={add} className="rounded-md border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/5">
            Add
          </button>
        </span>
      </div>
      {message && <p className={`text-sm ${message.ok ? "text-green-700 dark:text-green-400" : "text-red-600"}`}>{message.text}</p>}
      <p className="text-xs text-black/50 dark:text-white/50">Type in any box to change it - it saves when you click away. Anyone with a company address gets a signature even if they aren&apos;t listed (just their name from Outlook).</p>

      <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
        <table className="w-full min-w-[60rem] text-sm">
          <thead>
            <tr className="border-b border-black/10 text-left text-xs text-black/50 dark:border-white/10 dark:text-white/50">
              <th className="px-2 py-2 font-medium">Photo</th>
              <th className="px-2 py-2 font-medium">Name</th>
              <th className="px-2 py-2 font-medium">Email</th>
              <th className="px-2 py-2 font-medium">Title</th>
              <th className="px-2 py-2 font-medium">Department</th>
              <th className="px-2 py-2 font-medium">Phone</th>
              <th className="px-2 py-2 font-medium">Mobile</th>
              <th className="px-2 py-2 font-medium">Design</th>
              <th className="px-2 py-2 font-medium">On</th>
              <th className="px-2 py-2 font-medium">Last used</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visible.map((p) => (
              <tr key={p.email} className="border-b border-black/5 last:border-0 dark:border-white/5">
                <td className="px-2 py-1">
                  <PhotoCell person={p} fallbackUrl={p.photo_url ? "" : photoFor(p, employeePhotos)} onPick={(file) => void onePhoto(p, file)} onRemove={() => patch(p.email, { photo_url: "" })} />
                </td>
                {(["name"] as const).map((k) => (
                  <td key={k} className="px-1 py-1">
                    <input className={cell} defaultValue={p[k]} onBlur={(e) => e.target.value !== p[k] && patch(p.email, { [k]: e.target.value })} aria-label={k} />
                  </td>
                ))}
                <td className="px-2 py-1 text-xs text-black/60 dark:text-white/60">{p.email}</td>
                {(["title", "department", "phone", "mobile"] as const).map((k) => (
                  <td key={k} className="px-1 py-1">
                    <input className={cell} defaultValue={p[k]} onBlur={(e) => e.target.value !== p[k] && patch(p.email, { [k]: e.target.value })} aria-label={k} />
                  </td>
                ))}
                <td className="px-1 py-1">
                  <select className="w-full rounded border border-transparent bg-transparent px-1 py-1 text-sm hover:border-gray-300 focus:bg-white focus:text-black" value={p.template_id ?? ""} onChange={(e) => patch(p.email, { template_id: e.target.value || null })}>
                    <option value="">Default</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-2 py-1">
                  <input type="checkbox" checked={p.active} onChange={(e) => patch(p.email, { active: e.target.checked })} aria-label="Signature on" />
                </td>
                <td className="whitespace-nowrap px-2 py-1 text-xs text-black/50 dark:text-white/50">{ago(p.last_served_at)}</td>
                <td className="px-2 py-1">
                  <button onClick={() => void remove(p)} className="text-xs font-medium text-red-600 hover:underline">
                    Remove
                  </button>
                </td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={10} className="px-3 py-6 text-center text-black/50 dark:text-white/50">
                  {people.length === 0 ? "Nobody yet. Sync from Microsoft 365 or add HOPS users." : "No one matches."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PhotoCell({ person, fallbackUrl, onPick, onRemove }: { person: SignaturePersonRow; fallbackUrl: string; onPick: (file: File) => void; onRemove: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="flex items-center gap-1.5">
      <button onClick={() => ref.current?.click()} title={person.photo_url ? "Replace photo" : fallbackUrl ? "Using the photo from Employee Files - click to set a different one here" : "Add photo"} className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-black/15 bg-black/5 text-lg text-black/40 hover:border-green-600 dark:border-white/15 dark:bg-white/5 dark:text-white/40">
        {person.photo_url || fallbackUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={person.photo_url || fallbackUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          "+"
        )}
      </button>
      {person.photo_url && (
        <button onClick={onRemove} title="Remove photo" className="text-xs text-red-600 hover:underline">
          x
        </button>
      )}
      <input
        ref={ref}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onPick(f);
        }}
      />
    </div>
  );
}

// ---- Deploy --------------------------------------------------------------------------------------------------------

function Deploy({ people, base }: { people: SignaturePersonRow[]; base: string }) {
  const manifestUrl = `${base}/api/signature/manifest`;
  const [copied, setCopied] = useState(false);
  const served = people.filter((p) => p.last_served_at).length;
  const step = "flex gap-3";
  const num = "flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-green-600 text-xs font-bold text-white";

  return (
    <div className="max-w-3xl space-y-5">
      <div className="space-y-3 rounded-lg border border-black/10 p-4 dark:border-white/10">
        <h2 className="font-semibold">Put the signature on everyone&apos;s Outlook (one time)</h2>
        <div className={step}>
          <span className={num}>1</span>
          <div className="space-y-1 text-sm">
            <p>Download the add-in file.</p>
            <div className="flex flex-wrap items-center gap-2">
              <a href="/api/signature/manifest" className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-green-700">
                Download hbi-signature-manifest.xml
              </a>
              <button
                onClick={() => {
                  void navigator.clipboard.writeText(manifestUrl);
                  setCopied(true);
                }}
                className="rounded-md border border-black/20 px-3 py-1.5 text-sm hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/5"
              >
                {copied ? "Link copied" : "Copy link"}
              </button>
            </div>
          </div>
        </div>
        <div className={step}>
          <span className={num}>2</span>
          <p className="text-sm">
            A Microsoft 365 <b>Global Admin</b> opens the <b>Microsoft 365 admin center &gt; Settings &gt; Integrated apps &gt; Upload custom apps</b>. Choose app type <b>Office Add-in</b>, upload the file, and pick <b>Everyone</b> (or the people who should get it). Accept the permissions and finish.
          </p>
        </div>
        <div className={step}>
          <span className={num}>3</span>
          <p className="text-sm">
            Wait for Microsoft to roll it out (usually under an hour, up to 24). Then restart Outlook once. Phones need the Outlook app on <b>version 4.2352 or newer</b> - open Outlook and start a new email.
          </p>
        </div>
        <div className={step}>
          <span className={num}>4</span>
          <p className="text-sm">
            Check it on the <b>People</b> tab: the <b>Last used</b> column shows who&apos;s already getting their signature ({served} of {people.length} so far). The Designs tab&apos;s <b>Email me a test</b> sends you a sample to look at on your phone.
          </p>
        </div>
      </div>

      <div className="space-y-2 rounded-lg border border-black/10 p-4 text-sm dark:border-white/10">
        <h2 className="font-semibold">Good to know</h2>
        <ul className="list-disc space-y-1 pl-5 text-black/70 dark:text-white/70">
          <li>The add-in turns off the signature Outlook itself would add, so nobody gets two. If someone has an old one typed into their phone&apos;s Outlook settings, it flashes for a moment and then the company one replaces it.</li>
          <li>Changes you make here show up on the very next new message - nothing to redeploy. Only changes to the add-in file itself need uploading again.</li>
          <li>Pictures in the signature are links to HOPS-hosted images, so some mail apps ask the reader to &quot;download pictures&quot; the first time.</li>
          <li>On a phone, the signature is added when a message is started; if the person starts typing before it loads, it still gets added in a moment.</li>
          <li>If the lookup ever fails (no signal), the message simply goes without a signature rather than getting blocked.</li>
        </ul>
      </div>
    </div>
  );
}
