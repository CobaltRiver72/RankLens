// ---------------------------------------------------------------------------
// Round 7 (Session B): the pre-order checks for a placement kit.
//
// Six checks run on a kit before its link is ordered. Three are HARD BLOCKS
// that nothing overrides (the same rules the server enforces on every vault
// write, from guards.ts); the rest are WARNINGS that are shown and stored with
// the kit and never stop an order (docs/ROUND-7-PLAN.md, Decisions):
//
//   block    agency-name   the agency's name or domain anywhere in what goes out
//   block    author        no author / not one of the client's saved profiles /
//                          a byline naming someone else
//   block    disavow       the word anywhere in what goes out
//   warning  anchor-mix    exact-match would pass 20% of the page's referring
//                          domains (from 5+ of them); below 5: more than one
//                          exact-match per page per month. Numbers are shown.
//   warning  target-page   the link lands where the plan says, on the client's
//                          own site, on a page that exists
//   warning  business-facts name, phone and address in the copy match the
//                          client's record (NAP)
//   warning  fact-statement dates and claims in the copy match the record, and
//                          the copy says plainly who the business is and where
//   warning  footprint     the copy is 80%+ similar (Jaccard of 5-word
//                          shingles) to another kit or release in the vault
//
// Pure and dependency-light (only ./guards.ts and types): the app, the MCP and
// anything on the server import this one module, like cannibalisation.ts.
// A check that lacks the data to run says so (`notChecked`); it never passes
// silently.
// ---------------------------------------------------------------------------

import type { AuthorProfile, CheckFinding, PlacementKit } from "./types.ts";
import { kitViolations } from "./guards.ts";

// ---- text helpers (also used by kit.ts) --------------------------------------

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Readable text of an HTML fragment: block tags become line breaks, the rest is dropped. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\/\s*(p|div|h[1-6]|li|blockquote|tr|section|article)\s*>/gi, "\n\n")
      .replace(/<[^>]*>/g, " "),
  )
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Lower-case words: letters and digits, apostrophes dropped. */
export function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export const SHINGLE_SIZE = 5;
/** "80%+ similar": Jaccard similarity of 5-word shingles ≥ 0.8. */
export const SIMILAR_AT = 0.8;

export function shingles(text: string, size = SHINGLE_SIZE): Set<string> {
  const w = wordsOf(text);
  const out = new Set<string>();
  for (let i = 0; i + size <= w.length; i++) out.add(w.slice(i, i + size).join(" "));
  return out;
}

export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const x of small) if (big.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** 0–1. 0 when either text is shorter than one shingle. */
export function similarity(a: string, b: string): number {
  return jaccard(shingles(a), shingles(b));
}

// ---- urls --------------------------------------------------------------------

function parseUrl(u: string | undefined): URL | null {
  if (!u) return null;
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:/i.test(u.trim()) ? u.trim() : `https://${u.trim()}`);
  } catch {
    return null;
  }
}

const bareHost = (h: string) => h.toLowerCase().replace(/^www\./, "");

/** Host + path, lower-case, no www, no trailing slash, no query or fragment: "same page" comparisons. */
export function pageId(u: string | undefined): string {
  const p = parseUrl(u);
  if (!p) return (u ?? "").trim().toLowerCase();
  const path = p.pathname.replace(/\/+$/, "");
  return `${bareHost(p.hostname)}${path}`;
}

const TRACKING = /^(utm_|gclid|fbclid|msclkid|mc_eid|_ga)/i;

// ---- the input ---------------------------------------------------------------

export interface ClientFacts {
  domain?: string;
  name?: string;
  client?: string;
  brandTerms?: string[];
  serviceTerms?: string[];
  cities?: string[];
  business?: {
    legalName?: string;
    gmbName?: string;
    alternateNames?: string[];
    telephone?: string;
    streetAddress?: string;
    addressLocality?: string;
    addressRegion?: string;
    postalCode?: string;
    foundingDate?: string;
  };
  owner?: { telephone?: string };
}

