// Reports → Since we started: each client's locked starting point against today, on one page (docs/DATA-PLAN.md §6). The owner builds the draft, reads it,
// prints it or saves it as a PDF, and approves it: that locks it and gives a private link. NOTHING here sends a report to a client.

import * as React from "react";
import { Check, FileText, Loader2, Lock, RefreshCw } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { Toolbar } from "@/components/ui/toolbar";
import { monthLabel } from "@/lib/report/monthly";
import { fmtDate, fmtRange, fmtDateTime } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";
import { baselineOf, baselineWrite, pageApprove, pageBuild, pageOne, pageShare, sinceOverview, type BaselineMeta, type PageKind, type SinceOverviewRow, type SinceRow, type StoredBaseline, type StoredPage } from "@/lib/reports/client";
import { reportFileName, withHtmlTitle } from "@/lib/reports/fileName";
import { BrandDiffNote, BrandSelect } from "@/views/reports/BrandPicker";
import { ClientList, ErrorNote, FullScreenReport, PrivateLink, ReportFrame, ReportViewButtons, Reading, fail, printReport, usePreparedBy, type Failure, type StatusSpec } from "@/views/reports/parts";

type State = "no-date" | "no-baseline" | "ready" | "draft" | "approved";
const stateOf = (r: SinceOverviewRow, kind: PageKind): State => {
  const page = kind === "year" ? r.year : r.since;
  return page?.status === "approved" ? "approved" : page?.status === "draft" ? "draft" : r.baselineOn ? "ready" : r.startedOn ? "no-baseline" : "no-date";
};
/** One set of words for a client's state, in the list and in the header (the same words as the monthly reports). */
const STATUS: Record<State, StatusSpec> = {
  "no-date": { variant: "neutral", text: "No start date" },
  "no-baseline": { variant: "neutral", text: "No starting point" },
  ready: { variant: "neutral", text: "Not built" },
  draft: { variant: "warning", text: "Needs review" },
  approved: { variant: "good", text: "Approved" },
};

/** What a page's numbers run to: a day for "Since we started", a month for the year (it is stored as "2026-09"). */
const asOfText = (kind: PageKind, asOf: string) => (kind === "year" && /^\d{4}-\d{2}$/.test(asOf) ? monthLabel(asOf) : fmtDate(asOf));

