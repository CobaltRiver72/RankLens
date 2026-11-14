import {PackageWarning} from './client/Package';
import { IdentityReview } from "./reports/IdentityReview";
import { GbpPerformance } from "./reports/GbpPerformance";
import {downloadMonthlyPdf} from "@/lib/reports/client";
// ---------------------------------------------------------------------------
// Reports: one monthly report per client, built BY THE SERVER on the 4th of each month as a DRAFT (docs/REPORTS-PLAN.md §3).
// The owner opens a draft, edits the headline or any line, and approves it: that locks it and gives a print / PDF and a private link.
// A draft can be rebuilt at any time; an approved report stays exactly as it was. NOTHING here sends a report to a client: a person
// prints it or copies its link.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Check, FileText, Loader2, Lock, RefreshCw } from "lucide-react";
import { db } from "@/lib/db";
import { flushSync } from "@/lib/vault";
import { lineProblem } from "@/lib/report/evidence";
import { starredCountText } from "@/lib/reports/stars";
import { monthLabel, prevMonth } from "@/lib/report/monthly";
import { reportFileName, withHtmlTitle } from "@/lib/reports/fileName";
import { pageNowWithAssets, withPageAssets, reportApprove, reportBuildBackground, reportClassifyApply, reportClassifyPreview, reportHeadline, reportList, reportOne, reportReopen, reportStar, reportVersion, reportSection, reportShare, type ReportListRow, type StoredReport } from "@/lib/reports/client";
import { EmptyState } from "@/components/EmptyState";
import { ConsistencyCard, ConsistencyNotes } from "@/views/reports/ConsistencyCard";
import { PageHeader } from "@/components/PageHeader";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Tabs, type TabItem } from "@/components/ui/tabs";
import { Toolbar } from "@/components/ui/toolbar";
import { dayInZone, fmtDate, fmtDateTime } from "@/lib/ui/format";
import { useAppState, useScreenTab } from "@/store/appState";
import { SinceReports } from "@/views/reports/Since";
import { PortfolioReport } from "@/views/reports/PortfolioReport";
import { ReportSettings } from "@/views/reports/Settings";
import { BrandDiffNote, BrandSelect } from "@/views/reports/BrandPicker";
import { Customise } from "@/views/reports/Customise";
import { ReadinessCard } from "@/views/reports/ReadinessCard";
import { LeftOutCard } from "@/views/reports/LeftOutCard";
import { ClientList, ErrorNote, FullScreenReport, PrivateLink, ReportFrame, ReportViewButtons, Reading, fail, usePreparedBy, type Failure, type StatusSpec } from "@/views/reports/parts";

/** The month it is now for the owner (their time zone, the one the server builds and approves by), not the browser's UTC day. */
const ownerMonth = () => dayInZone(Date.now()).slice(0, 7);

function lastMonths(n: number): string[] {
  const out: string[] = [];
  let m = ownerMonth();
  for (let i = 0; i < n; i++) {
    m = prevMonth(m);
    out.push(m);
  }
  return out;
}

/** One set of words for a monthly report's state, in the list and in the header. */
const STATUS: Record<ReportListRow["status"], StatusSpec> = {
  none: { variant: "neutral", text: "Not built" },
  draft: { variant: "warning", text: "Needs review" },
  approved: { variant: "good", text: "Approved" },
};

type ReportView = "monthly" | "since" | "year" | "portfolio" | "settings";
const TABS: readonly TabItem<ReportView>[] = [
  { id: "monthly", label: "Monthly" },
  { id: "since", label: "Since we started" },
  { id: "year", label: "Year in review" },
  { id: "portfolio", label: "All clients" },
  { id: "settings", label: "Settings" },
];