/** What the target page's links look like now, so the anchor rule can be stated with numbers. */
export interface AnchorStats {
  /** Live, non-quarantined referring domains to the target page. */
  referringDomains: number;
  /** Of those, domains whose anchor is exact-match. */
  exactDomains: number;
  /** Other links still on their way to the page (planned, ordered, live, verified), not yet in the backlinks: distinct domains that are not linking yet. */
  plannedNewDomains: number;
  /** Of those, the ones with an exact-match anchor. */
  plannedNewExact: number;
  /** This kit's vendor domain: not linking yet (the default), linking with another anchor, or already linking exact. */
  thisDomain?: "new" | "existing" | "existing-exact";
  /** Other exact-match links to this page in this kit's month: planned or bought, plus backlinks first seen that month that the plan doesn't hold. */
  exactThisMonth: number;
}

/** Another kit or release to compare the copy with. */
export interface OtherCopy {
  id: string;
  kind: "kit" | "release";
  projectId: string;
  /** Who it went to, when known. */
  vendorId?: string;
  vendorDomain?: string;
  label?: string;
  text: string;
}

export interface PlanItemFacts {
  id: string;
  month: string;
  targetPage: string;
  anchorType?: string;
  anchorText?: string;
  vendorId?: string;
  vendorDomain?: string;
  /** The vendor's network key (see networkOf). */
  network?: string;
}

/** Another placement for the same client, for the vendor-network rule. */
export interface PeerPlacement {
  id: string;
  projectId: string;
  month: string;
  network: string;
}

/**
 * The network a placement belongs to. RankLens has no seller or marketplace
 * field, so a vendor is tagged `network:<name>`, `seller:<name>` or
 * `marketplace:<name>` (Link Marketplace tags); a PR syndication carries its
 * networkGroup; otherwise the vendor's own domain is its network.
 */
export function networkOf(v: { vendorDomain?: string; tags?: readonly string[]; networkGroup?: string }): string | undefined {
  const tag = (v.tags ?? []).map((t) => t.trim().toLowerCase()).find((t) => /^(network|seller|marketplace):\S/.test(t));
  if (tag) return tag;
  if (v.networkGroup) return `network:${v.networkGroup.trim().toLowerCase()}`;
  return v.vendorDomain ? bareHost(v.vendorDomain) : undefined;
}

export interface PlacementCheckInput {
  kit: Partial<PlacementKit>;
  /** The client's saved author profiles. */
  profiles: readonly Partial<AuthorProfile>[];
  planItem?: PlanItemFacts;
  client?: ClientFacts;
  anchors?: AnchorStats;
  /** Paths or URLs of the client's known pages; when given, the target should be one of them. */
  knownPages?: readonly string[];
  others?: readonly OtherCopy[];
  /** The client's other placements, for the vendor-network rule. */
  peers?: readonly PeerPlacement[];
  /** For "N years in business" claims. Default: now. */
  now?: number;
}

export type CheckName = CheckFinding["check"];

export interface PlacementCheckResult {
  findings: CheckFinding[];
  blocks: CheckFinding[];
  warnings: CheckFinding[];
  /** Checks that ran and found nothing. */
  passed: CheckName[];
  /** Checks that could not run, and why (missing data). Never shown as passed. */
  notChecked: { check: CheckName; reason: string }[];
  /** false when any hard block stands. Warnings never change this. */
  canOrder: boolean;
}

// ---- hard blocks -------------------------------------------------------------

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function hardBlocks(input: PlacementCheckInput): CheckFinding[] {
  const { kit, profiles } = input;
  const out: CheckFinding[] = [];
  // The server's own rules (guards.ts): the agency name, disavow, an author who isn't saved,
  // and a byline that isn't that author.
  for (const v of kitViolations(kit, profiles)) {
    const check: CheckName = v.code === "agency-name" ? "agency-name" : v.code === "disavow" ? "disavow" : "author";
    out.push({ check, level: "block", message: v.message, detail: { code: v.code, ...(v.field ? { field: v.field } : {}) } });
  }
  if (!kit.authorProfileId && !out.some((b) => b.detail?.code === "author-not-saved")) {
    out.push({ check: "author", level: "block", message: "No author: pick one of this client's saved author profiles. A link can't be ordered without one.", detail: { code: "author-required" } });
  }
  return out;
}

// ---- warnings ----------------------------------------------------------------

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);

/** From this many referring domains the share rule applies; below it, the per-month rule. */
export const SHARE_RULE_FROM = 5;
export const MAX_EXACT_SHARE = 0.2;
export const MAX_EXACT_PER_MONTH = 1;

