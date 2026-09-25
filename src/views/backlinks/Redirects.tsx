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
import { Loader2, Route, ExternalLink, AlertTriangle, ChevronRight, Download } from "lucide-react";
import { useAppState } from "@/store/appState";
import { useLinkEntities } from "@/lib/useBacklinks";
import { db } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { EmptyState } from "@/components/EmptyState";
import { TabScrollView } from "@/components/ViewContainer";
import { traceUrls, hopCount, hostOf, landsWell, type RedirectResult } from "@/lib/backlinks/redirects";
import {
  issuesFor,
  worstSeverity,
  ISSUE_KEYS,
  ISSUE_LABEL,
  type IssueKey,
  type RedirectIssue,
} from "@/lib/backlinks/redirectIssues";
import { downloadCsv } from "@/lib/export";
import { safeHref } from "@/lib/safeHref";
import { buildLinkFlow } from "@/lib/backlinks/linkFlow";
import { cn, fmtInt } from "@/lib/utils";

/** A target page, with how many backlinks point at it and where it now goes. */
interface TargetRow {
  urlKey: string;
  /**
   * The target as exported — where a trace must START. "https://" + urlKey is a
   * matching key with the scheme and www stripped, so tracing it skipped the
   * very http→https and www hops this view reports, and showed http-only or
   * www-only hosts as unreachable. Falls back to that only for entities
   * reconciled before the raw target was kept.
   */
  startUrl: string;
  host: string;
  links: number;
  trace?: RedirectResult;
  issues: RedirectIssue[];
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
    const rawByTarget = new Map<string, string>();
    for (const l of links) {
      if (!l.targetUrlKey) continue;
      byTarget.set(l.targetUrlKey, (byTarget.get(l.targetUrlKey) ?? 0) + 1);
      if (l.targetDisplayUrl && !rawByTarget.has(l.targetUrlKey)) rawByTarget.set(l.targetUrlKey, l.targetDisplayUrl);
    }
    return [...byTarget.entries()]
      .map(([urlKey, count]) => {
        const host = urlKey.split("/")[0] ?? urlKey;
        const trace = traceByKey.get(urlKey);
        const startUrl = safeHref(rawByTarget.get(urlKey)) ?? "https://" + urlKey;
        return { urlKey, startUrl, host, links: count, trace, issues: issuesFor(trace, host) };
      })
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

  /** Who links to which property, once a client owns more than one. */
  const flow = React.useMemo(() => buildLinkFlow(links), [links]);

  const untraced = rows.filter((r) => !r.trace).length;

  const [issueFilter, setIssueFilter] = React.useState<IssueKey | "all">("all");
  const [openKey, setOpenKey] = React.useState<string | null>(null);

  /** How many TARGETS and how many LINKS each issue affects. Links is the number
   *  that decides anything — twelve dead pages behind two links is a different
   *  afternoon from one dead page behind two hundred. */
  const issueCounts = React.useMemo(() => {
    const m = new Map<IssueKey, { targets: number; links: number }>();
    for (const r of rows) {
      for (const i of r.issues) {
        const cur = m.get(i.key as IssueKey) ?? { targets: 0, links: 0 };
        cur.targets += 1;
        cur.links += r.links;
        m.set(i.key as IssueKey, cur);
      }
    }
    return m;
  }, [rows]);

  const shown = React.useMemo(
    () => (issueFilter === "all" ? rows : rows.filter((r) => r.issues.some((i) => i.key === issueFilter))),
    [rows, issueFilter],
  );

  /** The number this whole view exists to produce: links that only arrive via a
   *  redirect off their own domain, and therefore stop when it is removed. */
  const atRisk = React.useMemo(
    () => rows.filter((r) => r.issues.some((i) => i.key === "cross-domain")).reduce((n, r) => n + r.links, 0),
    [rows],
  );
  const deadLinks = React.useMemo(
    () => rows.filter((r) => r.issues.some((i) => i.key === "dead" || i.key === "loop")).reduce((n, r) => n + r.links, 0),
    [rows],
  );

