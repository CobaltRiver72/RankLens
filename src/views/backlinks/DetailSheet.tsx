// ---------------------------------------------------------------------------
// Backlink module — read-only detail drawer for a link OR a referring domain.
//
// Phase 1 is presentation only: it surfaces the evidence trail (per-tool
// presence, classification reasons, rel, metrics, dates) without any actions.
// Every user-facing string comes from "@/lib/backlinks/copy" via the badge
// components — never hardcode backlink copy here.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ExternalLink, Star, ShieldCheck, Loader2 } from "lucide-react";
import type { BacklinkRow, DomainEntity, LinkEntity } from "@/lib/backlinks/types";
import { db } from "@/lib/db";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { ClassificationBadge, RelBadge, ToolChips, VerificationBadge } from "./badges";
import { BUCKET_LABEL } from "@/lib/backlinks/copy";
import { useLinkActions } from "@/lib/useBacklinks";
import { actionKeySet, queueLink, unqueueBySubject } from "@/lib/backlinks/actions";
import { checkCompanion, verifyLinks } from "@/lib/backlinks/verify";
import {
  checkDomainRatingFree,
  runDomainTraffic,
  latestDomainMetrics,
  UNITS_PER_TRAFFIC_CALL,
} from "@/lib/backlinks/domainMetrics";
import { useAppState } from "@/store/appState";
import { cn, fmtInt } from "@/lib/utils";

/** A labelled field row (label left, value right). */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <span className="shrink-0 text-xs font-medium text-muted-foreground">{label}</span>
      <div className="min-w-0 text-right text-sm">{children}</div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t px-6 py-3 first:border-t-0">
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {children}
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

/** Ensure a URL/canonical key is clickable (prefix https:// when scheme is missing). */
function hrefOf(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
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
        projectId
          ? db.backlinkRow
              .where("projectId")
              .equals(projectId)
              .filter((r) => r.sourceUrlKey === sourceUrlKey)
              .toArray()
          : [],
      [projectId, sourceUrlKey],
    ) ?? []
  );
}

/** Full-width toggle to queue/unqueue this link for indexing follow-up. */
function LinkQueueControl({ link }: { link: LinkEntity }) {
  const { projectId } = useAppState();
  const actions = useLinkActions(projectId);
  const queued = actionKeySet(actions).has(`link:${link.sourceUrlKey}`);

  return (
    <Button
      variant={queued ? "secondary" : "default"}
      className="w-full"
      onClick={() => {
        if (!projectId) return;
        if (queued) void unqueueBySubject(projectId, "link", link.sourceUrlKey);
        else void queueLink(projectId, link);
      }}
    >
      <Star className={cn("h-4 w-4", queued && "fill-current")} />
      {queued ? "Remove from queue" : "Queue for indexing"}
    </Button>
  );
}

/**
 * "Verify this link" control: runs an index check + live check for this single
 * link via the companion, then recomputes buckets. Companion availability is
 * probed on mount; the button is disabled (with a hint) when it is offline.
 */