function anchorMix(input: PlacementCheckInput, r: Acc): void {
  const { kit, planItem, anchors } = input;
  const type = kit.link?.anchorType ?? planItem?.anchorType;
  if (!type) return r.skip("anchor-mix", "the kit has no anchor type");
  let clean = true;
  // A kit anchor that drifts from the plan is worth saying, whatever its type.
  const planned = planItem?.anchorText?.trim();
  const anchor = kit.link?.anchorText?.trim();
  if (planned && anchor && norm(planned) !== norm(anchor)) {
    clean = false;
    r.warn("anchor-mix", `The kit's anchor "${anchor}" is not the planned anchor "${planned}".`, { planned, anchor });
  }
  if (type !== "exact") return void (clean && r.done("anchor-mix"));
  if (!anchors) return r.skip("anchor-mix", "no backlink counts for the target page (the exact-match rule needs them)");
  const domainsNow = anchors.referringDomains;
  if (domainsNow >= SHARE_RULE_FROM) {
    // Only a domain that isn't linking yet adds to the denominator; a domain that already links with
    // another anchor adds an exact-match domain without adding a domain.
    const add = anchors.thisDomain === "existing-exact" ? { d: 0, e: 0 } : anchors.thisDomain === "existing" ? { d: 0, e: 1 } : { d: 1, e: 1 };
    const exactAfter = anchors.exactDomains + anchors.plannedNewExact + add.e;
    const domainsAfter = domainsNow + anchors.plannedNewDomains + add.d;
    const share = exactAfter / domainsAfter;
    const detail = { rule: "share", referringDomains: domainsNow, exactNow: anchors.exactDomains, plannedNewDomains: anchors.plannedNewDomains, plannedNewExact: anchors.plannedNewExact, thisDomain: anchors.thisDomain ?? "new", exactAfter, domainsAfter, exactPctAfter: pct(exactAfter, domainsAfter), limitPct: MAX_EXACT_SHARE * 100 };
    if (share > MAX_EXACT_SHARE) {
      clean = false;
      r.warn("anchor-mix", `Exact-match would be ${detail.exactPctAfter}% of this page's referring domains (${exactAfter} of ${domainsAfter}), over the ${detail.limitPct}% limit. The page has ${domainsNow} referring domains now. Use a branded, partial or naked anchor.`, detail);
    }
  } else {
    const inMonth = anchors.exactThisMonth + 1;
    const detail = { rule: "per-month", referringDomains: domainsNow, exactThisMonth: inMonth, limit: MAX_EXACT_PER_MONTH, belowDomains: SHARE_RULE_FROM };
    if (inMonth > MAX_EXACT_PER_MONTH) {
      clean = false;
      r.warn("anchor-mix", `This would be exact-match link ${inMonth} to this page this month (limit ${MAX_EXACT_PER_MONTH}). The page has only ${domainsNow} referring domains, so the limit is per month until it has ${SHARE_RULE_FROM}.`, detail);
    }
  }
  if (clean) r.done("anchor-mix");
}

/** The links in an HTML fragment: href, visible text and rel (dofollow unless the rel says otherwise). */
export function htmlLinks(html: string): { href: string; text: string; rel: "dofollow" | "nofollow" | "ugc" | "sponsored" }[] {
  const out: { href: string; text: string; rel: "dofollow" | "nofollow" | "ugc" | "sponsored" }[] = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const attr = (name: string) => {
      const a = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(m![1]);
      return a ? decodeEntities((a[2] ?? a[3] ?? a[4] ?? "").trim()) : null;
    };
    const href = attr("href");
    if (href === null) continue;
    const rel = (attr("rel") ?? "").toLowerCase();
    out.push({ href, text: htmlToText(m[2]).replace(/\s+/g, " "), rel: /\bsponsored\b/.test(rel) ? "sponsored" : /\bugc\b/.test(rel) ? "ugc" : /\bnofollow\b/.test(rel) ? "nofollow" : "dofollow" });
  }
  return out;
}

