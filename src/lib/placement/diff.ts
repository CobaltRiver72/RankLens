// ---------------------------------------------------------------------------
// Live versions and what changed: round 7, session D (docs/ROUND-7-PLAN.md).
//
// What the page says today, set against what was sent:
//   - the LIVE version: the page's article text (approximate: the main-content
//     block), every link in it (exact), and the link context — the anchor, the
//     sentence around it, rel, href and where it resolves;
//   - the DIFF against the Sent version: anchor changed, target changed, a link
//     added or removed (all exact), and how much of the copy survives
//     (approximate: 5-word shingles);
//   - the weekly re-check's judgement: did a check change, and what should be
//     raised (lost, nofollow, pointing elsewhere, anchor changed).
//
// Pure: no I/O. Shared by the MCP (record_live_version) and the server's weekly
// monitor (server/placementMonitor.mjs). Erasable TypeScript only, because both
// load it by Node's type stripping.
// ---------------------------------------------------------------------------

import { decodeEntities, normAnchor, relOf, scanAnchors } from "./checkPlacement.ts";
import type { DetailedCheck, AnchorTag } from "./checkPlacement.ts";
import { normalizeDomain } from "../projectDomain.ts";
import { pageKey } from "../rank/trackedPositions.ts";
import type { LinkPlanItem, PlacementCheck } from "../linkplan/model.ts";
import type { FileRef, PlacementKit, PlacementVersion, VersionLink } from "./types.ts";

type Diff = NonNullable<PlacementVersion["diff"]>;
type LinkContext = NonNullable<PlacementVersion["linkContext"]>;

/** Below this share of the sent copy still on the page, the copy counts as rewritten. */
export const COPY_REWRITTEN_BELOW = 0.7;
/** A live version keeps at most this much of the article text: it lives in the vault. */
export const LIVE_TEXT_CAP = 8000;
const SHINGLE = 5;

// --- text ---------------------------------------------------------------------

const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The set of 5-word shingles of a text (a text shorter than 5 words is one shingle). */
export function shingles(text: string, n = SHINGLE): Set<string> {
  const w = words(text);
  const out = new Set<string>();
  if (w.length === 0) return out;
  if (w.length < n) return out.add(w.join(" "));
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
}

/** Jaccard similarity of two shingle sets (the vault-wide "80%+ similar" measure). */
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** The share of `a`'s shingles found in `b`: how much of what was sent is still on the page. */
export function containment(a: Set<string>, b: Set<string>): number {
  if (!a.size) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / a.size;
}

const BLOCK_CLOSE = /<\/(?:p|div|li|h[1-6]|tr|td|blockquote|section|article|ul|ol|table)>|<br\s*\/?>/gi;

