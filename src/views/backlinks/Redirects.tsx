// ---------------------------------------------------------------------------
// Backlink module — where this client's link targets actually resolve.
//
// Answers the question the rest of the module cannot: when a 301 between two
// domains is about to be removed, which links stop counting? Every other view
// is organised by the SOURCE of a link. This one is organised by its TARGET,
// because that is the side a redirect acts on.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Loader2, Route, ExternalLink, AlertTriangle } from "lucide-react";
import { useAppState } from "@/store/appState";
import { useLinkEntities } from "@/lib/useBacklinks";
import { db } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip, type ChipProps } from "@/components/ui/chip";
import { Field, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Progress } from "@/components/ui/progress";
import { Section } from "@/components/ui/section";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { Textarea } from "@/components/ui/textarea";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { traceUrls, hopCount, landsWell, type RedirectResult } from "@/lib/backlinks/redirects";
import {
  issuesFor,
  worstSeverity,
  ISSUE_KEYS,
  ISSUE_LABEL,
  type IssueKey,
  type RedirectIssue,
} from "@/lib/backlinks/redirectIssues";
import { safeHref } from "@/lib/safeHref";
import { buildLinkFlow } from "@/lib/backlinks/linkFlow";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtAgo, fmtDateTime } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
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

/** The one Chip colour for each severity an issue can have. */
const SEVERITY_CHIP: Record<RedirectIssue["severity"], NonNullable<ChipProps["variant"]>> = { critical: "bad", warning: "warning", ok: "neutral" };

