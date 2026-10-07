// ---------------------------------------------------------------------------
// The site plan (docs/LINKMAP-API-CONTRACT.md §10): LinkMap decides, for a set of pages, whether each stays, is improved, is merged into
// another page, or is deleted with a 301. This file is the rules, shared by the server, the app and the MCP:
//
//   checkSitePlanPayload  the validation RankLens runs on a posted plan (422): own domain, a target where one is needed, NO redirect chains,
//                         inlinks to fix, the hard-rule text guard
//   planCards             one card per page: the action, target, reason, LinkMap's evidence, RankLens's OWN safety check (red), and where it stands
//   workInputOf           the Work Plan item an approved page becomes (stable dedupe key `siteplan|<urlKey>`)
//   redirectLines         "from → to", one line per approved 301, to copy
//   verifyRedirect        did a live trace of the old address end in exactly one permanent redirect to the target, which answers 200?
//
// Nothing here writes or fetches: the app and the MCP write only after the owner's click, the server traces only when asked.
// Pure: Node loads it through type stripping (no runtime imports except other pure files).
// ---------------------------------------------------------------------------

import { ruleBrokenBy } from "../placement/guards.ts";
import { foldKey } from "../gsc/pageWindows.ts";
import { textHash } from "../linkmap/decisions.ts";

export const ACTIONS = ["keep", "improve", "merge", "delete_301"] as const;
export type PlanAction = (typeof ACTIONS)[number];
export const NEEDS_TARGET = new Set<string>(["merge", "delete_301"]);
export const MAX_PAGES = 500;

export interface InlinkToFix {
  from: string;
  anchor: string;
  newTarget: string;
}
export interface PlanPage {
  url: string;
  action: PlanAction;
  target?: string;
  reason: string;
  evidence?: Record<string, unknown>;
  inlinksToFix?: InlinkToFix[];
  targetStatus?: number;
  estimate?: boolean;
}
export interface SitePlanPayload {
  schemaVersion: 1;
  pages: PlanPage[];
  estimate?: boolean;
}

export class PlanError extends Error {
  status = 422;
  code = "invalid-plan";
}
const refuse = (m: string): never => {
  throw new PlanError(m);
};

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const hostOf = (u: string): string | null => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};

/** Every string in a value (keys too), for the hard-rule guard. */
function* strings(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (Array.isArray(v)) for (const x of v) yield* strings(x);
  else if (isRec(v)) {
    for (const [k, x] of Object.entries(v)) {
      yield k;
      yield* strings(x);
    }
  }
}

/**
 * The rules of §10.3. Throws a PlanError (status 422) naming the page and the rule; returns the payload typed. `domain` is the client's own
 * (an unknown domain refuses everything: nothing can be said to be "on the client's own site").
 */
