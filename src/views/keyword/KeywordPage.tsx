// The Keyword page: everything stored about ONE keyword on one screen (docs/PROMPT-KEYWORD-PAGE.md), so there is no going back and forth
// between the Search Console drawer, the SERP Tracker sheet, Local, AI Visibility, the Map grid and the Timeline.
//
// The keyword lives in the address (?client=…&screen=keyword&kw=ceramic%20coating), so it opens in a new tab like every other screen. Every part
// reads what is stored and nothing on the page spends: a paid action (check now, a grid scan, asking the AI tools) is a link to the screen that
// already shows its price and asks twice. The page loads its parts in parallel and each has its own loading, empty and error state.

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { KeyRound } from "lucide-react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { EmptyState } from "@/components/EmptyState";
import { ScrollView } from "@/components/ViewContainer";
import { SearchInput } from "@/components/ui/toolbar";
import { rosterKey } from "@/lib/rank/types";
import { keywordServiceOf } from "@/lib/rank/keywordService";
import { keywordDevices } from "@/lib/rank/schedule";
import { useLiveGsc } from "@/lib/gsc/live";
import { useProjectSnapshots } from "@/lib/useData";
import { summaryParts, type SummaryInput } from "@/lib/keyword/summary";
import { useAppState } from "@/store/appState";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { SectionBar } from "./SectionBar";
import { AiPart } from "./AiPart";
import { CompetitorsPart } from "./CompetitorsPart";
import { googleNow, mapsNow } from "./derive";
import { GoogleNowPart } from "./GoogleNowPart";
import { GridPart } from "./GridPart";
import { Header } from "./Header";
import { KeywordLink } from "./KeywordLink";
import { MapsPart } from "./MapsPart";
import { NotesPart } from "./NotesPart";
import { daysBack, periodOf } from "./period";
import { PositionOverTime, useScSeries } from "./PositionOverTime";
import { SearchConsolePart, useKeywordSc } from "./SearchConsolePart";
import { SettingsPart } from "./SettingsPart";
import { useKeywordReads } from "./useKeywordReads";

/** No keyword in the address (or a client with none opened): the client's tracked keywords to pick from. */
function PickKeyword({ projectId }: { projectId: string }) {
  const [q, setQ] = React.useState("");
  const rows = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").toArray(), [projectId]) ?? [];
  const shown = rows.filter((k) => k.query.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.query.localeCompare(b.query));
  return (
    <ScrollView>
      <div className="space-y-3">
        <EmptyState compact icon={KeyRound} title="Pick a keyword" description="The Keyword page shows everything about one keyword. Open one from SERP Tracker, Search Console keywords, Local, AI Visibility or the command bar (Cmd+K), or pick a tracked one here." />
        <SearchInput value={q} onChange={setQ} placeholder="Search the tracked keywords…" label="Search the tracked keywords" className="sm:max-w-none" />
        <ul className="divide-y rounded-lg border bg-card">
          {shown.map((k) => (
            <li key={k.id} className="px-3 py-2 text-sm">
              <KeywordLink query={k.query}>{k.query}</KeywordLink>
            </li>
          ))}
          {shown.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No tracked keyword matches.</li>}
        </ul>
      </div>
    </ScrollView>
  );
}

/** A read that has not answered (or failed) is not "nothing stored": the summary says which. */
const waiting = (r: { data: unknown; loading: boolean; error: string | null }): "loading" | "failed" | undefined => (r.data != null ? undefined : r.error ? "failed" : r.loading ? "loading" : undefined);