export function Redirects() {
  const { projectId } = useAppState();
  const links = useLinkEntities(projectId);
  const traces = useLiveQuery(() => db.redirectResult.toArray(), []) ?? [];
  const traceByKey = React.useMemo(() => new Map(traces.map((t) => [t.id, t])), [traces]);
  const wide = useMediaQuery(TABLE_MEDIA);

  const [busy, setBusy] = React.useState(false);
  const [pct, setPct] = React.useState(0);
  const [progress, setProgress] = React.useState("");
  const [outcome, setOutcome] = React.useState<{ tone: "good" | "bad"; text: string; detail?: string } | null>(null);
  const [extra, setExtra] = React.useState("");
  const [cardSearch, setCardSearch] = React.useState("");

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
  const cardRows = React.useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    return q ? shown.filter((r) => r.urlKey.toLowerCase().includes(q)) : shown;
  }, [shown, cardSearch]);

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

  async function run(urls: string[], label: string) {
    if (urls.length === 0) return;
    setBusy(true);
    setOutcome(null);
    setProgress("");
    setPct(0);
    try {
      const res = await traceUrls(urls, (p, m) => {
        setPct(p);
        setProgress(m);
      });
      setOutcome({ tone: "good", text: `${label}: ${res.traced} traced${res.errors ? `, ${res.errors} could not be fetched` : ""}.` });
    } catch (e) {
      setOutcome({ tone: "bad", text: "Couldn't trace those. Check that the helper app is running, then try again.", detail: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
      setPct(0);
    }
  }

  // The route and advice of the row that is open, in a drawer (a row never expands in place).
  const openRow = openKey ? (rows.find((r) => r.urlKey === openKey) ?? null) : null;

  const columns = React.useMemo<ColumnDef<TargetRow, unknown>[]>(
    () => [
      {
        id: "target",
        header: "Target page",
        accessorFn: (r) => r.urlKey,
        size: COL_W.primary,
        cell: ({ row }) => (
          <a
            href={row.original.startUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="block truncate text-primary hover:underline"
            title={row.original.startUrl}
          >
            {row.original.urlKey}
          </a>
        ),
        meta: { label: "Target page", exportValue: (r: TargetRow) => r.urlKey } satisfies ColumnMetaRL,
      },
      { id: "links", header: "Links", accessorFn: (r) => r.links, size: COL_W.narrow, cell: ({ getValue }) => fmtInt(getValue() as number), meta: { label: "Links", align: "right" } satisfies ColumnMetaRL },
      {
        id: "final",
        header: "Ends at",
        accessorFn: (r) => r.trace?.finalUrl ?? "",
        size: COL_W.text,
        cell: ({ row }) => <EndsAt row={row.original} />,
        meta: { label: "Ends at", exportValue: (r: TargetRow) => r.trace?.finalUrl ?? "" } satisfies ColumnMetaRL,
      },
      {
        id: "hops",
        header: "Redirects",
        accessorFn: (r) => (r.trace ? hopCount(r.trace) : -1),
        size: COL_W.narrow,
        cell: ({ row }) => {
          const hops = row.original.trace ? hopCount(row.original.trace) : null;
          return <span className={cn(hops != null && hops > 1 && "text-warning")}>{hops ?? "—"}</span>;
        },
        meta: { label: "Redirects", align: "right", exportValue: (r: TargetRow) => (r.trace ? hopCount(r.trace) : "") } satisfies ColumnMetaRL,
      },
      {
        id: "status",
        header: "Status",
        accessorFn: (r) => r.trace?.finalStatus ?? 0,
        size: COL_W.narrow,
        cell: ({ row }) => {
          const t = row.original.trace;
          return <span className={cn(!!t && !landsWell(t) && "text-bad")}>{t?.finalStatus ?? "—"}</span>;
        },
        meta: { label: "Status", align: "right", exportValue: (r: TargetRow) => r.trace?.finalStatus ?? "" } satisfies ColumnMetaRL,
      },
      {
        id: "issues",
        header: "Issues",
        accessorFn: (r) => r.issues.map((i) => i.label).join("; "),
        size: COL_W.status,
        cell: ({ row }) => <IssuesCell issues={row.original.issues} />,
        meta: { label: "Issues", exportValue: (r: TargetRow) => r.issues.map((i) => i.label).join("; ") } satisfies ColumnMetaRL,
      },
      {
        // The whole chain in one cell, so the file stands alone without the app.
        id: "chain",
        header: "Route",
        accessorFn: (r) => (r.trace?.chain ?? []).map((h) => `${h.status} ${h.url}`).join(" → "),
        size: COL_W.text,
        meta: { label: "Route", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL,
      },
      {
        id: "error",
        header: "Error",
        accessorFn: (r) => r.trace?.error ?? "",
        size: COL_W.text,
        meta: { label: "Error", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL,
      },
    ],
    [],
  );

  const flowColumns = React.useMemo<ColumnDef<FlowRow, unknown>[]>(() => {
    const cell = (v?: { links: number; refDomains: number }, strong?: boolean) => <FlowCell v={v} strong={strong} />;
    return [
      { id: "host", header: "Links pointing to", accessorFn: (r) => r.host, size: COL_W.primary, cell: ({ row }) => <span className="block truncate font-medium" title={row.original.host}>{row.original.host}</span>, meta: { label: "Links pointing to" } satisfies ColumnMetaRL },
      { id: "third", header: "From other sites", accessorFn: (r) => r.thirdParty.links, size: COL_W.number, cell: ({ row }) => cell(row.original.thirdParty, true), meta: { label: "From other sites", align: "right", exportValue: (r: FlowRow) => r.thirdParty.links } satisfies ColumnMetaRL },
      ...flow.owned.map((h): ColumnDef<FlowRow, unknown> => ({
        id: `from:${h}`,
        header: `From ${h}`,
        accessorFn: (r) => r.fromOwned.get(h)?.links ?? 0,
        size: COL_W.number,
        cell: ({ row }) => cell(h === row.original.host ? undefined : row.original.fromOwned.get(h)),
        meta: { label: `From ${h}`, align: "right", exportValue: (r: FlowRow) => r.fromOwned.get(h)?.links ?? 0 } satisfies ColumnMetaRL,
      })),
      { id: "same", header: "Same site", accessorFn: (r) => r.sameHost.links, size: COL_W.number, cell: ({ row }) => cell(row.original.sameHost), meta: { label: "Same site", align: "right", exportValue: (r: FlowRow) => r.sameHost.links } satisfies ColumnMetaRL },
      { id: "total", header: "Total", accessorFn: (r) => r.total.links, size: COL_W.number, cell: ({ row }) => cell(row.original.total), meta: { label: "Total", align: "right", exportValue: (r: FlowRow) => r.total.links } satisfies ColumnMetaRL },
    ];
  }, [flow.owned]);

  if (!projectId) return null;

  const filterSelect =
    issueCounts.size > 0 ? (
      <Select value={issueFilter} onChange={(e) => setIssueFilter(e.target.value as IssueKey | "all")} aria-label="Show targets with this issue">
        <option value="all">All ({fmtInt(rows.length)})</option>
        {ISSUE_KEYS.filter((k) => issueCounts.has(k)).map((k) => {
          const c = issueCounts.get(k)!;
          return (
            <option key={k} value={k}>
              {ISSUE_LABEL[k]} ({fmtInt(c.targets)}) · {fmtInt(c.links)} links
            </option>
          );
        })}
      </Select>
    ) : null;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Toolbar
          left={
            <span className="min-w-0 text-sm text-muted-foreground">
              {fmtInt(rows.length)} target page{rows.length === 1 ? "" : "s"} on {fmtInt(byHost.length)} site{byHost.length === 1 ? "" : "s"}
              {untraced > 0 && <> · {fmtInt(untraced)} not traced yet</>}
            </span>
          }
          right={
            <>
              {/* Free, and says so: every other bulk button on this page spends
                  Ahrefs units, so the one that doesn't has to be obvious. */}
              <Button size="sm" disabled={busy || untraced === 0} onClick={() => void run(rows.filter((r) => !r.trace).map((r) => r.startUrl), "Traced")}>
                {busy ? <Loader2 className="animate-spin" /> : <Route />}
                Trace {fmtInt(untraced)} new · free
              </Button>
              <Button variant="outline" size="sm" disabled={busy || rows.length === 0} onClick={() => void run(rows.map((r) => r.startUrl), "Traced again")}>
                Trace all again
              </Button>
            </>
          }
        />

        {busy && (
          <div className="space-y-1">
            <Progress value={pct} />
            <p className="text-xs text-muted-foreground">{progress}</p>
          </div>
        )}
        {!busy && outcome && (
          <Note tone={outcome.tone}>
            <span title={outcome.detail}>{outcome.text}</span>
          </Note>
        )}
      </div>

      {/* The two numbers that decide anything, stated before the detail. */}
      {rows.some((r) => r.trace) && (
        <StatGrid cols={2}>
          <StatCard label="At risk if the redirect goes" value={fmtInt(atRisk)} tone="warning" meta="links that stop counting" title="Links that stop counting if the redirect is removed" />
          <StatCard label="Links on dead ends" value={fmtInt(deadLinks)} tone="bad" meta="dead end or loop: already wasted" title="Links already wasted: they point at a dead end or a loop" />
        </StatGrid>
      )}

      {/* Who links to which of your sites. Only worth showing when there is
          more than one: with a single property it is one row of the same number twice. */}
      {flow.rows.length > 1 && (
        <Section
          title="Links by property"
          description={`${flow.rows.length} sites in this client. “From other sites” is the backlink profile; the rest is your own sites linking to each other${flow.untargeted > 0 ? `, and ${fmtInt(flow.untargeted)} link${flow.untargeted === 1 ? "" : "s"} name no target page so they sit in no row` : ""}.`}
        >
          {flow.sharedRefDomains > 0 && (
            <p className="text-xs text-muted-foreground">
              {fmtInt(flow.sharedRefDomains)} other site{flow.sharedRefDomains === 1 ? "" : "s"} link{flow.sharedRefDomains === 1 ? "s" : ""} to more than one of them.
            </p>
          )}
          {wide ? (
            <TableFrame rows={flow.rows.length} density="twoLine">
              <DataTable<FlowRow>
                data={flow.rows}
                columns={flowColumns}
                getRowId={(r) => r.host}
                searchText={(r) => r.host}
                searchPlaceholder="Search sites…"
                exportName="ranklens-links-by-property"
                density="twoLine"
              />
            </TableFrame>
          ) : (
            <PhoneCards
              rows={flow.rows}
              getId={(r) => r.host}
              title={(r) => <span className="block truncate font-medium" title={r.host}>{r.host}</span>}
              stats={(r) => [
                { label: "From other sites", value: <FlowCell v={r.thirdParty} strong inline /> },
                ...flow.owned.filter((h) => h !== r.host).map((h) => ({ label: `From ${h}`, value: <FlowCell v={r.fromOwned.get(h)} inline /> })),
                { label: "Same site", value: <FlowCell v={r.sameHost} inline /> },
                { label: "Total", value: <FlowCell v={r.total} inline /> },
              ]}
            />
          )}
        </Section>
      )}

      {/* Trace anything, including URLs on a domain this project does not own —
          the other side of a cross-domain redirect is usually in another project. */}
      <Card className="space-y-3 p-4">
        <Field label="Trace other URLs" help="One address per line, for example https://old-domain.com/services. Free.">
          <Textarea value={extra} onChange={(e) => setExtra(e.target.value)} rows={2} spellCheck={false} placeholder="https://old-domain.com/services" />
        </Field>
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
      </Card>

      {rows.length === 0 ? (
        <EmptyState
          icon={Route}
          title="No link targets yet"
          description="Import backlinks for this client and the pages they point at will be listed here, with where each one now resolves."
        />
      ) : wide ? (
        <div className="space-y-3">
          {/* Sized to the rows (up to 12), so a few targets do not sit in a tall empty box. */}
          <TableFrame rows={shown.length} density="standard">
            <DataTable<TargetRow>
              data={shown}
              columns={columns}
              getRowId={(r) => r.urlKey}
              searchText={(r) => `${r.urlKey} ${r.trace?.finalUrl ?? ""}`}
              searchPlaceholder="Search target pages…"
              exportName="ranklens-redirects"
              totalCount={rows.length}
              density="standard"
              toolbarLeft={filterSelect}
              onRowClick={(r) => setOpenKey(r.urlKey)}
            />
          </TableFrame>
          <p className="text-xs text-muted-foreground">Click a row to see its route and what to do.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filterSelect}
          <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search target pages…" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows}
            getId={(r) => r.urlKey}
            title={(r) => (
              <a href={r.startUrl} target="_blank" rel="noopener noreferrer" className="block truncate font-medium text-primary hover:underline" title={r.startUrl}>
                {r.urlKey}
              </a>
            )}
            stats={(r) => [
              { label: "Links", value: <span className="tabular-nums">{fmtInt(r.links)}</span> },
              { label: "Redirects", value: <span className="tabular-nums">{r.trace ? hopCount(r.trace) : "—"}</span> },
              { label: "Ends at", value: <EndsAt row={r} /> },
              { label: "Status", value: <span className={cn("tabular-nums", !!r.trace && !landsWell(r.trace) && "text-bad")}>{r.trace?.finalStatus ?? "—"}</span> },
              { label: "Issues", value: <IssuesCell issues={r.issues} /> },
            ]}
            onOpen={(r) => setOpenKey(r.urlKey)}
            openLabel="See the route"
            empty="No target page matches."
          />
        </div>
      )}

      <Sheet open={!!openRow} onOpenChange={(o) => !o && setOpenKey(null)}>
        <SheetContent width="max-w-lg">{openRow && <TargetDetail row={openRow} />}</SheetContent>
      </Sheet>
    </div>
  );
}

type FlowRow = ReturnType<typeof buildLinkFlow>["rows"][number];

/** One cell of "Links by property": the links, and under them how many sites they came from (right-aligned together). */
function FlowCell({ v, strong, inline }: { v?: { links: number; refDomains: number }; strong?: boolean; inline?: boolean }) {
  if (!v || v.links === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className={cn("flex min-w-0 flex-col", !inline && "items-end")}>
      <span className={cn("tabular-nums", strong && "font-medium")}>{fmtInt(v.links)}</span>
      <span className="text-[11px] text-muted-foreground">
        from {fmtInt(v.refDomains)} site{v.refDomains === 1 ? "" : "s"}
      </span>
    </span>
  );
}

/** Where a target now lands: the address, or why it could not be traced. */
function EndsAt({ row }: { row: TargetRow }) {
  const t = row.trace;
  if (!t) return <span className="text-muted-foreground">Not traced</span>;
  if (t.error)
    return (
      <span className="inline-flex min-w-0 items-center gap-1 text-warning" title={t.error}>
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden /> <span className="truncate">Couldn't reach it</span>
      </span>
    );
  return (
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
      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
    </span>
  );
}

/** The issues of a target, said once: the worst one as a chip, and how many more in words (all of them on hover). */
function IssuesCell({ issues }: { issues: RedirectIssue[] }) {
  if (issues.length === 0) return <span className="text-muted-foreground">—</span>;
  const all = issues.map((i) => i.label).join(", ");
  const first = [...issues].sort((a, b) => rank(a.severity) - rank(b.severity))[0];
  return (
    <span className="flex min-w-0 items-center gap-1.5" title={all}>
      <Chip variant={SEVERITY_CHIP[first.severity]}>{first.label}</Chip>
      {issues.length > 1 && <span className="shrink-0 text-xs text-muted-foreground">+{issues.length - 1} more</span>}
    </span>
  );
}
const rank = (s: RedirectIssue["severity"]) => (s === "critical" ? 0 : s === "warning" ? 1 : 2);

/** The route hop by hop, and what to do about it: a drawer, because a row never expands in place. */
function TargetDetail({ row }: { row: TargetRow }) {
  const t = row.trace;
  const worst = worstSeverity(row.issues);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b p-4 pr-12">
        <DialogPrimitive.Title className="break-words text-base font-semibold">{row.urlKey}</DialogPrimitive.Title>
        <DialogPrimitive.Description className="mt-1 text-xs text-muted-foreground">
          {fmtInt(row.links)} link{row.links === 1 ? "" : "s"} point here
        </DialogPrimitive.Description>
      </div>
      <div className="min-h-0 flex-1 space-y-6 overflow-auto p-4">
        {!t ? (
          <p className="text-sm text-muted-foreground">Not traced yet. Run a trace on the page and the full route will appear here.</p>
        ) : (
          <>
            {/* The route, hop by hop: readable, copyable and next to its diagnosis. */}
            <Section title="Route">
              <ol className="space-y-1">
                {t.chain.map((h, idx) => (
                  <li key={idx} className="flex min-w-0 items-start gap-2 text-sm">
                    <span className={cn("mt-0.5 w-10 shrink-0 text-right font-mono text-xs tabular-nums", h.status >= 400 ? "text-bad" : h.status >= 300 ? "text-warning" : "text-good")}>{h.status}</span>
                    <a href={safeHref(h.url)} target="_blank" rel="noopener noreferrer" className="min-w-0 text-primary hover:underline [overflow-wrap:anywhere]">
                      {h.url}
                    </a>
                  </li>
                ))}
                {t.chain.length === 0 && (
                  <li className="text-sm text-muted-foreground" title={t.error}>
                    No answer. The page could not be reached.
                  </li>
                )}
              </ol>
            </Section>

            {row.issues.length > 0 && (
              <Section title="What to do">
                <ul className="space-y-2">
                  {row.issues.map((i) => (
                    <li key={i.key} className="flex items-start gap-2 text-sm">
                      <Chip variant={SEVERITY_CHIP[i.severity]}>{i.label}</Chip>
                      <span className="min-w-0 text-muted-foreground">{i.detail}</span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            <p className="text-xs text-muted-foreground" title={fmtDateTime(t.checkedAt)}>
              Checked {fmtAgo(t.checkedAt)}
              {worst !== "ok" && ". Trace it again after you change the redirect to confirm the fix."}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