/** Readable text of an HTML fragment: block ends are line breaks, tags gone, entities decoded. */
export function textOf(fragment: string): string {
  return decodeEntities(fragment.replace(BLOCK_CLOSE, "\n").replace(/<[^>]*>/g, " "))
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function largest(html: string, tag: string): string | null {
  const re = new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`, "gi");
  let best: string | null = null;
  for (const m of html.matchAll(re)) if (!best || m[0].length > best.length) best = m[0];
  return best;
}

/**
 * The page's main-content block, approximately: the biggest <article>, else
 * <main>, else the body without its navigation, header, footer and sidebars.
 * Scripts, styles and forms are dropped everywhere. Good enough to read the
 * article and find its links; it is not a readability engine.
 */
export function mainBlock(html: string): string {
  const clean = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, "");
  const inner = (s: string) => s.replace(/<(nav|aside|form)\b[\s\S]*?<\/\1>/gi, "");
  const picked = largest(clean, "article") ?? largest(clean, "main");
  if (picked) return inner(picked);
  const body = /<body\b[\s\S]*<\/body>/i.exec(clean)?.[0] ?? clean;
  return inner(body).replace(/<(header|footer)\b[\s\S]*?<\/\1>/gi, "");
}

/** The article text, approximately, capped. */
export function mainText(html: string): string {
  return textOf(mainBlock(html)).slice(0, LIVE_TEXT_CAP);
}

export function pageTitle(html: string): string | undefined {
  const og = /<meta[^>]+property\s*=\s*["']og:title["'][^>]*content\s*=\s*["']([^"']*)["']/i.exec(html)?.[1];
  const t = og ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const s = t ? decodeEntities(t).replace(/\s+/g, " ").trim() : "";
  return s ? s.slice(0, 200) : undefined;
}

// --- links --------------------------------------------------------------------

const hrefKey = (u: string | undefined): string => pageKey(u ?? "");

export function isClientUrl(u: string | undefined, clientDomain: string | undefined): boolean {
  if (!u || !clientDomain) return false;
  try {
    const d = normalizeDomain(new URL(u).hostname);
    return !!d && (d === clientDomain || d.endsWith(`.${clientDomain}`));
  } catch {
    return false;
  }
}

/**
 * Every link in the article block, exactly (not just the ones to the client):
 * what the Sent version's links are compared with. `resolved` is filled for the
 * links the check followed through redirects.
 */
export function versionLinks(html: string, pageUrl: string, resolvedByAbs: Map<string, string> = new Map(), cap = 60): VersionLink[] {
  const out: VersionLink[] = [];
  const seen = new Set<string>();
  for (const a of scanAnchors(mainBlock(html))) {
    let abs: string;
    try {
      abs = new URL(a.href, pageUrl).href;
    } catch {
      continue;
    }
    if (!/^https?:/i.test(abs)) continue;
    const dedupe = `${abs}\u0000${normAnchor(a.text)}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const resolved = resolvedByAbs.get(abs);
    out.push({ href: abs, ...(resolved && resolved !== abs ? { resolved } : {}), anchor: a.text, rel: relOf(a.rel) });
    if (out.length >= cap) break;
  }
  return out;
}

/** The links of a kit as it was sent: the placement link first, then any others. */
export function sentLinks(kit: Pick<PlacementKit, "link" | "extraLinks">): VersionLink[] {
  const out: VersionLink[] = [{ href: kit.link.targetUrl, anchor: kit.link.anchorText }];
  for (const l of kit.extraLinks ?? []) {
    out.push({ href: l.url, anchor: l.anchor, ...(l.rel ? { rel: l.rel as VersionLink["rel"] } : {}) });
  }
  return out;
}

const BLOCK_OPEN = /<(?:p|li|div|h[1-6]|td|blockquote|section|article)\b[^>]*>|<br\s*\/?>/gi;
const BLOCK_END = /<\/(?:p|li|div|h[1-6]|td|blockquote|section|article)>|<br\s*\/?>/i;
const SENTENCE_BREAK = /(?<=[.!?])\s+/;

/** The anchor, the sentence around it, rel, href and where it resolves: the record of how the link sat on the page. */
export function linkContext(html: string, tag: Pick<AnchorTag, "start" | "end" | "text" | "href" | "rel">, extra: { rel?: string; resolvedUrl?: string; abs?: string } = {}): LinkContext {
  const from = Math.max(0, tag.start - 3000);
  let blockStart = from;
  for (const m of html.slice(from, tag.start).matchAll(BLOCK_OPEN)) blockStart = from + (m.index ?? 0) + m[0].length;
  const tail = html.slice(tag.end, tag.end + 3000);
  const e = BLOCK_END.exec(tail);
  const blockEnd = tag.end + (e ? e.index : tail.length);
  const before = textOf(html.slice(blockStart, tag.start)).replace(/\n/g, " ");
  const after = textOf(html.slice(tag.end, blockEnd)).replace(/\n/g, " ");
  const pre = before.split(SENTENCE_BREAK).pop() ?? "";
  const post = after.split(SENTENCE_BREAK)[0] ?? "";
  const sentence = `${pre} ${tag.text}${/^[.,;:!?)]/.test(post) ? "" : " "}${post}`.replace(/\s+/g, " ").trim().slice(0, 500);
  return {
    anchor: tag.text,
    sentence,
    ...(extra.rel ? { rel: extra.rel } : {}),
    href: extra.abs ?? tag.href,
    ...(extra.resolvedUrl && extra.resolvedUrl !== (extra.abs ?? tag.href) ? { resolvedUrl: extra.resolvedUrl } : {}),
  };
}

// --- the diff -----------------------------------------------------------------

interface SideOfDiff {
  copyText: string;
  links: VersionLink[];
}

