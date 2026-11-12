// ---------------------------------------------------------------------------
// Monthly PR — a client's press release for the month, version by version, and
// every place it was published (lib/pr/).
//
// A release is a draft until it is approved; approval LOCKS its copy (the
// server refuses later edits), so a change is a new version with its own fact
// check and approval. The fact check is stored with the release. Placements
// show the 404 control test per host and the networks they group into, so the
// count that matters — independent sources — sits beside total placements.
// Placements added here are recorded unchecked: the browser can't fetch other
// sites, so Claude's add_syndication_urls does the checking.
// ---------------------------------------------------------------------------
import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, ExternalLink, Loader2, Lock, Newspaper, Plus } from "lucide-react";
import { db } from "@/lib/db";
import type { PrRelease } from "@/lib/placement/types";
import { addPlacements, approve, createRelease, markStatus, recordFactCheck, saveRelease } from "@/lib/pr/store";
import { currentRelease, isHttpUrl, isLocked, releasesOfMonth, reviewForApproval } from "@/lib/pr/release";
import { copyFromHtml, manualLinksOf, releaseHtml } from "@/lib/pr/richCopy";
import { aboutBlock, contactBlock } from "@/lib/html/blocks";
import { htmlToPlain } from "@/lib/html/extract";
import { RichEditorLazy, type EditorChange } from "@/components/editor/RichEditorLazy";
import { useEditorContext } from "@/components/editor/useEditorContext";
import { LinksInText, PicturesInText } from "@/components/editor/ReleaseExtras";
import { CopyChecksPanel, useComparisonCopy } from "@/components/editor/CopyChecksPanel";
import { ExportBar } from "@/components/editor/ExportBar";
import type { FileRef } from "@/lib/placement/types";
import { monthSyndicationReport, type RowView, type SyndicationRecord } from "@/lib/pr/syndicationRows";
import { isPreferredPrPublicationUrl } from "@/lib/pr/preferredOutlets";
import type { ControlVerdict } from "@/lib/pr/syndication";
import { horizonMonths, monthKey, monthLabel } from "@/lib/work/store";
import { safeHref } from "@/lib/safeHref";
import { useAppState } from "@/store/appState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { ClaudeBadge } from "@/components/Provenance";
import { ScrollView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { TrackingBanner } from "@/components/TrackingBanner";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";
import { Card } from "@/components/ui/card";
import { Chip, type ChipProps } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { SearchInput } from "@/components/ui/toolbar";
import { fmtDate, fmtDateTime } from "@/lib/ui/format";
import { COL_W, ICON, TABLE_MEDIA } from "@/lib/ui/sizes";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn, fmtInt } from "@/lib/utils";

type ChipVariant = NonNullable<ChipProps["variant"]>;

const STATUS_CHIP: Record<PrRelease["status"], { label: string; variant: ChipVariant }> = {
  draft: { label: "Draft", variant: "neutral" },
  approved: { label: "Approved", variant: "good" },
  sent: { label: "Sent", variant: "info" },
  published: { label: "Published", variant: "good" },
  superseded: { label: "Replaced", variant: "neutral" },
};

const STATE_LABEL: Record<string, { text: string; variant: ChipVariant }> = {
  live: { text: "Live", variant: "good" },
  "live-unverified": { text: "Can't verify host", variant: "warning" },
  "link-missing": { text: "Page up, no link", variant: "bad" },
  "suspect-soft-404": { text: "May be gone", variant: "warning" },
  "control-inconclusive": { text: "Control inconclusive", variant: "warning" },
  gone: { text: "Gone (404)", variant: "bad" },
  blocked: { text: "Blocked the check", variant: "warning" },
  unreachable: { text: "Unreachable", variant: "warning" },
  unchecked: { text: "Not checked", variant: "neutral" },
};

/** What the fake-page check found: it asks the site for a page that does not exist. */
const CONTROL_LABEL: Record<ControlVerdict, string> = {
  "honest-404": "Honest 404s",
  "soft-200": "Says yes to fake pages",
  "soft-redirect": "Redirects fake pages",
  blocked: "Refused the check",
  error: "Check was unclear",
  unreachable: "Unreachable",
};

const controlText = (c: ControlVerdict | null, status?: number | null) => status === 429 ? "Control rate limited; retry later" : (c ? CONTROL_LABEL[c] : "Not run");
const statusText = (r: RowView) => r.statusLabel;
const controlIsBad = (c: ControlVerdict | null) => c === "soft-200" || c === "soft-redirect";
const INDEXED_LABEL: Record<RowView["indexed"], string> = { indexed: "Indexed", "not-indexed": "Not indexed", unknown: "Not checked" };
const networkText = (r: RowView) => (r.networkSize > 1 ? `${fmtInt(r.networkSize)} in one network` : "Independent");
const linkText = (r: RowView) => (r.linkPresent ? `${r.rel ?? "link"}${r.anchor ? ` · “${r.anchor}”` : ""}` : "—");
const targetText = (r: RowView) => (r.target ? r.target.replace(/^https?:\/\//, "") : "—");

const linesToLinks = (s: string) =>
  s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [url, ...rest] = l.split("|");
      return { url: url.trim(), anchor: rest.join("|").trim() };
    });
