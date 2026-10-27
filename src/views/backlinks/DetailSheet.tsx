// ---------------------------------------------------------------------------
// Backlink module — detail drawer for a link OR a referring domain.
//
// It shows the evidence trail (per-tool presence, classification reasons, rel, metrics, dates) and carries the actions for what
// it shows: queue for indexing, verify, your verdict, spam / not spam, add to Sources or the work plan, pin a link for its
// domain, and the paid live checks (each asks its price first).
// Every user-facing string comes from "@/lib/backlinks/copy" via the badge
// components — never hardcode backlink copy here.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ExternalLink, Star, ShieldCheck, Loader2, Pin, Plus } from "lucide-react";
import type { BacklinkRow, DomainEntity, LinkEntity } from "@/lib/backlinks/types";
import { db } from "@/lib/db";
import { rowsBySourceUrlKey } from "@/lib/backlinks/rowStore";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { Progress } from "@/components/ui/progress";
import { Section } from "@/components/ui/section";
import { Textarea } from "@/components/ui/textarea";
import { ClassificationBadge, RelBadge, ToolChips, VerificationBadge } from "./badges";
import { BUCKET_LABEL } from "@/lib/backlinks/copy";
import { useLinkActions } from "@/lib/useBacklinks";
import { actionKeySet, queueLink } from "@/lib/backlinks/actions";
import { UNQUEUE_WARNING, unqueueLink } from "@/views/backlinks/QueueButton";
import { checkCompanion, estimateVerify, verifyLinks } from "@/lib/backlinks/verify";
import type { VerifyEstimate } from "@/lib/backlinks/verify";
import {
  checkDomainRatingFree,
  runDomainTraffic,
  latestDomainMetrics,
  UNITS_PER_TRAFFIC_CALL,
} from "@/lib/backlinks/domainMetrics";
import { clearPrimaryLink, primaryLinkId, setPrimaryLink } from "@/lib/backlinks/primaryLink";
import { addManualLinks } from "@/lib/backlinks/manualLinks";
import { useAppState } from "@/store/appState";
import { safeHref } from "@/lib/safeHref";
import { AddDomainWorkButton } from "@/components/AddDomainWorkButton";
import { AddToSourcesButton } from "@/components/AddToSourcesButton";
import { VerdictButton } from "@/components/VerdictButton";
import { verdictId, type VerdictValue } from "@/lib/backlinks/verdict";
import { cn, fmtInt } from "@/lib/utils";
import { fmtAgo, fmtDate, fmtDateTime, fmtMoney } from "@/lib/ui/format";

/** A read-only fact: the label on the left, the value on the right (a list of facts may; a form puts the label above). */
function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="shrink-0 text-xs font-medium text-muted-foreground">{label}</span>
      <div className="min-w-0 text-right text-sm">{children}</div>
    </div>
  );
}

/** A titled part of the sheet: the shared section title, with a divider between parts. */
function DetailSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t px-4 py-4 first:border-t-0">
      <Section title={title}>{children}</Section>
    </div>
  );
}

function num(v: number | undefined): React.ReactNode {
  return v == null || Number.isNaN(v) ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{v}</span>;
}

/** Like num(), but formats with thousands separators (traffic values). */
function intVal(v: number | undefined): React.ReactNode {
  return v == null || Number.isNaN(v) ? (
    <span className="text-muted-foreground">—</span>
  ) : (
    <span className="tabular-nums">{fmtInt(v)}</span>
  );
}

function text(v: string | undefined): React.ReactNode {
  return v ? <span className="break-words">{v}</span> : <span className="text-muted-foreground">—</span>;
}

/** A date as the exporting tool wrote it, in the app's way; kept as it was if it cannot be read. */
function dateText(v: string | undefined): React.ReactNode {
  if (!v) return <span className="text-muted-foreground">—</span>;
  const d = fmtDate(v);
  return <span className="tabular-nums">{d === "—" ? v : d}</span>;
}