/**
 * Live against Sent. Links and anchors are compared exactly; the copy
 * similarity is the share of the sent copy's 5-word shingles that are still in
 * the page's article text (approximate — the flags never rest on it alone).
 *
 * The PLACEMENT link is the first link to the client in the sent version. The
 * live counterpart is the link to the same page; when there is none but the
 * article links to the client elsewhere, the target changed.
 */
export function diffVersions(sent: SideOfDiff, live: SideOfDiff, clientDomain?: string): Diff {
  const client = (l: VersionLink) => isClientUrl(l.href, clientDomain) || isClientUrl(l.resolved, clientDomain);
  const sentClient = sent.links.filter(client);
  const primary = sentClient[0] ?? (clientDomain ? undefined : sent.links[0]);
  const liveClient = live.links.filter(client);
  const reach = (l: VersionLink) => new Set([hrefKey(l.href), hrefKey(l.resolved)].filter(Boolean));
  const diff: Diff = {};

  let counterpart: VersionLink | undefined;
  if (primary) {
    const want = hrefKey(primary.href);
    counterpart = (clientDomain ? liveClient : live.links).find((l) => reach(l).has(want));
    if (!counterpart) {
      // Not the same page any more — or gone. Prefer a dofollow link if the article links to the client elsewhere.
      const elsewhere = liveClient.find((l) => l.rel === "dofollow") ?? liveClient[0];
      if (elsewhere) {
        diff.targetChanged = true;
        diff.anchorChanged = normAnchor(elsewhere.anchor) !== normAnchor(primary.anchor);
        counterpart = elsewhere;
      }
    } else {
      diff.targetChanged = false;
      diff.anchorChanged = normAnchor(counterpart.anchor) !== normAnchor(primary.anchor);
    }
  }

  const key = (l: VersionLink) => `${hrefKey(l.href)}|${normAnchor(l.anchor)}`;
  const skip = new Set<VersionLink>([primary, counterpart].filter((x): x is VersionLink => !!x));
  const sentKeys = new Set(sent.links.filter((l) => !skip.has(l)).map(key));
  const liveKeys = new Set(live.links.filter((l) => !skip.has(l)).map(key));
  const added = live.links.filter((l) => !skip.has(l) && !sentKeys.has(key(l)));
  const removed = sent.links.filter((l) => !skip.has(l) && !liveKeys.has(key(l)));
  if (primary && !counterpart) removed.unshift(primary); // the placement link itself is not in the article
  if (added.length) diff.linksAdded = added;
  if (removed.length) diff.linksRemoved = removed;

  const s = shingles(sent.copyText);
  if (s.size >= 1 && words(sent.copyText).length >= SHINGLE) {
    diff.copySimilarity = Math.round(containment(s, shingles(live.copyText)) * 100) / 100;
  }
  return diff;
}

/** The plan's four flags, from a diff: what to tell the user changed. */
export function diffFlags(diff: Diff | undefined): string[] {
  if (!diff) return [];
  const out: string[] = [];
  if (diff.anchorChanged) out.push("anchor changed");
  if (diff.targetChanged) out.push("target changed");
  if (diff.linksAdded?.length) out.push(`${diff.linksAdded.length} link${diff.linksAdded.length === 1 ? "" : "s"} added`);
  if (diff.linksRemoved?.length) out.push(`${diff.linksRemoved.length} link${diff.linksRemoved.length === 1 ? "" : "s"} removed`);
  if (diff.copySimilarity !== undefined && diff.copySimilarity < COPY_REWRITTEN_BELOW) out.push(`copy rewritten (${Math.round(diff.copySimilarity * 100)}% of what was sent is left)`);
  return out;
}

// --- the live version ---------------------------------------------------------

export interface LiveVersionInput {
  item: Pick<LinkPlanItem, "id" | "projectId" | "liveUrl">;
  kit?: PlacementKit | null;
  sent?: PlacementVersion | null;
  detailed: DetailedCheck;
  clientDomain?: string;
  snapshot?: FileRef;
  now: number;
  actor?: string;
  evidence?: string;
}