export function checkSitePlanPayload(payload: unknown, o: { domain?: string | null }): SitePlanPayload {
  if (!isRec(payload)) return refuse("The plan must be an object.");
  if (payload.schemaVersion !== 1) refuse("schemaVersion must be 1.");
  if (!Array.isArray(payload.pages)) return refuse("pages must be a list.");
  if (payload.pages.length > MAX_PAGES) refuse(`A plan can hold at most ${MAX_PAGES} pages; this one has ${payload.pages.length}.`);
  if (payload.estimate !== undefined && typeof payload.estimate !== "boolean") refuse("estimate must be true or false.");
  const own = (o.domain ?? "").toLowerCase().replace(/^www\./, "");
  const onSite = (u: unknown): boolean => typeof u === "string" && !!own && hostOf(u) === own;
  const pages = payload.pages as unknown[];
  const byKey = new Map<string, PlanPage>();
  pages.forEach((p, i) => {
    const at = `pages[${i}]`;
    if (!isRec(p)) return refuse(`${at} must be an object.`);
    if (typeof p.url !== "string" || !p.url) return refuse(`${at}.url must be a page address.`);
    if (!ACTIONS.includes(p.action as PlanAction)) return refuse(`${at} (${p.url}): action must be one of ${ACTIONS.join(", ")}.`);
    if (typeof p.reason !== "string" || !p.reason.trim()) return refuse(`${at} (${p.url}): a reason in plain words is required.`);
    if (p.evidence !== undefined && !isRec(p.evidence)) return refuse(`${at} (${p.url}): evidence must be an object.`);
    if (p.estimate !== undefined && typeof p.estimate !== "boolean") return refuse(`${at} (${p.url}): estimate must be true or false.`);
    if (p.targetStatus !== undefined && typeof p.targetStatus !== "number") return refuse(`${at} (${p.url}): targetStatus must be a number.`);
    const key = foldKey(p.url);
    if (!key) return refuse(`${at}.url (${p.url}) is not a web address.`);
    if (byKey.has(key)) return refuse(`${p.url} appears twice in the plan.`);
    byKey.set(key, p as unknown as PlanPage);
    // 1. the client's own site
    if (!onSite(p.url)) refuse(`${p.url} is not on the client's own site${own ? ` (${own})` : " (the client has no domain set)"}.`);
  });
  for (const page of byKey.values()) {
    const key = foldKey(page.url)!;
    const needs = NEEDS_TARGET.has(page.action);
    // 2. a target where one is needed
    if (needs && (typeof page.target !== "string" || !page.target)) refuse(`${page.url}: ${page.action} needs a target page.`);
    // A target may be named on keep / improve too (ignored), but must be an address if it is there.
    if (page.target !== undefined && typeof page.target !== "string") refuse(`${page.url}: target must be a page address.`);
    if (needs) {
      const tk = foldKey(page.target!);
      if (!tk) refuse(`${page.url}: the target ${page.target} is not a web address.`);
      if (!onSite(page.target)) refuse(`${page.url}: the target ${page.target} is not on the client's own site.`);
      if (tk === key) refuse(`${page.url}: a page can't be redirected to itself.`);
      // 3. no redirect chains: a target is a page that stays
      const there = byKey.get(tk!);
      if (there && (there.action === "merge" || there.action === "delete_301")) refuse(`${page.url}: its target ${page.target} is itself planned to be ${there.action === "merge" ? "merged" : "deleted"}, which would make a redirect chain. Point it at the page that stays.`);
      if (page.targetStatus !== 200) refuse(`${page.url}: targetStatus must be 200 (the target must answer 200 before the plan is sent); got ${page.targetStatus ?? "nothing"}.`);
      // 4. the links to change
      if (!Array.isArray(page.inlinksToFix)) refuse(`${page.url}: inlinksToFix is required for ${page.action} (it may be an empty list).`);
      page.inlinksToFix!.forEach((l, j) => {
        if (!isRec(l) || typeof l.from !== "string" || typeof l.anchor !== "string" || typeof l.newTarget !== "string") return refuse(`${page.url}: inlinksToFix[${j}] needs from, anchor and newTarget.`);
        if (!onSite(l.from)) refuse(`${page.url}: inlinksToFix[${j}].from ${l.from} is not on the client's own site.`);
        if (!onSite(l.newTarget)) refuse(`${page.url}: inlinksToFix[${j}].newTarget ${l.newTarget} is not on the client's own site.`);
        const nk = foldKey(l.newTarget);
        if (nk === key) refuse(`${page.url}: inlinksToFix[${j}].newTarget is the page being removed.`);
        if (nk && nk === foldKey(l.from)) refuse(`${page.url}: inlinksToFix[${j}].newTarget ${l.newTarget} is the page the link is on (${l.from}): no page links to itself.`);
        const nt = nk ? byKey.get(nk) : undefined;
        if (nt && (nt.action === "merge" || nt.action === "delete_301")) refuse(`${page.url}: inlinksToFix[${j}].newTarget ${l.newTarget} is itself planned to be ${nt.action === "merge" ? "merged" : "deleted"} (a chain).`);
      });
    }
  }
  // 5. the hard-rule guard, on every text of the plan
  for (const s of strings(payload)) {
    const code = ruleBrokenBy(s);
    if (code) refuse(`A text in the plan breaks a RankLens rule (${code}) and is refused: ${s.slice(0, 60)}`);
  }
  return payload as unknown as SitePlanPayload;
}