  function exportRows() {
    downloadCsv<TargetRow>(
      "ranklens-redirects",
      [
        { key: "target", label: "Target page", value: (r) => r.urlKey },
        { key: "links", label: "Links", value: (r) => r.links },
        { key: "final", label: "Resolves to", value: (r) => r.trace?.finalUrl ?? "" },
        { key: "status", label: "Status", value: (r) => r.trace?.finalStatus ?? "" },
        { key: "hops", label: "Hops", value: (r) => (r.trace ? hopCount(r.trace) : "") },
        { key: "issues", label: "Issues", value: (r) => r.issues.map((i) => i.label).join("; ") },
        // The whole chain in one cell, so the file stands alone without the app.
        {
          key: "chain",
          label: "Redirect chain",
          value: (r) => (r.trace?.chain ?? []).map((h) => `${h.status} ${h.url}`).join(" → "),
        },
        { key: "error", label: "Error", value: (r) => r.trace?.error ?? "" },
      ],
      shown,
    );
  }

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
    <TabScrollView>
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
            onClick={() => void run(rows.filter((r) => !r.trace).map((r) => r.startUrl), "Traced")}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Route className="h-4 w-4" />}
            Trace {fmtInt(untraced)} new (free)
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy || rows.length === 0}
            onClick={() => void run(rows.map((r) => r.startUrl), "Re-traced")}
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

      {/* The two numbers that decide anything, stated before the detail. */}
      {rows.some((r) => r.trace) && (
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border bg-card p-3 shadow-soft">
            <p className="text-xs text-muted-foreground">Links that stop counting if the redirect is removed</p>
            <p className="mt-0.5 text-xl font-semibold tabular-nums text-amber-700">{fmtInt(atRisk)}</p>
          </div>
          <div className="rounded-lg border bg-card p-3 shadow-soft">
            <p className="text-xs text-muted-foreground">Links already wasted — dead end or loop</p>
            <p className="mt-0.5 text-xl font-semibold tabular-nums text-destructive">{fmtInt(deadLinks)}</p>
          </div>
        </div>
      )}

      {/* Filter by what is WRONG, not by status code: "dead" is the question, */}
      {/* and 404, 410 and a loop are three spellings of it. */}
      {issueCounts.size > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip active={issueFilter === "all"} onClick={() => setIssueFilter("all")}>
            All ({fmtInt(rows.length)})
          </Chip>
          {ISSUE_KEYS.filter((k) => issueCounts.has(k)).map((k) => {
            const c = issueCounts.get(k)!;
            return (
              <Chip key={k} active={issueFilter === k} onClick={() => setIssueFilter(k)}>
                {ISSUE_LABEL[k]} ({fmtInt(c.targets)}) · {fmtInt(c.links)} links
              </Chip>
            );
          })}
          <Button variant="outline" size="sm" className="ml-auto" onClick={exportRows} disabled={shown.length === 0}>
            <Download className="h-4 w-4" /> Export
          </Button>
        </div>
      )}

      {/* Who links to which of your domains. Only worth showing when there is
          more than one — on a single-property client it is one cell. */}
      {flow.rows.length > 0 && <LinkFlowTable flow={flow} />}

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
                <th className="w-6 px-2 py-2" />
                <th className="px-3 py-2 text-left font-medium">Target page</th>
                <th className="px-3 py-2 text-right font-medium">Links</th>
                <th className="px-3 py-2 text-left font-medium">Now resolves to</th>
                <th className="px-3 py-2 text-right font-medium">Hops</th>
                <th className="px-3 py-2 text-right font-medium">Status</th>
                <th className="px-3 py-2 text-left font-medium">Issues</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map((r) => (
                <TargetLine
                  key={r.urlKey}
                  row={r}
                  open={openKey === r.urlKey}
                  onToggle={() => setOpenKey(openKey === r.urlKey ? null : r.urlKey)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </TabScrollView>
  );
}

/**
 * Who links to which property.
 *
 * Third party first and on its own, because that column is the backlink profile
 * — the other columns are the client's own sites linking to each other, which
 * is worth SEEING (it is how a migration is wired) and is not worth counting as
 * authority earned. Referring domains beside links for every cell: one
 * syndication network is four hundred links and one domain, and quoting the
 * wrong one of those to a client is how a report stops being believed.
 */
function LinkFlowTable({ flow }: { flow: ReturnType<typeof buildLinkFlow> }) {
  const others = flow.owned;
  const multi = flow.rows.length > 1;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">
          Links by property{" "}
          <span className="font-normal text-muted-foreground">
            · {flow.rows.length} domain{flow.rows.length === 1 ? "" : "s"} in this client
          </span>
        </h3>
        {multi && flow.sharedRefDomains > 0 && (
          <p className="text-xs text-muted-foreground">
            {fmtInt(flow.sharedRefDomains)} third-party domain
            {flow.sharedRefDomains === 1 ? "" : "s"} link to more than one of them
          </p>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Links pointing to</th>
              <th className="px-3 py-2 text-right font-medium">From third parties</th>
              {multi &&
                others.map((h) => (
                  <th key={h} className="px-3 py-2 text-right font-medium">
                    From {h}
                  </th>
                ))}
              <th className="px-3 py-2 text-right font-medium">Same domain</th>
              <th className="px-3 py-2 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {flow.rows.map((r) => (
              <tr key={r.host}>
                <td className="px-3 py-2 font-medium">{r.host}</td>
                <Cell v={r.thirdParty} strong />
                {multi &&
                  others.map((h) => (
                    <Cell key={h} v={h === r.host ? undefined : r.fromOwned.get(h)} />
                  ))}
                <Cell v={r.sameHost} />
                <Cell v={r.total} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        “From third parties” is the backlink profile — the rest is your own sites linking to each
        other{flow.untargeted > 0 && `, and ${fmtInt(flow.untargeted)} link(s) name no target page so they sit in no row`}.
      </p>
    </div>
  );
}

function Cell({ v, strong }: { v?: { links: number; refDomains: number }; strong?: boolean }) {
  if (!v || v.links === 0) return <td className="px-3 py-2 text-right text-muted-foreground">—</td>;
  return (
    <td className="px-3 py-2 text-right tabular-nums">
      <span className={cn(strong && "font-medium")}>{fmtInt(v.links)}</span>
      <span className="ml-1 text-xs text-muted-foreground">/ {fmtInt(v.refDomains)} dom</span>
    </td>
  );
}

/** A pill-style filter chip, matching the Sources tab's. */
function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
        active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent",
      )}
    >
      {children}
    </button>
  );
}