const linksToLines = (links: PrRelease["links"]) => links.map((l) => `${l.url} | ${l.anchor}`).join("\n");
/** The dateline the way a wire release prints it: "DENVER, CO — November 2, 2026". */
const todayDateline = (city: string, region: string) => `${[city.toUpperCase(), region].filter(Boolean).join(", ")} — ${new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}`;
const errorText = (e: unknown) => String((e as { message?: unknown } | null)?.message ?? e);

export function PrReleases() {
  const { projectId } = useAppState();
  const [month, setMonth] = React.useState(monthKey(new Date()));
  const [pickedId, setPickedId] = React.useState<string | null>(null);

  const all = useLiveQuery<PrRelease[]>(() => (projectId ? db.prRelease.where("projectId").equals(projectId).toArray() : []), [projectId]);
  const syn = useLiveQuery<SyndicationRecord[]>(() => (projectId ? (db.syndication.where("projectId").equals(projectId).toArray() as Promise<SyndicationRecord[]>) : []), [projectId]);

  // Open on a month that has a release.
  const opened = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!all || !projectId || opened.current === projectId) return;
    opened.current = projectId;
    const months = [...new Set(all.map((r) => r.month))].sort();
    if (months.length && !months.includes(month)) setMonth(months[months.length - 1]);
  }, [all, projectId, month]);
  React.useEffect(() => setPickedId(null), [month, projectId]);

  const months = React.useMemo(() => [...new Set([...horizonMonths(3), ...(all ?? []).map((r) => r.month), month])].sort(), [all, month]);
  const versions = React.useMemo(() => (projectId ? releasesOfMonth(all ?? [], projectId, month) : []), [all, projectId, month]);
  const selected = versions.find((v) => v.id === pickedId) ?? currentRelease(versions);
  const report = React.useMemo(() => monthSyndicationReport(versions, (syn ?? []).filter(row => isPreferredPrPublicationUrl(row.url))), [versions, syn]);

  if (!projectId) {
    return (
      <ScrollView>
        <EmptyState icon={Newspaper} title="No project selected" description="Pick a client from the sidebar." />
      </ScrollView>
    );
  }

  return (
    <ScrollView>
      <PageHeader
        title="Monthly PR"
        subtitle="The month's press release, version by version, and where it was published."
        actions={
          <Select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </Select>
        }
      />

      <TrackingBanner projectId={projectId} what="A release can't be started or approved until then." />

      {!versions.length ? (
        <NewRelease projectId={projectId} month={month} onCreated={setPickedId} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            {/* The open version is local to the page (it resets with the month and the client), so these tabs do not use useScreenTab. */}
            <Tabs label="Versions" tabs={versions.map((v) => ({ id: v.id, label: `Version ${v.version}` }))} value={selected?.id ?? ""} onChange={setPickedId} />
            {versions[versions.length - 1].status !== "draft" && <NewVersionButton projectId={projectId} month={month} onCreated={setPickedId} />}
          </div>

          {selected && <ReleaseCard key={selected.id} release={selected} />}
          {selected && <Placements key={`p-${selected.id}`} release={selected} report={report} />}
        </>
      )}
    </ScrollView>
  );
}

function NewRelease({ projectId, month, onCreated }: { projectId: string; month: string; onCreated: (id: string) => void }) {
  const [headline, setHeadline] = React.useState("");
  const [change, setChange] = React.useState<EditorChange>({ html: "", files: [] });
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const { locked } = useTrackingLock(projectId);
  const ctx = useEditorContext(projectId);
  return (
    <Card className="space-y-3 p-4">
      <p className="text-sm text-muted-foreground">No release for {monthLabel(month)} yet. Write it here, or ask Claude to draft it.</p>
      <Field label="Headline">
        <Input value={headline} onChange={(e) => setHeadline(e.target.value)} />
      </Field>
      <Field label="Body" help="Links, pictures, the Google Business Profile map and the business details go in with the toolbar.">
        {ctx ? <RichEditorLazy html="" onChange={setChange} context={ctx} /> : <div className="h-64 animate-pulse rounded-md border bg-muted/40" />}
      </Field>
      {error && <Note tone="bad">{error}</Note>}
      <div>
        <Button
          disabled={busy || locked}
          title={locked ? "Tracking isn't ready for this client yet (see the note above)." : undefined}
          onClick={() => {
            setBusy(true);
            const copy = copyFromHtml(change.html, { files: change.files });
            createRelease(projectId, month, { headline, bodyHtml: copy.bodyHtml, body: copy.body, links: copy.links, images: copy.images })
              .then(onCreated)
              .catch((e) => setError(errorText(e)))
              .finally(() => setBusy(false));
          }}
        >
          {busy ? <Loader2 className="animate-spin" /> : <Plus />} Start the release
        </Button>
      </div>
    </Card>
  );
}

