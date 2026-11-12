// ---------------------------------------------------------------------------
// Syndication rows: the stored record of where a release was published, and
// the maths between it and the checks. Pure.
//
// The table is `syndication` (src/lib/placement/types.ts). The grouping needs
// three facts the type has no column for, so a row carries them as extra
// fields (the vault keeps unknown columns): the distribution partner, the date
// the piece was published, and the page-template fingerprint.
// ---------------------------------------------------------------------------
import { dayInZone } from "../ui/format.ts";
import type { PrRelease, Syndication } from "../placement/types.ts";
import { groupIntoNetworks } from "./networks.ts";
import { summarizeSyndication, type SyndicationReportRow, type SyndicationSummary } from "./report.ts";
import { classifyControl, dedupeKey, hostOf, judgeSyndication, registrableDomain, type ControlResult, type ControlVerdict, type SyndicationState } from "./syndication.ts";

export type SyndicationRecord = Syndication & {
  outletName?: string;
  publicationStatus?: "published" | "scheduled";
  publicationDate?: string;
  publicationEvidence?: import("./publicationEvidence.ts").PublicationEvidence;
  indexObservations?: import("./publicationEvidence.ts").IndexObservation[];
  /** Most recent blocked or unreachable attempt, without discarding the last readable check. */
  lastCheckerAttempt?: {checkedAt: number; statusCode: number | null; state: "blocked" | "unreachable"};
  /** Observation time for the retained readable response, distinct from a later blocked attempt. */
  lastReadableCheckAt?: number;
  /** Who distributed it (the release's service by default, stored on the row when it was added); none for an organic pickup. */
  distributionPartner?: string;
  /** The day the piece was published, when known (ms). */
  publishedAt?: number;
  /** Picked up on its own, not distributed by the release's service: no partner is then expected. */
  organic?: boolean;
  /** Where the page ended up after redirects, when that was somewhere else. */
  pageFinalUrl?: string;
  /** templateFingerprint() of the page. */
  templateFingerprint?: string;
};

const validDay = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0,10) === s;
export const PUBLICATION_STATE_VERSION = "2026-11-11-publication-state-v1";
export const syndicationId = (prReleaseId: string, url: string) => `sy|${prReleaseId}|${dedupeKey(url)}`;

/** The answer of server/syndication.mjs's checkSyndicationBatch for one URL. */
export interface CheckedUrl {
  url: string;
  host: string;
  statusCode: number | null;
  finalUrl?: string;
  linkPresent: boolean;
  rel: string | null;
  anchor: string | null;
  target: string | null;
  control: ControlResult | null;
  state: SyndicationState;
  statusTrusted: boolean;
  checkedAt: number;
  templateFingerprint?: string;
}

const RELS = new Set(["dofollow", "nofollow", "ugc", "sponsored"]);

/** What the stored control test says about the host, as a control result again. */
function controlOf(row: Pick<Syndication, "controlTest">): ControlResult | null {
  const c = row.controlTest;
  if (!c) return null;
  const x = c as typeof c & { finalUrl?: string; clientLinkOnControl?: boolean };
  const r = classifyControl({ host: "", controlUrl: c.url, statusCode: c.statusCode, finalUrl: x.finalUrl, hops: x.finalUrl ? 1 : 0, checkedAt: c.checkedAt });
  // The stored flag wins: the host answered a made-up page with a page.
  const v = c.answersEverything && c.statusCode != null && c.statusCode >= 200 && c.statusCode < 300 && r.verdict !== "soft-200" && r.verdict !== "soft-redirect" ? { ...r, verdict: "soft-200" as const } : r;
  return x.clientLinkOnControl ? { ...v, clientLinkOnControl: true } : v;
}

export const controlVerdictOf = (row: Pick<Syndication, "controlTest">): ControlVerdict | null => controlOf(row)?.verdict ?? null;