// --- cards ----------------------------------------------------------------------------------------------------------------------

/** What RankLens knows itself about a page (from its own Search Console store and link tables), used for the red check. */
export interface PageFacts {
  /** Search Console is synced and settled for this client: the click numbers are real. */
  gscReady: boolean;
  clicks12m: number | null;
  clicksLifetime: number | null;
  /** Non-spam referring domains; null when the client has no backlink data at all (unknown, not zero). */
  referringDomains: number | null;
}

export const REAL_CLICKS = 10;

export interface Risk {
  red: boolean;
  reasons: string[];
}

/**
 * The red check for a page that would be removed (merge or delete_301): any non-spam backlink, or at least 10 clicks in the stored history, or
 * RankLens can't tell (no synced history, no backlink data). RankLens's own numbers decide; LinkMap's evidence can only add a reason.
 */
export function riskOf(action: string, facts: PageFacts | undefined, evidence?: Record<string, unknown>): Risk {
  if (!NEEDS_TARGET.has(action)) return { red: false, reasons: [] };
  const reasons: string[] = [];
  if (!facts || !facts.gscReady) reasons.push("RankLens has no synced Search Console history for this client, so it can't confirm how many clicks this page earns.");
  else if ((facts.clicksLifetime ?? 0) >= REAL_CLICKS) reasons.push(`${facts.clicksLifetime} clicks from Google in the stored history${(facts.clicks12m ?? 0) !== facts.clicksLifetime ? ` (${facts.clicks12m} in the last 12 months)` : ""}.`);
  if (!facts || facts.referringDomains == null) reasons.push("RankLens has no backlink data for this client, so it can't tell whether other sites link to this page.");
  else if (facts.referringDomains >= 1) reasons.push(`${facts.referringDomains} other site${facts.referringDomains === 1 ? " links" : "s link"} to this page.`);
  const lm = (evidence?.clicks as Record<string, unknown> | undefined)?.lifetime;
  if (typeof lm === "number" && lm >= REAL_CLICKS && !reasons.some((r) => /clicks from Google/.test(r))) reasons.push(`LinkMap reports ${lm} clicks over the page's lifetime.`);
  const lmRd = (evidence?.backlinks as Record<string, unknown> | undefined)?.referringDomains;
  if (typeof lmRd === "number" && lmRd >= 1 && !reasons.some((r) => /link/.test(r))) reasons.push(`LinkMap reports ${lmRd} referring domain${lmRd === 1 ? "" : "s"}.`);
  return { red: reasons.length > 0, reasons };
}

export type CardState = "pending" | "approved" | "rejected" | "done" | "verified";

export interface RedirectVerdict {
  /** The folded target this check was made against: a check of an earlier target is never evidence for the current one. */
  targetKey?: string;
  verdict: "ok" | "temporary" | "wrong-target" | "not-redirected" | "chain" | "target-not-200" | "loop" | "error";
  checkedAt: number;
  detail: string;
  finalUrl?: string;
  finalStatus?: number;
}

export interface SitePlanCard {
  /** The decision key and the Work Plan item's dedupe key. */
  key: string;
  urlKey: string;
  url: string;
  action: PlanAction;
  target?: string;
  reason: string;
  evidence: Record<string, unknown>;
  inlinksToFix: InlinkToFix[];
  estimate: boolean;
  /** RankLens's own safety check. */
  risk: Risk;
  /** A problem RankLens sees beyond the posted plan (a chain with a page another plan removes): shown on the card. */
  warnings: string[];
  state: CardState;
  /** The plan for this page changed after it was approved or rejected: the card is pending again. */
  changedSince?: "approved" | "rejected";
  workItemId?: string;
  verification?: RedirectVerdict;
  /** What LinkMap's newest crawl saw for this page's approved work (contract §11). `warning`: it was live and now isn't (RankLens reopens nothing). */
  observation?: { state: string; crawledAt: number; snapshotId: string; engine: string | null; checks: { check: string; result: string; observed?: string }[]; warning: boolean };
  scoredAt: number;
  /** Which job's plan it came from. */
  subjectKey: string;
}