function NewVersionButton({ projectId, month, onCreated }: { projectId: string; month: string; onCreated: (id: string) => void }) {
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const { locked } = useTrackingLock(projectId);
  return (
    <>
      <Button
        variant="outline"
        disabled={busy || locked}
        title={locked ? "Tracking isn't ready for this client yet (see the note above)." : "The copy is locked, so a change is a new version: it starts as a draft with its own fact check and approval."}
        onClick={() => {
          setBusy(true);
          createRelease(projectId, month, {})
            .then(onCreated)
            .catch((e) => setError(errorText(e)))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? <Loader2 className="animate-spin" /> : <Plus />} New version
      </Button>
      {error && <Note tone="bad">{error}</Note>}
    </>
  );
}

function ReleaseCard({ release }: { release: PrRelease }) {
  const { registerNavGuard } = useAppState();
  const locked = isLocked(release.status);
  const ctx = useEditorContext(release.projectId);
  const [headline, setHeadline] = React.useState(release.headline);
  const [subheadline, setSubheadline] = React.useState(release.subheadline ?? "");
  const [dateline, setDateline] = React.useState(release.dateline ?? "");
  // The editor's HTML is what is on screen; `baseline` is the same HTML as the editor first wrote it (it may tidy what was stored), so an
  // untouched release is never "unsaved".
  const [html, setHtml] = React.useState<string | null>(null);
  const [baseline, setBaseline] = React.useState<string | null>(null);
  const [files, setFiles] = React.useState<FileRef[]>(() => release.images.map((i) => i.file));
  const [boilerplate, setBoilerplate] = React.useState(release.boilerplate ?? "");
  const [contact, setContact] = React.useState(release.contact ?? "");
  const [manual, setManual] = React.useState(linksToLines(manualLinksOf(release)));
  const [targetKeyword, setTargetKeyword] = React.useState(release.targetKeyword ?? "");
  const [focusService, setFocusService] = React.useState(release.focusService ?? "");
  const [focusCity, setFocusCity] = React.useState(release.focusCity ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [approver, setApprover] = React.useState("");
  const [factDirty, setFactDirty] = React.useState(false);
  const [distDirty, setDistDirty] = React.useState(false);
  const bodyDirty = html !== null && baseline !== null && html !== baseline;
  const manualDirty = manual !== linksToLines(manualLinksOf(release));
  const dirty =
    headline !== release.headline ||
    subheadline !== (release.subheadline ?? "") ||
    dateline !== (release.dateline ?? "") ||
    bodyDirty ||
    boilerplate !== (release.boilerplate ?? "") ||
    contact !== (release.contact ?? "") ||
    manualDirty ||
    targetKeyword !== (release.targetKeyword ?? "") ||
    focusService !== (release.focusService ?? "") ||
    focusCity !== (release.focusCity ?? "");
  const review = reviewForApproval(release);
  const run = (p: Promise<unknown>) => p.then(() => setError(null)).catch((e) => setError(errorText(e)));
  const status = STATUS_CHIP[release.status];
  const tracking = useTrackingLock(release.projectId);
  const shownHtml = html ?? releaseHtml(release);
  const others = useComparisonCopy(release.projectId, { kind: "release", id: release.id, month: release.month });
  // What the release's pictures would be if saved now (the checks read their size and alt text).
  const copy = React.useMemo(() => copyFromHtml(shownHtml, { manualLinks: linesToLinks(manual), storedImages: release.images, files, prevHtml: releaseHtml(release) }), [shownHtml, manual, release, files]);

  // Three parts of this card save on their own (the copy, the fact check, the distribution), so leaving with any of them unsaved asks first.
  const anyDirty = dirty || factDirty || distDirty;
  React.useEffect(() => {
    if (!anyDirty) return;
    return registerNavGuard(() => window.confirm("Unsaved changes. Leave without saving?"));
  }, [anyDirty, registerNavGuard]);

  const onEditor = (c: EditorChange) => {
    if (c.initial) setBaseline(c.html);
    setHtml(c.html);
    setFiles(c.files.length ? c.files : release.images.map((i) => i.file));
  };

  const save = () => {
    // Only what changed, so saving one field never counts as editing the rest (which would drop the fact check).
    const patch: Parameters<typeof saveRelease>[1] = {
      ...(headline !== release.headline ? { headline } : {}),
      ...(subheadline !== (release.subheadline ?? "") ? { subheadline } : {}), // "" clears it
      ...(dateline !== (release.dateline ?? "") ? { dateline } : {}),
      ...(boilerplate !== (release.boilerplate ?? "") ? { boilerplate } : {}),
      ...(contact !== (release.contact ?? "") ? { contact } : {}),
      ...(targetKeyword !== (release.targetKeyword ?? "") ? { targetKeyword } : {}),
      ...(focusService !== (release.focusService ?? "") ? { focusService } : {}),
      ...(focusCity !== (release.focusCity ?? "") ? { focusCity } : {}),
    };
    if (bodyDirty || manualDirty) {
      const copy = copyFromHtml(shownHtml, { manualLinks: linesToLinks(manual), storedImages: release.images, files, prevHtml: releaseHtml(release) });
      Object.assign(patch, { bodyHtml: copy.bodyHtml, body: copy.body, links: copy.links, images: copy.images });
    }
    return run(saveRelease(release.id, patch));
  };

  const person = ctx?.client;
  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Chip variant={status.variant}>{status.label}</Chip>
        {locked && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Lock className={ICON.chip} /> Copy locked{release.approvedBy ? ` · approved by ${release.approvedBy}` : ""}
            {release.approvedAt ? ` on ${fmtDateTime(release.approvedAt)}` : ""}
          </span>
        )}
        <ClaudeBadge row={release} />
      </div>

      <Field label="Headline">
        <Input value={headline} onChange={(e) => setHeadline(e.target.value)} disabled={locked} />
      </Field>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Subheadline" help="One line under the headline. Optional.">
          <Input value={subheadline} onChange={(e) => setSubheadline(e.target.value)} disabled={locked} />
        </Field>
        <Field label="Dateline" help="City, state and date: DENVER, CO — November 2, 2026.">
          <div className="flex gap-2">
            <Input value={dateline} onChange={(e) => setDateline(e.target.value)} disabled={locked} />
            {!locked && person?.business?.addressLocality && (
              <Button type="button" variant="outline" size="sm" className="shrink-0" title="Today's date and the business address's city and state" onClick={() => setDateline(todayDateline(person.business?.addressLocality ?? "", person.business?.addressRegion ?? ""))}>
                Fill
              </Button>
            )}
          </div>
        </Field>
      </div>
      <Field label="Body">
        {ctx ? <RichEditorLazy key={release.id} html={releaseHtml(release)} onChange={onEditor} editable={!locked} context={ctx} knownFiles={release.images.map((i) => i.file)} /> : <div className="h-64 animate-pulse rounded-md border bg-muted/40" />}
      </Field>

      <div className="grid gap-4 md:grid-cols-2">
        <LinksInText html={shownHtml} manual={linesToLinks(manual).filter((m) => m.url)} />
        <PicturesInText html={shownHtml} files={files} />
      </div>

      {ctx && (
        <div className="grid gap-4 border-t pt-3 md:grid-cols-2">
          <CopyChecksPanel projectId={release.projectId} ctx={ctx} input={{ kind: "release", html: shownHtml, images: copy.images, factCheck: release.factCheck, others }} />
          <ExportBar piece={{ title: headline, subheadline, dateline, bodyHtml: shownHtml, boilerplate, contact }} files={files} name={`${release.month}-${headline}`} />
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Boilerplate" htmlFor="pr-boilerplate">
          <Textarea id="pr-boilerplate" value={boilerplate} onChange={(e) => setBoilerplate(e.target.value)} rows={3} disabled={locked} />
          {!locked && person && (
            <Button type="button" variant="ghost" size="xs" className="mt-1" onClick={() => { const about = aboutBlock(person); if (about) setBoilerplate(htmlToPlain(about).replace(/^About [^\n]*\n\n/, "")); }} disabled={!aboutBlock(person)} title={aboutBlock(person) ? "The business description from Client → Business" : "Add the business description in Client → Business first"}>
              Fill from the client record
            </Button>
          )}
        </Field>
        <Field label="Media contact" htmlFor="pr-contact">
          <Textarea id="pr-contact" value={contact} onChange={(e) => setContact(e.target.value)} rows={3} disabled={locked} />
          {!locked && person && (
            <Button type="button" variant="ghost" size="xs" className="mt-1" onClick={() => { const c = contactBlock(person); if (c) setContact(htmlToPlain(c).replace(/^Media contact\n\n/, "")); }} disabled={!contactBlock(person)} title={contactBlock(person) ? "The owner, phone and email from the client record" : "The client record has no owner, phone or email yet"}>
              Fill from the client record
            </Button>
          )}
        </Field>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Target keyword" help="What the release is aimed at.">
          <Input value={targetKeyword} onChange={(e) => setTargetKeyword(e.target.value)} disabled={locked} />
        </Field>
        <Field label="Service focus">
          <Input value={focusService} onChange={(e) => setFocusService(e.target.value)} disabled={locked} />
        </Field>
        <Field label="City focus">
          <Input value={focusCity} onChange={(e) => setFocusCity(e.target.value)} disabled={locked} />
        </Field>
      </div>
      <Field label="Other links" help="Links that belong with the release but are not in the text. One per line: url | anchor">
        <Textarea value={manual} onChange={(e) => setManual(e.target.value)} rows={2} disabled={locked} />
      </Field>

      {!locked && dirty && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <div className="min-w-0 text-xs">
            <span className="text-muted-foreground">Unsaved changes</span>
            {release.factCheck && (bodyDirty || manualDirty || headline !== release.headline || subheadline !== (release.subheadline ?? "") || dateline !== (release.dateline ?? "") || boilerplate !== (release.boilerplate ?? "") || contact !== (release.contact ?? "")) && <span className="text-warning"> · Saving changes the copy: its fact check is dropped.</span>}
          </div>
          <Button onClick={() => void save()}>Save draft</Button>
        </div>
      )}

      <FactCheck release={release} onError={setError} onDirty={setFactDirty} />

      <Distribution release={release} onError={setError} onDirty={setDistDirty} />

      {release.status === "draft" && !review.ok && <Note tone="bad">{review.blockers.join(" ")}</Note>}
      {release.status === "draft" && review.ok && review.warnings.length > 0 && <Note tone="warning">{review.warnings.join(" ")}</Note>}

      {(release.status === "draft" || release.status === "approved" || release.status === "sent") && (
        <div className="flex flex-wrap items-end gap-3 border-t pt-3">
          {release.status === "draft" && (
            <>
              <Field label="Approved by" className="w-full sm:w-48">
                <Input value={approver} onChange={(e) => setApprover(e.target.value)} placeholder="Your name" />
              </Field>
              <ConfirmCost
                label="Approve"
                icon={<Check />}
                disabled={!review.ok || dirty || !approver.trim() || tracking.locked}
                title={tracking.locked ? "Tracking isn't ready for this client yet (see the note above)." : review.ok ? "Locks the copy: a change after this is a new version." : review.blockers.join(" ")}
                onConfirm={() => run(approve(release.id, approver))}
              />
              <p className="basis-full text-xs text-muted-foreground">Approving locks the copy: a change after that is a new version.</p>
            </>
          )}
          {release.status === "approved" && <ConfirmCost label="Mark sent" variant="outline" onConfirm={() => run(markStatus(release.id, "sent"))} />}
          {(release.status === "approved" || release.status === "sent") && (
            <Button variant="outline" onClick={() => void run(markStatus(release.id, "published"))}>
              Mark published
            </Button>
          )}
        </div>
      )}
      {error && <Note tone="bad">{error}</Note>}
    </Card>
  );
}

function FactCheck({ release, onError, onDirty }: { release: PrRelease; onError: (m: string | null) => void; onDirty: (d: boolean) => void }) {
  const [rows, setRows] = React.useState(release.factCheck?.facts ?? []);
  const [draft, setDraft] = React.useState("");
  const [evidence, setEvidence] = React.useState("");
  const [pass, setPass] = React.useState(true);
  React.useEffect(() => setRows(release.factCheck?.facts ?? []), [release.factCheck]);
  const locked = isLocked(release.status);
  const fc = release.factCheck;
  const evidenceOk = !pass || isHttpUrl(evidence.trim());
  const dirty = JSON.stringify(rows) !== JSON.stringify(fc?.facts ?? []);
  React.useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  return (
    <div className="space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Fact check</h3>
        {fc ? (
          <>
            <Chip variant={fc.result === "pass" ? "good" : "bad"}>{fc.result === "pass" ? "Passed" : "Failed"}</Chip>
            <span className="text-xs text-muted-foreground">{fmtDateTime(fc.checkedAt)}</span>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">Not recorded</span>
        )}
      </div>
      {rows.map((f, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
          <input type="checkbox" checked={f.pass} disabled={locked} onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, pass: e.target.checked } : r)))} className="h-4 w-4" aria-label={`${f.fact}: passes`} />
          <span className={cn("min-w-0 [overflow-wrap:anywhere]", !f.pass && "text-bad")}>{f.fact}</span>
          {f.evidenceUrl && safeHref(f.evidenceUrl) ? (
            <a href={safeHref(f.evidenceUrl)!} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
              Evidence <ExternalLink className={ICON.inline} />
            </a>
          ) : (
            f.pass && <span className="text-xs text-bad">No evidence URL</span>
          )}
          {f.note && <span className="text-xs text-muted-foreground">{f.note}</span>}
          {!locked && (
            <Button type="button" variant="ghost" size="xs" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              Remove
            </Button>
          )}
        </div>
      ))}
      {!locked && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="A fact in the release" help="A name, address, year or claim" className="w-full sm:w-64">
              <Input value={draft} onChange={(e) => setDraft(e.target.value)} />
            </Field>
            <Field label="Evidence URL" help="Where you checked it" className="w-full sm:w-64">
              <Input value={evidence} onChange={(e) => setEvidence(e.target.value)} />
            </Field>
            <CheckRow checked={pass} onChange={setPass} label="Passes" className="h-9 items-center" />
            <Button
              variant="outline"
              disabled={!draft.trim() || !evidenceOk}
              title={evidenceOk ? undefined : "A passing fact needs an http(s) evidence URL."}
              onClick={() => {
                setRows([...rows, { fact: draft.trim(), pass, ...(evidence.trim() ? { evidenceUrl: evidence.trim() } : {}) }]);
                setDraft("");
                setEvidence("");
              }}
            >
              Add fact
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <span className="text-xs text-muted-foreground">{dirty ? "Unsaved changes" : ""}</span>
            <Button disabled={!rows.length} onClick={() => recordFactCheck(release.id, rows).then(() => onError(null)).catch((e) => onError(errorText(e)))}>
              Save fact check
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function Distribution({ release, onError, onDirty }: { release: PrRelease; onError: (m: string | null) => void; onDirty: (d: boolean) => void }) {
  const d = release.distribution;
  const [service, setService] = React.useState(d?.service ?? "");
  const [cost, setCost] = React.useState(d?.cost == null ? "" : String(d.cost));
  const [sentAt, setSentAt] = React.useState(d?.sentAt ?? "");
  const dirty = service !== (d?.service ?? "") || cost !== (d?.cost == null ? "" : String(d.cost)) || sentAt !== (d?.sentAt ?? "");
  React.useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  return (
    <div className="space-y-3 border-t pt-3">
      <h3 className="text-sm font-semibold">Distribution</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Distribution service">
          <Input value={service} onChange={(e) => setService(e.target.value)} placeholder="EIN Presswire" />
        </Field>
        <Field label="Cost">
          <Input value={cost} onChange={(e) => setCost(e.target.value)} inputMode="decimal" />
        </Field>
        <Field label="Sent">
          <Input type="date" value={sentAt} onChange={(e) => setSentAt(e.target.value)} />
        </Field>
      </div>
      {dirty && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <span className="text-xs text-muted-foreground">Unsaved changes</span>
          <Button
            variant="outline"
            onClick={() =>
              saveRelease(release.id, { distribution: { ...(service.trim() ? { service: service.trim() } : {}), ...(cost.trim() && Number.isFinite(Number(cost)) ? { cost: Number(cost), currency: d?.currency ?? "USD" } : {}), ...(sentAt ? { sentAt } : {}) } as NonNullable<PrRelease["distribution"]> })
                .then(() => onError(null))
                .catch((e) => onError(errorText(e)))
            }
          >
            Save
          </Button>
        </div>
      )}
    </div>
  );
}

