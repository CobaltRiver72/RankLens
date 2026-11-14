// AI Visibility → Sources: the websites the AIs cite most for the client's topics (Yelp, Reddit, a dealer locator…), each marked "you're
// listed" or left blank when the client isn't on it. A source the client isn't on is a citation or link target: "Add to Link Plan" plans one
// (after a second click). Also the client's own pages the AIs cited, and the searches the AIs ran (their fan-out), which are content ideas.
//
// Tables are DataTables in a TableFrame; below 1100px each row is a card.

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { ExternalLink, Globe } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { aiSources, type AiSources } from "@/lib/ai/client";
import { addLinkPlanItem } from "@/lib/linkplan/store";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";
import { monthKey } from "@/lib/work/store";
import { useDomainEntities } from "@/lib/useBacklinks";
import { safeHref } from "@/lib/safeHref";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput } from "@/components/ui/toolbar";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { FanOutIdeas } from "@/views/ai/FanOutIdeas";
import { Discovery } from "@/views/ai/Discovery";
import { ReadError, Reading } from "./parts";

const bare = (d: string) => d.trim().toLowerCase().replace(/^www\./, "");
const onDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`);

type Leader = AiSources["leaderboard"][number];
type Status = "own" | "listed" | "planned" | "none";
interface SiteRow extends Leader {
  status: Status;
}
type CitedPage = AiSources["citedPages"][number];

const timesText = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function ExampleLink({ url }: { url?: string }) {
  const href = url ? safeHref(url) : null;
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:underline">
      Example page <ExternalLink className="h-3 w-3" aria-hidden />
    </a>
  );
}

export function Sources({ project, goSettings }: { project: Project; goSettings: () => void }) {
  const tracking = useTrackingLock(project.id);
  const wide = useMediaQuery(TABLE_MEDIA);
  const [data, setData] = React.useState<AiSources | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [tick, setTick] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState<Set<string>>(new Set());
  const [failed, setFailed] = React.useState(false);
  const [siteSearch, setSiteSearch] = React.useState("");
  const [pageSearch, setPageSearch] = React.useState("");
  const entities = useDomainEntities(project.id);
  const plan = useLiveQuery(() => db.linkPlanItem.where("projectId").equals(project.id).toArray(), [project.id]) ?? [];
  React.useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    aiSources(project.id).then(
      (d) => live && setData(d),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id, tick]);

  // Where the client already is: a site that links to it, or one it has a planned or live link on.
  const listedOn = React.useMemo(() => {
    const out = new Set<string>();
    for (const e of entities) out.add(bare(e.displayHost || e.domainKey));
    for (const i of plan) {
      if (i.status !== "live" && i.status !== "verified") continue; // a planned or ordered link is "planned", not "listed"
      if (i.vendorDomain) out.add(bare(i.vendorDomain));
      if (i.liveUrl) {
        try {
          out.add(bare(new URL(i.liveUrl).hostname));
        } catch {
          /* not an address */
        }
      }
    }
    return out;
  }, [entities, plan]);
  const planned = (domain: string) => plan.some((i) => i.status !== "cancelled" && i.status !== "live" && i.status !== "verified" && i.vendorDomain && bare(i.vendorDomain) === bare(domain));

  const sites = React.useMemo<SiteRow[]>(() => {
    if (!data) return [];
    return data.leaderboard.slice(0, 30).map((s) => {
      const listed = s.clientCited || [...listedOn].some((h) => onDomain(h, bare(s.domain)));
      const isOwn = !!data.clientDomain && onDomain(bare(s.domain), bare(data.clientDomain));
      const status: Status = isOwn ? "own" : listed ? "listed" : planned(s.domain) ? "planned" : "none";
      return { ...s, status };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, listedOn, plan]);

  async function add(domain: string, citations: number) {
    if (!data?.clientDomain) return;
    setBusy(true);
    setFailed(false);
    try {
      await addLinkPlanItem({
        projectId: project.id,
        month: monthKey(new Date()),
        pointsTo: "website",
        targetPage: `https://${data.clientDomain}/`,
        anchorType: "branded",
        vendorDomain: domain,
        status: "planned",
        notes: `The AIs cite ${domain} ${citations} time${citations === 1 ? "" : "s"} for this client's topics and the client is not listed there. From AI Visibility → Sources.`,
        dedupeKey: `ai-source:${bare(domain)}`,
      });
      setDone((d) => new Set(d).add(domain));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (error) return <ReadError what="the sources" onRetry={() => setTick((n) => n + 1)} />;
  if (!data) return <Reading what="the sources" />;
  if (!data.runs)
    return (
      <>
        <EmptyState
          icon={Globe}
          compact
          title="No answers yet"
          description="Sources appear after the first check runs. Settings has the switch and its cost."
          action={
            <Button variant="outline" onClick={goSettings}>
              Open Settings
            </Button>
          }
        />
        <Discovery project={project} goSettings={goSettings} />
      </>
    );

  /** The action of a site the client is not on: add one planned link (a second click first). */
  const actionOf = (s: SiteRow) =>
    s.status !== "none" ? null : done.has(s.domain) ? (
      <span className="text-xs font-medium text-good">Added to the Link Plan.</span>
    ) : (
      <ConfirmCost label="Add to Link Plan" size="xs" variant="outline" busy={busy} disabled={!data.clientDomain || tracking.locked} onConfirm={() => add(s.domain, s.citations)} />
    );
  const statusChip = (s: SiteRow) =>
    s.status === "own" ? <Chip variant="good">Your site</Chip> : s.status === "listed" ? <Chip variant="good">You're listed</Chip> : s.status === "planned" ? <Chip variant="info">Link planned</Chip> : null;

  const siteColumns: ColumnDef<SiteRow, unknown>[] = [
    {
      id: "site",
      header: "Site",
      size: COL_W.primary,
      accessorFn: (s) => s.domain,
      cell: ({ row }) => (
        <span className="block min-w-0">
          <span className="block truncate text-sm font-medium" title={row.original.domain}>
            {row.original.domain}
          </span>
          <ExampleLink url={row.original.example} />
        </span>
      ),
      meta: { label: "Site", exportValue: (s: SiteRow) => s.domain } satisfies ColumnMetaRL,
    },
    {
      id: "cited",
      header: "Cited",
      size: COL_W.number,
      accessorFn: (s) => s.citations,
      cell: ({ row }) => (
        <span className="block min-w-0">
          <span className="block truncate text-sm tabular-nums">{timesText(row.original.citations, "time")}</span>
          <span className="block truncate text-xs text-muted-foreground">{timesText(row.original.promptsCiting, "question")}</span>
        </span>
      ),
      meta: { label: "Cited (times, questions)", align: "right", exportValue: (s: SiteRow) => s.citations } satisfies ColumnMetaRL,
    },
    {
      id: "status",
      header: "Status",
      size: COL_W.status,
      accessorFn: (s) => s.status,
      cell: ({ row }) => statusChip(row.original) ?? <span className="text-muted-foreground">—</span>,
      meta: { label: "Status (you're listed there, or a link is planned)", exportValue: (s: SiteRow) => (s.status === "none" ? "not listed" : s.status) } satisfies ColumnMetaRL,
    },
    {
      id: "action",
      header: "",
      size: COL_W.text,
      enableSorting: false,
      accessorFn: (s) => s.status,
      cell: ({ row }) => actionOf(row.original),
      meta: { label: "Action", exportSkip: true } satisfies ColumnMetaRL,
    },
  ];
  const pageColumns: ColumnDef<CitedPage, unknown>[] = [
    {
      id: "url",
      header: "Page",
      size: COL_W.primary,
      accessorFn: (p) => p.url,
      cell: ({ row }) => (
        <span className="block truncate text-sm" title={row.original.url}>
          {row.original.url}
        </span>
      ),
      meta: { label: "Page" } satisfies ColumnMetaRL,
    },
    {
      id: "cited",
      header: "Cited",
      size: COL_W.number,
      accessorFn: (p) => p.citations,
      cell: ({ row }) => <span className="tabular-nums">{timesText(row.original.citations, "time")}</span>,
      meta: { label: "Cited (times)", align: "right" } satisfies ColumnMetaRL,
    },
    {
      id: "questions",
      header: "Questions",
      size: COL_W.number,
      accessorFn: (p) => p.prompts,
      cell: ({ row }) => <span className="tabular-nums">{row.original.prompts}</span>,
      meta: { label: "Questions that cited it", align: "right" } satisfies ColumnMetaRL,
    },
  ];
  const sq = siteSearch.trim().toLowerCase();
  const siteCards = sq ? sites.filter((s) => s.domain.toLowerCase().includes(sq)) : sites;
  const pq = pageSearch.trim().toLowerCase();
  const pageCards = pq ? data.citedPages.filter((p) => p.url.toLowerCase().includes(pq)) : data.citedPages;
  return (
    <>
      <Section
        title="Sites the AIs cite"
        description={`From ${data.runs} answers in the last four months. "You're listed" means the client's site is among the cited pages there, a site links to the client, or a link there is live; "Link planned" means one is in the Link Plan but not live yet. "Add to Link Plan" plans one link for this month, to ${data.clientDomain ?? "the client's site"} (the home page), branded anchor, status planned. Nothing is bought or sent.`}
      >
        {failed && <Note tone="bad">Couldn't add it to the Link Plan. Try again.</Note>}
        {sites.length === 0 ? (
          <EmptyState icon={Globe} compact title="No cited sites yet" description="They appear once the answers cite pages." />
        ) : wide ? (
          <TableFrame rows={sites.length} density="twoLine">
            <DataTable<SiteRow>
              data={sites}
              columns={siteColumns}
              getRowId={(s) => s.domain}
              searchText={(s) => s.domain}
              searchPlaceholder="Search the sites…"
              exportName="ranklens-ai-cited-sites"
              density="twoLine"
            />
          </TableFrame>
        ) : (
          <div className="space-y-2">
            <SearchInput value={siteSearch} onChange={setSiteSearch} placeholder="Search the sites…" label="Search the sites" className="sm:max-w-none" />
            <PhoneCards
              rows={siteCards}
              getId={(s) => s.domain}
              title={(s) => (
                <span className="block min-w-0">
                  <span className="block text-sm font-medium [overflow-wrap:anywhere]">{s.domain}</span>
                  <ExampleLink url={s.example} />
                </span>
              )}
              stats={(s) => [
                { label: "Cited", value: `${timesText(s.citations, "time")} · ${timesText(s.promptsCiting, "question")}` },
                { label: "Status", value: statusChip(s) },
                { label: "Link Plan", value: actionOf(s) },
              ]}
              empty={`No site matches “${siteSearch}”.`}
            />
          </div>
        )}
      </Section>

      <Section title="Your pages the AIs cited">
        {data.citedPages.length === 0 ? (
          <p className="text-sm text-muted-foreground">No answer cited a page of the client's site yet.</p>
        ) : wide ? (
          <TableFrame rows={data.citedPages.length} density="compact">
            <DataTable<CitedPage>
              data={data.citedPages}
              columns={pageColumns}
              getRowId={(p) => p.url}
              searchText={(p) => p.url}
              searchPlaceholder="Search the pages…"
              exportName="ranklens-ai-cited-pages"
            />
          </TableFrame>
        ) : (
          <div className="space-y-2">
            <SearchInput value={pageSearch} onChange={setPageSearch} placeholder="Search the pages…" label="Search the pages" className="sm:max-w-none" />
            <PhoneCards
              rows={pageCards}
              getId={(p) => p.url}
              title={(p) => <span className="block text-sm [overflow-wrap:anywhere]">{p.url}</span>}
              stats={(p) => [
                { label: "Cited", value: timesText(p.citations, "time") },
                { label: "Questions", value: String(p.prompts) },
              ]}
              empty={`No page matches “${pageSearch}”.`}
            />
          </div>
        )}
      </Section>

      <FanOutIdeas project={project} fanOut={data.fanOut} clientDomain={data.clientDomain} />

      <Discovery project={project} goSettings={goSettings} />
    </>
  );
}
