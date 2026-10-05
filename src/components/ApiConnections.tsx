// ---------------------------------------------------------------------------
// Imports → API connections: save, replace, test or remove the DataForSEO,
// Ahrefs and Semrush keys the server uses (server/apiKeys.mjs). Keys are typed
// here by the user, kept on the server only, and never shown again: the card
// shows where a key comes from and its last four characters. "Test" makes a
// free call (balance / plan / units left) and spends nothing.
// ---------------------------------------------------------------------------

import * as React from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ProviderId = "dataforseo" | "ahrefs" | "semrush";
interface ProviderStatus {
  label: string;
  configured: boolean;
  from: string | null;
  hint: string | null;
  login?: string;
  savedAt: number | null;
}

const FIELDS: Record<ProviderId, { name: string; label: string; secret: boolean; placeholder: string }[]> = {
  dataforseo: [
    { name: "login", label: "API login (email)", secret: false, placeholder: "you@example.com" },
    { name: "password", label: "API password", secret: true, placeholder: "from DataForSEO → API access" },
  ],
  ahrefs: [{ name: "key", label: "API key", secret: true, placeholder: "from Ahrefs → Account → API keys" }],
  semrush: [{ name: "key", label: "API key", secret: true, placeholder: "from Semrush → Subscription info → API units" }],
};
const USE: Record<ProviderId, string> = {
  dataforseo: "Google rank checks, index checks, backlinks",
  ahrefs: "DR / traffic checks, backlinks",
  semrush: "backlinks",
};

async function api(method: string, query = "", body?: unknown) {
  const res = await fetch(`/api/settings/api-keys${query}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.message || `HTTP ${res.status}`);
  return out;
}

function ProviderRow({ id, status, onChange }: { id: ProviderId; status: ProviderStatus; onChange: (s: Record<ProviderId, ProviderStatus>) => void }) {
  const [editing, setEditing] = React.useState(false);
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<"save" | "test" | "remove" | null>(null);
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | null>(null);

  async function run(kind: "save" | "test" | "remove") {
    setBusy(kind);
    setNote(null);
    try {
      if (kind === "save") {
        const out = await api("PUT", `?provider=${id}`, values);
        onChange(out.providers);
        setEditing(false);
        setValues({});
        // Straight away: prove the key works.
        const t = await api("POST", `/test?provider=${id}`);
        setNote({ ok: t.result.ok, text: `Saved. ${t.result.message}` });
      } else if (kind === "test") {
        const t = await api("POST", `/test?provider=${id}`);
        setNote({ ok: t.result.ok, text: t.result.message });
      } else {
        const out = await api("DELETE", `?provider=${id}`);
        onChange(out.providers);
        setNote({ ok: true, text: "Removed from the app." });
      }
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="space-y-2 rounded-md border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-medium">
            <span className={cn("h-2 w-2 shrink-0 rounded-full", status.configured ? "bg-emerald-500" : "bg-muted-foreground/40")} aria-hidden />
            {status.label}
          </div>
          <p className="text-xs text-muted-foreground">
            {status.configured ? `Key ${status.hint ?? ""} · ${status.from}${status.login ? ` · ${status.login}` : ""}` : "No key yet"} · used for {USE[id]}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {status.configured && (
            <Button size="sm" variant="outline" onClick={() => void run("test")} disabled={!!busy}>
              {busy === "test" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Test connection
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => setEditing((v) => !v)} disabled={!!busy}>
            {editing ? "Cancel" : status.configured ? "Replace key" : "Add key"}
          </Button>
          {status.from === "saved in the app" && (
            <Button size="sm" variant="ghost" onClick={() => void run("remove")} disabled={!!busy}>
              Remove
            </Button>
          )}
        </div>
      </div>
      {editing && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run("save");
          }}
        >
          {FIELDS[id].map((f) => (
            <label key={f.name} className="flex min-w-[10rem] flex-1 flex-col gap-1 text-xs">
              <span className="text-muted-foreground">{f.label}</span>
              <input
                type={f.secret ? "password" : "text"}
                autoComplete="off"
                spellCheck={false}
                value={values[f.name] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                placeholder={f.placeholder}
                className="h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm"
              />
            </label>
          ))}
          <Button size="sm" type="submit" disabled={!!busy || FIELDS[id].some((f) => !(values[f.name] ?? "").trim())}>
            {busy === "save" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Save and test
          </Button>
        </form>
      )}
      {note && <p className={cn("text-xs", note.ok ? "text-emerald-700 dark:text-emerald-300" : "text-rose-600")}>{note.text}</p>}
    </li>
  );
}

export function ApiConnections() {
  const [providers, setProviders] = React.useState<Record<ProviderId, ProviderStatus> | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    api("GET").then(
      (out) => setProviders(out.providers),
      (e) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="API connections">
      <div className="flex items-start gap-2">
        <KeyRound className="mt-0.5 h-4 w-4 text-muted-foreground" aria-hidden />
        <div>
          <h2 className="text-sm font-semibold">API connections</h2>
          <p className="text-xs text-muted-foreground">Keys are kept on the RankLens server only and never shown again. Every paid call shows its cost first and stays inside the daily spend limit.</p>
        </div>
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      {providers && (
        <ul className="space-y-2">
          {(Object.keys(providers) as ProviderId[]).map((id) => (
            <ProviderRow key={id} id={id} status={providers[id]} onChange={setProviders} />
          ))}
        </ul>
      )}
    </section>
  );
}
