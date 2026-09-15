// ---------------------------------------------------------------------------
// Backlink module — where this client's link targets actually resolve.
//
// Answers the question the rest of the module cannot: when a 301 between two
// domains is about to be removed, which links stop counting? Every other view
// is organised by the SOURCE of a link. This one is organised by its TARGET,
// because that is the side a redirect acts on.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2, Route, ExternalLink, AlertTriangle } from "lucide-react";
import { useAppState } from "@/store/appState";
import { useLinkEntities } from "@/lib/useBacklinks";
import { db } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { EmptyState } from "@/components/EmptyState";
import { ScrollView } from "@/components/ViewContainer";
import { traceUrls, hopCount, hostOf, landsWell, type RedirectResult } from "@/lib/backlinks/redirects";
import { cn, fmtInt } from "@/lib/utils";

/** A target page, with how many backlinks point at it and where it now goes. */
interface TargetRow {
  urlKey: string;
  host: string;
  links: number;
  trace?: RedirectResult;
}

export function Redirects() {
  const { projectId } = useAppState();
  const links = useLinkEntities(projectId);
  const traces = useLiveQuery(() => db.redirectResult.toArray(), []) ?? [];
  const traceByKey = React.useMemo(() => new Map(traces.map((t) => [t.id, t])), [traces]);

  const [busy, setBusy] = React.useState(false);
  const [pct, setPct] = React.useState(0);
  const [note, setNote] = React.useState("");
  const [extra, setExtra] = React.useState("");

  /**
   * One row per distinct TARGET, not per link: fifty backlinks to the same page
   * share one redirect, and tracing it fifty times would say the same thing
   * fifty times at fifty times the wait.
   */
  const rows = React.useMemo<TargetRow[]>(() => {
    const byTarget = new Map<string, number>();
    for (const l of links) {
      if (!l.targetUrlKey) continue;
      byTarget.set(l.targetUrlKey, (byTarget.get(l.targetUrlKey) ?? 0) + 1);
    }
    return [...byTarget.entries()]
      .map(([urlKey, count]) => ({
        urlKey,
        host: urlKey.split("/")[0] ?? urlKey,
        links: count,
        trace: traceByKey.get(urlKey),
      }))
      .sort((a, b) => b.links - a.links || a.urlKey.localeCompare(b.urlKey));
  }, [links, traceByKey]);

  /** Links grouped by the host they point AT — the "how much is on each domain" number. */
  const byHost = React.useMemo(() => {
    const m = new Map<string, { links: number; targets: number }>();
    for (const r of rows) {
      const cur = m.get(r.host) ?? { links: 0, targets: 0 };
      cur.links += r.links;
      cur.targets += 1;
      m.set(r.host, cur);
    }
    return [...m.entries()].sort((a, b) => b[1].links - a[1].links);
  }, [rows]);

  const untraced = rows.filter((r) => !r.trace).length;

  async function run(urls: string[], label: string) {
    if (urls.length === 0) return;
    setBusy(true);
    setNote("");
    setPct(0);
    try {
      const res = await traceUrls(urls, (p, m) => {
        setPct(p);
        setNote(m);
      });
      setNote(`${label}: ${res.traced} traced${res.errors ? `, ${res.errors} could not be fetched` : ""}.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setPct(0);
    }
  }

  if (!projectId) return null;

  return (
    <ScrollView>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2 text-sm shadow-soft">
        <span className="min-w-0 text-muted-foreground">
          {fmtInt(rows.length)} target page{rows.length === 1 ? "" : "s"} across{" "}
          {fmtInt(byHost.length)} domain{byHost.length === 1 ? "" : "s"}
          {untraced > 0 && <> · {fmtInt(untraced)} not traced yet</>}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {/* Free, and says so: every other bulk button on this page spends
              Ahrefs units, so the one that doesn't has to be obvious. */}
          <Button
            size="sm"
            disabled={busy || untraced === 0}
            onClick={() => void run(rows.filter((r) => !r.trace).map((r) => "https://" + r.urlKey), "Traced")}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Route className="h-4 w-4" />}
            Trace {fmtInt(untraced)} new (free)
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy || rows.length === 0}
            onClick={() => void run(rows.map((r) => "https://" + r.urlKey), "Re-traced")}
          >
            Re-trace all
          </Button>
        </div>
      </div>

      {busy && (
        <div className="space-y-1">
          <Progress value={pct} />
          <p className="text-xs text-muted-foreground">{note}</p>
        </div>
      )}
      {!busy && note && <p className="text-xs text-muted-foreground">{note}</p>}

      {/* Where the link equity currently sits, by target domain. */}
      {byHost.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {byHost.map(([host, v]) => (
            <div key={host} className="rounded-lg border bg-card p-3 shadow-soft">
              <p className="truncate text-sm font-medium" title={host}>
                {host}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {fmtInt(v.links)} link{v.links === 1 ? "" : "s"} · {fmtInt(v.targets)} page
                {v.targets === 1 ? "" : "s"}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Trace anything, including URLs on a domain this project does not own —
          the other side of a cross-domain redirect is usually in another project. */}
      <div className="space-y-2 rounded-lg border bg-card p-3">
        <p className="text-xs font-medium">Trace other URLs</p>
        <textarea
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
          rows={2}
          spellCheck={false}
          placeholder={"One URL per line — e.g. https://old-domain.com/services"}
          className="w-full resize-y rounded-md border bg-background px-2 py-1.5 text-xs outline-none focus:ring-1 focus:ring-ring"
        />
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !extra.trim()}
            onClick={() =>
              void run(
                extra.split(/[\n,]/).map((x) => x.trim()).filter(Boolean),
                "Traced",
              ).then(() => setExtra(""))
            }
          >
            Trace these
          </Button>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={Route}
          title="No link targets yet"
          description="Import backlinks for this client and the pages they point at will be listed here, with where each one now resolves."
        />
      ) : (
        <div className="overflow-hidden rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Target page</th>
                <th className="px-3 py-2 text-right font-medium">Links</th>
                <th className="px-3 py-2 text-left font-medium">Now resolves to</th>
                <th className="px-3 py-2 text-right font-medium">Hops</th>
                <th className="px-3 py-2 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <TargetLine key={r.urlKey} row={r} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </ScrollView>
  );
}

function TargetLine({ row }: { row: TargetRow }) {
  const t = row.trace;
  const hops = t ? hopCount(t) : 0;
  const landedHost = hostOf(t?.finalUrl);
  const movedDomain = !!t && !!landedHost && landedHost !== row.host;
  const bad = !!t && !landsWell(t);

  return (
    <tr className="hover:bg-muted/30">
      <td className="max-w-0 px-3 py-2">
        <a
          href={"https://" + row.urlKey}
          target="_blank"
          rel="noopener noreferrer"
          className="block truncate text-primary hover:underline"
          title={row.urlKey}
        >
          {row.urlKey}
        </a>
      </td>
      <td className="px-3 py-2 text-right tabular-nums">{fmtInt(row.links)}</td>
      <td className="max-w-0 px-3 py-2">
        {!t ? (
          <span className="text-xs text-muted-foreground">Not traced</span>
        ) : t.error ? (
          <span className="inline-flex items-center gap-1 text-xs text-amber-700">
            <AlertTriangle className="h-3 w-3 shrink-0" /> {t.error}
          </span>
        ) : (
          <span className="flex min-w-0 items-center gap-1.5">
            <a
              href={t.finalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 flex-1 truncate text-primary hover:underline"
              title={t.chain.map((h) => `${h.status} ${h.url}`).join("\n")}
            >
              {t.finalUrl?.replace(/^https?:\/\//, "") ?? "—"}
            </a>
            <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
            {/* The flag that matters before a 301 is removed: this link only
                reaches its destination because another domain forwards it. */}
            {movedDomain && <Badge variant="warning">→ {landedHost}</Badge>}
            {t.loop && <Badge variant="danger">loop</Badge>}
          </span>
        )}
      </td>
      <td className={cn("px-3 py-2 text-right tabular-nums", hops > 1 && "text-amber-700")}>
        {t ? hops : "—"}
      </td>
      <td className={cn("px-3 py-2 text-right tabular-nums", bad && "text-destructive")}>
        {t?.finalStatus ?? "—"}
      </td>
    </tr>
  );
}