/** The live PlacementVersion for a check, with its link context and its diff against Sent. */
export function buildLiveVersion(i: LiveVersionInput): PlacementVersion {
  const { detailed: d } = i;
  const resolved = new Map(d.matches.filter((m) => m.resolvedUrl).map((m) => [m.abs, m.resolvedUrl as string]));
  const links = versionLinks(d.html, d.pageUrl, resolved);
  const copyText = mainText(d.html);
  const sent: SideOfDiff | null = i.sent
    ? { copyText: i.sent.copyText, links: i.sent.links }
    : i.kit
      ? { copyText: i.kit.copyText, links: sentLinks(i.kit) }
      : null;
  const best = d.best;
  const ctx = best ? linkContext(d.html, best, { rel: best.relKind, resolvedUrl: best.resolvedUrl, abs: best.abs }) : undefined;
  const title = pageTitle(d.html);
  return {
    id: `pv|live|${i.item.id}|${i.now}`,
    projectId: i.item.projectId,
    kitId: i.kit?.id ?? i.sent?.kitId ?? "",
    linkPlanItemId: i.item.id,
    kind: "live",
    capturedAt: i.now,
    url: d.pageUrl || i.item.liveUrl,
    ...(title ? { title } : {}),
    copyText,
    links,
    ...(i.snapshot ? { snapshot: i.snapshot } : {}),
    ...(ctx ? { linkContext: ctx } : {}),
    ...(sent ? { diff: diffVersions(sent, { copyText, links }, i.clientDomain) } : {}),
    ...(i.actor ? { createdBy: i.actor, updatedBy: i.actor } : {}),
    ...(i.evidence ? { evidence: i.evidence } : {}),
    createdAt: i.now,
    updatedAt: i.now,
  };
}

// --- the weekly re-check ------------------------------------------------------

/**
 * What a check says, reduced to what matters: a snapshot and a new live version
 * are made only when this changes between checks, never on every weekly one.
 * An unreachable page has no signature (nothing was concluded).
 */
export function resultSignature(c: PlacementCheck | undefined | null): string | null {
  if (!c || c.outcome === "unreachable") return null;
  return [c.outcome, c.found ? 1 : 0, c.rel ?? "", hrefKey(c.resolvedUrl ?? c.linkUrl), normAnchor(c.anchor), c.statusCode != null && c.statusCode >= 400 ? c.statusCode : ""].join("|");
}

export type PlacementAlertKind = "link-lost" | "link-nofollow" | "link-moved" | "anchor-changed" | "link-restored" | "page-unreachable";

export interface PlacementAlert {
  kind: PlacementAlertKind;
  severity: "high" | "medium" | "low" | "good";
  title: string;
  detail: string;
  /** When the condition was first seen (ms). */
  since: number;
  /** anchor-changed only: the anchor it became, so the alert ends when that stops being news. */
  to?: string;
}

/** An anchor-changed or restored alert stays this long, then drops off Today's Focus. */
export const EVENT_ALERT_DAYS = 14;
/** Consecutive weekly checks that could not fetch the page before it is raised. */
export const UNREACHABLE_ALERT_AFTER = 3;

const DAY = 86_400_000;
const showUrl = (u: string | undefined) => (u ?? "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");

/**
 * What needs attention for one placement after a check. Conditions (lost,
 * nofollow, pointing elsewhere) stay raised for as long as they hold; events
 * (anchor changed, link restored) stay EVENT_ALERT_DAYS. An unreachable page
 * concludes nothing: the existing alerts are kept, and a page that stays
 * unreachable for UNREACHABLE_ALERT_AFTER checks is raised low.
 */
