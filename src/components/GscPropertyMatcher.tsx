// ---------------------------------------------------------------------------
// Portfolio's "clients without a Search Console property" card: asks Google
// which properties the connected login can see, suggests one per client by
// domain (lib/gsc/matchProperties.ts), and on Apply sets it, pushes the
// client list to the server and starts that client's sync — the 16-month
// backfill, in the fetcher's queue like every other.
//
// Nothing is set without a click. A client whose domain has no property this
// login can read is listed as such: that is the "no access yet" list.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Check, Loader2, Search } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { listSites } from "@/lib/gsc/api";
import { matchProperties, type PropertyMatch } from "@/lib/gsc/matchProperties";
import { projectDomain } from "@/lib/projectDomain";
import { setGscProperty } from "@/lib/projects";
import { pushClientRegistry } from "@/lib/backlinks/companionSync";
import { Button } from "@/components/ui/button";

type RowState = { choice: string; status: "idle" | "applying" | "done" | "error"; message?: string };

export function GscPropertyMatcher({ projects, onApplied }: { projects: Project[]; onApplied: () => void }) {
  const missing = projects.filter((p) => !p.gscProperty && !p.trashedAt);
  const [matches, setMatches] = React.useState<PropertyMatch[] | null>(null);
  const [rows, setRows] = React.useState<Record<string, RowState>>({});
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);

  if (missing.length === 0 && !matches) return null;

  const find = async () => {
    setLoading(true);
    setError(null);
    try {
      const sites = await listSites();
      const m = matchProperties(
        missing.map((p) => ({ projectId: p.id, name: p.name, domain: projectDomain(p) ?? null })),
        sites,
      );
      setMatches(m);
      setRows(Object.fromEntries(m.filter((x) => x.candidates.length).map((x) => [x.projectId, { choice: x.candidates[0], status: "idle" as const }])));
      setOpen(true);
    } catch (e) {
      const why = (e instanceof Error ? e.message : String(e)).replace(/\.+$/, "");
      setError(`Couldn't list your Search Console properties: ${why}. Connect Google on the Imports screen, then try again.`);
    } finally {
      setLoading(false);
    }
  };

  const apply = async (ids: string[]) => {
    setRows((r) => ({ ...r, ...Object.fromEntries(ids.map((id) => [id, { ...r[id], status: "applying" as const }])) }));
    try {
      for (const id of ids) await setGscProperty(id, rows[id].choice);
      // The server learns the property from the client list; send it now
      // rather than wait for the app's own push, then start each sync.
      await pushClientRegistry(await db.project.toArray());
      for (const id of ids) {
        const res = await fetch(`/api/gsc/refresh?client=${encodeURIComponent(id)}`, { method: "POST" });
        const body = await res.json().catch(() => null);
        setRows((r) => ({ ...r, [id]: { ...r[id], status: res.ok ? "done" : "error", message: res.ok ? undefined : body?.message || `HTTP ${res.status}` } }));
      }
      onApplied();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setRows((r) => ({ ...r, ...Object.fromEntries(ids.map((id) => [id, { ...r[id], status: "error" as const, message }])) }));
    }
  };

  const matched = matches?.filter((m) => m.candidates.length) ?? [];
  const unmatched = matches?.filter((m) => !m.candidates.length) ?? [];
  const pending = matched.filter((m) => rows[m.projectId]?.status === "idle").map((m) => m.projectId);

  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[14rem] flex-1">
          <div className="text-sm font-semibold">Clients without a Search Console property</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {matches
              ? `${matched.length} matched to a property your Google login can read · ${unmatched.length} not found`
              : `${missing.length} client${missing.length === 1 ? "" : "s"} have no property set, so no history, trend or alerts.`}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {matches && pending.length > 1 && (
            <Button size="sm" onClick={() => void apply(pending)}>
              Apply all {pending.length}
            </Button>
          )}
          {matches ? (
            <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)}>
              {open ? "Hide" : "Show"}
            </Button>
          ) : null}
          <Button size="sm" variant={matches ? "ghost" : "default"} disabled={loading} onClick={() => void find()}>
            {loading ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Search className="mr-1 h-3 w-3" />}
            {matches ? "Look again" : "Find their properties"}
          </Button>
        </div>
      </div>
      {error && <div className="mt-2 text-xs text-rose-600">{error}</div>}
      {matches && open && (
        <div className="mt-3 space-y-3">
          {matched.length > 0 && (
            <div className="divide-y rounded-md border">
              {matched.map((m) => {
                const r = rows[m.projectId];
                return (
                  <div key={m.projectId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                    <div className="min-w-[10rem] flex-1">
                      <div className="truncate font-medium">{m.name}</div>
                      <div className="truncate text-xs text-muted-foreground">{m.domain}</div>
                    </div>
                    {m.candidates.length > 1 ? (
                      <select
                        className="h-8 max-w-full rounded-md border bg-background px-2 text-xs"
                        value={r?.choice}
                        disabled={r?.status !== "idle"}
                        onChange={(e) => setRows((x) => ({ ...x, [m.projectId]: { ...x[m.projectId], choice: e.target.value } }))}
                      >
                        {m.candidates.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="max-w-full truncate text-xs">{m.candidates[0]}</span>
                    )}
                    {r?.status === "done" ? (
                      <span className="inline-flex items-center text-xs text-emerald-700 dark:text-emerald-400">
                        <Check className="mr-1 h-3 w-3" /> Set · syncing
                      </span>
                    ) : r?.status === "error" ? (
                      <span className="text-xs text-rose-600" title={r.message}>
                        {r.message?.slice(0, 60)}
                      </span>
                    ) : (
                      <Button size="sm" variant="outline" disabled={r?.status === "applying"} onClick={() => void apply([m.projectId])}>
                        {r?.status === "applying" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Apply
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {unmatched.length > 0 && (
            <div>
              <div className="text-xs font-semibold">Not found in your Google account</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                Get access to these in Search Console (the owner adds your Google login as a user), then Look again.
              </div>
              <ul className="mt-1 grid gap-x-4 text-xs sm:grid-cols-2">
                {unmatched.map((m) => (
                  <li key={m.projectId} className="truncate py-0.5">
                    <span className="font-medium">{m.name}</span>
                    <span className="text-muted-foreground"> · {m.domain ?? "no domain set (Client screen)"}{m.noAccess ? " · added, not verified" : ""}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
