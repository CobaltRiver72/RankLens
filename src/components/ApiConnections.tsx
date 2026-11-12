// ---------------------------------------------------------------------------
// Imports → Keys and tokens → API connections: save, replace, test or remove the DataForSEO,
// Ahrefs, Semrush and Mangools keys the server uses (server/apiKeys.mjs). Keys are typed
// here by the user, kept on the server only, and never shown again: the card
// shows where a key comes from and its last four characters. "Test" makes a
// free call (balance / plan / units left / backlink rows left) and spends nothing.
// ---------------------------------------------------------------------------

import * as React from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { ICON } from "@/lib/ui/sizes";

type ProviderId = "dataforseo" | "ahrefs" | "semrush" | "mangools" | "slack" | "openai";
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
  mangools: [{ name: "key", label: "API token", secret: true, placeholder: "from Mangools → Account → API tokens" }],
  slack: [
    { name: "botToken", label: "Bot token", secret: true, placeholder: "xoxb-… (Slack app → OAuth & Permissions)" },
    { name: "signingSecret", label: "Signing secret", secret: true, placeholder: "Slack app → Basic Information → App Credentials" },
  ],
  openai: [{ name: "key", label: "API key", secret: true, placeholder: "sk-… (platform.openai.com → API keys)" }],
};
const USE: Record<ProviderId, string> = {
  dataforseo: "Google rank checks, index checks, backlinks",
  ahrefs: "DR / traffic checks, backlinks",
  semrush: "backlinks",
  mangools: "competitor backlinks (the plan's monthly Backlink rows, no dollars)",
  slack: "the RankLens bot in Slack (Settings → Slack bot has the setup steps)",
  openai: "the AI that writes the Slack bot's answers (a daily dollar limit applies)",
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
        try {
          const t = await api("POST", `/test?provider=${id}`);
          setNote({ ok: t.result.ok, text: `Saved. ${t.result.message}` });
        } catch {
          setNote({ ok: false, text: "Saved, but the test did not go through. Press Test connection to try again." });
        }
      } else if (kind === "test") {
        const t = await api("POST", `/test?provider=${id}`);
        setNote({ ok: t.result.ok, text: t.result.message });
      } else {
        const out = await api("DELETE", `?provider=${id}`);
        onChange(out.providers);
        setNote({ ok: true, text: "Removed from the app." });
      }
    } catch (e) {
      const why = e instanceof Error && e.message ? ` ${e.message}` : "";
      setNote({ ok: false, text: (kind === "save" ? "The key was not saved." : kind === "test" ? "The test did not go through." : "The key was not removed.") + why });
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="space-y-3 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-medium">
            {status.label}
            {/* "Connected" only while no test has said otherwise: a saved key the provider refuses is "Key refused" (Semrush, 2026-10-29). */}
            <Chip variant={!status.configured ? "neutral" : note && !note.ok && busy === null ? "bad" : "good"}>{!status.configured ? "No key" : note && !note.ok && busy === null ? "Key refused" : "Connected"}</Chip>
          </div>
          <p className="text-xs text-muted-foreground">
            {status.configured ? `Key ${status.hint ?? ""} · ${status.from}${status.login ? ` · ${status.login}` : ""} · ` : ""}used for {USE[id]}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status.configured && (
            <Button size="sm" variant="outline" onClick={() => void run("test")} disabled={!!busy}>
              {busy === "test" && <Loader2 className="animate-spin" />}Test connection
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => setEditing((v) => !v)} disabled={!!busy}>
            {editing ? "Cancel" : status.configured ? "Replace key" : "Add key"}
          </Button>
          {status.from === "saved in the app" && (
            <ConfirmCost size="sm" variant="destructive" label="Remove" busy={busy === "remove"} disabled={!!busy} title="Remove the saved key from the app" onConfirm={() => run("remove")} />
          )}
        </div>
      </div>
      {editing && (
        <form
          className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            void run("save");
          }}
        >
          {FIELDS[id].map((f) => (
            <Field key={f.name} label={f.label}>
              <Input
                type={f.secret ? "password" : "text"}
                autoComplete="off"
                spellCheck={false}
                value={values[f.name] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                placeholder={f.placeholder}
              />
            </Field>
          ))}
          <div>
            <Button type="submit" disabled={!!busy || FIELDS[id].some((f) => !(values[f.name] ?? "").trim())}>
              {busy === "save" && <Loader2 className="animate-spin" />}Save and test
            </Button>
          </div>
        </form>
      )}
      {note && <Note tone={note.ok ? "good" : "bad"}>{note.text}</Note>}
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
    <Card className="space-y-3 p-4" aria-label="API connections">
      <div className="flex items-start gap-2">
        <KeyRound className={`mt-0.5 ${ICON.card} shrink-0 text-muted-foreground`} aria-hidden />
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">API connections</h3>
          <p className="text-xs text-muted-foreground">Keys are kept on the RankLens server only and never shown again. Every paid call shows its cost first and stays inside the daily spend limit.</p>
        </div>
      </div>
      {error && <Note tone="bad">The saved keys could not be read. Reload the page to try again.</Note>}
      {providers && (
        <ul className="divide-y">
          {(Object.keys(providers) as ProviderId[]).map((id) => (
            <ProviderRow key={id} id={id} status={providers[id]} onChange={setProviders} />
          ))}
        </ul>
      )}
    </Card>
  );
}
