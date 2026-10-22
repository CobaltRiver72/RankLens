// ---------------------------------------------------------------------------
// Imports → Keys and tokens → API connections → Integration tokens: the tokens another app (LinkMap, on the
// Mac) uses to reach RankLens's /api/v1 (docs/LINKMAP-API-CONTRACT.md §2). Name it, tick what it
// may do (read, jobs, results), copy it ONCE, revoke it when done. Only the first four
// characters of its id are shown afterwards; the server keeps a hash, never the token.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Copy, Loader2, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CheckRow, Field } from "@/components/ui/field";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { fmtAgo } from "@/lib/ui/format";
import { ICON } from "@/lib/ui/sizes";
import { cn } from "@/lib/utils";

interface TokenRow {
  id: string;
  name: string;
  scopes: string[];
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}
const SCOPE_LABEL: Record<string, string> = { read: "Read", jobs: "Take jobs", results: "Send results back" };
const SCOPE_HELP: Record<string, string> = {
  read: "Read a client's pages, links, placements, rankings and plans.",
  jobs: "Take, extend, finish and fail the jobs RankLens queues for it.",
  results: "Post results (scores, page changes) back.",
};
/** The server's own reason, when it gave one, after a plain first sentence. */
const why = (e: unknown) => (e instanceof Error && e.message ? ` ${e.message}` : "");
const scopeLabel = (s: string) => SCOPE_LABEL[s] ?? s;

async function api(method: string, query = "", body?: unknown) {
  const res = await fetch(`/api/settings/integration-tokens${query}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out?.ok) throw new Error(out?.message || `HTTP ${res.status}`);
  return out;
}
const when = (ms: number | null) => (ms ? fmtAgo(ms) : "never");

export function IntegrationTokens() {
  const [tokens, setTokens] = React.useState<TokenRow[] | null>(null);
  const [scopes, setScopes] = React.useState<string[]>(["read", "jobs", "results"]);
  const [all, setAll] = React.useState<string[]>(["read", "jobs", "results"]);
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fresh, setFresh] = React.useState<{ token: string; name: string } | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [copyFailed, setCopyFailed] = React.useState(false);

  React.useEffect(() => {
    api("GET").then(
      (out) => {
        setTokens(out.tokens);
        setAll(out.scopes);
      },
      () => setError("The tokens could not be read. Reload the page to try again."),
    );
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFresh(null);
    setCopied(false);
    setCopyFailed(false);
    try {
      const out = await api("POST", "", { name, scopes });
      setFresh({ token: out.token, name: out.record.name });
      setName("");
      setTokens((await api("GET")).tokens);
    } catch (err) {
      setError(`The token was not made.${why(err)}`);
    } finally {
      setBusy(false);
    }
  }
  async function revoke(t: TokenRow) {
    setError(null);
    try {
      setTokens((await api("DELETE", `?id=${encodeURIComponent(t.id)}`)).tokens);
    } catch (err) {
      setError(`The token was not revoked.${why(err)}`);
    }
  }

  return (
    <Card className="space-y-3 p-4" aria-label="Integration tokens">
      <div className="flex items-start gap-2">
        <Plug className={`mt-0.5 ${ICON.card} shrink-0 text-muted-foreground`} aria-hidden />
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Integration tokens</h3>
          <p className="text-xs text-muted-foreground">
            For LinkMap and other apps that read RankLens and take jobs from it. A token is shown once, here; RankLens keeps only a hash. It can't change your data directly, and you can revoke it at any time.
          </p>
        </div>
      </div>
      {error && <Note tone="bad">{error}</Note>}
      {fresh && (
        <Note
          tone="warning"
          actions={
            <Button size="sm" variant="ghost" onClick={() => setFresh(null)}>
              Done
            </Button>
          }
        >
          <p className="font-medium">Copy the token for "{fresh.name}" now. It won't be shown again.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 select-all break-all rounded-md bg-card px-2 py-1 font-mono text-xs text-foreground">{fresh.token}</code>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void navigator.clipboard?.writeText(fresh.token).then(
                  () => {
                    setCopied(true);
                    setCopyFailed(false);
                  },
                  () => {
                    setCopied(false);
                    setCopyFailed(true);
                  },
                )
              }
            >
              <Copy aria-hidden /> {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          {copyFailed && <p className="mt-1 text-xs">Couldn't copy. Select the token above and copy it by hand.</p>}
        </Note>
      )}
      {tokens && tokens.length > 0 && (
        <ul className="divide-y">
          {tokens.map((t) => (
            <li key={t.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-0", t.revokedAt && "opacity-60")}>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium [overflow-wrap:anywhere]">{t.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {t.scopes.map(scopeLabel).join(", ")} · made {when(t.createdAt)} · last used {when(t.lastUsedAt)}
                  {t.revokedAt ? ` · revoked ${when(t.revokedAt)}` : ""}
                </span>
              </span>
              {!t.revokedAt && <ConfirmCost size="sm" variant="destructive" label="Revoke" title="Whatever uses this token stops working at once" onConfirm={() => revoke(t)} />}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void create(e)} className="space-y-3 border-t pt-3">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Name" className="min-w-[12rem] flex-1">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. LinkMap on the Mac" />
          </Field>
          <Button type="submit" disabled={busy || !name.trim() || !scopes.length}>
            {busy && <Loader2 className="animate-spin" />}Make a token
          </Button>
        </div>
        <fieldset className="grid gap-2 sm:grid-cols-3">
          <legend className="sr-only">What the token may do</legend>
          {all.map((s) => (
            <CheckRow
              key={s}
              checked={scopes.includes(s)}
              onChange={(on) => setScopes((cur) => (on ? [...cur, s] : cur.filter((x) => x !== s)))}
              label={<span className="font-medium">{scopeLabel(s)}</span>}
              help={SCOPE_HELP[s]}
            />
          ))}
        </fieldset>
      </form>
    </Card>
  );
}