function Page({ project, query, tracked }: { project: Project; query: string; tracked: TrackedKeyword | null }) {
  const { activeSnapshotId } = useAppState();
  const snapshots = useProjectSnapshots(project.id);
  const { client } = useLiveGsc(project.id);
  const services = useLiveQuery(() => db.servicePage.where("projectId").equals(project.id).toArray(), [project.id]);
  const period = periodOf(activeSnapshotId, snapshots, client?.stored?.firstDay);
  const reads = useKeywordReads(project, query, tracked, daysBack(period));
  const sc = useKeywordSc(project.id, query);
  const scSeries = useScSeries(client, query, period);

  const sideBySide = useMediaQuery("(min-width: 1280px)");
  const service = React.useMemo(() => keywordServiceOf({ query, location: tracked?.location, tags: tracked?.tags }, services ?? []), [query, tracked, services]);
  const summary = React.useMemo(() => {
    const g = googleNow(project, query, tracked, reads.checks.data);
    const m = mapsNow(project, query, tracked, reads.maps.data).find((x) => x.read);
    const row = reads.ai.data?.board.rows.find((r) => rosterKey(r.keyword) === rosterKey(query));
    const input: SummaryInput = {
      devices: tracked ? keywordDevices(project, tracked) : g.filter((x) => x.check).map((x) => x.device),
      google: { desktop: g[0].check ? { position: g[0].position, depth: g[0].check.depth } : null, mobile: g[1].check ? { position: g[1].position, depth: g[1].check.depth } : null },
      maps: m?.read ? { position: m.read.position, depth: m.read.depth } : null,
      searchConsole: sc.cur ? { position: sc.cur.position, impressions: sc.cur.impressions, periodLabel: period?.label ?? "in this period" } : null,
      ai: row && !row.brand && row.named.of ? { named: row.named.hits, of: row.named.of } : null,
      pending: { google: waiting(reads.checks), maps: waiting(reads.maps), ai: waiting(reads.ai), searchConsole: !sc.activeSnapshotId ? "none" : sc.cur === undefined ? "loading" : undefined },
    };
    return summaryParts(input);
  }, [project, query, tracked, reads.checks.data, reads.maps.data, reads.ai.data, reads.checks.loading, reads.maps.loading, reads.ai.loading, reads.checks.error, reads.maps.error, reads.ai.error, sc.cur, period]);

  return (
    <ScrollView>
      <Header project={project} query={query} tracked={tracked} service={service} summary={summary} />
      <SectionBar />
      <PositionOverTime project={project} query={query} reads={reads} sc={scSeries} period={period} />
      <SearchConsolePart sc={sc} period={period} />
      {/* From 1280 px Google and Maps sit side by side (each with its devices stacked); below, one under the other with the devices side by side. */}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <GoogleNowPart project={project} query={query} tracked={tracked} reads={reads} narrow={sideBySide} />
        <MapsPart project={project} query={query} tracked={tracked} reads={reads} narrow={sideBySide} />
      </div>
      <GridPart project={project} query={query} reads={reads} />
      <AiPart project={project} query={query} reads={reads} />
      <CompetitorsPart project={project} query={query} tracked={tracked} reads={reads} />
      <NotesPart projectId={project.id} query={query} />
      <SettingsPart project={project} query={query} tracked={tracked} />
    </ScrollView>
  );
}

export function KeywordPage() {
  const { projectId, focusedKeyword } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const rows = useLiveQuery(() => (projectId ? db.trackedKeyword.where("projectId").equals(projectId).toArray() : []), [projectId]);
  const key = focusedKeyword ? rosterKey(focusedKeyword) : "";
  const tracked = React.useMemo(() => {
    const mine = (rows ?? []).filter((r) => rosterKey(r.query) === key);
    return mine.find((r) => r.status === "active") ?? mine[0] ?? null;
  }, [rows, key]);
  if (!projectId) {
    return (
      <ScrollView>
        <EmptyState icon={KeyRound} title="Pick a client" description="The Keyword page is a client's own: pick one first." />
      </ScrollView>
    );
  }
  if (!project || rows === undefined) return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading…</div>;
  if (!focusedKeyword) return <PickKeyword projectId={projectId} />;
  // Keyed by client and keyword: another keyword starts every read afresh.
  return <Page key={`${projectId}|${key}`} project={project} query={focusedKeyword} tracked={tracked} />;
}
