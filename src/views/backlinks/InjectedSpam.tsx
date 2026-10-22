// Your links → Spam → "Spam pointed at made-up pages" (moved from Compare, docs/BACKLINKS-PLAN.md §2.A): linking sites that send links to
// pages this site doesn't have (src/lib/backlinks/injected.ts). It only suggests; "Mark all as spam" is the global spam mark the rest of the
// page uses, asked first. Every page this client has ever had in Search Console, plus its service pages and crawled pages, counts as a page it has.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { injectedDomains, type InjectedDomain } from "@/lib/backlinks/injected";
import { setDomainFlag } from "@/lib/backlinks/quarantine";
import { liveStatus } from "@/lib/gsc/live";
import { projectDomain } from "@/lib/projectDomain";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt } from "@/lib/utils";
import { useReportLinks } from "./Anchors";

const COLUMNS: ColumnDef<InjectedDomain, unknown>[] = [
  {
    id: "site",
    header: "Site",
    accessorFn: (d) => d.domain,
    size: COL_W.primary,
    cell: ({ row }) => (
      <span className="block truncate font-medium" title={row.original.domain}>
        {row.original.domain}
      </span>
    ),
    meta: { label: "Site" } satisfies ColumnMetaRL,
  },
  { id: "links", header: "Links", accessorFn: (d) => d.links, size: COL_W.narrow, cell: ({ getValue }) => fmtInt(getValue() as number), meta: { label: "Links", align: "right" } satisfies ColumnMetaRL },
  { id: "pages", header: "Made-up pages", accessorFn: (d) => d.missingPages, size: COL_W.number, cell: ({ getValue }) => fmtInt(getValue() as number), meta: { label: "Made-up pages", align: "right" } satisfies ColumnMetaRL },
  {
    id: "example",
    header: "For example",
    accessorFn: (d) => d.examples[0] ?? "",
    size: COL_W.text,
    cell: ({ row }) => (
      <span className="block truncate font-mono text-xs text-muted-foreground" title={row.original.examples[0]}>
        {row.original.examples[0] ?? "—"}
      </span>
    ),
    meta: { label: "For example" } satisfies ColumnMetaRL,
  },
];

export function InjectedSpam({ projectId }: { projectId: string }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const ourLinks = useReportLinks(projectId);
  const servicePages = useLiveQuery(() => db.servicePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const sitePages = useLiveQuery(() => db.sitePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const [gscPages, setGscPages] = React.useState<string[] | null>(null);
  const [marking, setMarking] = React.useState(false);
  const [showList, setShowList] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const wide = useMediaQuery(TABLE_MEDIA);
  const alive = React.useRef(true);
  React.useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  React.useEffect(() => {
    let live = true;
    void (async () => {
      const c = (await liveStatus(true)).byProject.get(projectId);
      if (!c?.stored?.firstDay || !c.stored.lastDay) return live && setGscPages([]);
      const res = await fetch(`/api/gsc/pages?${new URLSearchParams({ client: projectId, start: c.stored.firstDay, end: c.stored.lastDay, limit: "500000" })}`, { cache: "no-store" });
      const rows = res.ok ? (((await res.json()) as { rows?: { page: string }[] }).rows ?? []) : [];
      if (live) setGscPages(rows.map((r) => r.page));
    })().catch(() => live && setGscPages([]));
    return () => {
      live = false;
    };
  }, [projectId]);

  const own = project ? projectDomain(project) : undefined;
  // Only once Search Console's pages are read: without them every page would look made-up.
  const injected: InjectedDomain[] = React.useMemo(() => {
    if (!ourLinks || gscPages === null || !servicePages || !sitePages || gscPages.length === 0) return [];
    const known = [...gscPages, ...servicePages.map((p) => p.url ?? ""), ...sitePages.map((p) => p.url), ...sitePages.map((p) => p.urlKey)];
    return injectedDomains(ourLinks.filter((l) => !l.quarantined), known, { clientDomain: own });
  }, [ourLinks, gscPages, servicePages, sitePages, own]);
  const injectedLinks = injected.reduce((n, d) => n + d.links, 0);

  async function markAll() {
    // The mark is global: every client and competitor that has a link from these sites sees it as spam. Asked first (ConfirmCost).
    setMarking(true);
    setProblem(null);
    try {
      for (const d of injected) await setDomainFlag(d.domain, "spam", "links to pages the client's site doesn't have (Spam tab)");
    } catch {
      if (alive.current) setProblem("Couldn't mark all of them as spam. Try again.");
    } finally {
      if (alive.current) setMarking(false);
    }
  }

  return (
    <Section title="Spam pointed at made-up pages" description="Sites that link to pages this site doesn't have. They are only suggested here: nothing is marked until you say.">
      {problem && <Note tone="bad">{problem}</Note>}
      {gscPages === null ? (
        <p className="text-sm text-muted-foreground">Reading the pages Search Console has shown…</p>
      ) : gscPages.length === 0 ? (
        <p className="text-sm text-muted-foreground">Needs this client's Search Console pages stored: without them every page would look made-up.</p>
      ) : injected.length === 0 ? (
        <p className="text-sm text-muted-foreground">None found: no site sends five or more links to pages this site doesn't have.</p>
      ) : (
        <>
          <Note
            tone="warning"
            actions={
              <>
                <ConfirmCost label={`Mark all ${fmtInt(injected.length)} as spam`} variant="destructive" size="sm" busy={marking} onConfirm={() => markAll()} />
                <Button type="button" variant="ghost" size="sm" onClick={() => setShowList((v) => !v)}>
                  {showList ? "Hide the list" : "Show them"}
                </Button>
              </>
            }
          >
            <p>
              <strong>
                {fmtInt(injected.length)} site{injected.length === 1 ? "" : "s"} send {fmtInt(injectedLinks)} links to pages this site doesn't have
              </strong>{" "}
              (made-up addresses like <span className="font-mono">{injected[0].examples[0]}</span>, often with random anchors). Search Console has never shown those pages: it's spam pointed at the site (negative SEO, or what an old hack left).
            </p>
            <p className="mt-1 text-xs">The mark applies to every client and competitor: their links move to the spam list everywhere, and each one can be taken back with Not spam.</p>
          </Note>
          {showList &&
            (wide ? (
              <TableFrame rows={injected.length} density="compact">
                <DataTable<InjectedDomain>
                  data={injected}
                  columns={COLUMNS}
                  getRowId={(d) => d.domain}
                  searchText={(d) => `${d.domain} ${d.examples[0] ?? ""}`}
                  searchPlaceholder="Search sites…"
                  exportName="ranklens-made-up-page-links"
                  density="compact"
                />
              </TableFrame>
            ) : (
              <PhoneCards
                rows={injected}
                getId={(d) => d.domain}
                title={(d) => <span className="block truncate font-medium">{d.domain}</span>}
                stats={(d) => [
                  { label: "Links", value: <span className="tabular-nums">{fmtInt(d.links)}</span> },
                  { label: "Made-up pages", value: <span className="tabular-nums">{fmtInt(d.missingPages)}</span> },
                  { label: "For example", value: <span className="block truncate font-mono text-xs" title={d.examples[0]}>{d.examples[0] ?? "—"}</span> },
                ]}
              />
            ))}
        </>
      )}
    </Section>
  );
}