const SEVERITY_VARIANT = { critical: "danger", warning: "warning", ok: "muted" } as const;

function TargetLine({
  row,
  open,
  onToggle,
}: {
  row: TargetRow;
  open: boolean;
  onToggle: () => void;
}) {
  const t = row.trace;
  const hops = t ? hopCount(t) : 0;
  const landedHost = hostOf(t?.finalUrl);
  const movedDomain = !!t && !!landedHost && landedHost !== row.host;
  const bad = !!t && !landsWell(t);
  const worst = worstSeverity(row.issues);

  return (
    <>
      <tr
        className={cn("cursor-pointer hover:bg-muted/30", open && "bg-muted/30")}
        onClick={onToggle}
      >
        <td className="px-2 py-2 align-top">
          <ChevronRight
            className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-90")}
          />
        </td>
        <td className="max-w-0 px-3 py-2">
          <a
            href={row.startUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="block truncate text-primary hover:underline"
            title={row.startUrl}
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
              {/* The companion only follows http(s), but this is still a URL a
                  third-party server named — through safeHref like any other. */}
              <a
                href={safeHref(t.finalUrl)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="min-w-0 flex-1 truncate text-primary hover:underline"
                title={t.finalUrl}
              >
                {t.finalUrl?.replace(/^https?:\/\//, "") ?? "—"}
              </a>
              <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
              {movedDomain && <Badge variant="warning">→ {landedHost}</Badge>}
            </span>
          )}
        </td>
        <td className={cn("px-3 py-2 text-right tabular-nums", hops > 1 && "text-amber-700")}>
          {t ? hops : "—"}
        </td>
        <td className={cn("px-3 py-2 text-right tabular-nums", bad && "text-destructive")}>
          {t?.finalStatus ?? "—"}
        </td>
        <td className="px-3 py-2">
          <span className="flex flex-wrap gap-1">
            {row.issues.map((i) => (
              <Badge key={i.key} variant={SEVERITY_VARIANT[i.severity]}>
                {i.label}
              </Badge>
            ))}
          </span>
        </td>
      </tr>

      {open && (
        <tr className="bg-muted/20">
          <td />
          <td colSpan={6} className="px-3 py-3">
            {!t ? (
              <p className="text-xs text-muted-foreground">
                Not traced yet — run a trace above and the full route will appear here.
              </p>
            ) : (
              <div className="space-y-3">
                {/* The route, hop by hop. The tooltip could only ever show this
                    to one person hovering one row; a link you are about to fix
                    needs it readable, copyable and next to its diagnosis. */}
                <div>
                  <p className="mb-1 text-xs font-medium text-muted-foreground">
                    Route · {fmtInt(row.links)} link{row.links === 1 ? "" : "s"} point here
                  </p>
                  <ol className="space-y-1">
                    {t.chain.map((h, idx) => (
                      <li key={idx} className="flex min-w-0 items-start gap-2 text-xs">
                        <span
                          className={cn(
                            "mt-0.5 w-10 shrink-0 text-right font-mono tabular-nums",
                            h.status >= 400
                              ? "text-destructive"
                              : h.status >= 300
                                ? "text-amber-700"
                                : "text-emerald-700",
                          )}
                        >
                          {h.status}
                        </span>
                        <a
                          href={safeHref(h.url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-w-0 break-all text-primary hover:underline"
                        >
                          {h.url}
                        </a>
                      </li>
                    ))}
                    {t.chain.length === 0 && (
                      <li className="text-xs text-muted-foreground">No response — {t.error}</li>
                    )}
                  </ol>
                </div>

                <div>
                  <p className="mb-1 text-xs font-medium text-muted-foreground">What to do</p>
                  <ul className="space-y-1.5">
                    {row.issues.map((i) => (
                      <li key={i.key} className="flex items-start gap-2 text-xs">
                        <Badge variant={SEVERITY_VARIANT[i.severity]}>{i.label}</Badge>
                        <span className="min-w-0 text-muted-foreground">{i.detail}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <p className="text-[11px] text-muted-foreground">
                  Checked {new Date(t.checkedAt).toLocaleString()}
                  {worst !== "ok" && " · re-trace after you change the redirect to confirm the fix"}
                </p>
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