/**
 * Raw exported rows behind a link entity (same projectId + sourceUrlKey). Lets
 * the drawer surface every column the tools provided — including ones the
 * reconciled LinkEntity doesn't carry (e.g. link type) and unmapped `extra`.
 */
function useRawRowsForLink(projectId: string | null, sourceUrlKey: string): BacklinkRow[] {
  return (
    useLiveQuery(
      () =>
        // A keyed read (the server's backlink store, or the [projectId+sourceUrlKey]
        // index (db v23) without one), not a scan of every raw row the project has.
        projectId && sourceUrlKey ? rowsBySourceUrlKey(projectId, sourceUrlKey) : [],
      [projectId, sourceUrlKey],
    ) ?? []
  );
}

/** Full-width toggle to queue/unqueue this link for indexing follow-up. Taking it out asks first: it deletes the queue item and its notes. */
function LinkQueueControl({ link }: { link: LinkEntity }) {
  const { projectId } = useAppState();
  const actions = useLinkActions(projectId);
  const queued = actionKeySet(actions).has(`link:${link.sourceUrlKey}`);

  if (queued) {
    return (
      <ConfirmCost
        label="Remove from queue"
        variant="secondary"
        icon={<Star className="fill-current" aria-hidden />}
        className="w-full"
        title={UNQUEUE_WARNING}
        disabled={!projectId}
        onConfirm={() => unqueueLink(projectId ?? "", link.sourceUrlKey)}
      />
    );
  }
  return (
    <Button
      className="w-full"
      disabled={!projectId}
      onClick={() => {
        if (!projectId) return;
        void queueLink(projectId, link);
      }}
    >
      <Star aria-hidden />
      Queue for indexing
    </Button>
  );
}

/**
 * "Verify this link" control: runs an index check + live check for this single
 * link via the companion, then recomputes buckets. Companion availability is
 * probed on mount; the button is disabled (with a hint) when it is offline.
 * The index check is the paid DataForSEO step, so its price is looked up when the control appears and sits on the button.
 */