/** One screen for the two per-client pages built from frozen numbers: "Since we started" and "Year in review". */
export function SinceReports({ kind = "since", onSettings }: { kind?: PageKind; onSettings: () => void }) {
  const [rows, setRows] = React.useState<SinceOverviewRow[] | null>(null);
  const [client, setClient] = React.useState<string | null>(null);
  const [error, setError] = React.useState<Failure | null>(null);
  // The default "Prepared by" is set in Settings.
  const [preparedBy] = usePreparedBy();
  // Bumped when the brand changes: the open report is read again, drawn in the new brand.
  const [brandVersion, setBrandVersion] = React.useState(0);
  const refresh = React.useCallback(async () => {
    try {
      setRows((await sinceOverview()).clients);
      setError(null);
    } catch (e) {
      setError(fail(e, "load the clients"));
    }
  }, []);
  React.useEffect(() => void refresh(), [refresh]);
  const open = rows?.find((r) => r.client === client) ?? null;
  return (
    <div className="space-y-3">
      <Toolbar className="items-end" left={<BrandSelect clientId={client} onChanged={() => setBrandVersion((v) => v + 1)} onSettings={onSettings} />} />
      <p className="text-xs text-muted-foreground">
        {kind === "year"
          ? "A client's monthly summaries as trends and wins. It says how many months it covers until a full year is stored."
          : "Where a client started and where they are now, on one page. The starting point is locked from the start date on the Client page."}
      </p>
      <ErrorNote error={error} />
      {!rows ? (
        error ? null : <Reading />
      ) : rows.length === 0 ? (
        <EmptyState icon={FileText} title="No clients yet" description="Add a client project first." />
      ) : (
        <div className="grid items-start gap-3 xl:grid-cols-[20rem_1fr]">
          <div className="min-w-0">
            <ClientList
              label="Clients"
              rows={rows.map((r) => ({
                id: r.client,
                name: r.name,
                sub: r.startedOn ? `since ${fmtDate(r.startedOn)}${kind === "year" ? ` · ${r.summaries} month${r.summaries === 1 ? "" : "s"} stored` : ""}` : undefined,
                status: STATUS[stateOf(r, kind)],
              }))}
              value={client}
              onPick={setClient}
            />
          </div>
          <div className="min-w-0 space-y-3">
            {open ? (
              <SincePanel key={`${kind}|${open.client}`} kind={kind} row={open} preparedBy={preparedBy} brandVersion={brandVersion} onChanged={refresh} />
            ) : (
              <EmptyState compact icon={FileText} title="Pick a client" description="Open a client to see their starting point and the report." />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SincePanel({ kind, row, preparedBy, brandVersion, onChanged }: { kind: PageKind; row: SinceOverviewRow; preparedBy: string; brandVersion: number; onChanged: () => Promise<void> }) {
  const [base, setBase] = React.useState<{ startedOn: string | null; baseline: StoredBaseline | null; history: BaselineMeta[] } | undefined>(undefined);
  const [rep, setRep] = React.useState<StoredPage | null | undefined>(undefined);
  // Every page of this kind the client has, newest first: an earlier approved page can still have a live link.
  const [pages, setPages] = React.useState<SinceRow[]>([]);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<Failure | null>(null);
  const frame = React.useRef<HTMLIFrameElement>(null);
  // What the list says about this client's page now (it changes when the list is read again).
  const listed = React.useRef<string | null>(null);
  listed.current = (kind === "year" ? row.year : row.since)?.status ?? null;
  const [full, setFull] = React.useState(false);
  // The panel is replaced when another client is picked: an answer that arrives after that is dropped.
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const load = React.useCallback(async () => {
    try {
      const [b, r] = await Promise.all([baselineOf(row.client), pageOne(kind, row.client)]);
      if (!alive.current) return;
      setBase(b);
      setRep(r.report);
      setPages(r.history ?? []);
      // The list was read before this report was built or approved elsewhere: read it again, so its chip agrees with the panel.
      if ((r.report?.status ?? null) !== listed.current) void onChanged();
    } catch (e) {
      if (alive.current) setError(fail(e, "open this client's report"));
    }
  }, [row.client, kind, brandVersion]);
  React.useEffect(() => void load(), [load]);

  async function act(name: string, fn: () => Promise<unknown>, doing: string) {
    setBusy(name);
    setError(null);
    try {
      await fn();
      if (!alive.current) return;
      await load();
      await onChanged();
    } catch (e) {
      if (alive.current) setError(fail(e, doing));
    } finally {
      if (alive.current) setBusy(null);
    }
  }
  if (base === undefined || rep === undefined) return error ? <ErrorNote error={error} /> : <Reading />;

  if (!base.startedOn)
    return (
      <Card className="p-4 text-sm">
        <p>
          <strong>{row.name}</strong> has no start date yet. Set the day the SEO work began in <strong>Client → Business</strong>; RankLens then locks the starting point from that day.
        </p>
      </Card>
    );
  const b = base.baseline;
  if (!b)
    return (
      <Card className="space-y-3 p-4 text-sm">
        <p>
          The start date is <strong>{fmtDate(base.startedOn)}</strong>. The starting point is written within a few minutes of saving the date; you can write it now.
        </p>
        <Button disabled={!!busy} onClick={() => void act("baseline", () => baselineWrite(row.client), "write the starting point")}>
          {busy === "baseline" && <Loader2 className="animate-spin" aria-hidden />}Write the starting point now
        </Button>
        <ErrorNote error={error} />
      </Card>
    );
  const dateChanged = b.startedOn !== base.startedOn;
  const s = b.snapshot;
  const none = "not available";
  const parts: { label: string; text: string }[] = [
    { label: "Search Console", text: s.search ? `${fmtInt(s.search.clicks)} clicks, ${fmtInt(s.search.impressions)} impressions (${fmtRange(s.search.period.start, s.search.period.end)})` : none },
    { label: "SERP checks", text: s.rankings ? `${fmtInt(s.rankings.tracked)} keywords, ${fmtInt(s.rankings.googlePage1)} on page 1 (from ${fmtDate(s.rankings.day)})` : none },
    { label: "Map grid", text: s.mapGrid ? `${s.mapGrid.scans.length} keyword${s.mapGrid.scans.length === 1 ? "" : "s"} (first scan ${fmtDate(s.mapGrid.day)})` : none },
    { label: "AI Visibility", text: s.ai ? `named in ${s.ai.named.hits} of ${s.ai.named.of} (round of ${fmtDate(s.ai.day)})` : none },
    { label: "Reviews", text: s.gbp ? `${s.gbp.reviews != null ? fmtInt(s.gbp.reviews) : "—"} reviews, rating ${s.gbp.rating != null ? s.gbp.rating : "—"} (${fmtDate(s.gbp.day)})` : none },
    { label: "Links", text: s.links ? `${s.links.referringDomains != null ? `${fmtInt(s.links.referringDomains)} linking websites, ` : ""}${s.links.planLive} placed link${s.links.planLive === 1 ? "" : "s"} live` : none },
  ];
  const approved = rep?.status === "approved";
  const link = rep?.share ? `${window.location.origin}${rep.share.path}` : null;
  const replaced = base.history.filter((h) => h.status === "replaced").length;
  const older = pages.filter((p) => rep && p.id !== rep.id && p.hasShare);
  // The report page's title is the PDF's file name: "NVS-Customs-Year-2026-Review".
  const fileName = rep ? reportFileName({ kind, client: row.name, asOf: rep.asOf }) : "";
  const html = rep ? withHtmlTitle(rep.html, fileName) : "";
  const heading = `${row.name} · ${kind === "year" ? "Year in review" : "Since we started"}`;
  return (
    <>
      <Card className="p-4">
        <details open={!rep}>
          <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-semibold">
            <Lock className="h-3.5 w-3.5" aria-hidden /> Starting point for {fmtDate(b.startedOn)}
            <span className="text-xs font-normal text-muted-foreground">
              locked {fmtDateTime(b.takenAt)}
              {replaced ? ` · ${replaced} earlier kept` : ""}
            </span>
          </summary>
          <div className="mt-3 space-y-3">
            <ul className="space-y-1 text-sm">
              {parts.map((p) => (
                <li key={p.label}>
                  <span className="font-medium">{p.label}:</span> <span className={p.text === none ? "text-muted-foreground" : ""}>{p.text}</span>
                </li>
              ))}
            </ul>
            {s.gaps.length > 0 && (
              <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                {s.gaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            )}
            {dateChanged && <Note tone="warning">The start date is now {fmtDate(base.startedOn)}: a new starting point is written within a few minutes. This one is kept.</Note>}
          </div>
        </details>
      </Card>
      {dateChanged && (
        <Button variant="outline" className="w-fit" disabled={!!busy} onClick={() => void act("baseline", () => baselineWrite(row.client), "write the starting point")}>
          {busy === "baseline" && <Loader2 className="animate-spin" aria-hidden />}Write the new starting point now
        </Button>
      )}
      {!rep && <ErrorNote error={error} />}
      {!rep ? (
        <Card className="space-y-3 p-4 text-sm">
          <p>{kind === "year" ? "No year in review has been built for " : "No \"Since we started\" report has been built for "}<strong>{row.name}</strong> yet. {kind === "year" ? `Build a draft from the ${row.summaries} monthly summar${row.summaries === 1 ? "y" : "ies"} stored.` : "Build a draft to see the starting point beside today's numbers."}</p>
          <Button disabled={!!busy} onClick={() => void act("build", () => pageBuild(kind, row.client, preparedBy), "build the report")}>
            {busy === "build" && <Loader2 className="animate-spin" aria-hidden />}Build the draft
          </Button>
        </Card>
      ) : (
        <Section
          title={heading}
          description={
            <span className="flex flex-wrap items-center gap-2 text-xs">
              <Chip variant={STATUS[approved ? "approved" : "draft"].variant}>{STATUS[approved ? "approved" : "draft"].text}</Chip>
              {approved ? (
                <span className="inline-flex items-center gap-1">
                  <Lock className="h-3 w-3" aria-hidden /> approved {rep.approvedAt ? fmtDateTime(rep.approvedAt) : ""}, numbers {kind === "year" ? "through" : "as of"} {asOfText(kind, rep.asOf)}: it stays exactly as it was
                </span>
              ) : (
                <span>
                  built {fmtDateTime(rep.builtAt)}, numbers {kind === "year" ? "through" : "as of"} {asOfText(kind, rep.asOf)}
                  {rep.builds > 1 ? ` (${rep.builds} times)` : ""}
                </span>
              )}
            </span>
          }
          actions={
            <>
              <Button variant="outline" disabled={!!busy} onClick={() => void act("build", () => pageBuild(kind, row.client, preparedBy), "build the report")} title={approved ? "Starts a new draft with today's numbers. The approved report stays as it is." : "Read today's numbers again."}>
                {busy === "build" ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
                {approved ? "New draft with today's numbers" : "Rebuild draft"}
              </Button>
              <ReportViewButtons onDownload={() => printReport(frame.current, fileName)} onFull={() => setFull(true)} />
              {!approved && <ConfirmCost label="Approve" variant="outline" icon={<Check aria-hidden />} disabled={!!busy} busy={busy === "approve"} onConfirm={() => void act("approve", () => pageApprove(kind, row.client, rep.id), "approve the report")} />}
            </>
          }
        >
          {!approved && <p className="text-xs text-muted-foreground">Approving locks it for good: no rebuild, no edit. It gets a private link you can copy. RankLens never sends it to anyone: sending stays your action.</p>}
          <ErrorNote error={error} />
          {approved && (
            <PrivateLink
              link={link}
              busy={busy}
              onMake={() => void act("share-new", () => pageShare(kind, row.client, rep.id, "new"), "make the link")}
              onNew={() => void act("share-new", () => pageShare(kind, row.client, rep.id, "new"), "make a new link")}
              onOff={() => void act("share-off", () => pageShare(kind, row.client, rep.id, "revoke"), "turn the link off")}
            />
          )}
          {older.length > 0 && (
            <Card className="space-y-3 p-4">
              <div>
                <h3 className="text-sm font-semibold">Earlier reports with a private link</h3>
                <p className="text-xs text-muted-foreground">These older approved reports can still be opened by anyone with their link.</p>
              </div>
              <ul className="divide-y">
                {older.map((p) => (
                  <li key={p.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span>
                      Numbers {kind === "year" ? "through" : "as of"} {asOfText(kind, p.asOf)}, approved {p.approvedAt ? fmtDateTime(p.approvedAt) : ""}
                    </span>
                    <ConfirmCost label="Turn the link off" variant="destructive" size="sm" busy={busy === `share-off-${p.id}`} disabled={!!busy} onConfirm={() => void act(`share-off-${p.id}`, () => pageShare(kind, row.client, p.id, "revoke"), "turn the link off")} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <BrandDiffNote clientId={row.client} shown={(rep as { brand?: { kind: string; name: string } | null }).brand} />
          <ReportFrame ref={frame} title={`${row.name}: ${kind === "year" ? "year in review" : "since we started"}`} html={html} />
          <FullScreenReport open={full} onClose={() => setFull(false)} title={heading} html={html} fileName={fileName} />
        </Section>
      )}
    </>
  );
}