export const cardKey = (urlKey: string) => `siteplan|${urlKey}`;
/** A short signature of what the card proposes: when it changes, an earlier answer no longer covers it. */
export const planSig = (action: string, target?: string) => textHash(`${action} ${target ? foldKey(target) ?? target : ""}`);

export interface PlanResultLike {
  subjectKey: string;
  scoredAt: number;
  payload: unknown;
  stale?: boolean | null;
}
export interface PlanRow {
  projectId: string;
  key: string;
  state: string;
  sig?: string;
  /** When the owner answered (ms). */
  at?: number;
}
export interface PlanWork {
  id: string;
  projectId: string;
  dedupeKey?: string;
  status?: string;
  kind?: string;
  /** The page the work is about (a redirect item: the page being redirected). */
  subjectValue?: string;
  /** A redirect item's first address is its target. */
  evidenceUrls?: string[];
}

/** Where a card stands, from the owner's stored answer, its Work Plan item and the latest live check. Shared by the server, the app (live from the local database) and the MCP. */
export function cardState(
  proposal: { action: string; target?: string },
  row: Pick<PlanRow, "state" | "sig"> | undefined,
  work: Pick<PlanWork, "status"> | undefined,
  verification: RedirectVerdict | undefined,
): { state: CardState; changedSince?: "approved" | "rejected" } {
  let state: CardState = "pending";
  let changedSince: "approved" | "rejected" | undefined;
  if (row && (row.state === "approved" || row.state === "rejected")) {
    if (row.sig && row.sig !== planSig(proposal.action, proposal.target)) changedSince = row.state;
    else state = row.state;
  }
  if (state === "approved") {
    if (verification?.verdict === "ok") state = "verified";
    else if (work?.status === "done") state = "done";
  }
  return { state, ...(changedSince ? { changedSince } : {}) };
}

/**
 * Redirect chains no single plan can show (contract §10.3 rule 3 holds inside a plan; these hold across plans and answers). Per page, the blocking warnings:
 *  - its target is a page some plan merges or deletes (A → B, and B goes too);
 *  - it is itself the target of a 301 the owner approved (A → B approved, now B → C);
 *  - a link it asks to change is to be pointed at a page that is merged or deleted (the link would go through a redirect).
 * The app calls this again with the answers it holds locally, so an approval just made is counted at once. Cards with a warning can't be approved and are
 * kept off the redirect list, the verification and the copy list.
 */