function LinkVerifyControl({ link }: { link: LinkEntity }) {
  const { projectId } = useAppState();
  const [available, setAvailable] = React.useState<boolean | null>(null);
  // undefined = still working it out; null = it could not be worked out.
  const [estimate, setEstimate] = React.useState<VerifyEstimate | null | undefined>(undefined);
  const [running, setRunning] = React.useState(false);
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [result, setResult] = React.useState<{ checked: number; errors: number; firstError?: string } | null>(null);
  const [error, setError] = React.useState("");
  const [errorRaw, setErrorRaw] = React.useState("");

  React.useEffect(() => {
    let alive = true;
    void checkCompanion().then((s) => {
      if (alive) setAvailable(s.available);
    });
    return () => {
      alive = false;
    };
  }, []);

  // The price, from the free preview: re-read when the link changes and after a run (a checked page is then kept for 30 days).
  const verifiedAt = link.verifiedAt;
  React.useEffect(() => {
    if (!projectId) return;
    let alive = true;
    setEstimate(undefined);
    estimateVerify(projectId, [link], "index")
      .then((e) => alive && setEstimate(e))
      .catch(() => alive && setEstimate(null));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, link.sourceUrlKey, verifiedAt]);

  async function onVerify() {
    if (!projectId) return;
    setRunning(true);
    setError("");
    setErrorRaw("");
    setResult(null);
    setPct(0);
    setMsg("");
    try {
      const res = await verifyLinks(projectId, [link], "both", (p, m) => {
        setPct(p);
        setMsg(m);
      });
      setResult(res);
    } catch (e) {
      setError("The check didn't finish. Try again.");
      setErrorRaw(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  const blocked = running || available === false || !projectId;
  // Nothing to pay for when the page was checked lately (the free "is the link live" check still runs).
  const paid = estimate != null && estimate.estUsd > 0;

  return (
    <div className="space-y-2">
      {(estimate === undefined && projectId) || estimate === null ? (
        <Button variant="outline" className="w-full" disabled>
          <ShieldCheck aria-hidden /> Verify this link · {estimate === null ? "cost unknown" : "working out the cost…"}
        </Button>
      ) : paid && estimate ? (
        <ConfirmCost
          label="Verify this link"
          cost={`about ${fmtMoney(estimate.estUsd)}`}
          variant="outline"
          className="w-full"
          icon={running ? <Loader2 className="animate-spin" aria-hidden /> : <ShieldCheck aria-hidden />}
          disabled={blocked}
          busy={running}
          onConfirm={onVerify}
        />
      ) : (
        <Button variant="outline" className="w-full" disabled={blocked} onClick={() => void onVerify()}>
          {running ? <Loader2 className="animate-spin" aria-hidden /> : <ShieldCheck aria-hidden />}
          {running ? "Verifying…" : "Verify this link · free"}
        </Button>
      )}

      {estimate === null && (
        <p className="text-xs text-muted-foreground">Couldn't work out the cost, so checking is off for now. Reopen this link to try again.</p>
      )}

      {available === false && <p className="text-xs text-muted-foreground">The checker isn't running. Start it (Verify settings has the steps), then try again.</p>}

      {running && (
        <div className="space-y-1">
          <Progress value={pct} />
          {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
        </div>
      )}

      {result && !running && !error && (
        <Note tone={result.errors > 0 && result.errors >= result.checked ? "warning" : "good"}>
          <span title={result.firstError}>
            Checked {result.checked} page{result.checked === 1 ? "" : "s"}
            {result.errors > 0 ? ` · ${result.errors} didn't finish` : ""}.
          </span>
        </Note>
      )}

      {error && (
        <Note tone="bad">
          <span title={errorRaw || undefined}>{error}</span>
        </Note>
      )}
    </div>
  );
}

/**
 * A clickable full URL row with an external-link icon — or plain text when the
 * value is not an http(s) URL (safeHref adds https:// to a scheme-less key and
 * refuses javascript: and the like, which an export can carry).
 */
function UrlLink({ url }: { url: string }) {
  const href = safeHref(url);
  if (!href) return <span className="break-all text-sm">{url}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-start gap-1 break-all text-sm text-primary hover:underline"
    >
      <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      {url}
    </a>
  );
}

/** Other links FROM the same referring page, to a different target. Collapsed
 *  grouping shows only one representative row per page — this is where the
 *  rest live, so nothing is ever hidden, just moved out of the main table. */
function AlsoLinksTo({ siblings }: { siblings: LinkEntity[] }) {
  if (siblings.length === 0) return null;
  return (
    <DetailSection title={`Also links to (${siblings.length})`}>
      <ul className="space-y-2">
        {siblings.map((l) => (
          <li key={l.id} className="flex min-w-0 flex-col gap-1 rounded-lg border p-2">
            <span className="truncate font-mono text-xs" title={l.targetUrlKey}>
              {l.targetUrlKey ? l.targetUrlKey.slice(l.targetUrlKey.indexOf("/")) || "/" : "—"}
            </span>
            <div className="flex items-center justify-between">
              <ToolChips gsc={l.gsc} inAhrefs={l.inAhrefs} inSemrush={l.inSemrush} inMangools={l.inMangools} inDataforseo={l.inDataforseo} />
              <span className="text-xs text-muted-foreground">{BUCKET_LABEL[l.bucket]}</span>
            </div>
          </li>
        ))}
      </ul>
    </DetailSection>
  );
}

/** Body for a single link entity. */
function LinkDetail({ link, siblings }: { link: LinkEntity; siblings: LinkEntity[] }) {
  const { projectId } = useAppState();
  const rawRows = useRawRowsForLink(projectId, link.sourceUrlKey);

  // Fields that live on the raw rows but not on the reconciled LinkEntity.
  const linkType = rawRows.find((r) => r.linkType)?.linkType;

  // Merge every unmapped `extra` column across the contributing rows, so nothing
  // a tool exported is hidden. Later rows win on key collisions.
  const extra: Record<string, string | number> = {};
  for (const r of rawRows) if (r.extra) Object.assign(extra, r.extra);
  const extraEntries = Object.entries(extra);

  return (
    <>
      <DetailSection title="Action">
        <div className="space-y-3">
          <LinkQueueControl link={link} />
          <LinkVerifyControl link={link} />
        </div>
      </DetailSection>

      <DetailSection title="Source">
        <UrlLink url={link.displayUrl} />
      </DetailSection>

      {link.targetUrlKey && (
        <DetailSection title="Target">
          <UrlLink url={link.targetUrlKey} />
        </DetailSection>
      )}

      <AlsoLinksTo siblings={siblings} />

      <DetailSection title="Presence">
        <div className="flex items-center justify-between">
          <ToolChips gsc={link.gsc} inAhrefs={link.inAhrefs} inSemrush={link.inSemrush} inMangools={link.inMangools} inDataforseo={link.inDataforseo} />
          <ClassificationBadge bucket={link.bucket} gsc={link.gsc} />
        </div>
      </DetailSection>

      <DetailSection title="Verification">
        <VerificationBadge
          pageIndexed={link.pageIndexed}
          pageNoindex={link.pageNoindex}
          linkLive={link.linkLive}
          verifiedAt={link.verifiedAt}
        />
      </DetailSection>

      {link.reasons.length > 0 && (
        <DetailSection title="Why this classification">
          <ul className="list-disc space-y-1 pl-4 text-sm text-muted-foreground">
            {link.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </DetailSection>
      )}

      <DetailSection title="Attributes">
        <DetailRow label="Rel">
          <RelBadge nofollow={link.nofollow} ugc={link.ugc} sponsored={link.sponsored} mixed={link.relDisagreement} />
        </DetailRow>
        <DetailRow label="Anchor">{text(link.anchor)}</DetailRow>
        <DetailRow label="Link type">{text(linkType)}</DetailRow>
        <DetailRow label="Spam">
          {link.isSpam ? <Chip variant="bad">Spam</Chip> : <span className="text-muted-foreground">—</span>}
        </DetailRow>
        <DetailRow label="Referring title">{text(link.referringTitle)}</DetailRow>
        <DetailRow label="Platform">{text(link.platform)}</DetailRow>
      </DetailSection>

      <DetailSection title="Metrics">
        <DetailRow label="Domain Rating (DR)">{num(link.domainRating)}</DetailRow>
        <DetailRow label="URL Rating (UR)">{num(link.urlRating)}</DetailRow>
        <DetailRow label="Page Authority Score (AS)">{num(link.pageAscore)}</DetailRow>
        <DetailRow label="Domain traffic">{intVal(link.domainTraffic)}</DetailRow>
        <DetailRow label="Page traffic">{intVal(link.pageTraffic)}</DetailRow>
      </DetailSection>

      <DetailSection title="Timeline">
        <DetailRow label="First seen">{dateText(link.firstSeen)}</DetailRow>
        <DetailRow label="Last seen">{dateText(link.lastSeen)}</DetailRow>
      </DetailSection>

      {extraEntries.length > 0 && (
        <DetailSection title="All exported columns">
          <details className="text-sm">
            <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
              {extraEntries.length} more column{extraEntries.length === 1 ? "" : "s"} from the export
            </summary>
            <dl className="mt-2 space-y-1">
              {extraEntries.map(([k, v]) => (
                <div key={k} className="flex items-start justify-between gap-4 py-1">
                  <dt className="shrink-0 text-xs font-medium text-muted-foreground">{k}</dt>
                  <dd className="min-w-0 break-words text-right text-sm">{String(v)}</dd>
                </div>
              ))}
            </dl>
          </details>
        </DetailSection>
      )}
    </>
  );
}

/**
 * One metric row: the value on file, why the button is about to be cheap, and
 * the two things a click can mean. Same shape and same wording as the
 * Marketplace's vendor sheet, deliberately — it is the same decision about the
 * same number, and the two sidebars offering different deals for it was the
 * bug this replaced.
 */
function MetricRow({
  label,
  body,
  fresh,
  checkedAt,
  units,
  busy,
  disabled,
  onReuse,
  onCheck,
}: {
  label: string;
  body: React.ReactNode;
  fresh: boolean;
  checkedAt?: number;
  units: number;
  busy: "reuse" | "check" | null;
  disabled: boolean;
  onReuse: () => void;
  onCheck: () => void;
}) {
  // A paid check (Ahrefs units) asks first and says what it costs; the free one just runs.
  const cost = units > 0 ? `${units} units` : undefined;
  // For the free DR endpoint there is no saving to claim — both paths cost
  // nothing — so the reason to prefer reuse is that the number is already known.
  const reuseWhy = units > 0 ? "using it costs nothing" : "no need to ask again";
  const check = (name: string, variant: "outline" | "ghost") =>
    cost ? (
      <ConfirmCost
        label={busy === "check" ? "Checking…" : name}
        cost={busy === "check" ? undefined : cost}
        variant={variant}
        size="sm"
        busy={busy === "check"}
        disabled={disabled}
        title={`${name} ${label} with a new Ahrefs call`}
        onConfirm={onCheck}
      />
    ) : (
      <Button variant={variant} size="sm" onClick={onCheck} disabled={disabled} aria-busy={busy === "check"} title={`${name} ${label}`}>
        {busy === "check" && <Loader2 className="animate-spin" aria-hidden />}
        {busy === "check" ? "Checking…" : `${name} · free`}
      </Button>
    );
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="text-xs font-medium text-muted-foreground">{label}</div>
        {body}
        {fresh && checkedAt != null && (
          <div className="text-xs text-good">
            Checked {fmtAgo(checkedAt)}. Already on file, {reuseWhy}.
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {fresh ? (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={onReuse}
              disabled={disabled}
              aria-label={`Use the ${label} already on file`}
              aria-busy={busy === "reuse"}
            >
              {busy === "reuse" && <Loader2 className="animate-spin" aria-hidden />}
              {busy === "reuse" ? "Working…" : "Use saved result"}
            </Button>
            {check("Check again", "ghost")}
          </>
        ) : (
          check("Check", "outline")
        )}
      </div>
    </div>
  );
}

/**
 * Live Ahrefs domain metrics (free DR + paid traffic) — deliberately separate
 * from the "Best DR"/import-derived fields in the Counts section above, since
 * they come from a different source (a live API call, not an imported CSV).
 *
 * Cache-gated, on the same 30-day window and the same shared host-keyed store
 * the Marketplace uses. It used to pass `force: true` unconditionally, which
 * meant clicking "Check (10 units)" twice here billed 20 units for one number —
 * the exact leak this feature exists to close, still open in the sibling module,
 * with `drFresh`/`trafficFresh` already computed and simply never read.
 */
function LiveAhrefsSection({ domain }: { domain: DomainEntity }) {
  const { projectId } = useAppState();
  // Read by EXACT HOST and GLOBALLY (no projectId): a DR check is a fact about
  // a host, not about a client, so a check paid for in another project — or in
  // the Link Marketplace — shows here rather than being bought again. The
  // (projectId, domainKey) pair is passed so checks made BEFORE the shared cache
  // existed, which carry no host, still appear instead of reading as never run.
  const host = domain.displayHost || domain.domainKey;
  const metrics = useLiveQuery(
    () => latestDomainMetrics(host, { projectId: projectId ?? undefined, domainKey: domain.domainKey }),
    [host, projectId, domain.domainKey],
  );
  const [drBusy, setDrBusy] = React.useState<"reuse" | "check" | null>(null);
  const [trafficBusy, setTrafficBusy] = React.useState<"reuse" | "check" | null>(null);
  const [error, setError] = React.useState("");
  const [note, setNote] = React.useState("");

  async function run(kind: "dr" | "traffic", force: boolean) {
    if (!projectId) return;
    const setBusy = kind === "dr" ? setDrBusy : setTrafficBusy;
    setBusy(force ? "check" : "reuse");
    setError("");
    setNote("");
    try {
      const res =
        kind === "dr"
          ? await checkDomainRatingFree(projectId, [domain], undefined, { force })
          : await runDomainTraffic(projectId, [domain], undefined, { force });
      if (res.firstError) setError(res.firstError);
      else if (res.checked === 0 && res.reused > 0) {
        const what = kind === "dr" ? "Domain Rating" : "Organic traffic";
        setNote(`${what} reused from an earlier check${res.unitsSaved > 0 ? ` — ${res.unitsSaved} units saved` : ""}. Nothing spent.`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const drFree = metrics?.drFree;
  const traffic = metrics?.traffic;
  // `metrics === undefined` is the window before the Dexie read resolves. The
  // buttons stay disabled through it rather than rendering the un-gated variant,
  // which is what a click in that window would otherwise have paid for.
  const loading = metrics === undefined;

  return (
    <DetailSection title="Live Ahrefs data">
      <div className="space-y-3">
        <MetricRow
          label="Domain Rating"
          body={
            drFree?.error ? (
              <div className="truncate text-xs text-warning" title={drFree.error}>
                Check failed
              </div>
            ) : drFree?.domainRating != null ? (
              <div className="text-sm">
                {drFree.domainRating}{" "}
                <span className="text-xs text-muted-foreground">· {fmtDateTime(drFree.checkedAt)}</span>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">Not checked yet</div>
            )
          }
          fresh={!!metrics?.drFresh}
          checkedAt={metrics?.drFreshAt}
          units={0}
          busy={drBusy}
          disabled={drBusy != null || !projectId || loading}
          onReuse={() => void run("dr", false)}
          onCheck={() => void run("dr", true)}
        />

        <MetricRow
          label="Organic traffic"
          body={
            traffic?.error ? (
              <div className="truncate text-xs text-warning" title={traffic.error}>
                Check failed
              </div>
            ) : traffic?.orgTraffic != null ? (
              <div className="text-sm">
                {fmtInt(traffic.orgTraffic)}/mo
                {traffic.orgKeywords != null && (
                  <span className="text-xs text-muted-foreground"> · {fmtInt(traffic.orgKeywords)} keywords</span>
                )}
                <span className="block text-xs text-muted-foreground">{fmtDateTime(traffic.checkedAt)}</span>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">Not checked yet</div>
            )
          }
          fresh={!!metrics?.trafficFresh}
          checkedAt={metrics?.trafficFreshAt}
          units={UNITS_PER_TRAFFIC_CALL}
          busy={trafficBusy}
          disabled={trafficBusy != null || !projectId || loading}
          onReuse={() => void run("traffic", false)}
          onCheck={() => void run("traffic", true)}
        />

        {note && <Note tone="good">{note}</Note>}
        {error && (
          <Note tone="warning">
            <span title={error}>The check didn't finish. Try again.</span>
          </Note>
        )}
      </div>
    </DetailSection>
  );
}

/**
 * Paste more links for THIS domain.
 *
 * The same manual-link pipeline the Import dialog uses, scoped to one site: a
 * link you find in Search Console, or a listing you claimed yourself, is a real
 * backlink that no crawler has picked up yet, and there was nowhere to put it
 * except a spreadsheet. Rows land as ordinary backlinkRows under the project's
 * one manual import, so they reconcile — and can then be pinned — exactly like
 * imported ones rather than living in a parallel list.
 */
function AddLinksBox({ host }: { host: string }) {
  const { projectId } = useAppState();
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ tone: "good" | "bad"; text: string; raw?: string } | null>(null);

  async function save() {
    if (!projectId || !text.trim()) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await addManualLinks(projectId, text);
      const bits = [`${r.added} added`];
      if (r.alreadyPresent) bits.push(`${r.alreadyPresent} already here`);
      if (r.rejected.length) bits.push(`${r.rejected.length} not a URL`);
      setNote({ tone: "good", text: bits.join(" · ") });
      if (r.added) setText("");
    } catch (e) {
      setNote({ tone: "bad", text: "Couldn't add those. Check the links and try again.", raw: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button variant="outline" size="sm" className="w-full" onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        Add links
      </Button>
    );
  }

  return (
    <div className="space-y-2">
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        spellCheck={false}
        aria-label={`Links from ${host}, one per line`}
        className="font-mono text-xs"
        placeholder={`One URL per line, like https://${host}/your-listing`}
      />
      {note && (
        <Note tone={note.tone}>
          <span title={note.raw}>{note.text}</span>
        </Note>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Close
        </Button>
        <Button size="sm" disabled={busy || !text.trim()} onClick={() => void save()}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          Add
        </Button>
      </div>
    </div>
  );
}

/** Body for a referring domain + the links under it. */
function DomainDetail({ domain, links }: { domain: DomainEntity; links: LinkEntity[] }) {
  const host = domain.displayHost || domain.domainKey;
  const { projectId } = useAppState();
  // The domain's own verdict, so each link can show what it inherits.
  const domainVerdictRow = useLiveQuery(
    () => (projectId ? db.linkVerdict.get(verdictId(projectId, "domain", domain.domainKey)) : undefined),
    [projectId, domain.domainKey],
  );
  const domainVerdict = domainVerdictRow?.verdict as VerdictValue | undefined;
  // Which link this domain's row opens. Absent until you pin one, in which case
  // the table falls back to its derived pick.
  const pinnedRow = useLiveQuery(
    () => (projectId ? db.domainPrimary.get(primaryLinkId(projectId, domain.domainKey)) : undefined),
    [projectId, domain.domainKey],
  );
  const pinnedUrl = pinnedRow?.url;

  async function togglePin(url?: string) {
    if (!projectId || !url) return;
    if (pinnedUrl === url) await clearPrimaryLink(projectId, domain.domainKey);
    else await setPrimaryLink(projectId, domain.domainKey, url);
  }
  return (
    <>
      {/* Sending a domain somewhere actionable was the missing step: the links
          table could queue a URL, but "claim this listing" had nowhere to go. */}
      <DetailSection title="Track work for this domain">
        <div className="flex flex-wrap items-center gap-2">
          <AddToSourcesButton
            domainKey={domain.domainKey}
            host={host}
            exampleUrl={links.find((l) => l.displayUrl)?.displayUrl}
          />
          <AddDomainWorkButton host={host} />
        </div>
      </DetailSection>
      <LiveAhrefsSection domain={domain} />

      <DetailSection title="Presence">
        <div className="flex items-center justify-between">
          <ToolChips gsc={domain.inGsc ? "domain" : "none"} inAhrefs={domain.inAhrefs} inSemrush={domain.inSemrush} inMangools={domain.inMangools} inDataforseo={domain.inDataforseo} />
          <ClassificationBadge bucket={domain.bucket} gsc={domain.inGsc ? "domain" : "none"} />
        </div>
      </DetailSection>

      <DetailSection title="Counts">
        <DetailRow label="Total links">{fmtInt(domain.linkCount)}</DetailRow>
        <DetailRow label="Dofollow">{fmtInt(domain.followedLinkCount)}</DetailRow>
        <DetailRow label="Nofollow">{fmtInt(domain.nofollowLinkCount)}</DetailRow>
        <DetailRow label="Best DR">{num(domain.bestDomainRating)}</DetailRow>
        <DetailRow label="Best AS">{num(domain.bestAscore)}</DetailRow>
      </DetailSection>

      <DetailSection title={`Links (${fmtInt(links.length)})`}>
        {links.length === 0 ? (
          <p className="text-sm text-muted-foreground">No reconciled links under this domain.</p>
        ) : (
          <ul className="space-y-2">
            {links.map((l) => (
              <li
                key={l.id}
                className={
                  "flex min-w-0 flex-col gap-1 rounded-lg border p-2" +
                  (pinnedUrl === l.displayUrl ? " border-primary/50 bg-primary/5" : "")
                }
              >
                {/* An anchor, not text: a URL you have to select and copy is the
                    reason checking a link took four steps. */}
                <div className="flex min-w-0 items-center gap-1">
                  {/* Through safeHref: displayUrl is the RAW exported value, and
                      rendered as-is a "javascript:" one ran on click. A value that
                      is not an http(s) URL shows as text. */}
                  {safeHref(l.displayUrl) ? (
                    <a
                      href={safeHref(l.displayUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 flex-1 truncate text-sm text-primary hover:underline"
                      title={`Open ${l.displayUrl}`}
                    >
                      {l.displayUrl}
                    </a>
                  ) : (
                    <span className="min-w-0 flex-1 truncate text-sm" title={l.displayUrl}>
                      {l.displayUrl}
                    </span>
                  )}
                  {/* Pin the one the DOMAIN ROW should open. The table derives a
                      pick — followed first, then shortest — which on a directory
                      with thirteen city pages is arbitrary. Clicking the pin
                      again removes it and hands the choice back to the
                      derivation, so this never silently freezes a stale URL. */}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className={cn("h-8 w-8 shrink-0", pinnedUrl === l.displayUrl ? "text-primary" : "text-muted-foreground")}
                    onClick={() => void togglePin(l.displayUrl)}
                    disabled={!l.displayUrl}
                    aria-pressed={pinnedUrl === l.displayUrl}
                    aria-label="Open this one from the domain row"
                    title={
                      pinnedUrl === l.displayUrl
                        ? "Opens from the domain row — click to unpin"
                        : "Open this one from the domain row"
                    }
                  >
                    <Pin className={cn(pinnedUrl === l.displayUrl && "fill-current")} aria-hidden />
                  </Button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <ToolChips gsc={l.gsc} inAhrefs={l.inAhrefs} inSemrush={l.inSemrush} inMangools={l.inMangools} inDataforseo={l.inDataforseo} />
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">{BUCKET_LABEL[l.bucket]}</span>
                    {/* Per-PAGE verdict. One page of a site can be dead while
                        another still carries the link, and the domain-level call
                        cannot express that — it is inherited here until overridden. */}
                    <VerdictButton
                      subjectKind="link"
                      subjectKey={l.sourceUrlKey}
                      inherited={domainVerdict}
                      compact
                    />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <AddLinksBox host={host} />
      </DetailSection>
    </>
  );
}

export function DetailSheet({
  open,
  onOpenChange,
  link,
  linkSiblings,
  domain,
  domainLinks,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  link?: LinkEntity | null;
  /** Other links from the same referring page (different target), if any. */
  linkSiblings?: LinkEntity[];
  domain?: DomainEntity | null;
  domainLinks?: LinkEntity[];
}) {
  const title = domain ? domain.displayHost || domain.domainKey : link ? "Referring link" : "";
  const subtitle = domain ? "Referring domain" : link?.sourceDomainKey;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent width="max-w-lg">
        <div className="border-b p-4 pr-12">
          <h3 className="truncate text-base font-semibold" title={title}>
            {title}
          </h3>
          {subtitle && <p className="mt-0.5 truncate text-xs text-muted-foreground">{subtitle}</p>}
        </div>
        <div className="min-h-0 flex-1 overflow-auto scrollbar-thin py-1">
          {domain ? (
            <DomainDetail domain={domain} links={domainLinks ?? []} />
          ) : link ? (
            <LinkDetail link={link} siblings={linkSiblings ?? []} />
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