/** Raw checker result. Owner evidence never changes the check's own facts. */
export function checkerStateOfRow(row: Syndication): SyndicationState | "unchecked" {
  const attempt = (row as SyndicationRecord).lastCheckerAttempt;
  if (attempt && attempt.checkedAt >= (row.lastCheckedAt ?? 0)) return attempt.state;
  if (!row.lastCheckedAt) return "unchecked";
  return judgeSyndication({ statusCode: row.statusCode ?? null, linkPresent: !!row.linkPresent, control: controlOf(row), finalUrl: (row as SyndicationRecord).pageFinalUrl ?? row.url, url: row.url }).state;
}
export type PublicationLiveReason = "owner-confirmed" | "checker-blocked" | "no-clickable-link" | "checked-link";
/** Publication state is distinct from whether an actual backlink was found. */
export function publicationStateOfRow(row: Syndication, asOf = dayInZone(Date.now())): {state: SyndicationState | "unchecked"; checkerState: SyndicationState | "unchecked"; liveReason?: PublicationLiveReason; linkPresent: boolean} {
  const r=row as SyndicationRecord;
  const futureCheck=!!row.lastCheckedAt && dayInZone(row.lastCheckedAt)>asOf;
  const checkerState=futureCheck ? "unchecked" : checkerStateOfRow(row);
  const ev=r.publicationEvidence;
  const publicationDateAvailable = [r.publicationDate,ev?.publishedOn].every(date=>date===undefined || validDay(date) && date<=asOf);
  const owner= r.publicationStatus !== "scheduled" && ev?.status === "published" && (ev.evidenceType === "owner-confirmed" || ev.evidenceType === "automated-check") && validDay(ev.recordedOn) && ev.recordedOn <= asOf && publicationDateAvailable;
  const linkPresent=!futureCheck && !!row.linkPresent && !row.lostAt;
  // A later blocked attempt cannot erase a readable 404/410. Attestations only
  // carry day precision, so a conclusive check must be on a later day to supersede one.
  const readableAt=r.lastReadableCheckAt ?? (r.lastCheckerAttempt ? row.lostAt : row.lastCheckedAt);
  const readableGone=(row.statusCode===404 || row.statusCode===410) && !!readableAt && dayInZone(readableAt)<=asOf;
  const laterGone=owner && readableGone && dayInZone(readableAt!)>ev.recordedOn;
  if(owner && !laterGone) {
    const code=r.lastCheckerAttempt?.statusCode ?? row.statusCode;
    const reason: PublicationLiveReason = checkerState === "blocked" || checkerState === "unreachable" && (code===402 || code===403) ? "checker-blocked" : !futureCheck && row.lastCheckedAt && dayInZone(row.lastCheckedAt)>=ev.recordedOn && code != null && code>=200 && code<300 && !linkPresent ? "no-clickable-link" : linkPresent ? "checked-link" : ev?.evidenceType === "automated-check" ? "no-clickable-link" : "owner-confirmed";
    return {state:"live",checkerState,liveReason:reason,linkPresent};
  }
  return {state:readableGone ? "gone" : checkerState,checkerState,...(checkerState === "live" && linkPresent ? {liveReason:"checked-link" as const} : {}),linkPresent};
}
/** Consistent user-facing label, without interpreting a publication as a backlink. */
export function publicationStatusLabel(result: ReturnType<typeof publicationStateOfRow>): string {
  if(result.state === "live" && result.liveReason === "checker-blocked") return "Live, checker blocked";
  if(result.state === "live" && result.liveReason === "no-clickable-link") return "Live, no clickable link";
  if(result.state === "live" && result.liveReason === "owner-confirmed") return "Live (confirmed by Kalraj)";
  const labels: Record<string,string>={live:"Live", "live-unverified":"Can't verify host", "link-missing":"Page up, no link", "suspect-soft-404":"May be gone", "control-inconclusive":"Control inconclusive",gone:"Gone (404)",blocked:"Blocked the check",unreachable:"Unreachable",unchecked:"Not checked"};
  return labels[result.state] ?? "Not checked";
}
/** Effective publication status for all consumers. */
export function stateOfRow(row: Syndication, asOf?: string): SyndicationState | "unchecked" { return publicationStateOfRow(row,asOf).state; }
/** The day a live publication was observed or confirmed; never the campaign date. */
export function publicationObservationDay(row: Syndication, asOf: string): string | null {
  const result=publicationStateOfRow(row,asOf);
  if(result.state!=="live") return null;
  if(result.checkerState==="live") {
    const at=row.firstSeenAt ?? row.lastCheckedAt;
    const date=at ? dayInZone(at) : null;
    return date && date<=asOf ? date : null;
  }
  const date=(row as SyndicationRecord).publicationEvidence?.recordedOn;
  return date && validDay(date) && date<=asOf ? date : null;
}

interface RowContext {
  projectId: string;
  prReleaseId: string;
  actor: string;
  now: number;
  evidence?: string;
  dedupeKey?: string;
  distributionPartner?: string;
  organic?: boolean;
  publishedAt?: number;
}

