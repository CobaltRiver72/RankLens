// ---------------------------------------------------------------------------
// Imports → API connections → Integration tokens: the tokens another app (LinkMap, on the
// Mac) uses to reach RankLens's /api/v1 (docs/LINKMAP-API-CONTRACT.md §2). Name it, tick what it
// may do (read, jobs, results), copy it ONCE, revoke it when done. Only the first four
// characters of its id are shown afterwards; the server keeps a hash, never the token.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Copy, Loader2, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface TokenRow {
  id: string;
  name: string;
  scopes: string[];
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}
const SCOPE_HELP: Record<string, string> = {
  read: "read a client's pages, links, placements, rankings and plans",
  jobs: "take, extend, finish and fail the jobs RankLens queues for it",
  results: "post results (scores, page changes) back",
};

async function api(method: string, query = "", body?: unknown) {
  const res = await fetch(`/api/settings/integration-tokens${query}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.message || `HTTP ${res.status}`);
  return out;
}
const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString() : "never");

export function IntegrationTokens() {
  const [tokens, setTokens] = React.useState<TokenRow[] | null>(null);
  const [scopes, setScopes] = React.useState<string[]>(["read", "jobs", "results"]);
  const [all, setAll] = React.useState<string[]>(["read", "jobs", "results"]);
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fresh, setFresh] = React.useState<{ token: string; name: string } | null>(null);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    api("GET").then(
      (out) => {
        setTokens(out.tokens);
        setAll(out.scopes);
      },
      (e) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFresh(null);
    setCopied(false);
    try {
      const out = await api("POST", "", { name, scopes });
      setFresh({ token: out.token, name: out.record.name });
      setName("");
      setTokens((await api("GET")).tokens);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }
  async function revoke(t: TokenRow) {
    if (!window.confirm(`Revoke "${t.name}"? Whatever uses it stops working at once.`)) return;
    setError(null);
    try {
      setTokens((await api("DELETE", `?id=${encodeURIComponent(t.id)}`)).tokens);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="Integration tokens">
      <div className="flex items-start gap-2">
        <Plug className="mt-0.5 h-4 w-4 text-muted-foreground" aria-hidden />
        <div>
          <h2 className="text-sm font-semibold">Integration tokens</h2>
          <p className="text-xs text-muted-foreground">
            For LinkMap and other apps that read RankLens and take jobs from it. A token is shown once, here; RankLens keeps only a hash. It can't change your data directly, and you can revoke it at any time.
          </p>
        </div>
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      {fresh && (
        <div className="space-y-1.5 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="font-medium">Copy the token for "{fresh.name}" now. It won't be shown again.</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 select-all break-all rounded bg-white/70 px-2 py-1 font-mono text-[11px] text-foreground">{fresh.token}</code>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void navigator.clipboard?.writeText(fresh.token).then(() => setCopied(true), () => setCopied(false))}
            >
              <Copy className="mr-1 h-3 w-3" aria-hidden /> {copied ? "Copied" : "Copy"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setFresh(null)}>
              Done
            </Button>
          </div>
        </div>
      )}
      {tokens && tokens.length > 0 && (
        <ul className="space-y-1.5">
          {tokens.map((t) => (
            <li key={t.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-xs", t.revokedAt && "opacity-60")}>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium [overflow-wrap:anywhere]">{t.name}</span>
                <span className="block text-muted-foreground">
                  {t.scopes.join(", ")} · made {when(t.createdAt)} · last used {when(t.lastUsedAt)}
                  {t.revokedAt ? ` · revoked ${when(t.revokedAt)}` : ""}
                </span>
              </span>
              {!t.revokedAt && (
                <Button size="sm" variant="outline" onClick={() => void revoke(t)}>
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void create(e)} className="space-y-2 border-t pt-3">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-xs font-medium">
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. LinkMap on the Mac" className="h-8 rounded-md border bg-background px-2 font-normal" />
          </label>
          <Button size="sm" type="submit" disabled={busy || !name.trim() || !scopes.length}>
            {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Make a token
          </Button>
        </div>
        <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <legend className="sr-only">What the token may do</legend>
          {all.map((s) => (
            <label key={s} className="flex items-center gap-1.5" title={SCOPE_HELP[s]}>
              <input type="checkbox" className="h-4 w-4" checked={scopes.includes(s)} onChange={(e) => setScopes((cur) => (e.target.checked ? [...cur, s] : cur.filter((x) => x !== s)))} />
              <span>
                <strong>{s}</strong> <span className="text-muted-foreground">— {SCOPE_HELP[s]}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </form>
    </section>
  );
}
