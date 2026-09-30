// ---------------------------------------------------------------------------
// Portfolio's Search Console connection check. READ-ONLY by rule: connecting
// a client to Search Console is the user's own step on the Imports page, and
// nothing here sets a property or starts a sync.
//
// Per client it says which of three it is:
//   synced         a property is set and the user synced it (the server tracks it)
//   not synced     a property is set, never synced — sync it on Imports
//   not connected  no property — and, on asking, whether the connected Google
//                  login can see one for its domain (lib/gsc/matchProperties.ts)
// "Open in Imports" takes the user to that client's connection.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2, Search } from "lucide-react";
import type { Project } from "@/lib/db";
import { listSites } from "@/lib/gsc/api";
import { matchProperties, type PropertyMatch } from "@/lib/gsc/matchProperties";
import { projectDomain } from "@/lib/projectDomain";
import { Button } from "@/components/ui/button";

export function GscConnectionCheck({ projects, tracked, onOpen }: { projects: Project[]; tracked: Set<string>; onOpen: (projectId: string) => void }) {
  const live = projects.filter((p) => !p.trashedAt);
  const notSynced = live.filter((p) => p.gscProperty && !tracked.has(p.gscProperty));
  const notConnected = live.filter((p) => !p.gscProperty);
  const [found, setFound] = React.useState<Map<string, PropertyMatch> | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);

  if (!notSynced.length && !notConnected.length) return null;

  const look = async () => {
    setLoading(true);
    setError(null);
    try {
      const m = matchProperties(
        notConnected.map((p) => ({ projectId: p.id, name: p.name, domain: projectDomain(p) ?? null })),
        await listSites(),
      );
      setFound(new Map(m.map((x) => [x.projectId, x])));
      setOpen(true);
    } catch (e) {
      const why = (e instanceof Error ? e.message : String(e)).replace(/\.+$/, "");
      setError(`Couldn't read your Search Console properties: ${why}. Connect Google on the Imports page first.`);
    } finally {
      setLoading(false);
    }
  };

  const Row = ({ p, note }: { p: Project; note: React.ReactNode }) => (
    <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs">
      <div className="min-w-[10rem] flex-1 truncate">
        <span className="font-medium">{p.name}</span>
        <span className="text-muted-foreground"> · {projectDomain(p) ?? "no domain set"}</span>
      </div>
      <span className="min-w-0 max-w-full truncate text-muted-foreground">{note}</span>
      <Button size="sm" variant="outline" onClick={() => onOpen(p.id)}>
        Open in Imports
      </Button>
    </div>
  );

  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[14rem] flex-1">
          <div className="text-sm font-semibold">Search Console connection check</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {notConnected.length} not connected · {notSynced.length} connected but never synced. Nothing syncs until you connect and sync a client on Imports.
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)}>
            {open ? "Hide" : "Show"}
          </Button>
          {notConnected.length > 0 && (
            <Button size="sm" variant="ghost" disabled={loading} onClick={() => void look()}>
              {loading ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Search className="mr-1 h-3 w-3" />}
              Check my Google account
            </Button>
          )}
        </div>
      </div>
      {error && <div className="mt-2 text-xs text-rose-600">{error}</div>}
      {open && (
        <div className="mt-3 space-y-3">
          {notSynced.length > 0 && (
            <div>
              <div className="text-xs font-semibold">Connected, never synced</div>
              <div className="mt-1 divide-y rounded-md border">
                {notSynced.map((p) => (
                  <Row key={p.id} p={p} note={p.gscProperty} />
                ))}
              </div>
            </div>
          )}
          {notConnected.length > 0 && (
            <div>
              <div className="text-xs font-semibold">Not connected</div>
              {!found && <div className="mt-0.5 text-xs text-muted-foreground">"Check my Google account" shows, for each, whether your Google login can see a property for its domain. It only reads; connecting stays on Imports.</div>}
              <div className="mt-1 divide-y rounded-md border">
                {notConnected.map((p) => {
                  const f = found?.get(p.id);
                  const note = !found
                    ? "No property"
                    : f?.candidates.length
                      ? `In your Google account: ${f.candidates[0]}`
                      : f?.noAccess
                        ? "Added in your Google account, not verified"
                        : f?.domain
                          ? "Not in your Google account"
                          : "No domain set to look for";
                  return <Row key={p.id} p={p} note={note} />;
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
