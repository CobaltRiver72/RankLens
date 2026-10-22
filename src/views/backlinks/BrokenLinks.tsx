// Backlinks → Your links → Fix → Broken links (docs/COMPETITOR-RESEARCH.md): links from other sites to pages of THIS client that now answer 404 or 410, each with the live page
// to redirect the dead URL to. The read is paid (Ahrefs or DataForSEO: the price shows beside the button, then a second click) and stored and dated. A
// suggestion is the closest page of the site inventory by the words in the URL. "Add to Action queue" puts a row there as a "reclaim" item; RankLens
// redirects and deletes nothing: a person makes the redirect.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, Link2Off } from "lucide-react";
import { db } from "@/lib/db";
import { canonicalUrlKey, lenientUrlKey } from "@/lib/backlinks/urlKey";
import { queueReclaim, queueReclaimMany } from "@/lib/backlinks/actions";
import type { ReclaimRow } from "@/lib/research/broken";
import { researchBroken, useResearch, type ResearchSource } from "@/lib/research/api";
import { ResearchRead, SOURCE_LABEL } from "@/views/competitors/ResearchRead";
import { fmtAgoDay, pathOfUrl } from "@/views/competitors/researchFormat";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { useAppState } from "@/store/appState";
import { placeFor } from "@/lib/backlinks/nav";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { safeHref } from "@/lib/safeHref";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtInt } from "@/lib/utils";

const rowId = (r: ReclaimRow) => `${r.urlFrom}|${r.urlTo}`;
const queueKey = (r: ReclaimRow) => canonicalUrlKey(r.urlFrom) ?? lenientUrlKey(r.urlFrom) ?? r.urlFrom;
const NO_ACTIONS: { subjectKey: string; status: string }[] = [];

function LinkingPage({ r }: { r: ReclaimRow }) {
  const href = safeHref(r.urlFrom);
  return (
    <div className="min-w-0">
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1 text-sm text-primary hover:underline" title={r.urlFrom} onClick={(e) => e.stopPropagation()}>
          <span className="truncate">{r.urlFrom.replace(/^https?:\/\/(www\.)?/, "")}</span>
          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </a>
      ) : (
        <span className="block truncate text-sm" title={r.urlFrom}>
          {r.urlFrom}
        </span>
      )}
      <div className="truncate text-xs text-muted-foreground" title={r.anchor ? `Anchor: ${r.anchor}` : undefined}>
        {[r.domainFrom, r.dr != null ? `DR ${Math.round(r.dr)}` : null, r.anchor ? `“${r.anchor}”` : null].filter(Boolean).join(" · ") || "—"}
      </div>
    </div>
  );
}

function DeadPage({ r }: { r: ReclaimRow }) {
  return (
    <div className="min-w-0" title={r.urlTo}>
      <div className="truncate text-sm">{pathOfUrl(r.urlTo)}</div>
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        {r.status ? <Chip variant="bad">{r.status}</Chip> : null}
        {r.sameDead > 1 && <span>{r.sameDead} links to it</span>}
      </div>
    </div>
  );
}

function RedirectTo({ r }: { r: ReclaimRow }) {
  if (!r.suggestion) return <span className="text-muted-foreground">No live page to suggest</span>;
  const s = r.suggestion;
  return (
    <div className="min-w-0" title={`${s.url}: ${s.reason}`}>
      <div className="truncate text-sm">{pathOfUrl(s.url)}</div>
      <div className="truncate text-xs text-muted-foreground">{s.weak ? "Home page: no closer page" : `Shares ${s.shared.map((w) => `“${w}”`).join(", ")}`}</div>
    </div>
  );
}

