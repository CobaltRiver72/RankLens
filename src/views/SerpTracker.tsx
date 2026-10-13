// ---------------------------------------------------------------------------
// SERP Explorer — what exactly Google showed for a search, and what each check cost (real checks via DataForSEO: lib/serp/serpCheck.ts,
// companion/providers/dataforseo.mjs's serpCheck()). The view key stays "serp"; only the name changed (it was "SERP Tracker").
//
// The page opens on the HISTORY, grouped by search (keyword + place + device), because that is what you come for. Running a check is
// its own tab ("Check now": one form for tracked and typed keywords), and LinkMap's requests are a tab that shows only when there are
// some. Spend is at the top: the DataForSEO balance and this month's Google-check spend for the client.
//
// "At a place" and "Across a state" are two independent ways to attach a location to the same keyword list (see CheckNow); both hit the
// same DataForSEO call. Google Organic Advanced embeds a local_pack item whenever Google's real SERP shows one, so one call returns the
// Google position AND the map pack together.
//
// Project-scoped: history rows are permanent (each run adds new rows, never overwrites a prior check, like verificationResult).
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Search } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { domainFor } from "@/lib/backlinks/companionSync";
import { matchDomainInItems, type ListingIdentity } from "@/lib/serp/serpCheck";
import { US_STATES } from "@/lib/serp/usStates";
import { FillView, ScrollView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Segmented, tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";
import { serpCheckColumns, type SerpCheckRow } from "@/views/serp/columns";
import { SerpDetailSheet } from "@/views/serp/SerpDetailSheet";
import { CheckAgain } from "@/views/serp/CheckAgain";
import { CheckNow, type PlaceDefaults } from "@/views/serp/CheckNow";
import { HistoryGroups } from "@/views/serp/HistoryGroups";
import { LinkmapChecks } from "@/views/serp/LinkmapChecks";
import { fmtUsd, useDfsBalance } from "@/lib/serp/balance";
import { groupKey, monthSpend } from "@/lib/serp/groups";
import { toSerpLocation } from "@/lib/serp/location";
import { latestChecks } from "@/lib/market/client";
import { lmSerpRequests } from "@/lib/linkmap/client";

type Tab = "history" | "check" | "linkmap";

export function SerpTracker() {
  const { projectId, consumeNavPayload } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [tab, setTab] = React.useState<Tab>("history");
  const [selected, setSelected] = React.useState<SerpCheckRow | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  // A link from the Market page names the search to look at: it opens with that search typed in.
  React.useEffect(() => {
    const p = consumeNavPayload();
    if (p?.search) setSearch(p.search);
  }, [consumeNavPayload]);
  // Every check as one flat list (the table below), for export and sorting: off by default.
  const [flat, setFlat] = React.useState<"lines" | "every">("lines");
  // The checks of the lines (or rows) shown after the search: "Check these again" re-runs those searches.
  const [visible, setVisible] = React.useState<SerpCheckRow[]>([]);
  const { balance, refresh: refreshBalance } = useDfsBalance();

  const checks = useLiveQuery(
    () => (projectId ? db.serpCheck.where("projectId").equals(projectId).reverse().sortBy("checkedAt") : []),
    [projectId],
  );

  const projectDomain = project ? domainFor(project) : undefined;
  // A pack listing can be the client's with no website on it: matched on the Business Profile's own phone and name instead (see ListingIdentity).
  const phone = project?.business?.telephone;
  const gbpName = project?.business?.gmbName;
  const identity: ListingIdentity | undefined = React.useMemo(
    () => (phone || gbpName ? { phone, name: gbpName } : undefined),
    [phone, gbpName],
  );

  const rows: SerpCheckRow[] = React.useMemo(
    () => (checks ?? []).map((c) => ({ ...c, domainMatch: matchDomainInItems(c.items, projectDomain, identity) })),
    [checks, projectDomain, identity],
  );
  const spend = React.useMemo(() => monthSpend(rows), [rows]);

  // Scheduled checks are written on the server and reach this list through the vault, a little later. With none here yet, the server
  // is asked, so "No checks yet" is never said of a client whose checks are already running.
  const [onServer, setOnServer] = React.useState<{ projectId: string; n: number } | null>(null);
  const empty = checks !== undefined && checks.length === 0;
  React.useEffect(() => {
    if (!projectId || !empty) return;
    let alive = true;
    latestChecks(projectId).then(
      (c) => alive && setOnServer({ projectId, n: c.length }),
      () => alive && setOnServer(null),
    );
    return () => {
      alive = false;
    };
  }, [projectId, empty]);
  const serverChecks = onServer?.projectId === projectId ? onServer.n : 0;

  // The searches LinkMap's Planning workspace asks for (contract §15.1): their tab shows only when there are some. The owner runs them.
  const [lmOpen, setLmOpen] = React.useState<{ projectId: string; n: number } | null>(null);
  React.useEffect(() => {
    if (!projectId) return;
    let alive = true;
    lmSerpRequests(projectId).then(
      (r) => alive && setLmOpen({ projectId, n: r.open.length }),
      () => alive && setLmOpen(null),
    );
    return () => {
      alive = false;
    };
  }, [projectId, tab]);
  const lmCount = lmOpen?.projectId === projectId ? lmOpen.n : 0;
  // The tab is gone when its requests are: fall back to the history rather than show nothing.
  React.useEffect(() => {
    if (tab === "linkmap" && lmOpen?.projectId === projectId && lmOpen.n === 0) setTab("history");
  }, [tab, lmOpen, projectId]);

  // Resolve the open row LIVE, not from a stale click-time snapshot.
  const selectedLive = React.useMemo(() => (selected ? rows.find((r) => r.id === selected.id) ?? null : null), [rows, selected]);

  // Every check of the open one's search (keyword, place, device): its position history in the sheet.
  const history = React.useMemo(() => {
    if (!selectedLive) return [];
    const want = groupKey(selectedLive);
    return rows.filter((r) => groupKey(r) === want);
  }, [rows, selectedLive]);

  // The client's own place, for the form's defaults.
  const firstTrackedLocation = useLiveQuery(
    async () => (projectId ? (await db.trackedKeyword.where("projectId").equals(projectId).toArray()).find((k) => k.status === "active" && k.location)?.location : undefined),
    [projectId],
  );
  const defaults: PlaceDefaults = React.useMemo(() => {
    const b = project?.business;
    const typed = b?.addressLocality && b?.addressRegion ? `${b.addressLocality}, ${b.addressRegion}` : firstTrackedLocation;
    const loc = toSerpLocation(typed);
    const stateName = loc?.locationName.split(",")[loc.scope === "state" ? 0 : 1];
    const st = US_STATES.find((x) => x.name === stateName);
    return { local: loc?.scope === "local" ? typed : undefined, stateCode: st?.code };
  }, [project?.business, firstTrackedLocation]);

  if (!projectId) {
    return (
      <FillView>
        <PageHeader title="SERP Explorer" />
        <EmptyState
          icon={Search}
          title="Select or create a project first"
          description="Google checks belong to one client's keywords and domain. Pick a project from the sidebar."
        />
      </FillView>
    );
  }

  const openCheck = (r: SerpCheckRow) => {
    setSelected(r);
    setSheetOpen(true);
  };
  // The flat list scrolls itself inside a box sized to its rows (within limits).
  const tableHeight = `clamp(16rem, ${130 + rows.length * 44}px, 70vh)`;
  const tabs: { id: Tab; label: string }[] = [
    { id: "history", label: "History" },
    { id: "check", label: "Check now" },
    ...(lmCount > 0 ? [{ id: "linkmap" as const, label: `LinkMap asks (${lmCount})` }] : []),
  ];

  return (
    <ScrollView>
      <PageHeader
        title="SERP Explorer"
        subtitle="What Google showed for each search, where this client came up on Google and in the map pack, and what each check cost."
        actions={
          <Button onClick={() => setTab("check")} variant={tab === "check" ? "secondary" : "default"}>
            <Search className="h-4 w-4" /> Check now
          </Button>
        }
      />

      {/* ---- Spend, at a glance ---- */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 rounded-xl border bg-card p-3 shadow-soft">
          <div className="text-xs font-medium text-muted-foreground">DataForSEO balance</div>
          {balance?.ok ? (
            <>
              <div className="mt-0.5 text-xl font-semibold tabular-nums">{fmtUsd(balance.balanceUsd)}</div>
              <div className="text-xs text-muted-foreground">
                as of {new Date(balance.at).toLocaleTimeString()}
                <button type="button" className="ml-2 underline" onClick={() => void refreshBalance()}>
                  Refresh
                </button>
              </div>
            </>
          ) : (
            <div className="mt-0.5 text-sm text-muted-foreground">{balance ? `Unknown: ${balance.message}` : "Not available on this server."}</div>
          )}
        </div>
        <div className="min-w-0 rounded-xl border bg-card p-3 shadow-soft">
          <div className="text-xs font-medium text-muted-foreground">Google checks this month · this client</div>
          <div className="mt-0.5 text-xl font-semibold tabular-nums">
            {spend.estimated ? "~" : ""}
            {fmtUsd(spend.usd)}
          </div>
          <div className="text-xs text-muted-foreground" title={spend.estimated ? "Includes the list price for checks made before DataForSEO's own price was kept (13 Oct 2026)" : "What DataForSEO charged"}>
            {spend.checks} check{spend.checks === 1 ? "" : "s"} · {spend.estimated ? "includes list prices (~) for older checks" : "DataForSEO's own prices"}
          </div>
        </div>
      </div>

      <div className={tabsListClass} role="tablist" aria-label="SERP Explorer">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} data-state={tab === t.id ? "active" : "inactive"} onClick={() => setTab(t.id)} className={tabsTriggerClass}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === "history" && (
        <section className="space-y-3">
          {rows.length === 0 ? (
            <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground shadow-soft">
              {serverChecks > 0
                ? `The server holds scheduled checks for ${serverChecks} keyword${serverChecks === 1 ? "" : "s"}; they appear here after the next sync (SERP Tracker reads them now).`
                : "No checks yet. Use “Check now” to look at Google for your tracked keywords, or any other list."}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by keyword or place…"
                  aria-label="Search the history by keyword or place"
                  className="h-9 min-w-0 basis-full rounded-md border border-input bg-card px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-w-xs sm:flex-1 sm:basis-auto"
                />
                <Segmented
                  options={[
                    { value: "lines", label: "One line per search" },
                    { value: "every", label: "Show every check" },
                  ]}
                  value={flat}
                  onChange={setFlat}
                  label="How to list the checks"
                />
                <CheckAgain checks={visible.filter((r) => !r.error)} label={search.trim() ? "Check these again" : "Check all again"} onDone={() => void refreshBalance()} />
              </div>
              {flat === "lines" ? (
                <HistoryGroups rows={rows} search={search} onOpenCheck={openCheck} onRan={() => void refreshBalance()} onVisible={setVisible} />
              ) : (
                <div style={{ height: tableHeight }}>
                  <DataTable<SerpCheckRow>
                    data={rows}
                    columns={serpCheckColumns}
                    getRowId={(r) => r.id}
                    searchText={(r) => `${r.keyword} ${r.locationName}`}
                    search={search}
                    onSearchChange={setSearch}
                    searchPlaceholder="Search checks by keyword or place…"
                    exportName="ranklens-google-results"
                    totalCount={rows.length}
                    onVisibleRowsChange={setVisible}
                    onRowClick={openCheck}
                  />
                </div>
              )}
            </>
          )}
        </section>
      )}

      {tab === "check" && <CheckNow key={projectId} projectId={projectId} projectDomain={projectDomain} identity={identity} defaults={defaults} onRan={() => void refreshBalance()} />}

      {tab === "linkmap" && <LinkmapChecks projectId={projectId} defaultPlace={defaults.local} />}

      <SerpDetailSheet open={sheetOpen} onOpenChange={setSheetOpen} check={selectedLive} projectDomain={projectDomain} identity={identity} history={history} onPick={(r) => setSelected(r)} />
    </ScrollView>
  );
}