/** The value a column has on every row, or null when the rows differ (or there is only one): said once above the table, not on every row. */
function sameOnEvery(rows: readonly RowView[], pick: (r: RowView) => string): string | null {
  if (rows.length < 2) return null;
  const first = pick(rows[0]);
  return rows.every((r) => pick(r) === first) ? first : null;
}

function PageLink({ r }: { r: RowView }) {
  const href = safeHref(r.url);
  const shown = r.url.replace(/^https?:\/\//, "");
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-primary hover:underline" title={r.url}>
      <span className="truncate">{shown}</span>
      <ExternalLink className={cn(ICON.inline, "shrink-0")} />
    </a>
  ) : (
    <span className="block truncate" title={r.url}>
      {r.url}
    </span>
  );
}

function StatusCell({ r }: { r: RowView }) {
  const st = STATE_LABEL[r.state] ?? STATE_LABEL.unchecked;
  return (
    <div className="min-w-0">
      <Chip variant={st.variant}>{statusText(r)}</Chip>
      {r.lostAt ? <div className="text-xs text-muted-foreground">Link lost {fmtDateTime(r.lostAt)}</div> : null}
    </div>
  );
}

function ControlCell({ control, status }: { control: ControlVerdict | null; status?: number | null }) {
  return controlIsBad(control) ? (
    <Chip variant="warning">{controlText(control,status)}</Chip>
  ) : (
    <span className="block truncate text-muted-foreground" title={controlText(control,status)}>
      {controlText(control,status)}
    </span>
  );
}

