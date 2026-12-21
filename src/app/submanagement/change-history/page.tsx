import { createClient } from "@/lib/supabase/server";
import { canOpenPage } from "@/lib/pageAccess";

export const dynamic = "force-dynamic";

interface Row {
  id: number;
  at: string;
  table_name: string;
  row_id: string | null;
  label: string | null;
  action: "INSERT" | "UPDATE" | "DELETE";
  user_email: string;
  changes: Record<string, unknown>;
}

const PAGE = 100;
const ACTIONS: Record<string, { label: string; cls: string }> = {
  INSERT: { label: "Created", cls: "bg-green-100 text-green-800" },
  UPDATE: { label: "Edited", cls: "bg-blue-100 text-blue-800" },
  DELETE: { label: "Deleted", cls: "bg-red-100 text-red-800" },
};

const show = (v: unknown) => (v === null || v === undefined || v === "" ? "(blank)" : typeof v === "object" ? JSON.stringify(v) : String(v));
const pretty = (t: string) => t.replace(/_/g, " ");
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "America/Chicago" });

function qs(p: Record<string, string | undefined>) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : "";
}

export default async function ChangeHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!(await canOpenPage(supabase, user, "/submanagement/change-history"))) {
    return <p className="text-sm text-black/60 dark:text-white/60">You do not have access to the Change History.</p>;
  }

  const table = (sp.table ?? "").trim();
  const who = (sp.user ?? "").trim().toLowerCase();
  const action = (sp.action ?? "").trim().toUpperCase();
  const q = (sp.q ?? "").trim();
  const from = (sp.from ?? "").trim();
  const to = (sp.to ?? "").trim();
  const before = Number(sp.before) || 0;

  let query = supabase.from("change_log").select("id, at, table_name, row_id, label, action, user_email, changes").order("id", { ascending: false }).limit(PAGE + 1);
  if (table) query = query.ilike("table_name", `%${table.replace(/ /g, "_")}%`);
  if (who) query = query.ilike("user_email", `%${who}%`);
  if (action === "INSERT" || action === "UPDATE" || action === "DELETE") query = query.eq("action", action);
  if (q) query = query.ilike("search_text", `%${q.replace(/[%,]/g, " ")}%`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) query = query.gte("at", `${from}T00:00:00-06:00`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(to)) query = query.lte("at", `${to}T23:59:59-06:00`);
  if (before) query = query.lt("id", before);
  const { data, error } = await query;
  if (error) {
    return <p className="text-red-600">Failed to load Change History: {/relation .*change_log/i.test(error.message) ? "run migration 234 first." : error.message}</p>;
  }
  const rows = (data ?? []) as Row[];
  const more = rows.length > PAGE;
  const shown = rows.slice(0, PAGE);
  const keep = { table, user: who, action, q, from, to };

  const { data: tableRows } = await supabase.from("change_log").select("table_name").order("id", { ascending: false }).limit(3000);
  const tables = [...new Set((tableRows ?? []).map((r) => r.table_name as string))].sort();
  const input = "rounded border border-black/20 bg-white px-2 py-1 text-sm text-black";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Change History</h1>
        <p className="text-xs text-black/60 dark:text-white/60">
          Every create, edit and delete in HOPS, recorded by the database itself: who, when, and the old and new value. Times are Central. Changes made by agents and automations show as &quot;system&quot;. Entries can&apos;t be edited or removed.
        </p>
      </div>

      <form method="get" className="flex flex-wrap items-end gap-2 rounded-lg border border-black/10 p-3 text-xs">
        <label className="space-y-0.5">
          <span className="block text-black/60 dark:text-white/60">What (table)</span>
          <input name="table" defaultValue={table} list="ch-tables" autoComplete="off" placeholder="e.g. loads" className={input} />
          <datalist id="ch-tables">
            {tables.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </label>
        <label className="space-y-0.5">
          <span className="block text-black/60 dark:text-white/60">Who</span>
          <input name="user" defaultValue={who} autoComplete="off" placeholder="email or name" className={input} />
        </label>
        <label className="space-y-0.5">
          <span className="block text-black/60 dark:text-white/60">Action</span>
          <select name="action" defaultValue={action} className={input}>
            <option value="">All</option>
            <option value="INSERT">Created</option>
            <option value="UPDATE">Edited</option>
            <option value="DELETE">Deleted</option>
          </select>
        </label>
        <label className="space-y-0.5">
          <span className="block text-black/60 dark:text-white/60">From</span>
          <input type="date" name="from" defaultValue={from} className={input} />
        </label>
        <label className="space-y-0.5">
          <span className="block text-black/60 dark:text-white/60">To</span>
          <input type="date" name="to" defaultValue={to} className={input} />
        </label>
        <label className="min-w-[12rem] flex-1 space-y-0.5">
          <span className="block text-black/60 dark:text-white/60">Search (PO, name, value...)</span>
          <input name="q" defaultValue={q} autoComplete="off" className={`${input} w-full`} />
        </label>
        <button className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">Search</button>
        <a href="/submanagement/change-history" className="px-2 py-1.5 text-sm text-black/60 hover:underline dark:text-white/60">
          Clear
        </a>
      </form>

      {shown.length === 0 ? (
        <p className="text-sm text-black/60 dark:text-white/60">No changes match. History starts from when migration 234 was run.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-black/10">
          <table className="w-full text-sm">
            <thead className="bg-black/5 text-left text-xs dark:bg-white/10">
              <tr>
                <th className="px-2 py-2">When</th>
                <th className="px-2 py-2">Who</th>
                <th className="px-2 py-2">What</th>
                <th className="px-2 py-2">Change</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const a = ACTIONS[r.action];
                const entries = Object.entries(r.changes ?? {});
                return (
                  <tr key={r.id} className="border-t border-black/10 align-top">
                    <td className="whitespace-nowrap px-2 py-1.5 text-xs">{when(r.at)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-xs">{r.user_email}</td>
                    <td className="px-2 py-1.5 text-xs">
                      <span className={`mr-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${a.cls}`}>{a.label}</span>
                      <span className="font-semibold">{pretty(r.table_name)}</span>
                      {r.label && <div className="text-black/70 dark:text-white/70">{r.label}</div>}
                    </td>
                    <td className="px-2 py-1.5 text-xs">
                      {entries.length === 0 && <span className="text-black/50">(nothing recorded)</span>}
                      {r.action === "UPDATE"
                        ? entries.map(([k, v]) => {
                            const [o, n] = Array.isArray(v) ? v : [null, v];
                            return (
                              <div key={k}>
                                <span className="font-medium">{pretty(k)}:</span> <span className="text-red-700 line-through">{show(o)}</span> <span className="text-black/40">→</span>{" "}
                                <span className="font-semibold text-green-800 dark:text-green-400">{show(n)}</span>
                              </div>
                            );
                          })
                        : (
                          <details>
                            <summary className="cursor-pointer text-black/70 dark:text-white/70">
                              {entries
                                .filter(([k]) => k !== "id")
                                .slice(0, 5)
                                .map(([k, v]) => `${pretty(k)}: ${show(v)}`)
                                .join(" · ")}
                              {entries.length > 6 ? " ..." : ""}
                            </summary>
                            <div className="mt-1 space-y-0.5">
                              {entries.map(([k, v]) => (
                                <div key={k}>
                                  <span className="font-medium">{pretty(k)}:</span> {show(v)}
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {more && (
        <a href={`/submanagement/change-history${qs({ ...keep, before: String(shown[shown.length - 1].id) })}`} className="inline-block rounded-md border border-black/20 px-3 py-1.5 text-sm hover:bg-black/5">
          Older changes
        </a>
      )}
    </div>
  );
}