export function chainWarnings(
  cards: readonly Pick<SitePlanCard, "urlKey" | "url" | "action" | "target" | "state" | "inlinksToFix">[],
  work: readonly Pick<PlanWork, "kind" | "status" | "subjectValue" | "evidenceUrls">[] = [],
): Map<string, string[]> {
  const removes = (c: { action: string }) => NEEDS_TARGET.has(c.action);
  // Redirects the client's Work Plan already holds (not dropped) count whether or not their card is still current: a newer plan may have changed that card's
  // target, or turned it into keep / improve, while the 301 it was approved for is done or still to be done.
  const held = work.filter((w) => w.kind === "redirect" && w.status !== "dropped" && w.subjectValue && w.evidenceUrls?.[0]);
  // Only removals that can still happen: a rejected one is not a redirect that will exist.
  const removedKeys = new Set([...cards.filter((c) => removes(c) && c.state !== "rejected").map((c) => c.urlKey), ...held.map((w) => foldKey(w.subjectValue!))]);
  const incoming = new Map<string, string[]>();
  const addIncoming = (to: string, from: string) => {
    const tk = foldKey(to);
    if (!tk) return;
    const list = incoming.get(tk) ?? [];
    if (!list.some((u) => foldKey(u) === foldKey(from))) incoming.set(tk, [...list, from]);
  };
  for (const c of cards) if (removes(c) && c.target && ["approved", "done", "verified"].includes(c.state)) addIncoming(c.target, c.url);
  for (const w of held) addIncoming(w.evidenceUrls![0], w.subjectValue!);
  const out = new Map<string, string[]>();
  for (const c of cards) {
    const w: string[] = [];
    if (removes(c)) {
      const tk = c.target ? foldKey(c.target) : null;
      if (tk && removedKeys.has(tk)) w.push("The target page is itself planned to be merged or deleted in another plan: that would make a redirect chain.");
      const from = (incoming.get(c.urlKey) ?? []).filter((u) => foldKey(u) !== c.urlKey);
      if (from.length) w.push(`${from.length === 1 ? "An approved 301 from" : `${from.length} approved 301s, such as from`} ${from[0]} points at this page, so redirecting this page too would make a redirect chain.`);
    }
    // A link to change is to be pointed at a page that is going away: on any card, not only the ones that remove their own page.
    for (const l of c.inlinksToFix ?? []) {
      const nk = isRec(l) && typeof l.newTarget === "string" ? foldKey(l.newTarget) : null;
      if (nk && nk !== c.urlKey && removedKeys.has(nk)) {
        w.push(`A link to change on ${l.from} is to be pointed at ${l.newTarget}, which another plan merges or deletes: that would send the link through a redirect.`);
        break;
      }
    }
    if (w.length) out.set(c.urlKey, w);
  }
  return out;
}

/**
 * One card per page: the newest result of each page set, a page in several sets taken from the newest. `keep` pages are cards too (shown, never
 * a decision: they start and stay "approved-free"; the app shows them as a plain note).
 */
export function planCards(
  projectId: string,
  results: readonly PlanResultLike[],
  o: { facts?: ReadonlyMap<string, PageFacts>; rows?: readonly PlanRow[]; work?: readonly PlanWork[]; verifications?: ReadonlyMap<string, RedirectVerdict> } = {},
): SitePlanCard[] {
  const newestFirst = [...results].sort((a, b) => b.scoredAt - a.scoredAt);
  const latestPerSet = new Map<string, PlanResultLike>();
  for (const r of newestFirst) if (!latestPerSet.has(r.subjectKey)) latestPerSet.set(r.subjectKey, r);
  const seen = new Map<string, SitePlanCard>();
  const actionOf = new Map<string, PlanAction>();
  const entries: { r: PlanResultLike; p: PlanPage; key: string }[] = [];
  for (const r of [...latestPerSet.values()].sort((a, b) => b.scoredAt - a.scoredAt)) {
    const pages = isRec(r.payload) && Array.isArray(r.payload.pages) ? (r.payload.pages as unknown[]) : [];
    for (const raw of pages) {
      if (!isRec(raw) || typeof raw.url !== "string" || !ACTIONS.includes(raw.action as PlanAction)) continue;
      const key = foldKey(raw.url);
      if (!key || actionOf.has(key)) continue; // the newest set that holds the page wins
      actionOf.set(key, raw.action as PlanAction);
      entries.push({ r, p: raw as unknown as PlanPage, key });
    }
  }
  const stateFor = (e: { p: PlanPage; key: string }) => {
    const ck = cardKey(e.key);
    const row = (o.rows ?? []).find((x) => x.projectId === projectId && x.key === ck);
    const work = (o.work ?? []).find((w) => w.projectId === projectId && w.dedupeKey === ck);
    const tk = e.p.target ? foldKey(e.p.target) : null;
    const v = o.verifications?.get(e.key);
    // A live check counts only for THIS target and only if it was made after the owner's answer: an old "ok" is not evidence for a new proposal.
    const verification = v && v.targetKey && v.targetKey === tk && (!row?.at || v.checkedAt > row.at) ? v : undefined;
    return { work, verification, ...cardState({ action: e.p.action, target: e.p.target }, row, work, verification) };
  };
  for (const { r, p, key } of entries) {
    const st = stateFor({ p, key });
    seen.set(key, {
      key: cardKey(key),
      urlKey: key,
      url: p.url,
      action: p.action,
      ...(p.target ? { target: p.target } : {}),
      reason: String(p.reason ?? ""),
      evidence: isRec(p.evidence) ? p.evidence : {},
      inlinksToFix: Array.isArray(p.inlinksToFix) ? p.inlinksToFix.filter((l) => isRec(l)) : [],
      estimate: p.estimate !== false,
      risk: riskOf(p.action, o.facts?.get(key), isRec(p.evidence) ? p.evidence : undefined),
      warnings: [],
      state: st.state,
      ...(st.changedSince ? { changedSince: st.changedSince } : {}),
      ...(st.work ? { workItemId: st.work.id } : {}),
      ...(st.verification && st.state !== "pending" ? { verification: st.verification } : {}),
      scoredAt: r.scoredAt,
      subjectKey: r.subjectKey,
    });
  }
  // The chain checks need every card and its state at once.
  const warned = chainWarnings([...seen.values()], (o.work ?? []).filter((w) => w.projectId === projectId));
  for (const c of seen.values()) c.warnings = warned.get(c.urlKey) ?? [];
  const rank = { delete_301: 0, merge: 1, improve: 2, keep: 3 } as const;
  return [...seen.values()].sort((a, b) => rank[a.action] - rank[b.action] || Number(b.risk.red) - Number(a.risk.red) || a.urlKey.localeCompare(b.urlKey));
}