/** The Reports screen: the monthly reports, and the baseline-against-now report. */
export function Reports() {
  const [view, setView] = useScreenTab<ReportView>("monthly", TABS.map((x) => x.id));
  const dirty = React.useRef(false);
  const onDirtyChange = React.useCallback((value: boolean) => { dirty.current = value; }, []);
  const changeView = (next: ReportView) => {
    if (next !== view && (!dirty.current || window.confirm("This report has edits you haven't saved. Leave without saving?"))) setView(next);
  };
  return (
    <ScrollView>
      <PageHeader title="Reports" subtitle="Review and edit client reports, then approve them. You choose when to share." />
      <Tabs label="Kind of report" tabs={TABS} value={view} onChange={changeView} />
      {view === "since" || view === "year" ? (
        <SinceReports key={view} kind={view} onSettings={() => setView("settings")} />
      ) : view === "portfolio" ? (
        <PortfolioReport />
      ) : view === "settings" ? (
        <ReportSettings />
      ) : (
        <MonthlyReports onSettings={() => setView("settings")} onDirtyChange={onDirtyChange} />
      )}
    </ScrollView>
  );
}

function MonthlyReports({ onSettings, onDirtyChange }: { onSettings: () => void; onDirtyChange: (value: boolean) => void }) {
  // The month still running comes first as a preview ("so far"): it can be read and rebuilt, not approved; the finished one builds itself on the 4th.
  const current = React.useMemo(() => ownerMonth(), []);
  const months = React.useMemo(() => [current, ...lastMonths(12)], [current]);
  const [month, setMonth] = React.useState(months[1]);
  // The default "Prepared by" is set in Settings.
  const [preparedBy] = usePreparedBy();
  // Bumped when the brand changes: the open report is read again, drawn in the new brand.
  const [brandVersion, setBrandVersion] = React.useState(0);
  const [rows, setRows] = React.useState<ReportListRow[] | null>(null);
  const [excluded, setExcluded] = React.useState<ReportListRow[]>([]);
  const [auto, setAuto] = React.useState<{ last: { built: number; failed: number } | null; lastError: string | null } | null>(null);
  const [client, setClient] = React.useState<string | null>(null);
  const [error, setError] = React.useState<Failure | null>(null);
  const request = React.useRef(0);
  const listRequest = React.useRef<AbortController | null>(null);
  // The open report has edits that are not saved: switching client or month would drop them, so it asks first.
  const dirty = React.useRef(false);
  const setDirty = React.useCallback((v: boolean) => {
    dirty.current = v;
    onDirtyChange(v);
  }, [onDirtyChange]);
  const mayLeave = () => !dirty.current || window.confirm("This report has edits you haven't saved. Leave without saving?");

  const refresh = React.useCallback(async () => {
    const mine = ++request.current;
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    setError(null);
    try {
      const r = await reportList(month, controller.signal);
      if (mine === request.current) {
        setRows(r.reports);
        setExcluded(r.excluded ?? []);
        setAuto(r.auto);
        setClient((selected) => [...r.reports, ...(r.excluded ?? [])].some((r) => r.client === selected) ? selected : null);
        setError(null);
      }
    } catch (e) {
      if (!controller.signal.aborted && mine === request.current) setError(fail(e, "load the reports"));
    }
  }, [month]);
  React.useEffect(() => {
    setRows(null);
    setExcluded([]);
    setAuto(null);
    void refresh();
    return () => { ++request.current; listRequest.current?.abort(); };
  }, [refresh]);
  // A report can be built elsewhere (the automatic pass, Claude, another tab): the list and its counts are read again when this tab is shown.
  React.useEffect(() => {
    const onShow = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [refresh]);
  const open = [...(rows ?? []), ...excluded].find((r) => r.client === client) ?? null;
  // The owner's star ("good to send"), per client and month. It is saved on the server at once; the row changes first and goes back if the save fails.
  const [onlyStarred, setOnlyStarred] = React.useState(false);
  const starBusy = React.useRef(new Set<string>());
  const toggleStar = React.useCallback(async (id: string) => {
    const key = `${id}|${month}`;
    const was = rows?.find((r) => r.client === id)?.starred === true;
    if (starBusy.current.has(key)) return;
    starBusy.current.add(key);
    const put = (starred: boolean) => setRows((cur) => cur && cur.map((r) => (r.client === id ? { ...r, starred } : r)));
    put(!was);
    try {
      await reportStar(id, month, !was);
    } catch (e) {
      put(was);
      setError(fail(e, "save the star"));
    } finally {
      starBusy.current.delete(key);
    }
  }, [rows, month]);
  const starredText = starredCountText(rows ?? []);

  const drafts = rows?.filter((r) => r.status === "draft").length ?? 0;
  const missing = rows?.filter((r) => r.status === "none").length ?? 0;
  return (
    <div className="space-y-3">
      <Toolbar
        className="[&>div]:items-start"
        left={
          <>
            <Field label="Month" className="w-52 max-w-full">
              <Select value={month} onChange={(e) => mayLeave() && setMonth(e.target.value)}>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                    {m === current ? " (so far)" : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <BrandSelect clientId={client} mayChange={mayLeave} onChanged={() => setBrandVersion((v) => v + 1)} onSettings={() => mayLeave() && onSettings()} />
          </>
        }
      />
      <p className="text-xs text-muted-foreground">Monthly drafts are created on the 4th. Select a client below to review their report.</p>
      <ErrorNote error={error} onRetry={() => void refresh()} />
      {!rows ? (
        error ? null : <Reading />
      ) : rows.length === 0 && excluded.length === 0 ? (
        <EmptyState icon={FileText} title="No clients yet" description="Add a client project first." />
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[20rem_minmax(0,1fr)]">
          <div className="min-w-0 space-y-2 xl:sticky xl:top-0">
            <p className="text-xs text-muted-foreground">
              {monthLabel(month)}: {drafts} ready for review{missing ? `, ${missing} not built yet` : ""} · {starredText}.{auto?.last ? ` The last automatic pass built ${auto.last.built}${auto.last.failed ? ` and could not build ${auto.last.failed}` : ""}.` : ""}
            </p>
            <ClientList
              label="Clients"
              rows={rows.map((r) => ({ id: r.client, name: r.name, status: r.status === "draft" && r.consistency?.findings?.length ? { variant: "bad", text: "Numbers disagree" } : STATUS[r.status], starred: r.starred === true }))}
              value={client}
              onPick={(id) => mayLeave() && setClient(id)}
              stars={{ onToggle: (id) => void toggleStar(id), only: onlyStarred, onOnly: setOnlyStarred }}
            />
            {excluded.length > 0 && <div className="space-y-2"><p className="text-xs font-medium">Excluded from SEO reporting</p>{excluded.map(r => <button key={r.client} type="button" onClick={() => mayLeave() && setClient(r.client)} className="block w-full rounded border p-2 text-left text-sm"><span>{r.name}</span><span className="block text-xs text-muted-foreground">{r.eligibility?.reason} · {STATUS[r.status].text}</span></button>)}</div>}
          </div>
          <div className="min-w-0 space-y-3">
            {open ? (
              <React.Fragment key={`${open.client}|${month}`}>
                <PackageWarning client={open.client} month={month} compact />
                <ReportPanel row={open} month={month} preparedBy={preparedBy} brandVersion={brandVersion} onChanged={refresh} onDirty={setDirty} />
              </React.Fragment>
            ) : (
              <EmptyState compact icon={FileText} title="Pick a client" description={`Open a client to read their ${monthLabel(month)} report.`} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ReportPanel({ row, month, preparedBy, brandVersion, onChanged, onDirty }: { row: ReportListRow; month: string; preparedBy: string; brandVersion: number; onChanged: () => Promise<void>; onDirty: (v: boolean) => void }) {
  const { registerNavGuard } = useAppState();
  const [rep, setRep] = React.useState<StoredReport | null | undefined>(undefined);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [buildMessage,setBuildMessage]=React.useState<string|null>(null);
  const buildPoll=React.useRef<AbortController|null>(null);
  React.useEffect(()=>()=>buildPoll.current?.abort(),[]);
  const [error, setError] = React.useState<Failure | null>(null);
  // A plain sentence that is not a failure (the draft was rebuilt elsewhere while it was open).
  const [notice, setNotice] = React.useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = React.useState(0);
  // Edits still in the editor (headline or a work line): Approve would lock the page without them, so it waits until they are saved or undone.
  const [unsaved, setUnsaved] = React.useState(false);
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [full, setFull] = React.useState(false);
  const [earlier, setEarlier] = React.useState<{ id: number; html: string } | null>(null);
  React.useEffect(() => {
    const controller = new AbortController();
    setRep(undefined);
    setError(null);
    reportOne(row.client, month, controller.signal).then(
      (r) => {
        if (controller.signal.aborted) return;
        setRep(r.report);
        // The list was read before this report was built or approved elsewhere: read it again, so its chip and the counts agree with the panel.
        if ((r.report?.status ?? "none") !== row.status) void onChanged();
      },
      (e) => !controller.signal.aborted && setError(fail(e, "open this report")),
    );
    return () => {
      controller.abort();
    };
  }, [row.client, month, brandVersion, loadAttempt]);
  // The list was read again (the tab was shown) and says something else about this report than the panel does: it was built, rebuilt or approved elsewhere
  // (the automatic pass, Slack, another tab). Read the report again instead of leaving "not built yet" beside a "Needs review" chip.
  React.useEffect(() => {
    if (rep === undefined || busy) return;
    if ((rep?.status ?? "none") !== row.status) setLoadAttempt((v) => v + 1);
  }, [row.status]); // eslint-disable-line react-hooks/exhaustive-deps
  // The page arrives without its fonts and logos (they are ~250 KB and the same every time): they are read once and put back.
  const [fetchedPage, setFetchedPage] = React.useState<{ of: StoredReport; html: string } | null>(null);
  const pageNow = rep ? pageNowWithAssets(rep) : null;
  React.useEffect(() => {
    if (!rep || pageNowWithAssets(rep) !== null) return;
    const controller = new AbortController();
    withPageAssets(rep, controller.signal).then(
      (html) => !controller.signal.aborted && setFetchedPage({ of: rep, html }),
      (e) => !controller.signal.aborted && setError(fail(e, "load the report page")),
    );
    return () => controller.abort();
  }, [rep]);
  const pageHtml = pageNow ?? (fetchedPage && fetchedPage.of === rep ? fetchedPage.html : null);
  // Unsaved lines are asked about before the screen, the client or the month changes (the sidebar goes through the nav guard).
  React.useLayoutEffect(() => {
    onDirty(unsaved);
    return () => onDirty(false);
  }, [unsaved, onDirty]);
  React.useLayoutEffect(() => {
    if (!unsaved) return;
    return registerNavGuard(() => window.confirm("This report has edits you haven't saved. Leave without saving?"));
  }, [unsaved, registerNavGuard]);

  async function act(name: string, fn: () => Promise<{ report: StoredReport }>, doing: string) {
    setBusy(name);
    setError(null);
    setNotice(null);
    try {
      setRep((await fn()).report);
      await onChanged();
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "draft-changed" || code === "draft-building") {
        // Approve names the draft that was reviewed; it was rebuilt or edited elsewhere since. Nothing was approved: show the current draft again.
        setNotice(code === "draft-building" ? "This draft is being updated on the server. Nothing was approved. Read it again when the update is done, then approve." : "This draft changed after you opened it (it was rebuilt or edited elsewhere). Nothing was approved. It is shown again now: read it, then approve.");
        setLoadAttempt((v) => v + 1);
      } else setError(fail(e, doing));
    } finally {
      setBusy(null);
    }
  }
  const build = () => {
    buildPoll.current?.abort();const controller=new AbortController();buildPoll.current=controller;
    setBusy('build');setError(null);setBuildMessage('Updating this draft from saved evidence. Your edits stay in place.');
    void reportBuildBackground(row.client,month,preparedBy,{signal:controller.signal}).then(async result=>{
      if('pending' in result){setBuildMessage('This update is still running on the server. Rebuild draft reconnects to the same update; your saved draft remains available.');return;}
      setRep(result.report);setBuildMessage(result.interrupted?'The update was cut off because the server restarted. This is the saved draft from before. Press Rebuild draft to run the update again.':'Draft updated.');await onChanged();
    }).catch(e=>{if(!controller.signal.aborted){setBuildMessage(null);setError(fail(e,'check the report update'));}}).finally(()=>{if(!controller.signal.aborted)setBusy(null);});
  };
  if (rep === undefined) return <Card className="space-y-3 p-4"><h2 className="text-base font-semibold">{row.name} · {monthLabel(month)}</h2>{error ? <ErrorNote error={error} onRetry={() => setLoadAttempt((v) => v + 1)} /> : <Reading label={`Opening ${row.name}’s report…`} />}</Card>;
  if (rep === null && row.eligibility?.included === false) return <ClassifyCard row={row} onDone={onChanged} />;
  if (rep === null)
    return (
      <Card className="space-y-3 p-4">
        <p className="text-sm">
          No {monthLabel(month)} report for <strong>{row.name}</strong> has been built yet. It is built by itself on the 4th of the month; you can build the draft now.
        </p>
        <Button disabled={!!busy} onClick={build}>
          {busy === "build" && <Loader2 className="animate-spin" aria-hidden />}Build the draft
        </Button>
        {buildMessage && <p className="text-sm" role="status">{buildMessage}</p>}
        <ErrorNote error={error} />
      </Card>
    );
  const approved = rep.status === "approved";
  // A month still running is a preview: readable and rebuildable, never approved.
  const running = month >= ownerMonth();
  const link = rep.share ? `${window.location.origin}${rep.share.path}` : null;
  // The report page's title is the PDF's file name: "NVS-Customs-October-2026-SEO-Report".
  // A draft (a reopened report included) is saved under a name that says so, so it is never mistaken for the approved file.
  const baseName = reportFileName({ kind: "monthly", client: row.name, month });
  const fileName = approved ? baseName : `${baseName}-DRAFT`;
  const html = withHtmlTitle(pageHtml ?? "", fileName);
  const heading = `${row.name} · ${monthLabel(month)}`;
  return (
    <Section
      title={heading}
      description={
        <span className="flex flex-wrap items-center gap-2 text-xs">
          <Chip variant={STATUS[rep.status].variant}>{STATUS[rep.status].text}</Chip>
          {approved ? (
            <span className="inline-flex items-center gap-1">
              <Lock className="h-3 w-3" aria-hidden /> approved {rep.approvedAt ? fmtDateTime(rep.approvedAt) : ""}: locked until you reopen it
            </span>
          ) : (
            <span>
              built {fmtDateTime(rep.builtAt)}
              {rep.builds > 1 ? ` (${rep.builds} times)` : ""}
            </span>
          )}
        </span>
      }
      actions={
        <>
          {!approved && row.eligibility?.included !== false && (
            <Button variant="outline" disabled={!!busy} onClick={build} title="Read today's numbers again. Your headline edits stay.">
              {busy === "build" ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}Rebuild draft
            </Button>
          )}
          {approved && <Button variant="outline" disabled={!!busy} onClick={() => {
            if (window.confirm("Reopen this report? It becomes a draft again so you can rebuild and edit it. The client's link keeps showing the approved version until you approve again.")) void act("reopen", () => reportReopen(row.client, month), "reopen the report");
          }}>{busy === "reopen" && <Loader2 className="animate-spin" aria-hidden />}Reopen</Button>}
          <ReportViewButtons downloading={busy === "pdf"} disabled={!!busy} onDownload={() => { setBusy("pdf"); void downloadMonthlyPdf(row.client,month,fileName).catch(e=>setError(fail(e,"download the PDF"))).finally(()=>setBusy(null)); }} onFull={() => setFull(true)} />
          {!approved && row.eligibility?.included !== false && <ConfirmCost label="Approve" variant="outline" icon={<Check aria-hidden />} disabled={!!busy || unsaved || running || rep.report?.readiness?.state==="invalid" || !!rep.report?.consistency?.findings?.length} busy={busy === "approve"} onConfirm={() => void act("approve", () => reportApprove(row.client, month, rep.builtAt), "approve the report")} />}
        </>
      }
    >
      {running && (
        <Note tone="info">
          {monthLabel(month)} is still running: this is a preview with the numbers so far. It can't be approved; the finished report builds itself on the 4th of next month and replaces this draft.
        </Note>
      )}
      {!approved && !running && <p className="text-xs text-muted-foreground">Approving locks this version. You can reopen it later to rebuild or edit. Its private link shows the approved version. RankLens never sends it to anyone: sending stays your action.</p>}
      {unsaved && !approved && <Note tone="warning">You have edits that aren't saved. Save or undo them before you approve: approving locks the page as it is now.</Note>}
      {buildMessage && <Note tone="info"><span role="status">{buildMessage}</span></Note>}
      {notice && <Note tone="warning"><span role="status">{notice}</span></Note>}
      <ErrorNote error={error} />
      {!approved && (rep.approvedVersions?.length ?? 0) > 0 && <Note tone="info">This is a draft again. The client's private link keeps showing the last approved version until you approve again. Download PDF gives this draft.</Note>}
      {(rep.approvedVersions?.length ?? 0) > 0 && <Card className="space-y-3 p-4">
        <h3 className="font-semibold">Earlier approved versions</h3>
        {rep.approvedVersions.map(version => <div key={version.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>Approved {version.approvedAt == null ? "(date not recorded)" : fmtDateTime(version.approvedAt)} by {version.approvedBy === "owner" ? "Kalraj" : version.approvedBy || "owner"}, reopened {fmtDateTime(version.reopenedAt)}</span>
          <Button variant="outline" disabled={!!busy} onClick={() => {
            setBusy("history"); setError(null);
            void reportVersion(row.client, month, version.id).then(r => setEarlier(r.version)).catch(e => setError(fail(e, "open the earlier version"))).finally(() => setBusy(null));
          }}>Open read-only</Button>
        </div>)}
      </Card>}
      {earlier && <FullScreenReport open onClose={() => setEarlier(null)} title={`${heading} · Earlier approved version (read-only)`} html={earlier.html} fileName={`${baseName}-approved-version-${earlier.id}`} />}
      {(approved || (rep.approvedVersions?.length ?? 0) > 0) && (
        <PrivateLink
          link={link}
          busy={busy}
          intro={approved ? "Anyone with this address can read this approved report, without signing in. Send it yourself, to the person it is for." : "This address shows the last approved version. Your draft stays private until you approve again."}
          onMake={() => void act("share-new", () => reportShare(row.client, month, "new"), "make the link")}
          onNew={() => void act("share-new", () => reportShare(row.client, month, "new"), "make a new link")}
          onOff={() => void act("share-off", () => reportShare(row.client, month, "revoke"), "turn the link off")}
        />
      )}
      {!approved && row.eligibility?.included !== false && rep.report?.marketShare && (
        <Card className="p-4">
          <CheckRow
            checked={!rep.report.hidden?.includes("marketShare")}
            disabled={!!busy}
            onChange={(on) => void act("section", () => reportSection(row.client, month, "marketShare", !on), "change the report")}
            label="Include “Your share of the market” in this report"
            help="How much of each market the client holds, against last month. Untick it to leave the part out of this report; the draft is rebuilt without it, before you approve."
          />
        </Card>
      )}
      {!approved && !!rep.report?.consistency?.findings?.length && <ConsistencyCard findings={rep.report.consistency.findings} />}
      {!approved && !!rep.report?.consistency?.notes?.length && <ConsistencyNotes notes={rep.report.consistency.notes} />}
      {!approved && rep.report?.readiness && <ReadinessCard readiness={rep.report.readiness} standard={rep.report.policy} />}
      {!approved && !!rep.report?.leftOut?.length && <LeftOutCard items={rep.report.leftOut} />}
      {!approved && row.eligibility?.included !== false && rep.report && <IdentityReview client={rep.client} month={rep.month} total={rep.report.identityReview?.total ?? 0} rows={rep.report.identityReview?.rows ?? []} onSaved={()=>void onChanged()} />}
      {!approved && row.eligibility?.included !== false && <GbpPerformance clientId={rep.client} month={month} />}
      {!approved && row.eligibility?.included !== false && rep.report && <Customise rep={rep} onReport={(r) => (setRep(r), void onChanged())} />}
      {!approved && row.eligibility?.included !== false && rep.report && <Editor rep={rep} locked={!!busy} onUnsaved={setUnsaved} onSaved={(r) => (setRep(r), void onChanged())} onRebuild={build} />}
      <BrandDiffNote clientId={row.client} shown={rep.brand} />
      {pageHtml === null ? <Reading label="Loading the report page…" /> : <ReportFrame ref={frame} title={`${row.name} — ${monthLabel(month)}`} html={html} />}
      {pageHtml !== null && <FullScreenReport onDownload={() => { void downloadMonthlyPdf(row.client,month,fileName).catch(e=>setError(fail(e,"download the PDF"))); }} open={full} onClose={() => setFull(false)} title={heading} html={html} fileName={fileName} />}
    </Section>
  );
}

/**
 * A client left out of the monthly SEO reports. Most are left out on purpose (offboarded, website only, a sample). A client that is simply new has no decision
 * yet ("Reporting classification required"): it is never reported until the owner says yes, and this is where the owner says it.
 */
function ClassifyCard({ row, onDone }: { row: ReportListRow; onDone: () => Promise<void> }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<Failure | null>(null);
  const undecided = /classification required/i.test(row.eligibility?.reason ?? "");
  async function include() {
    if (!window.confirm(`Include ${row.name} in the monthly SEO reports? Its draft is then built on the 4th of each month, like the other clients. Nothing is sent to the client.`)) return;
    setBusy(true);
    setError(null);
    try {
      const { reviewToken } = await reportClassifyPreview(row.client);
      await reportClassifyApply(row.client, reviewToken);
      await onDone();
    } catch (e) {
      setError(fail(e, "include this client"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="space-y-3 p-4 text-sm">
      <p>Excluded from SEO reporting: {row.eligibility?.reason}. No stored report for this month.</p>
      {undecided && (
        <>
          <p className="text-xs text-muted-foreground">This client has not been set up for monthly reports yet, so none is built. Include it when it should get one.</p>
          <Button variant="outline" disabled={busy} onClick={() => void include()}>
            {busy && <Loader2 className="animate-spin" aria-hidden />}Include in monthly SEO reports
          </Button>
        </>
      )}
      <ErrorNote error={error} />
    </Card>
  );
}

/** The headline and the work lines of a draft: edit either; every text passes the hard rules before it is saved. */
function Editor({ rep, locked, onUnsaved, onSaved, onRebuild }: { rep: StoredReport; locked: boolean; onUnsaved: (v: boolean) => void; onSaved: (r: StoredReport) => void; onRebuild: () => void }) {
  const report = rep.report!;
  const [lines, setLines] = React.useState<string[]>(report.headline);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<Failure | null>(null);
  const [workEdits, setWorkEdits] = React.useState<Record<string, string>>({});
  // The lines follow the report's headline only when it really changed and the owner has not typed over the old one: a new report object (a rebuild, a picture
  // choice, a section toggle) with the same headline must not throw away what is being typed.
  const shownHeadline = JSON.stringify(report.headline);
  const lastShown = React.useRef(shownHeadline);
  React.useEffect(() => {
    if (lastShown.current === shownHeadline) return;
    const untouched = JSON.stringify(lines) === lastShown.current;
    lastShown.current = shownHeadline;
    if (untouched) setLines(report.headline);
  }, [shownHeadline]); // eslint-disable-line react-hooks/exhaustive-deps
  const problems = lines.map((l) => (l.trim() ? lineProblem(l) : null));
  const dirty = JSON.stringify(lines) !== JSON.stringify(report.headline);
  const workDirty = workLinesDirty(report, workEdits);
  React.useLayoutEffect(() => onUnsaved(dirty || workDirty), [dirty, workDirty, onUnsaved]);
  const workLines = report.workGroups.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label })));
  // The work lines that now read differently from what the report shows.
  const changedWork = workLines.filter((w) => workEdits[w.id] !== undefined && workEdits[w.id] !== w.line);
  const workBad = (id: string) => {
    const text = workEdits[id] ?? "";
    return workEdits[id] !== undefined && text.trim() ? lineProblem(text) : null;
  };
  const canSave = !busy && !locked && (dirty || changedWork.length > 0) && !problems.some(Boolean) && !changedWork.some((w) => workBad(w.id)) && !(dirty && lines.every((l) => !l.trim()));

  async function saveHeadline(next: string[]) {
    setBusy(true);
    setErr(null);
    try {
      onSaved((await reportHeadline(rep.client, rep.month, next)).report);
    } catch (e) {
      setErr(fail(e, "save the headline"));
    } finally {
      setBusy(false);
    }
  }
  // One Save for the form: the headline if it changed, then each changed work line (an emptied line goes back to the standard wording).
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      if (dirty) onSaved((await reportHeadline(rep.client, rep.month, lines.map((l) => l.trim()).filter(Boolean))).report);
      if (changedWork.length > 0) {
        for (const w of changedWork) await db.workItem.update(w.id, { clientLine: (workEdits[w.id] ?? "").trim(), updatedAt: Date.now() });
        setWorkEdits({});
        // The server builds from its own copy: send this change there first, or the rebuild reads the old line.
        if (!(await flushSync())) {
          setErr({ say: "Saved on this device, but it hasn't reached the server yet. Rebuild the draft once it has (a few seconds).", raw: "" });
          return;
        }
        onRebuild();
      }
    } catch (e) {
      setErr(fail(e, "save your changes"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="p-4">
      <details open={false}>
        <summary className="cursor-pointer text-sm font-semibold">Edit the headline and the lines the client reads</summary>
        <div className="mt-3 space-y-3">
          <div className="space-y-2">
            <p className="text-sm font-medium">Headline (up to 5 lines)</p>
            {lines.map((l, i) => (
              <div key={i} className="space-y-1">
                <div className="flex gap-2">
                  <Input value={l} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Headline line ${i + 1}`} className="min-w-0 flex-1" />
                  <Button variant="ghost" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label={`Remove headline line ${i + 1}`}>
                    Remove
                  </Button>
                </div>
                {problems[i] && (
                  <p className="text-xs text-bad" role="alert">
                    {problems[i]}
                  </p>
                )}
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              {lines.length < 5 && (
                <Button variant="outline" onClick={() => setLines((ls) => [...ls, ""])}>
                  Add a line
                </Button>
              )}
              {rep.headlineEdited && (
                <Button variant="ghost" disabled={busy || locked} onClick={() => void saveHeadline([])}>
                  Back to the built headline
                </Button>
              )}
            </div>
          </div>
          {workLines.length > 0 && (
            <div className="space-y-2 border-t pt-3">
              <p className="text-sm font-medium">Work lines</p>
              <p className="text-xs text-muted-foreground">A change here is saved on the work item itself, then the draft is rebuilt.</p>
              {workLines.map((w) => {
                const text = workEdits[w.id] ?? w.line;
                const bad = workBad(w.id);
                return (
                  <div key={w.id} className="space-y-1">
                    <Input value={text} onChange={(e) => setWorkEdits((x) => ({ ...x, [w.id]: e.target.value }))} aria-label={`Line for ${w.group}, ${fmtDate(w.doneOn)}`} />
                    {bad && (
                      <p className="text-xs text-bad" role="alert">
                        {bad}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <ErrorNote error={err} />
          <p className="text-xs text-muted-foreground">The agency's name and the word "disavow" are refused in any line.</p>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <span className="text-xs text-muted-foreground">{dirty || workDirty ? "Unsaved changes" : "No changes"}</span>
            <div className="flex flex-wrap items-center gap-2">
              {(dirty || workDirty) && (
                <Button variant="ghost" onClick={() => (setLines(report.headline), setWorkEdits({}))}>
                  Undo my edits
                </Button>
              )}
              <Button disabled={!canSave} onClick={() => void save()}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}Save
              </Button>
            </div>
          </div>
        </div>
      </details>
    </Card>
  );
}

/** True when a work line in the editor differs from what the report shows. */
function workLinesDirty(report: NonNullable<StoredReport["report"]>, edits: Record<string, string>): boolean {
  const shown = new Map(report.workGroups.flatMap((g) => g.items.map((i) => [i.id, i.line] as const)));
  return Object.entries(edits).some(([id, text]) => shown.has(id) && shown.get(id) !== text);
}