function LinkVerifyControl({ link }: { link: LinkEntity }) {
  const { projectId } = useAppState();
  const [available, setAvailable] = React.useState<boolean | null>(null);
  const [running, setRunning] = React.useState(false);
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [result, setResult] = React.useState<{ checked: number; errors: number } | null>(null);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    let alive = true;
    void checkCompanion().then((s) => {
      if (alive) setAvailable(s.available);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function onVerify() {
    if (!projectId) return;
    setRunning(true);
    setError("");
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
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        className="w-full"
        disabled={running || available === false || !projectId}
        onClick={onVerify}
      >
        {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
        {running ? "Verifying…" : "Verify this link"}
      </Button>

      {available === false && (
        <p className="text-xs text-muted-foreground">
          Companion offline — start it and configure it in Verify settings to check this link.
        </p>
      )}

      {running && (
        <div className="space-y-1">
          <Progress value={pct} />
          {msg && <p className="text-xs text-muted-foreground">{msg}</p>}
        </div>
      )}

      {result && !running && !error && (
        <p className="text-xs text-muted-foreground">
          Checked {result.checked} page{result.checked === 1 ? "" : "s"}
          {result.errors > 0 ? ` · ${result.errors} error${result.errors === 1 ? "" : "s"}` : ""}.
        </p>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** A clickable full URL row with an external-link icon. */
function UrlLink({ url }: { url: string }) {
  return (
    <a
      href={hrefOf(url)}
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
    <Section title={`Also links to (${siblings.length})`}>
      <ul className="space-y-2">
        {siblings.map((l) => (
          <li key={l.id} className="flex min-w-0 flex-col gap-1 rounded-lg border p-2">
            <span className="truncate font-mono text-xs" title={l.targetUrlKey}>
              {l.targetUrlKey ? l.targetUrlKey.slice(l.targetUrlKey.indexOf("/")) || "/" : "—"}
            </span>
            <div className="flex items-center justify-between">
              <ToolChips gsc={l.gsc} inAhrefs={l.inAhrefs} inSemrush={l.inSemrush} inMangools={l.inMangools} />
              <span className="text-xs text-muted-foreground">{BUCKET_LABEL[l.bucket]}</span>
            </div>
          </li>
        ))}
      </ul>
    </Section>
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
      <Section title="Action">
        <div className="space-y-3">
          <LinkQueueControl link={link} />
          <LinkVerifyControl link={link} />
        </div>
      </Section>

      <Section title="Source">
        <UrlLink url={link.displayUrl} />
      </Section>

      {link.targetUrlKey && (
        <Section title="Target">
          <UrlLink url={link.targetUrlKey} />
        </Section>
      )}

      <AlsoLinksTo siblings={siblings} />

      <Section title="Presence">
        <div className="flex items-center justify-between">
          <ToolChips gsc={link.gsc} inAhrefs={link.inAhrefs} inSemrush={link.inSemrush} inMangools={link.inMangools} />
          <ClassificationBadge bucket={link.bucket} gsc={link.gsc} />
        </div>
      </Section>

      <Section title="Verification">
        <VerificationBadge
          pageIndexed={link.pageIndexed}
          pageNoindex={link.pageNoindex}
          linkLive={link.linkLive}
          verifiedAt={link.verifiedAt}
        />
      </Section>

      {link.reasons.length > 0 && (
        <Section title="Why this classification">
          <ul className="list-disc space-y-1 pl-4 text-sm text-muted-foreground">
            {link.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Attributes">
        <Field label="Rel">
          <RelBadge nofollow={link.nofollow} ugc={link.ugc} sponsored={link.sponsored} mixed={link.relDisagreement} />
        </Field>
        <Field label="Anchor">{text(link.anchor)}</Field>
        <Field label="Link type">{text(linkType)}</Field>
        <Field label="Spam">
          {link.isSpam ? <Badge variant="danger">Spam</Badge> : <span className="text-muted-foreground">—</span>}
        </Field>
        <Field label="Referring title">{text(link.referringTitle)}</Field>
        <Field label="Platform">{text(link.platform)}</Field>
      </Section>

      <Section title="Metrics">
        <Field label="Domain Rating (DR)">{num(link.domainRating)}</Field>
        <Field label="URL Rating (UR)">{num(link.urlRating)}</Field>
        <Field label="Page Authority Score (AS)">{num(link.pageAscore)}</Field>
        <Field label="Domain traffic">{intVal(link.domainTraffic)}</Field>
        <Field label="Page traffic">{intVal(link.pageTraffic)}</Field>
      </Section>

      <Section title="Timeline">
        <Field label="First seen">{text(link.firstSeen)}</Field>
        <Field label="Last seen">{text(link.lastSeen)}</Field>
      </Section>

      {extraEntries.length > 0 && (
        <Section title="All exported columns">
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
        </Section>
      )}
    </>
  );
}

/** Format a checked-at timestamp (epoch ms) as a short local date. */
function checkedAtLabel(checkedAt: number): string {
  return new Date(checkedAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/**
 * Live Ahrefs domain metrics (free DR + paid traffic) — deliberately separate
 * from the "Best DR"/import-derived fields in the Counts section above, since
 * they come from a different source (a live API call, not an imported CSV).
 * A manual re-check here always forces (ignores the 30-day freshness cache):
 * clicking is an explicit "check it now" ask, not a bulk sweep.
 */
function LiveAhrefsSection({ domain }: { domain: DomainEntity }) {
  const { projectId } = useAppState();
  const metrics = useLiveQuery(
    () => (projectId ? latestDomainMetrics(projectId, domain.domainKey) : undefined),
    [projectId, domain.domainKey],
  );
  const [drBusy, setDrBusy] = React.useState(false);
  const [trafficBusy, setTrafficBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  async function onCheckDr() {
    if (!projectId) return;
    setDrBusy(true);
    setError("");
    try {
      const res = await checkDomainRatingFree(projectId, [domain], undefined, { force: true });
      if (res.firstError) setError(res.firstError);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDrBusy(false);
    }
  }

  async function onCheckTraffic() {
    if (!projectId) return;
    setTrafficBusy(true);
    setError("");
    try {
      const res = await runDomainTraffic(projectId, [domain], undefined, { force: true });
      if (res.firstError) setError(res.firstError);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTrafficBusy(false);
    }
  }

  const drFree = metrics?.drFree;
  const traffic = metrics?.traffic;

  return (
    <Section title="Live Ahrefs data">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-muted-foreground">Domain Rating</div>
            {drFree?.error ? (
              <div className="truncate text-xs text-amber-700" title={drFree.error}>
                Check failed
              </div>
            ) : drFree?.domainRating != null ? (
              <div className="text-sm">
                {drFree.domainRating}{" "}
                <span className="text-xs text-muted-foreground">· {checkedAtLabel(drFree.checkedAt)}</span>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">Not checked yet</div>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={() => void onCheckDr()} disabled={drBusy || !projectId}>
            {drBusy && <Loader2 className="h-4 w-4 animate-spin" />}
            {drBusy ? "Checking…" : "Check (free)"}
          </Button>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-muted-foreground">Organic traffic</div>
            {traffic?.error ? (
              <div className="truncate text-xs text-amber-700" title={traffic.error}>
                Check failed
              </div>
            ) : traffic?.orgTraffic != null ? (
              <div className="text-sm">
                {fmtInt(traffic.orgTraffic)}/mo
                {traffic.orgKeywords != null && (
                  <span className="text-xs text-muted-foreground"> · {fmtInt(traffic.orgKeywords)} keywords</span>
                )}
                <span className="block text-xs text-muted-foreground">{checkedAtLabel(traffic.checkedAt)}</span>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">Not checked yet</div>
            )}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void onCheckTraffic()}
            disabled={trafficBusy || !projectId}
          >
            {trafficBusy && <Loader2 className="h-4 w-4 animate-spin" />}
            {trafficBusy ? "Checking…" : `Check (${UNITS_PER_TRAFFIC_CALL} units)`}
          </Button>
        </div>

        {error && <p className="text-xs text-amber-700">{error}</p>}
      </div>
    </Section>
  );
}

/** Body for a referring domain + the links under it. */
function DomainDetail({ domain, links }: { domain: DomainEntity; links: LinkEntity[] }) {
  return (
    <>
      <LiveAhrefsSection domain={domain} />

      <Section title="Presence">
        <div className="flex items-center justify-between">
          <ToolChips gsc={domain.inGsc ? "domain" : "none"} inAhrefs={domain.inAhrefs} inSemrush={domain.inSemrush} inMangools={domain.inMangools} />
          <ClassificationBadge bucket={domain.bucket} gsc={domain.inGsc ? "domain" : "none"} />
        </div>
      </Section>

      <Section title="Counts">
        <Field label="Total links">{fmtInt(domain.linkCount)}</Field>
        <Field label="Dofollow">{fmtInt(domain.followedLinkCount)}</Field>
        <Field label="Nofollow">{fmtInt(domain.nofollowLinkCount)}</Field>
        <Field label="Best DR">{num(domain.bestDomainRating)}</Field>
        <Field label="Best AS">{num(domain.bestAscore)}</Field>
      </Section>

      <Section title={`Links (${fmtInt(links.length)})`}>
        {links.length === 0 ? (
          <p className="text-sm text-muted-foreground">No reconciled links under this domain.</p>
        ) : (
          <ul className="space-y-2">
            {links.map((l) => (
              <li key={l.id} className="flex min-w-0 flex-col gap-1 rounded-lg border p-2">
                <span className="truncate text-sm" title={l.displayUrl}>
                  {l.displayUrl}
                </span>
                <div className="flex items-center justify-between">
                  <ToolChips gsc={l.gsc} inAhrefs={l.inAhrefs} inSemrush={l.inSemrush} inMangools={l.inMangools} />
                  <span className="text-xs text-muted-foreground">{BUCKET_LABEL[l.bucket]}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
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
        <div className="border-b px-6 py-4 pr-12">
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