/** The Work Plan item id an approved card has: the same whoever approves it. */
export const workItemIdOf = (projectId: string, key: string) => `wi|lmd|${projectId}|${key}`;
export const decisionRowIdOf = (projectId: string, key: string) => `lmd|${projectId}|${key}`;

const pathOf = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.pathname}${x.search}` || "/";
  } catch {
    return u;
  }
};

/** The Work Plan item an approved card becomes. Changing links is part of the work, not only adding a 301. */
export function workInputOf(c: SitePlanCard, scoreChanges: readonly { what: string; why?: string }[] = []) {
  const removes = NEEDS_TARGET.has(c.action);
  const lines: string[] = [];
  if (removes) {
    lines.push(`${c.action === "merge" ? "Merge the useful content of" : "Remove"} ${c.url}${c.action === "merge" ? ` into ${c.target}, then` : ", then"} 301 it → ${c.target}, and change these links:`);
    if (c.inlinksToFix.length) for (const l of c.inlinksToFix) lines.push(`- on ${l.from}: the link "${l.anchor}" → ${l.newTarget}`);
    else lines.push("- (LinkMap found no internal links to change.)");
  } else {
    lines.push(`Improve ${c.url}.`);
    for (const s of scoreChanges.slice(0, 8)) lines.push(`- ${s.what}${s.why ? ` (${s.why})` : ""}`);
  }
  lines.push(`Why: ${c.reason}`);
  if (c.risk.red) lines.push(`Careful: ${c.risk.reasons.join(" ")}`);
  lines.push("From LinkMap's site plan (an estimate); approved by the owner in RankLens.");
  return {
    kind: removes ? "redirect" : "copy",
    title: (removes ? `301 ${pathOf(c.url)} → ${pathOf(c.target!)}${c.inlinksToFix.length ? ` and change ${c.inlinksToFix.length} link${c.inlinksToFix.length === 1 ? "" : "s"}` : ""}` : `Improve ${pathOf(c.url)}`).slice(0, 280),
    subjectKind: "page" as const,
    subjectValue: c.url,
    notes: lines.join("\n").slice(0, 3900),
    evidence: `LinkMap site plan, scored ${new Date(c.scoredAt).toISOString().slice(0, 10)}`,
    dedupeKey: c.key,
    source: "linkmap" as const,
    reason: c.reason,
    evidenceUrls: [c.target, ...c.inlinksToFix.map((l) => l.from)].filter((x): x is string => !!x).slice(0, 10),
  };
}

/** One line per approved 301 whose target is valid: "from → to". */
export function redirectLines(cards: readonly SitePlanCard[]): string[] {
  // A card with a blocking warning (a chain) is never on the list the owner copies, whatever its state.
  return cards
    .filter((c) => NEEDS_TARGET.has(c.action) && c.target && !c.warnings.length && (c.state === "approved" || c.state === "done" || c.state === "verified"))
    .map((c) => `${c.url} → ${c.target}`);
}

/** The redirects to check: the approved ones. */
export const toVerify = (cards: readonly SitePlanCard[]) => cards.filter((c) => NEEDS_TARGET.has(c.action) && c.target && !c.warnings.length && ["approved", "done", "verified"].includes(c.state));

export interface TraceLike {
  url?: string;
  chain?: { url: string; status: number; location?: string }[];
  finalUrl?: string;
  finalStatus?: number;
  loop?: boolean;
  error?: string;
}

/** What a live trace of the old address says about the 301 (§10.4): ONE permanent redirect to the target, which answers 200. */
export function verifyRedirect(t: TraceLike, to: string, at: number): RedirectVerdict {
  const v = (verdict: RedirectVerdict["verdict"], detail: string): RedirectVerdict => ({ verdict, detail, checkedAt: at, ...(t.finalUrl ? { finalUrl: t.finalUrl } : {}), ...(t.finalStatus != null ? { finalStatus: t.finalStatus } : {}) });
  if (t.error) return v("error", `The address could not be checked: ${t.error}`);
  if (t.loop) return v("loop", "The address redirects in a loop.");
  const hops = (t.chain ?? []).filter((h) => h.status >= 300 && h.status < 400);
  if (!hops.length) return v("not-redirected", `It answers ${t.finalStatus ?? "something"} itself and does not redirect.`);
  if (hops[0].status !== 301 && hops[0].status !== 308) return v("temporary", `The first redirect is a ${hops[0].status} (temporary), not a 301.`);
  const want = foldKey(to);
  if (hops.length > 1) return v("chain", `It takes ${hops.length} redirects to get there (${hops.map((h) => h.status).join(", ")}): a chain.`);
  if (!t.finalUrl || foldKey(t.finalUrl) !== want) return v("wrong-target", `It redirects to ${t.finalUrl ?? "somewhere else"}, not ${to}.`);
  if (!(typeof t.finalStatus === "number" && t.finalStatus >= 200 && t.finalStatus < 300)) return v("target-not-200", `The target answers ${t.finalStatus ?? "no answer"}, not 200.`);
  return v("ok", `301 → ${t.finalUrl}, which answers ${t.finalStatus}.`);
}

/** The stored answer to a card (`lmDecision`): the owner's click, or Claude's after the owner's yes. A flip replaces the row (same id). */
export function decisionRow(projectId: string, card: Pick<SitePlanCard, "key" | "action" | "target">, state: "approved" | "rejected", by: string, now: number) {
  return { id: decisionRowIdOf(projectId, card.key), projectId, key: card.key, state, sig: planSig(card.action, card.target), at: now, by };
}

/** Why a card can't be approved right now (null: it can). Rejecting is always possible except for work that is already done. */
export function approveBlock(c: SitePlanCard, ack: boolean): { code: "keep" | "chain" | "red"; message: string } | null {
  if (c.action === "keep") return { code: "keep", message: "A page LinkMap says to keep needs no decision." };
  if (c.warnings.length) return { code: "chain", message: c.warnings[0] };
  if (c.risk.red && !ack) return { code: "red", message: `This page has something to lose. ${c.risk.reasons.join(" ")} Approving it needs a second, deliberate click.` };
  return null;
}