const textCol = (id: string, header: string, size: number, accessorFn: (r: RowView) => string, hidden = false): ColumnDef<RowView, unknown> => ({
  id,
  header,
  size,
  accessorFn,
  cell: ({ row }) => (
    <span className="block truncate" title={accessorFn(row.original)}>
      {accessorFn(row.original)}
    </span>
  ),
  meta: { label: header, ...(hidden ? { defaultHidden: true } : {}) } satisfies ColumnMetaRL,
});

const day = (id: string, header: string, pick: (r: RowView) => number | null, hidden = false): ColumnDef<RowView, unknown> => ({
  id,
  header,
  size: COL_W.number,
  accessorFn: (r) => pick(r) ?? 0,
  cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{fmtDate(pick(row.original))}</span>,
  meta: { label: header, align: "right", ...(hidden ? { defaultHidden: true } : {}) } satisfies ColumnMetaRL,
});

/** A column that says the same on every row is hidden at first and said once above the table; the Columns menu brings it back. */
function placementColumns(hideControl: boolean, hideNetwork: boolean): ColumnDef<RowView, unknown>[] {
  return [
    {
      id: "page",
      header: "Page",
      size: COL_W.primary,
      accessorFn: (r) => r.url,
      cell: ({ row }) => <PageLink r={row.original} />,
      meta: { label: "Page", filterType: "text" } satisfies ColumnMetaRL,
    },
    {
      id: "status",
      header: "Status",
      size: COL_W.status,
      accessorFn: (r) => statusText(r),
      cell: ({ row }) => <StatusCell r={row.original} />,
      meta: { label: "Status" } satisfies ColumnMetaRL,
    },
    {
      id: "reply",
      header: "Reply code",
      size: COL_W.narrow,
      accessorFn: (r) => r.statusCode ?? 0,
      cell: ({ row }) => <span className="tabular-nums">{row.original.statusCode ?? "—"}</span>,
      meta: { label: "Reply code", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
    },
    textCol("link", "Link", COL_W.text, linkText),
    textCol("target", "Points to", COL_W.text, targetText, true),
    {
      id: "control",
      header: "Fake-page check",
      size: COL_W.text,
      accessorFn: (r) => controlText(r.control,r.controlStatusCode),
      cell: ({ row }) => <ControlCell control={row.original.control} status={row.original.controlStatusCode} />,
      meta: { label: "Fake-page check", ...(hideControl ? { defaultHidden: true } : {}) } satisfies ColumnMetaRL,
    },
    textCol("indexed", "Indexed", COL_W.status, (r) => INDEXED_LABEL[r.indexed], true),
    day("first", "First seen", (r) => r.firstSeenAt, true),
    day("last", "Last checked", (r) => r.lastCheckedAt),
    textCol("network", "Network", COL_W.status, networkText, hideNetwork),
  ];
}

function Placements({ release, report }: { release: PrRelease; report: ReturnType<typeof monthSyndicationReport> }) {
  const s = report.summary;
  const wide = useMediaQuery(TABLE_MEDIA);
  const [cardSearch, setCardSearch] = React.useState("");
  const [text, setText] = React.useState("");
  const [organic, setOrganic] = React.useState(false);
  const [publishedAt, setPublishedAt] = React.useState("");
  const [note, setNote] = React.useState<{ tone: "good" | "bad"; text: string; warn?: string } | null>(null);
  const canAdd = release.status !== "draft" && release.status !== "superseded";
  const rows = report.rows;

  const controlAll = sameOnEvery(rows, (r) => controlText(r.control,r.controlStatusCode));
  const networkAll = sameOnEvery(rows, networkText);
  const indexedAll = sameOnEvery(rows, (r) => INDEXED_LABEL[r.indexed]);
  const columns = React.useMemo(() => placementColumns(controlAll != null, networkAll != null), [controlAll, networkAll]);
  const sameLine = [controlAll && `Fake-page check: ${controlAll.toLowerCase()}`, networkAll && networkAll.toLowerCase(), indexedAll && `indexed: ${indexedAll.toLowerCase()}`].filter(Boolean).join(" · ");
  const cardRows = React.useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    return q ? rows.filter((r) => r.url.toLowerCase().includes(q)) : rows;
  }, [rows, cardSearch]);

  const empty = {
    icon: Newspaper,
    title: "No placements yet",
    description: canAdd ? "Add the pages where it was published, below." : "Placements attach to an approved, sent or published version.",
  };

  return (
    <Section title="Where it was published">
      <p className="text-sm text-muted-foreground">Selected publication outlets for your reports. The full distribution list is in Backlinks.</p>
      <StatGrid cols={3}>
        <StatCard label="Placements" value={fmtInt(s.totalPlacements)} />
        <StatCard label="Live" value={fmtInt(s.live)} meta={s.liveUnverified ? `${fmtInt(s.liveUnverified)} can't be verified` : undefined} />
        <StatCard
          label={s.independentSources === 1 ? "Independent source" : "Independent sources"}
          value={fmtInt(s.independentSources)}
          meta={s.independentLive !== s.independentSources ? `${fmtInt(s.independentLive)} with a live publication` : undefined}
        />
      </StatGrid>
      {s.warnings.map((w) => (
        <Note key={w} tone="warning">
          {w}
        </Note>
      ))}
      {s.unreliableHosts.length > 0 && <Note tone="warning">These hosts answer yes to pages that don't exist, so nothing on them counts as live: {s.unreliableHosts.join(", ")}.</Note>}

      {rows.length === 0 ? (
        <TableFrame rows={0} empty={empty}>
          {null}
        </TableFrame>
      ) : (
        <>
          {sameLine && <p className="text-xs text-muted-foreground">Same on every page: {sameLine}.</p>}
          {wide ? (
            <TableFrame rows={rows.length} density="standard">
              <DataTable<RowView>
                data={rows}
                columns={columns}
                getRowId={(r) => r.id}
                searchText={(r) => r.url}
                density="standard"
                searchPlaceholder="Search pages…"
                exportName={`ranklens-pr-placements-v${release.version}`}
              />
            </TableFrame>
          ) : (
            <div className="space-y-3">
              <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Search pages…" className="sm:max-w-none" />
              <PhoneCards
                rows={cardRows}
                getId={(r) => r.id}
                title={(r) => <PageLink r={r} />}
                stats={(r) => [
                  { label: "Status", value: <StatusCell r={r} /> },
                  { label: "Reply code", value: r.statusCode ?? "—" },
                  { label: "Link", value: <span className="[overflow-wrap:anywhere]">{linkText(r)}</span> },
                  { label: "Points to", value: <span className="[overflow-wrap:anywhere]">{targetText(r)}</span> },
                  { label: "Fake-page check", value: <ControlCell control={r.control} status={r.controlStatusCode} /> },
                  { label: "Indexed", value: INDEXED_LABEL[r.indexed] },
                  { label: "First seen", value: fmtDateTime(r.firstSeenAt) },
                  { label: "Last checked", value: fmtDateTime(r.lastCheckedAt) },
                  { label: "Network", value: networkText(r) },
                ]}
                empty={`No page matches “${cardSearch}”.`}
              />
            </div>
          )}
          {!canAdd && <p className="text-xs text-muted-foreground">Placements attach to an approved, sent or published version.</p>}
        </>
      )}

      {canAdd && (
        <Card className="space-y-3 p-4">
          <Field label="Add URLs" help="One per line">
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="https://news-site.example/story" />
          </Field>
          <div className="flex flex-wrap items-end gap-3">
            <CheckRow
              checked={organic}
              onChange={setOrganic}
              label={`Organic pickup (not through ${release.distribution?.service || "the distribution service"})`}
              help="Picked up on its own, not distributed by the release's service"
              className="sm:max-w-sm"
            />
            <Field label="Published" className="w-full sm:w-44">
              <Input type="date" value={publishedAt} onChange={(e) => setPublishedAt(e.target.value)} />
            </Field>
            <Button
              disabled={!text.trim()}
              onClick={() =>
                addPlacements(release, text, { organic, publishedAt: publishedAt || undefined })
                  .then((r) => {
                    setNote({
                      tone: "good",
                      text: `Recorded ${fmtInt(r.added)} URL${r.added === 1 ? "" : "s"}${r.existing ? `, ${fmtInt(r.existing)} already there` : ""}${r.rejected.length ? `, ${fmtInt(r.rejected.length)} not web addresses` : ""}. Not checked yet: ask Claude to run add_syndication_urls for the link check.`,
                      warn: r.noPartner ? "No distribution partner is recorded and these aren't marked organic, so they count as one source until you say where they came from." : undefined,
                    });
                    setText("");
                  })
                  .catch((e) => setNote({ tone: "bad", text: errorText(e) }))
              }
            >
              Record
            </Button>
          </div>
          {note && <Note tone={note.tone}>{note.text}</Note>}
          {note?.warn && <Note tone="warning">{note.warn}</Note>}
        </Card>
      )}
    </Section>
  );
}
