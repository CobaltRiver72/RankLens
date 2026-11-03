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
// Google position AND the 3-pack together.
//
// Project-scoped: history rows are permanent (each run adds new rows, never overwrites a prior check, like verificationResult).
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Search } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { domainFor } from "@/lib/backlinks/companionSync";
import { matchDomainInItems, type ListingIdentity } from "@/lib/serp/serpCheck";
import { US_STATES } from "@/lib/serp/usStates";
import { FillView, ScrollView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { Tabs, type TabItem } from "@/components/ui/tabs";
import { fmtAgo, fmtMoney } from "@/lib/ui/format";
import type { SerpCheckRow } from "@/views/serp/columns";
import { SerpDetailSheet } from "@/views/serp/SerpDetailSheet";
import { InFlightChecks } from "@/views/serp/InFlightChecks";
import { CheckAgain, CheckDeeper } from "@/views/serp/CheckAgain";
import { CheckNow, type PlaceDefaults } from "@/views/serp/CheckNow";
import { EveryCheck } from "@/views/serp/EveryCheck";
import { HistoryGroups } from "@/views/serp/HistoryGroups";
import { LinkmapChecks } from "@/views/serp/LinkmapChecks";
import { useDfsBalance } from "@/lib/serp/balance";
import { groupKey, monthSpend, otherDeviceChecks } from "@/lib/serp/groups";
import { toSerpLocation } from "@/lib/serp/location";
import { latestChecks } from "@/lib/market/client";
import { lmSerpRequests } from "@/lib/linkmap/client";

type Tab = "history" | "check" | "linkmap";
const TAB_IDS: readonly Tab[] = ["history", "check", "linkmap"];

export function SerpTracker() {
  const { projectId, consumeNavPayload } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [tab, setTab] = useScreenTab<Tab>("history", TAB_IDS);
  const [selected, setSelected] = React.useState<SerpCheckRow | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  // A link from the Market page names the search to look at: it opens with that search typed in.
  // SERP Tracker's "Re-check Google deeper": Check now opens with exactly those keywords ticked, at the deeper depth.
  const [preselect, setPreselect] = React.useState<{ ids: string[]; depth?: number } | null>(null);
  React.useEffect(() => {
    const p = consumeNavPayload();
    if (p?.search) setSearch(p.search);
    if (p?.checkKeywordIds?.length) setPreselect({ ids: p.checkKeywordIds, depth: p.checkDepth });
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    if (tab === "linkmap" && lmOpen?.projectId === projectId && lmOpen.n === 0) setTab("history", { quiet: true });
  }, [tab, lmOpen, projectId, setTab]);

  // Resolve the open row LIVE, not from a stale click-time snapshot.
  const selectedLive = React.useMemo(() => (selected ? rows.find((r) => r.id === selected.id) ?? null : null), [rows, selected]);

  // Every check of the open one's search (keyword, place, device): its position history in the sheet.
  const history = React.useMemo(() => {
    if (!selectedLive) return [];
    const want = groupKey(selectedLive);
    return rows.filter((r) => groupKey(r) === want);
  }, [rows, selectedLive]);

  // The same keyword and place on the other device: the sheet shows the computer and the phone side by side.
  const otherDevice = React.useMemo(() => (selectedLive ? otherDeviceChecks(rows, selectedLive) : []), [rows, selectedLive]);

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
          description="SERP checks belong to one client's keywords and domain. Pick a project from the sidebar."
        />
      </FillView>
    );
  }

  const openCheck = (r: SerpCheckRow) => {
    setSelected(r);
    setSheetOpen(true);
  };
  const tabs: TabItem<Tab>[] = [
    { id: "history", label: "History" },
    { id: "check", label: "Check now" },
    ...(lmCount > 0 ? [{ id: "linkmap" as const, label: "LinkMap asks", count: lmCount }] : []),
  ];
  const balanceTime = balance?.ok ? Date.parse(balance.at) : NaN;

  // The switch and "Check all again" ride in the table's toolbar (above the cards on a phone), left of the search.
  const toolbarLeft = (
    <>
      <Segmented
        options={[
          { value: "lines", label: "One line per search" },
          { value: "every", label: "Show every check" },
        ]}
        value={flat}
        onChange={setFlat}
        size="default"
        label="How to list the checks"
      />
      <CheckAgain checks={visible.filter((r) => !r.error)} label={search.trim() ? "Check these again" : "Check all again"} onDone={() => void refreshBalance()} />
      <CheckDeeper checks={visible} onDone={() => void refreshBalance()} />
    </>
  );

  return (
    <ScrollView>
      <PageHeader
        title="SERP Explorer"
        subtitle="What Google showed for each search, where this client came up on Google and in the 3-pack, and what each check cost."
        actions={
          <Button onClick={() => setTab("check")} variant={tab === "check" ? "secondary" : "default"}>
            <Search /> Check now
          </Button>
        }
      />

      {/* ---- Spend, at a glance ---- */}
      <StatGrid cols={2}>
        {balance?.ok ? (
          <StatCard
            label="DataForSEO balance"
            value={fmtMoney(balance.balanceUsd, { cents: true })}
            meta={`${balance.balanceUsd != null ? `exactly $${balance.balanceUsd.toFixed(4)}` : ""}${Number.isNaN(balanceTime) ? "" : ` · as of ${fmtAgo(balanceTime)}`}`}
            link="Refresh"
            onLink={() => void refreshBalance()}
          />
        ) : (
          <StatCard
            label="DataForSEO balance"
            value="—"
            meta={balance ? "Couldn't read the balance. Try Refresh." : "Not available on this server."}
            link={balance ? "Refresh" : undefined}
            onLink={balance ? () => void refreshBalance() : undefined}
          />
        )}
        <StatCard
          // Only the checks KEPT in this view: a scheduled keyword keeps ONE row here (its newest), every scheduled check is stored on the server, so this
          // is not the month's whole spend (the Costs page is).
          label="SERP checks kept here this month · this client"
          value={`${spend.estimated ? "~" : ""}${fmtMoney(spend.usd)}`}
          meta={`${spend.checks} check${spend.checks === 1 ? "" : "s"} kept in this view · ${spend.estimated ? "includes list prices (~)" : "DataForSEO's own prices"}`}
          title={`${spend.estimated ? "Includes the list price for checks made before DataForSEO's own price was kept (13 Oct 2026). " : ""}Counts only the checks kept in this view: a scheduled keyword keeps its newest check here, the others are stored on the server. The month's whole spend is on the Costs page.`}
        />
      </StatGrid>

      <InFlightChecks projectId={projectId} />

      <Tabs label="SERP Explorer" tabs={tabs} value={tab} onChange={setTab} />

      {tab === "history" && (
        <section className="space-y-3">
          {checks === undefined ? (
            <TableFrame rows={0} loading>
              {null}
            </TableFrame>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={Search}
              title={serverChecks > 0 ? "Checks are on the server" : "No checks yet"}
              description={
                serverChecks > 0
                  ? `The server holds scheduled checks for ${serverChecks} keyword${serverChecks === 1 ? "" : "s"}; they appear here after the next sync (SERP Tracker reads them now).`
                  : "Check Google for your tracked keywords, or for any other list."
              }
              action={
                <Button onClick={() => setTab("check")}>
                  <Search /> Check now
                </Button>
              }
            />
          ) : flat === "lines" ? (
            <HistoryGroups rows={rows} search={search} onSearchChange={setSearch} toolbarLeft={toolbarLeft} onOpenCheck={openCheck} onVisible={setVisible} />
          ) : (
            <EveryCheck rows={rows} search={search} onSearchChange={setSearch} toolbarLeft={toolbarLeft} onOpen={openCheck} onVisible={setVisible} />
          )}
        </section>
      )}

      {tab === "check" && <CheckNow key={`${projectId}|${preselect?.ids.join(",") ?? ""}`} projectId={projectId} projectDomain={projectDomain} identity={identity} defaults={defaults} preselect={preselect} onRan={() => void refreshBalance()} />}

      {tab === "linkmap" && <LinkmapChecks projectId={projectId} defaultPlace={defaults.local} />}

      <SerpDetailSheet open={sheetOpen} onOpenChange={setSheetOpen} check={selectedLive} projectDomain={projectDomain} identity={identity} history={history} otherDevice={otherDevice} onPick={(r) => setSelected(r)} />
    </ScrollView>
  );
}