/** A URL recorded but not yet checked (the app cannot fetch other sites). */
export function uncheckedRow(url: string, ctx: RowContext, existing?: SyndicationRecord): SyndicationRecord {
  if (existing) return existing;
  return {
    id: syndicationId(ctx.prReleaseId, url),
    projectId: ctx.projectId,
    prReleaseId: ctx.prReleaseId,
    url,
    domain: registrableDomain(url),
    ...(ctx.distributionPartner ? { distributionPartner: ctx.distributionPartner } : {}),
    ...(ctx.organic ? { organic: true } : {}),
    ...(ctx.publishedAt ? { publishedAt: ctx.publishedAt } : {}),
    createdBy: ctx.actor,
    updatedBy: ctx.actor,
    ...(ctx.evidence ? { evidence: ctx.evidence } : {}),
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
}

/**
 * The row after a check. The first time it is seen live sets firstSeenAt; a
 * link that WAS there and is not now sets lostAt (once), and seeing it live
 * again clears it. The check's own facts replace the old ones.
 */
export function rowFromCheck(check: CheckedUrl, ctx: RowContext, existing?: SyndicationRecord): SyndicationRecord {
  const base = uncheckedRow(check.url, ctx, existing);
  // A blocked or unreachable page tells us nothing: keep what we knew, note the attempt.
  if (check.state === "blocked" || check.state === "unreachable") {
    // (A first check that could not read the page still records what it got back.)
    const first = base.lastCheckedAt ? {} : { statusCode: check.statusCode, linkPresent: false };
    const readableAt=base.lastReadableCheckAt ?? (!base.lastCheckerAttempt ? base.lastCheckedAt : undefined);
    return { ...base, ...first, ...(readableAt ? {lastReadableCheckAt:readableAt} : {}), lastCheckerAttempt: {checkedAt:check.checkedAt,statusCode:check.statusCode,state:check.state}, lastCheckedAt: check.checkedAt, updatedBy: ctx.actor, updatedAt: ctx.now };
  }
  const live = check.state === "live";
  const wasLinked = !!base.linkPresent && !base.lostAt;
  // The page answered and the link is not in it: gone, or the link was taken out.
  const lost = wasLinked && check.state !== "control-inconclusive" && (!check.linkPresent || check.state === "gone");
  const c = check.control;
  const { lostAt: _lost, lastCheckerAttempt: _attempt, ...rest } = base;
  const rel = check.rel && RELS.has(check.rel) ? (check.rel as Syndication["rel"]) : undefined;
  const row: SyndicationRecord = {
    ...rest,
    statusCode: check.statusCode,
    linkPresent: check.linkPresent,
    rel,
    anchor: check.anchor ?? undefined,
    target: check.target ?? undefined,
    ...(c
      ? {
          controlTest: {
            checkedAt: c.checkedAt,
            url: c.controlUrl,
            statusCode: c.statusCode,
            answersEverything: c.verdict === "soft-200" || c.verdict === "soft-redirect",
            ...(c.finalUrl ? { finalUrl: c.finalUrl } : {}),
            ...(c.clientLinkOnControl ? { clientLinkOnControl: true } : {}),
          },
          verifiable: c.verdict === "honest-404" ? true : c.verdict === "soft-200" || c.verdict === "soft-redirect" ? false : undefined,
        }
      : {}),
    ...(check.templateFingerprint ? { templateFingerprint: check.templateFingerprint } : {}),
    pageFinalUrl: check.finalUrl && check.finalUrl !== check.url ? check.finalUrl : undefined,
    ...(live && !base.firstSeenAt ? { firstSeenAt: check.checkedAt } : {}),
    lastCheckedAt: check.checkedAt,
    lastReadableCheckAt: check.checkedAt,
    // lostAt stays only while the link is still missing (or the page gone): a
    // link found again, even on a host that can't be fully verified, clears it.
    ...(lost ? { lostAt: check.checkedAt } : (!check.linkPresent || check.state === "gone") && base.lostAt ? { lostAt: base.lostAt } : {}),
    updatedBy: ctx.actor,
    updatedAt: ctx.now,
  };
  // undefined columns would be stored as nulls in some paths: leave them out.
  for (const k of Object.keys(row) as (keyof SyndicationRecord)[]) if (row[k] === undefined) delete row[k];
  return row;
}

/** The report's view of a stored row. */
export function toReportRow(row: SyndicationRecord, asOf?: string): SyndicationReportRow {
  const state = stateOfRow(row,asOf);
  return {
    id: row.id,
    url: row.url,
    // Only the day it was PUBLISHED: when we first looked says nothing about when it went out.
    publishedAt: row.publishedAt ?? null,
    distributionPartner: row.distributionPartner ?? null,
    organic: !!row.organic,
    templateFingerprint: row.templateFingerprint ?? null,
    state: state === "unchecked" ? null : state,
    controlVerdict: controlVerdictOf(row),
    rel: row.rel ?? null,
    linkPresent: publicationStateOfRow(row,asOf).linkPresent,
    lostAt: row.lostAt ?? null,
  };
}

export interface RowView {
  id: string;
  url: string;
  domain: string;
  state: SyndicationState | "unchecked";
  statusCode: number | null;
  checkerState: SyndicationState | "unchecked";
  statusLabel: string;
  liveReason?: PublicationLiveReason;
  linkPresent: boolean;
  rel: string | null;
  anchor: string | null;
  target: string | null;
  control: ControlVerdict | null;
  controlStatusCode: number | null;
  /** indexed?.status ?? "unknown": never "indexed" unless a check said so. */
  indexed: "indexed" | "not-indexed" | "unknown";
  network: string;
  networkSize: number;
  firstSeenAt: number | null;
  lastCheckedAt: number | null;
  lostAt: number | null;
  releaseVersion: number | null;
}

export interface MonthSyndicationReport {
  summary: SyndicationSummary;
  rows: RowView[];
}

/**
 * Everything a month's report shows: every placement of the month's releases,
 * grouped into networks across ALL of them (a wave can straddle two versions),
 * with total placements beside independent sources.
 */
export function monthSyndicationReport(releases: readonly PrRelease[], rows: readonly SyndicationRecord[], asOf?: string): MonthSyndicationReport {
  const byRelease = new Map(releases.map((r) => [r.id, r]));
  // The same page recorded on two versions of the month's release is ONE pickup (a row's id includes its release's): the newest version's row stands.
  const byPage = new Map<string, SyndicationRecord>();
  for (const r of rows) {
    if (!byRelease.has(r.prReleaseId)) continue;
    const k = dedupeKey(r.url);
    const cur = byPage.get(k);
    if (!cur || byRelease.get(r.prReleaseId)!.version > byRelease.get(cur.prReleaseId)!.version) byPage.set(k, r);
  }
  const mine = [...byPage.values()];
  const reportRows = mine.map((r) => toReportRow(r,asOf));
  const summary = summarizeSyndication(reportRows);
  const g = groupIntoNetworks(reportRows);
  const size = new Map(g.networks.map((n) => [n.id, n.size]));
  return {
    summary,
    rows: mine
      .map((r): RowView => {
        const network = g.networkOf[r.id];
        return {
          id: r.id,
          url: r.url,
          domain: r.domain || hostOf(r.url),
          state: stateOfRow(r,asOf),
          statusCode: r.lastCheckerAttempt ? r.lastCheckerAttempt.statusCode : r.statusCode ?? null,
          checkerState: publicationStateOfRow(r,asOf).checkerState,
          statusLabel: publicationStatusLabel(publicationStateOfRow(r,asOf)),
          liveReason: publicationStateOfRow(r,asOf).liveReason,
          linkPresent: publicationStateOfRow(r,asOf).linkPresent,
          rel: r.rel ?? null,
          anchor: r.anchor ?? null,
          target: r.target ?? null,
          control: controlVerdictOf(r),
          controlStatusCode: r.controlTest?.statusCode ?? null,
          indexed: r.indexed?.status ?? "unknown",
          network,
          networkSize: size.get(network) ?? 1,
          firstSeenAt: r.firstSeenAt ?? null,
          lastCheckedAt: r.lastCheckedAt ?? null,
          lostAt: r.lostAt ?? null,
          releaseVersion: byRelease.get(r.prReleaseId)?.version ?? null,
        };
      })
      .sort((a, b) => b.networkSize - a.networkSize || a.network.localeCompare(b.network) || a.url.localeCompare(b.url)),
  };
}

/**
 * The rows whose network group is not what the grouping now says (the rows to
 * save after an add). Pass EVERY placement of the client's month, across its
 * release versions: the report groups by month, and the stored group must agree.
 */
export function regroup(rows: readonly SyndicationRecord[], now: number, actor: string): SyndicationRecord[] {
  const g = groupIntoNetworks(rows.map((r) => toReportRow(r)));
  return rows.filter((r) => r.networkGroup !== g.networkOf[r.id]).map((r) => ({ ...r, networkGroup: g.networkOf[r.id], updatedAt: now, updatedBy: actor }));
}
