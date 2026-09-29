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
  /** Readable site-wide properties no client uses yet: the picker for a client with no match. */
  const [spare, setSpare] = React.useState<string[]>([]);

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
      setRows(Object.fromEntries(m.map((x) => [x.projectId, { choice: x.candidates[0] ?? "", status: "idle" as const }])));
      // Not one another client already uses, nor one suggested to another client by its domain.
      const used = new Set([...projects.map((p) => p.gscProperty).filter(Boolean), ...m.flatMap((x) => x.candidates)]);
      setSpare(
        sites
          .filter((x) => x.permissionLevel !== "siteUnverifiedUser" && !used.has(x.siteUrl) && /^(sc-domain:[^/]+|https?:\/\/[^/]+\/?)$/i.test(x.siteUrl.trim()))
          .map((x) => x.siteUrl)
          .sort((a, b) => a.localeCompare(b)),
      );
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
              <div className="text-xs font-semibold">No match by domain</div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                If the property is in your Google account under another domain (or the client has no domain set), pick it. If not, get access in Search Console (the owner adds your Google login as a user), then Look again.
              </div>
              <div className="mt-1 divide-y rounded-md border">
                {unmatched.map((m) => {
                  const r = rows[m.projectId];
                  return (
                    <div key={m.projectId} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs">
                      <div className="min-w-[10rem] flex-1 truncate">
                        <span className="font-medium">{m.name}</span>
                        <span className="text-muted-foreground"> · {m.domain ?? "no domain set"}{m.noAccess ? " · added, not verified" : ""}</span>
                      </div>
                      {r?.status === "done" ? (
                        <span className="inline-flex items-center text-emerald-700 dark:text-emerald-400">
                          <Check className="mr-1 h-3 w-3" /> Set · syncing
                        </span>
                      ) : r?.status === "error" ? (
                        <span className="text-rose-600" title={r.message}>
                          {r.message?.slice(0, 60)}
                        </span>
                      ) : spare.length ? (
                        <>
                          <select
                            className="h-8 max-w-[16rem] rounded-md border bg-background px-2 text-xs"
                            value={r?.choice ?? ""}
                            disabled={r?.status === "applying"}
                            onChange={(e) => setRows((x) => ({ ...x, [m.projectId]: { choice: e.target.value, status: "idle" } }))}
                          >
                            <option value="">Pick a property…</option>
                            {spare.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                          <Button size="sm" variant="outline" disabled={!r?.choice || r?.status === "applying"} onClick={() => void apply([m.projectId])}>
                            {r?.status === "applying" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Apply
                          </Button>
                        </>
                      ) : (
                        <span className="text-muted-foreground">Not in your Google account</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
