// ---------------------------------------------------------------------------
// Portfolio's Search Console connection check. READ-ONLY by rule: connecting
// a client to Search Console is the user's own step — on Imports, or through
// the MCP's connect_gsc_property after the user's yes. Nothing here sets a
// property or starts a sync.
//
// It lists the clients that are NOT connected (a connected one syncs in the
// background by itself, server/gscAutoSync.mjs) and, on asking, whether the
// connected Google login can see a property for each one's domain
// (lib/gsc/matchProperties.ts). "Open in Imports" goes to that client.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2, Search } from "lucide-react";
import type { Project } from "@/lib/db";
import { listSites } from "@/lib/gsc/api";
import { matchProperties, type PropertyMatch } from "@/lib/gsc/matchProperties";
import { projectDomain } from "@/lib/projectDomain";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";

/** One client that is not connected. The row opens that client on Imports; it says more only after "Check my Google account". */
function ClientRow({ p, found, onOpen }: { p: Project; found: PropertyMatch | undefined; onOpen: (projectId: string) => void }) {
  const note = found?.candidates.length
    ? { variant: "good" as const, text: `In your Google account: ${found.candidates[0]}` }
    : found?.noAccess
      ? { variant: "warning" as const, text: "Added in your Google account, not verified" }
      : found
        ? { variant: "neutral" as const, text: found.domain ? "Not in your Google account" : "No domain set to look for" }
        : null;
  return (
    <li>
      <button type="button" onClick={() => onOpen(p.id)} className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 px-1 py-2 text-left text-sm hover:bg-accent/50" title={`Open ${p.name} on Imports`}>
        <span className="min-w-[10rem] flex-1 truncate">
          <span className="font-medium">{p.name}</span>
          <span className="text-muted-foreground"> · {projectDomain(p) ?? "no domain set"}</span>
        </span>
        {note && <Chip variant={note.variant}>{note.text}</Chip>}
      </button>
    </li>
  );
}

export function GscConnectionCheck({ projects, onOpen }: { projects: Project[]; onOpen: (projectId: string) => void }) {
  const live = projects.filter((p) => !p.trashedAt);
  const notConnected = live.filter((p) => !p.gscProperty);
  const [found, setFound] = React.useState<Map<string, PropertyMatch> | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);

  if (!notConnected.length) return null;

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
    } catch {
      setError("Couldn't read your Search Console properties. Connect Google on the Imports page first.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-[14rem] flex-1">
          <div className="text-sm font-semibold">Search Console connection check</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {notConnected.length} client{notConnected.length === 1 ? "" : "s"} not connected to Search Console, so no history, trend or alerts. Connect each on Imports; it then syncs by itself.
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)}>
            {open ? "Hide" : "Show"}
          </Button>
          <Button size="sm" variant="ghost" disabled={loading} onClick={() => void look()}>
            {loading ? <Loader2 className="animate-spin" /> : <Search />}
            Check my Google account
          </Button>
        </div>
      </div>
      {error && <Note tone="bad">{error}</Note>}
      {open && (
        <div className="space-y-2 border-t pt-3">
          <p className="text-xs text-muted-foreground">
            {found
              ? "Click a client to connect it on Imports."
              : '"Check my Google account" shows, for each, whether your Google login can see a property for its domain. It only reads; connecting stays on Imports.'}
          </p>
          <ul className="divide-y">
            {notConnected.map((p) => (
              <ClientRow key={p.id} p={p} found={found?.get(p.id)} onOpen={onOpen} />
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