export function placementAlerts(o: {
  prev: PlacementCheck | null | undefined;
  next: PlacementCheck;
  statusBefore: string;
  existing?: PlacementAlert[];
  plannedTarget?: string;
  unreachableStreak?: number;
  now: number;
}): PlacementAlert[] {
  const { prev, next, now } = o;
  const old = (kind: PlacementAlertKind) => o.existing?.find((a) => a.kind === kind);
  const keepFresh = (a: PlacementAlert | undefined) => (a && now - a.since < EVENT_ALERT_DAYS * DAY ? a : undefined);

  if (next.outcome === "unreachable") {
    const kept = (o.existing ?? []).filter((a) => a.kind !== "page-unreachable");
    if ((o.unreachableStreak ?? 0) >= UNREACHABLE_ALERT_AFTER) {
      kept.push({ kind: "page-unreachable", severity: "low", title: "The page hasn't answered for weeks", detail: `${o.unreachableStreak} weekly checks in a row could not fetch it (${next.error ?? "no response"}).`, since: old("page-unreachable")?.since ?? now });
    }
    return kept;
  }

  const out: PlacementAlert[] = [];
  const wasGood = !!prev && prev.found && prev.rel === "dofollow";
  const gone = next.statusCode === 404 || next.statusCode === 410;
  if (!next.found) {
    const claimed = !prev && o.statusBefore === "live";
    out.push({
      kind: "link-lost",
      severity: claimed ? "medium" : "high",
      title: gone ? `The page is gone (${next.statusCode})` : claimed ? "Marked live, but the link isn't on the page" : "The link is gone from the page",
      detail: gone ? "The page answers 404/410, so the link is lost." : "No link to the client's site is on the page any more.",
      since: old("link-lost")?.since ?? now,
    });
  } else {
    if (next.rel && next.rel !== "dofollow") {
      out.push({
        kind: "link-nofollow",
        severity: wasGood || !prev ? "high" : "medium",
        title: `The link is ${next.rel} now`,
        detail: `${(next as { pageNofollow?: boolean }).pageNofollow ? "The page carries a robots nofollow. " : ""}It no longer passes authority (rel: ${next.relRaw || next.rel}).`,
        since: old("link-nofollow")?.since ?? now,
      });
    }
    const movedFrom = prev?.found && prev.rel ? hrefKey(prev.resolvedUrl ?? prev.linkUrl) : "";
    const movedTo = hrefKey(next.resolvedUrl ?? next.linkUrl);
    if (next.outcome === "wrong-target" || (next.pointsToTarget === false && prev?.outcome === "verified")) {
      out.push({
        kind: "link-moved",
        severity: "high",
        title: "The link points somewhere else",
        detail: `It goes to ${showUrl(next.resolvedUrl ?? next.linkUrl)}${o.plannedTarget ? `, not ${showUrl(o.plannedTarget)}` : ""}.`,
        since: old("link-moved")?.since ?? now,
      });
    } else if (movedFrom && movedTo && movedFrom !== movedTo && next.pointsToTarget !== true) {
      out.push({ kind: "link-moved", severity: "medium", title: "The link's page changed", detail: `It went to ${showUrl(prev?.resolvedUrl ?? prev?.linkUrl)}; now ${showUrl(next.resolvedUrl ?? next.linkUrl)}.`, since: old("link-moved")?.since ?? now });
    }
    if (prev?.found && prev.anchor && normAnchor(prev.anchor) !== normAnchor(next.anchor)) {
      out.push({ kind: "anchor-changed", severity: "medium", title: "The anchor text changed", detail: `It read "${prev.anchor}"; now "${next.anchor ?? ""}".`, since: now, to: next.anchor ?? "" });
    } else {
      const carry = keepFresh(old("anchor-changed"));
      if (carry && normAnchor(carry.to) === normAnchor(next.anchor)) out.push(carry);
    }
    if (next.outcome === "verified" && prev && !prev.found) {
      out.push({ kind: "link-restored", severity: "good", title: "The link is back", detail: "It is on the page again, dofollow, to the planned page.", since: now });
    } else {
      const carry = keepFresh(old("link-restored"));
      if (carry && next.outcome === "verified") out.push(carry);
    }
  }
  return out;
}

// --- the plan item after a check ---------------------------------------------

/**
 * The link plan item after a check: lastCheck, and the status the check proves
 * (verified / wrong-target / lost; an unreachable page changes nothing, and the
 * previous lastCheck stays the baseline). `lostAt` is the day the link was
 * first found missing; it is cleared when the link is back.
 */
export function itemAfterCheck<T extends LinkPlanItem>(item: T, check: PlacementCheck, o: { now: number; actor?: string }): T | null {
  if (check.outcome === "unreachable" || !check.outcome) return null;
  const row: T = { ...item, lastCheck: check, status: check.outcome, updatedAt: o.now, ...(o.actor ? { updatedBy: o.actor } : {}) };
  if (check.outcome === "verified") row.verifiedAt = check.checkedAt;
  if (check.outcome === "lost" && item.status !== "lost") row.lostAt = check.checkedAt;
  if (check.outcome !== "lost" && item.lostAt !== undefined) delete row.lostAt;
  return row;
}