export function BrokenLinks({ projectId }: { projectId: string }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const { setScreenTab } = useAppState();
  const stored = useResearch(projectId, researchBroken);
  const actions = useLiveQuery(() => db.linkAction.where("projectId").equals(projectId).toArray(), [projectId]) ?? NO_ACTIONS;
  const [source, setSource] = React.useState<ResearchSource>("ahrefs");
  const [version, setVersion] = React.useState(0);
  const [note, setNote] = React.useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [search, setSearch] = React.useState("");
  const data = stored.data;
  const picked = React.useRef(false);
  const lastSource = data?.read?.source as ResearchSource | undefined;
  React.useEffect(() => {
    if (lastSource && !picked.current) setSource(lastSource);
  }, [lastSource]);

  const queued = React.useMemo(() => new Set(actions.filter((a) => a.status !== "dismissed").map((a) => a.subjectKey)), [actions]);
  const isQueued = (r: ReclaimRow) => queued.has(queueKey(r));
  const rows = data?.rows ?? [];
  const cardRows = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? rows.filter((r) => `${r.urlFrom} ${r.urlTo} ${r.anchor ?? ""}`.toLowerCase().includes(q)) : rows;
  }, [rows, search]);
  const todo = rows.filter((r) => !isQueued(r));
  const dead = new Set(rows.map((r) => r.urlTo)).size;

  async function add(list: readonly ReclaimRow[]) {
    setNote(null);
    try {
      const r = await queueReclaimMany(projectId, list);
      setNote({ tone: "good", text: `${r.queued} added to the Action queue${r.already ? `, ${r.already} already there` : ""}${r.skipped ? `, ${r.skipped} skipped (the linking page's address could not be read)` : ""}. Nothing was redirected.` });
    } catch (e) {
      setNote({ tone: "bad", text: `That didn't work. ${e instanceof Error ? e.message : String(e)}` });
    }
  }
  const AddButton = ({ r }: { r: ReclaimRow }) =>
    isQueued(r) ? (
      <Chip variant="good">In the queue</Chip>
    ) : (
      <Button size="xs" variant="outline" onClick={(e) => (e.stopPropagation(), void queueReclaim(projectId, r).then(() => setNote(null), () => setNote({ tone: "bad", text: "Couldn't add it. Try again." })))} title="Add this link to the Action queue as a reclaim item">
        Add to queue
      </Button>
    );

  const columns = React.useMemo<ColumnDef<ReclaimRow, unknown>[]>(
    () => [
      { id: "from", header: "Linking page", size: COL_W.primary, accessorFn: (r) => r.urlFrom, cell: ({ row }) => <LinkingPage r={row.original} />, meta: { label: "Linking page" } satisfies ColumnMetaRL },
      { id: "dead", header: "Dead page", size: COL_W.text, accessorFn: (r) => r.urlTo, cell: ({ row }) => <DeadPage r={row.original} />, meta: { label: "Dead page", exportValue: (r: ReclaimRow) => r.urlTo } satisfies ColumnMetaRL },
      { id: "to", header: "Redirect it to", size: COL_W.text, accessorFn: (r) => r.suggestion?.url ?? "", cell: ({ row }) => <RedirectTo r={row.original} />, meta: { label: "Redirect it to", exportValue: (r: ReclaimRow) => r.suggestion?.url ?? "" } satisfies ColumnMetaRL },
      { id: "anchor", header: "Anchor", size: COL_W.text, accessorFn: (r) => r.anchor ?? "", cell: ({ row }) => <span className="block truncate" title={row.original.anchor ?? undefined}>{row.original.anchor || "—"}</span>, meta: { label: "Anchor", defaultHidden: true, exportAlways: true } satisfies ColumnMetaRL },
      { id: "dr", header: "DR", size: COL_W.narrow, accessorFn: (r) => r.dr ?? -1, cell: ({ row }) => <span className="tabular-nums">{row.original.dr != null ? Math.round(row.original.dr) : "—"}</span>, meta: { label: "Domain Rating of the linking site", align: "right", defaultHidden: true, exportAlways: true, exportValue: (r: ReclaimRow) => r.dr ?? undefined } satisfies ColumnMetaRL },
      { id: "queue", header: "", size: COL_W.number, enableSorting: false, cell: ({ row }) => <div className="flex justify-end"><AddButton r={row.original} /></div>, meta: { label: "Action queue", align: "right", exportSkip: true } satisfies ColumnMetaRL },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queued],
  );

  return (
    <div className="space-y-6">
      <Section title="Find broken links" description="Links from other sites to pages of this client that now answer 404 or 410: each is a link you can win back by redirecting the dead page. A paid read from the source you pick; what it finds is stored and dated.">
        <ResearchRead
          clientId={projectId}
          feature="broken"
          label="Find broken links"
          source={source}
          onSource={(s) => {
            picked.current = true;
            setSource(s);
          }}
          version={version}
          onDone={() => {
            setVersion((v) => v + 1);
            stored.reload();
          }}
          hint="Up to 200 links, strongest sites first. The page to redirect to is picked from your own site's pages, by the words in the dead URL."
        />
      </Section>

      {stored.error ? (
        <Note tone="bad">Couldn't read the stored broken links. {stored.error}</Note>
      ) : !data ? (
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      ) : rows.length === 0 ? (
        <EmptyState icon={Link2Off} title={data.read ? "No broken links found" : "No broken links read yet"} description={data.read ? `The read of ${fmtAgoDay(data.read.at)} found no link to a page that answers 404 or 410.` : "Find broken links above (the price shows first). Nothing is read until you confirm."} />
      ) : (
        <Section
          title={`${fmtInt(rows.length)} link${rows.length === 1 ? "" : "s"} to ${fmtInt(dead)} dead page${dead === 1 ? "" : "s"}`}
          description={`From the read of ${data.read ? fmtAgoDay(data.read.at) : "—"} (${data.read ? SOURCE_LABEL[data.read.source as ResearchSource] ?? data.read.source : "—"}). ${data.pages ? `Suggestions come from your ${fmtInt(data.pages)} known pages.` : "Your site's pages are not in RankLens yet (Schema → find pages), so there are no suggestions."}`}
        >
          {note && (
            <Note tone={note.tone} actions={note.tone === "good" ? <Button size="sm" variant="outline" onClick={() => setScreenTab(placeFor("work", "queue"))}>Open the Action queue</Button> : undefined}>
              {note.text}
            </Note>
          )}
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-1">
            <span className="text-sm text-muted-foreground">{todo.length ? `${fmtInt(todo.length)} not in the Action queue yet` : "All of them are in the Action queue."}</span>
            {todo.length > 0 && (
              <Button size="sm" onClick={() => void add(todo)}>
                Add all {fmtInt(todo.length)} to Action queue
              </Button>
            )}
          </div>
          {wide ? (
            <TableFrame rows={rows.length} density="twoLine">
              <DataTable<ReclaimRow> data={rows} columns={columns} getRowId={rowId} searchText={(r) => `${r.urlFrom} ${r.urlTo} ${r.anchor ?? ""}`} searchPlaceholder="Search broken links…" exportName="ranklens-broken-backlinks" density="twoLine" totalCount={rows.length} />
            </TableFrame>
          ) : (
            <div className="space-y-2">
              <Toolbar left={<SearchInput value={search} onChange={setSearch} placeholder="Search broken links…" className="sm:max-w-none" />} />
              <PhoneCards<ReclaimRow>
                rows={cardRows}
                getId={rowId}
                title={(r) => <LinkingPage r={r} />}
                stats={(r) => [
                  { label: "Dead page", value: <DeadPage r={r} /> },
                  { label: "Anchor", value: r.anchor || "—" },
                  { label: "DR", value: r.dr != null ? String(Math.round(r.dr)) : "—" },
                  { label: "Redirect it to", value: <RedirectTo r={r} /> },
                  { label: "Action queue", value: <AddButton r={r} /> },
                ]}
                empty="No link matches."
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">Add to queue puts a link in the Action queue as a reclaim item with the redirect written in its note. RankLens redirects nothing and deletes nothing.</p>
        </Section>
      )}
    </div>
  );
}