function targetPage(input: PlacementCheckInput, r: Acc): void {
  const { kit, planItem, client, knownPages } = input;
  const target = kit.link?.targetUrl?.trim();
  if (!target) return r.skip("target-page", "the kit has no target URL");
  const url = parseUrl(target);
  if (!url) return r.warn("target-page", `The target "${target}" is not a valid URL.`, { target });
  let clean = true;
  const warn = (m: string, d?: Record<string, unknown>) => {
    clean = false;
    r.warn("target-page", m, d);
  };
  if (url.protocol !== "https:") warn(`The target is ${url.protocol.replace(":", "")}, not https.`, { target });
  if ([...url.searchParams.keys()].some((k) => TRACKING.test(k))) warn("The target carries tracking parameters (utm_, gclid…). Link to the clean URL.", { target });
  const domain = client?.domain ? bareHost(client.domain) : "";
  if (domain) {
    const host = bareHost(url.hostname);
    if (host !== domain && !host.endsWith(`.${domain}`)) warn(`The target is on ${host}, not the client's site (${domain}).`, { host, domain });
  }
  if (planItem?.targetPage && pageId(planItem.targetPage) !== pageId(target)) {
    warn(`The kit links to ${pageId(target)} but the plan says ${pageId(planItem.targetPage)}.`, { planned: planItem.targetPage, target });
  }
  if (knownPages?.length) {
    const known = new Set(knownPages.map((p) => pageId(/^https?:|^[\w.-]+\.[a-z]{2,}\//i.test(p) || !p.startsWith("/") ? p : `${domain || url.hostname}${p}`)));
    if (!known.has(pageId(target))) warn("The target is not one of the client's known pages; check it exists.", { target });
  }
  // The link in the copy has to be the one the kit says.
  if (kit.copyHtml) {
    const links = htmlLinks(kit.copyHtml);
    const hit = links.find((l) => pageId(l.href) === pageId(target));
    if (!hit) warn("The copy has no link to the target URL.", { target });
    else if (kit.link?.anchorText && norm(hit.text) !== norm(kit.link.anchorText)) {
      warn(`The link in the copy reads "${hit.text}", not the kit's anchor "${kit.link.anchorText}".`, { inCopy: hit.text, anchor: kit.link.anchorText });
    }
  }
  if (clean) r.done("target-page");
}

// ---- name, phone, address -------------------------------------------------------

const digits = (s: string) => s.replace(/\D/g, "");
const PHONE_RE = /(?:\+?1[\s.-]*)?\(?\b\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}\b/g;

const STREET_TYPES = "St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Way|Hwy|Highway|Ct|Court|Pkwy|Parkway|Pl|Place|Cir|Circle|Trl|Trail|Ter|Terrace";
const DIRECTIONS = "N|S|E|W|NE|NW|SE|SW|North|South|East|West|Northeast|Northwest|Southeast|Southwest";
const UNIT = "(?:#|Suite|Ste\\.?|Unit|Apt\\.?|Bldg\\.?|Building|Floor|Fl\\.?|Room|Rm\\.?)";
const STREET_RE = new RegExp(`\\b\\d{1,6}\\s+(?:(?:${DIRECTIONS})\\.?\\s+)?[A-Z][\\w.'-]*(?:\\s+[A-Z][\\w.'-]*){0,3}\\s+(?:${STREET_TYPES})\\b\\.?(?:\\s*,?\\s*${UNIT}\\s*[\\w-]+)?`, "g");
const UNIT_RE = new RegExp(`\\s*,?\\s*${UNIT}\\s*[\\w-]+\\s*$`, "i");

const EXPAND: Record<string, string> = {
  n: "north", s: "south", e: "east", w: "west", ne: "northeast", nw: "northwest", se: "southeast", sw: "southwest",
  st: "street", ave: "avenue", av: "avenue", rd: "road", blvd: "boulevard", dr: "drive", ln: "lane", ct: "court", pkwy: "parkway",
  pl: "place", cir: "circle", hwy: "highway", trl: "trail", ter: "terrace",
};

/** "12 N. Main St., Suite 4" and "12 North Main Street" are the same street address. */
export function normStreet(a: string): string {
  return a
    .replace(UNIT_RE, "")
    .toLowerCase()
    .replace(/[.,]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => EXPAND[w] ?? w)
    .join(" ");
}

/** Names as the record spells them. brandTerms are lower-case keyword matchers, not spellings, so they are left out. */
function recordNames(client: ClientFacts): string[] {
  const b = client.business;
  return [...new Set([b?.legalName, b?.gmbName, ...(b?.alternateNames ?? []), client.name].map((s) => s?.trim()).filter((s): s is string => !!s && s.length > 2))];
}

/** Names and terms the business is referred to by, for finding the sentence that says who it is. */
function nameMatchers(client: ClientFacts): string[] {
  return [...new Set([...recordNames(client), ...(client.brandTerms ?? [])].map(norm).filter(Boolean))];
}

function businessFacts(input: PlacementCheckInput, r: Acc, text: string): void {
  const { client } = input;
  const b = client?.business;
  if (!client || !b) return r.skip("business-facts", "the client has no business facts on file (name, phone, address)");
  let clean = true;
  const warn = (m: string, d?: Record<string, unknown>) => {
    clean = false;
    r.warn("business-facts", m, d);
  };
  let checked = 0;
  // Phone numbers.
  const phones = [b.telephone, client.owner?.telephone].filter(Boolean).map((p) => digits(p!).slice(-10));
  if (phones.length) {
    checked++;
    const found = [...new Set((text.match(PHONE_RE) ?? []).map((p) => digits(p).slice(-10)))];
    const wrong = found.filter((p) => !phones.includes(p));
    if (wrong.length) warn(`The copy has a phone number that is not the client's (${wrong.join(", ")}); on file: ${phones[0]}.`, { found: wrong, onFile: phones });
  }
  // Street address: directions, street types and suite numbers don't make a different address.
  if (b.streetAddress) {
    checked++;
    const want = normStreet(b.streetAddress);
    const found = [...new Set((text.match(STREET_RE) ?? []).map((a) => a.trim()))];
    const wrong = found.filter((a) => normStreet(a) !== want);
    if (wrong.length) warn(`The copy has an address that is not the client's ("${wrong.join('", "')}"); on file: ${b.streetAddress}.`, { found: wrong, onFile: b.streetAddress });
  }
  // Postcode, with or without a state in front of it: after a state, "zip", or one of the client's cities.
  if (b.postalCode) {
    checked++;
    const cities = [b.addressLocality, ...(client.cities ?? [])].filter((c): c is string => !!c?.trim()).map((c) => c.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const before = ["\\b[A-Z]{2}", "\\b(?:zip|postal)(?:\\s+code)?:?", ...cities.map((c) => `\\b${c},?`)].join("|");
    const re = new RegExp(`(?:${before})\\s+(\\d{5})(?:-\\d{4})?\\b`, "g");
    const wrong = [...new Set([...text.matchAll(re)].map((m) => m[1]))].filter((z) => z !== b.postalCode!.slice(0, 5));
    if (wrong.length) warn(`The copy has a postcode that is not the client's (${wrong.join(", ")}); on file: ${b.postalCode}.`, { found: wrong, onFile: b.postalCode });
  }
  // The name, spelled the way the record spells it.
  const names = recordNames(client);
  if (names.length) {
    checked++;
    const exact = new Set(names);
    for (const n of names) {
      const re = new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"), "gi");
      const variants = [...new Set((text.match(re) ?? []).map((v) => v.replace(/\s+/g, " ")))].filter((v) => !exact.has(v));
      if (variants.length) warn(`The business name is spelled "${variants.join('", "')}" in the copy; the record has "${n}".`, { found: variants, onFile: n });
    }
  }
  if (!checked) return r.skip("business-facts", "the client's business facts are empty");
  if (clean) r.done("business-facts");
}

// ---- claims and the plain statement -------------------------------------------

// "only" is left out on purpose ("only takes an hour"); so is "since" on its own ("since 2020, prices rose").
const SUPERLATIVE = /\b(best|#\s?1|number one|no\.\s?1|top[- ]rated|award[- ]winning|leading|largest|fastest|premier|world[- ]class|guaranteed)\b/gi;
const SINCE_RE = /\b(?:founded|established|opened|in business|serving[^.]{0,40})\s+(?:in\s+|since\s+)((?:19|20)\d{2})\b/gi;
// Years of trading, not anybody's experience: "10 years of experience" is about a person or a job.
const YEARS_RE = /\b(\d{1,3})\+?\s+years?\s+in\s+business\b|\bin\s+business\s+for\s+(?:over\s+|more\s+than\s+|nearly\s+)?(\d{1,3})\s+years?\b|\bserving\b[^.]{0,40}?\bfor\s+(?:over\s+|more\s+than\s+|nearly\s+)?(\d{1,3})\s+years?\b/gi;

function sentencesOf(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

function factStatement(input: PlacementCheckInput, r: Acc, text: string): void {
  const { client, kit } = input;
  const now = new Date(input.now ?? Date.now()).getUTCFullYear();
  let clean = true;
  const warn = (m: string, d?: Record<string, unknown>) => {
    clean = false;
    r.warn("fact-statement", m, d);
  };
  let ran = false;
  // Dates and years in business against the record.
  const claimed = [...text.matchAll(SINCE_RE)].map((m) => Number(m[1]));
  const years = [...text.matchAll(YEARS_RE)].map((m) => Number(m[1] ?? m[2] ?? m[3]));
  const founded = client?.business?.foundingDate ? Number(client.business.foundingDate.slice(0, 4)) : NaN;
  if (claimed.length || years.length) {
    ran = true;
    if (!Number.isFinite(founded)) warn("The copy states when the business started or how long it has traded, but no founding date is on file. Add it to the client's record or remove the claim.", { claimed, years });
    else {
      for (const y of claimed) if (y !== founded) warn(`The copy says the business started in ${y}; the record says ${founded}.`, { claimed: y, onFile: founded });
      for (const n of years) if (Math.abs(now - founded - n) > 1) warn(`The copy says ${n} years; the record's founding date (${founded}) makes it ${now - founded}.`, { claimed: n, onFile: now - founded });
    }
  }
  // Claims nothing supports.
  const sup = [...new Set((text.match(SUPERLATIVE) ?? []).map((s) => s.toLowerCase()))];
  if (sup.length) {
    ran = true;
    warn(`The copy makes claims that need evidence ("${sup.join('", "')}"). Keep each one only if it can be shown.`, { claims: sup });
  }
  // A plain statement of who the business is: its name with WHAT it does and WHERE, in one sentence.
  if (client) {
    const brand = nameMatchers(client);
    const where = [client.business?.addressLocality, ...(client.cities ?? [])].map((c) => norm(c ?? "")).filter(Boolean);
    const what = (client.serviceTerms ?? []).map(norm).filter(Boolean);
    if (brand.length && where.length && what.length) {
      ran = true;
      // Matches from the start of a word, so "window tint" is in "window tinting" (as enrich.ts matches terms).
      const has = (n: string, list: string[]) => list.some((w) => n.includes(` ${w}`));
      const candidates = [...sentencesOf(text), ...(kit.link?.sentence ? [kit.link.sentence] : [])];
      const ok = candidates.some((s) => {
        const n = ` ${norm(s)} `;
        return has(n, brand) && has(n, what) && has(n, where);
      });
      if (!ok) warn("No sentence says plainly who the business is: its name with what it does and where (for example “Acme Tint is a window tint shop in Naples”). Add one.", { names: brand.slice(0, 3) });
    } else if (!ran) {
      const missing = [!brand.length && "a name", !what.length && "service terms", !where.length && "a city"].filter(Boolean).join(", ");
      r.skip("fact-statement", `the client record lacks ${missing}`);
    }
  } else if (!ran) r.skip("fact-statement", "no client facts given");
  if (ran && clean) r.done("fact-statement");
}

// ---- reused copy and vendor networks -------------------------------------------

/** Placements for one client on the same vendor network in one month, from this many. */
export const NETWORK_WARN_AT = 3;

function footprint(input: PlacementCheckInput, r: Acc, text: string): void {
  const { kit, others, planItem, peers } = input;
  if (!others && !peers) return r.skip("footprint", "no other kits, releases or placements to compare with");
  let clean = true;
  let compared = 0;
  const mine = shingles(text);
  if (others) {
    if (!mine.size) r.skip("footprint", `the copy is under ${SHINGLE_SIZE} words`);
    else {
      const hits: { id: string; kind: string; label?: string; similarity: number; sameClient: boolean; sameVendor: boolean }[] = [];
      for (const o of others) {
        if (o.id === kit.id) continue;
        const theirs = shingles(o.text);
        if (!theirs.size) continue;
        compared++;
        const s = jaccard(mine, theirs);
        if (s >= SIMILAR_AT) {
          hits.push({
            id: o.id,
            kind: o.kind,
            label: o.label,
            similarity: Math.round(s * 1000) / 1000,
            sameClient: o.projectId === kit.projectId,
            sameVendor: !!(planItem?.vendorId && o.vendorId === planItem.vendorId) || !!(planItem?.vendorDomain && o.vendorDomain === planItem.vendorDomain),
          });
        }
      }
      if (hits.length) {
        clean = false;
        hits.sort((a, b) => b.similarity - a.similarity);
        const top = hits[0];
        const where = !top.sameClient ? "another client's" : top.sameVendor ? "an earlier article for the same vendor" : "another of this client's";
        r.warn(
          "footprint",
          `${Math.round(top.similarity * 100)}% of this copy matches ${where} ${top.kind}${top.label ? ` (${top.label})` : ""}${hits.length > 1 ? `, and ${hits.length - 1} more` : ""}. Reusing an article leaves a footprint; write this one fresh.`,
          { threshold: SIMILAR_AT, matches: hits.slice(0, 10) },
        );
      }
    }
  }
  // Three or more placements a month from one seller, marketplace or network is a pattern.
  if (peers && planItem?.network) {
    compared++;
    const same = peers.filter((p) => p.id !== planItem.id && p.projectId === kit.projectId && p.month === planItem.month && p.network === planItem.network);
    if (same.length + 1 >= NETWORK_WARN_AT) {
      clean = false;
      r.warn("footprint", `${same.length + 1} of this client's placements in ${planItem.month} are on one network (${planItem.network}). Spread them across unrelated sellers.`, { network: planItem.network, month: planItem.month, count: same.length + 1, limit: NETWORK_WARN_AT - 1 });
    }
  }
  if (!compared) {
    if (!r.notChecked.some((n) => n.check === "footprint")) r.skip("footprint", "no other kits or releases in the vault to compare with, and no vendor network on this link");
    return;
  }
  if (clean) r.done("footprint");
}

// ---- the run -----------------------------------------------------------------

class Acc {
  findings: CheckFinding[] = [];
  passed: CheckName[] = [];
  notChecked: { check: CheckName; reason: string }[] = [];
  warn(check: CheckName, message: string, detail?: Record<string, unknown>) {
    this.findings.push({ check, level: "warning", message, ...(detail ? { detail } : {}) });
  }
  done(check: CheckName) {
    this.passed.push(check);
  }
  skip(check: CheckName, reason: string) {
    this.notChecked.push({ check, reason });
  }
}

/** The text that goes out, as plain text: read from the HTML when there is one, else the stored copyText. */
export function kitCopy(kit: Partial<PlacementKit>): string {
  // The HTML is what goes to the vendor, so the text judged is always read from it.
  return kit.copyHtml?.trim() ? htmlToText(kit.copyHtml) : (kit.copyText ?? "").trim();
}

/**
 * Run the pre-order checks. Deterministic and side-effect free. `canOrder` is
 * false only when a hard block stands; warnings never stop an order.
 */
export function runPlacementChecks(input: PlacementCheckInput): PlacementCheckResult {
  const text = kitCopy(input.kit);
  const r = new Acc();
  const blocks = hardBlocks(input);
  for (const name of ["agency-name", "author", "disavow"] as const) if (!blocks.some((b) => b.check === name)) r.done(name);
  anchorMix(input, r);
  targetPage(input, r);
  businessFacts(input, r, text);
  factStatement(input, r, text);
  footprint(input, r, text);
  const warnings = r.findings;
  return {
    findings: [...blocks, ...warnings],
    blocks,
    warnings,
    passed: r.passed,
    notChecked: r.notChecked,
    canOrder: blocks.length === 0,
  };
}

/**
 * The blocks the SERVER refuses to store at all (agency name, disavow, an author
 * who isn't saved, a byline that isn't the author, a byline with no author behind
 * it). A kit with one of these can't even be saved as a draft. The only block
 * that is still storable is "no author yet", which just stops the order.
 */
export function storageBlocks(res: Pick<PlacementCheckResult, "blocks">): CheckFinding[] {
  return res.blocks.filter((b) => ["agency-name", "disavow", "author-not-saved", "byline-mismatch"].includes(String(b.detail?.code)));
}

/** Headline for a result, for lists. */
export function checksSummary(res: Pick<PlacementCheckResult, "blocks" | "warnings" | "notChecked">): string {
  if (res.blocks.length) return `Blocked: ${res.blocks.length} hard rule${res.blocks.length > 1 ? "s" : ""}${res.warnings.length ? `, ${res.warnings.length} warning${res.warnings.length > 1 ? "s" : ""}` : ""}`;
  if (res.warnings.length) return `${res.warnings.length} warning${res.warnings.length > 1 ? "s" : ""}, can be ordered`;
  return res.notChecked.length ? `No problems found (${res.notChecked.length} check${res.notChecked.length > 1 ? "s" : ""} could not run)` : "All checks passed";
}
