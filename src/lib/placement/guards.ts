// ---------------------------------------------------------------------------
// Round 7's HARD rules — nothing can override them (docs/ROUND-7-PLAN.md):
//   1. the agency's name or domain (Shop Positioner, shoppositioner.com, any
//      case or spacing) never appears in a placement or release: not in the
//      copy, the byline, an image's alt text or caption, or a link;
//   2. a kit's author is one of the client's saved AuthorProfiles, and a link
//      cannot be ordered without one;
//   3. no disavow, anywhere;
//   4. an approved press release's copy never changes (a change is a new
//      version with its own approval).
//
// Pure and dependency-free: the app runs it before saving, the MCP before
// writing, and the SERVER on every vault write (patch and whole-vault save),
// so no path skips it. The other pre-order checks (anchor mix, NAP, fact
// statement, footprint) are warnings and live in checks.ts (Session B).
// ---------------------------------------------------------------------------

import type { AuthorProfile, PlacementKit, PrRelease } from "./types.ts";
import { PR_LOCKED_FIELDS, PR_LOCKED_STATUSES } from "./types.ts";
import { isCleanHtml } from "../html/sanitize.ts";

/** "shoppositioner", "Shop Positioner", "shop-positioner", "shoppositioner.com", "SHOP.POSITIONER". */
// Any run of up to 3 non-letters between the words: spaces, dots, dashes, em dashes, middle dots, slashes.
export const AGENCY_RE = /shop[^\p{L}\p{N}]{0,3}positioner/iu;
export const DISAVOW_RE = /disavow/i;

const folded = (s: string) => readable(s).normalize("NFKC");

/**
 * The code of the hard rule a text breaks ("agency-name" | "disavow"), or null. Reads the text the way a browser would (tags
 * dropped, hidden characters and look-alikes folded, percent-escapes decoded), so "Shop<b></b>Positioner" does not slip through.
 * Used by the LinkMap guard (server/lmGuard.mjs) and by Decisions before anything LinkMap said is written.
 */
export function ruleBrokenBy(text: unknown): "agency-name" | "disavow" | null {
  const t = String(text ?? "");
  if (!t) return null;
  const variants = [t, folded(t), folded(t).replace(/[\u200B-\u200F\u2060\uFEFF]/g, "")];
  let decoded: string | null = null;
  try {
    decoded = decodeURIComponent(t);
  } catch {
    /* not percent-encoded */
  }
  if (decoded && decoded !== t) variants.push(decoded, folded(decoded));
  for (const v of variants) {
    if (AGENCY_RE.test(v)) return "agency-name";
    if (DISAVOW_RE.test(v)) return "disavow";
  }
  return null;
}

export interface GuardViolation {
  table: "placementKit" | "prRelease" | "authorProfile" | "linkPlanItem" | "workItem";
  id: string;
  code: "agency-name" | "disavow" | "author-not-saved" | "author-required" | "byline-mismatch" | "pr-locked" | "unsafe-html";
  message: string;
  /** Where it was found, when it is a text rule. */
  field?: string;
}

type Row = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Every piece of text in a kit that goes out, with where it came from. */
function kitTexts(k: Partial<PlacementKit>): [string, string][] {
  const out: [string, string][] = [
    ["title", str(k.title)],
    ["copyText", str(k.copyText)],
    ["copyHtml", str(k.copyHtml)],
    ["byline", str(k.byline)],
    ["metaTitle", str(k.metaTitle)],
    ["metaDescription", str(k.metaDescription)],
    ["link.anchorText", str(k.link?.anchorText)],
    ["link.targetUrl", str(k.link?.targetUrl)],
    ["link.sentence", str(k.link?.sentence)],
  ];
  (k.extraLinks ?? []).forEach((l, i) => out.push([`extraLinks[${i}].url`, str(l?.url)], [`extraLinks[${i}].anchor`, str(l?.anchor)]));
  (k.images ?? []).forEach((im, i) => out.push([`images[${i}].alt`, str(im?.alt)], [`images[${i}].caption`, str(im?.caption)], [`images[${i}].source`, str(im?.source)], [`images[${i}].license`, str(im?.license)]));
  return out;
}

function prTexts(r: Partial<PrRelease>): [string, string][] {
  const out: [string, string][] = [
    ["headline", str(r.headline)],
    ["subheadline", str(r.subheadline)],
    ["dateline", str(r.dateline)],
    ["body", str(r.body)],
    ["bodyHtml", str(r.bodyHtml)],
    ["boilerplate", str(r.boilerplate)],
    ["contact", str(r.contact)],
  ];
  (r.links ?? []).forEach((l, i) => out.push([`links[${i}].url`, str(l?.url)], [`links[${i}].anchor`, str(l?.anchor)]));
  out.push(["targetKeyword", str(r.targetKeyword)], ["focusService", str(r.focusService)], ["focusCity", str(r.focusCity)]);
  (r.images ?? []).forEach((im, i) => out.push([`images[${i}].alt`, str(im?.alt)], [`images[${i}].caption`, str(im?.caption)], [`images[${i}].source`, str(im?.source)], [`images[${i}].license`, str(im?.license)]));
  return out;
}

function profileTexts(p: Partial<AuthorProfile>): [string, string][] {
  const out: [string, string][] = [
    ["name", str(p.name)],
    ["bio", str(p.bio)],
  ];
  (p.socials ?? []).forEach((s, i) => out.push([`socials[${i}].url`, str(s?.url)]));
  return out;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", shy: "", zwj: "", zwnj: "", ensp: " ", emsp: " ", thinsp: " ", hyphen: "-", dash: "-", ndash: "-", mdash: "-", period: ".", lowbar: "_", sol: "/", colon: ":" };

/**
 * Tags out, their attribute values (href, src, alt, title) kept as text, the way a
 * browser reads them: a '<' opens a tag only when a letter, '/', '!' or '?' follows
 * (otherwise it is plain text, as in "5 < 6"), and the tag runs to the next '>'.
 * A stray '<' used to open a "tag" too, so "< Shop<b></b>Positioner" lost its
 * "Shop" inside a made-up tag and the agency's name got through.
 *
 * One pass: replacing /<[^>]*>/g re-scans to the end of the text from every '<'
 * that has no '>' after it, so a few hundred kilobytes of '<' held the server
 * for minutes (this runs on every vault write).
 */
export function dropTags(t: string, anyTag = false): string {
  const out: string[] = [];
  const opensTag = (at: number) => {
    if (anyTag) return true;
    const c = t.charCodeAt(at + 1);
    return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 47 || c === 33 || c === 63;
  };
  let i = 0;
  let gt = -2; // the next '>' at or after the last tag's '<', found once: with none left, never searched for again
  for (;;) {
    let lt = t.indexOf("<", i);
    while (lt !== -1 && !opensTag(lt)) lt = t.indexOf("<", lt + 1);
    if (lt === -1) break;
    if (gt !== -1 && gt <= lt) gt = t.indexOf(">", lt + 1);
    if (gt === -1) break;
    out.push(t.slice(i, lt));
    const vals = [...t.slice(lt, gt + 1).matchAll(/=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
    if (vals.length) out.push(` ${vals.join(" ")} `);
    i = gt + 1;
  }
  out.push(t.slice(i));
  return out.join("");
}

/**
 * The text as a reader (or a crawler) would see it, so markup can't hide a
 * banned word: tags out ("Shop<b></b>Positioner"), entities decoded
 * ("shop&shy;positioner", "dis&#97;vow"), percent-escapes decoded
 * ("shop%70ositioner.com"), invisible characters (soft hyphen, zero-width,
 * BOM, word joiner) removed. Decoded twice, for double-encoding.
 */
export function readable(text: string, anyTag = false): string {
  let t = text;
  for (let pass = 0; pass < 2; pass++) {
    t = dropTags(t, anyTag)
      .replace(/&#x([0-9a-f]{1,6});?/gi, (_, h) => safeChar(parseInt(h, 16)))
      .replace(/&#(\d{1,7});?/g, (_, d) => safeChar(parseInt(d, 10)))
      .replace(/&([a-z]+);?/gi, (m, n) => NAMED[n.toLowerCase()] ?? m)
      // A run of escapes is UTF-8, as a browser reads a link ("%E2%80%8B" is one zero-width space).
      .replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
        try {
          return decodeURIComponent(run);
        } catch {
          return run.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
        }
      });
  }
  return foldLookalikes(t.replace(/[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ""));
}

/** Cyrillic and Greek letters that look like the Latin ones in the banned words, read as those. */
const LOOKALIKE: Record<string, string> = { "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "ѕ": "s", "і": "i", "һ": "h", "ν": "v", "ο": "o", "ρ": "p", "ι": "i", "α": "a", "ѡ": "w", "ԝ": "w", "А": "A", "Е": "E", "О": "O", "Р": "P", "С": "C", "Ѕ": "S", "І": "I", "Н": "H", "Ο": "O", "Ρ": "P", "Ι": "I", "Α": "A" };
const LOOKALIKE_RE = new RegExp(`[${Object.keys(LOOKALIKE).join("")}]`, "g");
function foldLookalikes(t: string): string {
  // NFKC turns full-width and other compatibility forms ("ｓｈｏｐ") into plain letters.
  return t.normalize("NFKC").replace(LOOKALIKE_RE, (c) => LOOKALIKE[c] ?? c);
}
function safeChar(cp: number): string {
  return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
}

function textRules(table: GuardViolation["table"], id: string, texts: [string, string][]): GuardViolation[] {
  const out: GuardViolation[] = [];
  // Raw and as read: either one containing the word is enough.
  // Read two ways: as a browser shows it (a '<' opens a tag only before a letter) and with every
  // '<…>' dropped, so "Shop<1>Positioner" or "dis<>avow" can't slip between the two readings.
  texts = texts.flatMap(([f, t]) => {
    const out: [string, string][] = [[f, t]];
    for (const r of new Set(t.includes("<") ? [readable(t), readable(t, true)] : [readable(t)])) if (r !== t) out.push([f, r]);
    return out;
  });
  const agency = texts.find(([, t]) => AGENCY_RE.test(t));
  if (agency) out.push({ table, id, code: "agency-name", field: agency[0], message: `The agency's name can never appear in a placement (found in ${agency[0]}). Remove it.` });
  const disavow = texts.find(([, t]) => DISAVOW_RE.test(t));
  if (disavow) out.push({ table, id, code: "disavow", field: disavow[0], message: `"Disavow" is not used anywhere (found in ${disavow[0]}).` });
  return out;
}

/** The hard rules for one kit, against the client's saved author profiles. */
export function kitViolations(kit: Partial<PlacementKit>, profiles: readonly Partial<AuthorProfile>[]): GuardViolation[] {
  const id = str(kit.id);
  const out = textRules("placementKit", id, kitTexts(kit));
  if (kit.authorProfileId) {
    const p = profiles.find((x) => x.id === kit.authorProfileId);
    if (!p || p.projectId !== kit.projectId || p.archived) {
      out.push({ table: "placementKit", id, code: "author-not-saved", message: "The author must be one of this client's saved author profiles." });
    } else if (kit.byline && p.name && !bylineMatches(kit.byline, p.name)) {
      out.push({ table: "placementKit", id, code: "byline-mismatch", field: "byline", message: `The byline "${kit.byline}" is not ${p.name}. A byline must be the saved author (optionally ", Role"), or left empty to use the profile's name.` });
    }
  } else if (kit.byline) {
    out.push({ table: "placementKit", id, code: "author-not-saved", field: "byline", message: "A byline needs a saved author profile behind it: pick the client's author." });
  }
  return out;
}

const normName = (s: string) => readable(s).toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N},&+\s]/gu, " ").replace(/\s+/g, " ").trim();

/**
 * Whether a printed byline names the saved author — and only them: the name
 * exactly, optionally "By …" before it and ", Role" after it. "Jane Doe and
 * John Roe", "Jane Doe & team", "Jane Doe with …" are not Jane Doe.
 */
export function bylineMatches(byline: string, profileName: string): boolean {
  const b = normName(byline).replace(/^(by|written by|words by|author)\s+/, "");
  const n = normName(profileName);
  if (!b || !n) return false;
  if (b === n) return true;
  if (!b.startsWith(`${n},`)) return false;
  const role = b.slice(n.length + 1).trim();
  return !!role && !/\b(and|with|plus)\b|[&+]/.test(role);
}

export function prViolations(r: Partial<PrRelease>): GuardViolation[] {
  return textRules("prRelease", str(r.id), prTexts(r));
}

export function profileViolations(p: Partial<AuthorProfile>): GuardViolation[] {
  return textRules("authorProfile", str(p.id), profileTexts(p));
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * An approved (or later) release whose locked copy — or the fact check it was
 * approved on — changed, or that was moved back to an unlocked status (which
 * would let the next write change the copy).
 */
export function prLockViolation(before: Partial<PrRelease> | null | undefined, after: Partial<PrRelease>): GuardViolation | null {
  if (!before || !PR_LOCKED_STATUSES.includes(before.status as never)) return null;
  const id = str(after.id);
  if (!PR_LOCKED_STATUSES.includes(after.status as never)) {
    return { table: "prRelease", id, code: "pr-locked", field: "status", message: `This release was approved; it can't go back to "${str(after.status)}". Make a new version and approve that.` };
  }
  const changed = [...PR_LOCKED_FIELDS, "factCheck" as const].filter((f) => !same(before[f], after[f]));
  if (!changed.length) return null;
  return { table: "prRelease", id, code: "pr-locked", field: changed[0], message: `This release was approved; its copy and fact check are locked (${changed.join(", ")} changed). Make a new version and approve that.` };
}

/** Link plan statuses that mean "gone to the vendor or beyond". */
const ORDERED = new Set(["ordered", "live", "verified", "wrong-target", "lost"]);

export interface GuardTables {
  placementKit?: Row[];
  prRelease?: Row[];
  authorProfile?: Row[];
  linkPlanItem?: Row[];
  workItem?: Row[];
}

/**
 * Every hard-rule violation a write would introduce. Only rows that are new or
 * changed are judged, so a rule added later never locks up saving over rows
 * that were already there.
 */
export function guardViolations(prev: GuardTables, next: GuardTables): GuardViolation[] {
  const byId = (rows: Row[] | undefined) => new Map((rows ?? []).map((r) => [str(r.id), r]));
  const changed = (table: keyof GuardTables) => {
    const before = byId(prev[table]);
    return (next[table] ?? []).filter((r) => !same(before.get(str(r.id)), r)).map((r) => ({ row: r, before: before.get(str(r.id)) ?? null }));
  };
  const profiles = (next.authorProfile ?? []) as Partial<AuthorProfile>[];
  const kits = (next.placementKit ?? []) as Partial<PlacementKit>[];
  const out: GuardViolation[] = [];
  // The editor's HTML is stored already sanitized (src/lib/html/sanitize.ts). A new or edited copy that is not is refused; one that
  // was already stored and did not change is left alone, so older rows never lock up saving something else on them.
  const unsafe = (table: "placementKit" | "prRelease", id: string, field: string): GuardViolation => ({ table, id, code: "unsafe-html", field, message: `The ${field} has HTML that is not allowed (scripts, event handlers, unsafe links or an embed from another site). Save it through the editor, or send it through the MCP, which cleans it.` });
  for (const { row } of changed("authorProfile")) out.push(...profileViolations(row as Partial<AuthorProfile>));
  for (const { row, before } of changed("placementKit")) {
    out.push(...kitViolations(row as Partial<PlacementKit>, profiles));
    if (row.copyHtml !== before?.copyHtml && !isCleanHtml(row.copyHtml)) out.push(unsafe("placementKit", str(row.id), "copyHtml"));
  }
  for (const { row, before } of changed("prRelease")) {
    out.push(...prViolations(row as Partial<PrRelease>));
    if (row.bodyHtml !== before?.bodyHtml && !isCleanHtml(row.bodyHtml)) out.push(unsafe("prRelease", str(row.id), "bodyHtml"));
    const lock = prLockViolation(before as Partial<PrRelease> | null, row as Partial<PrRelease>);
    if (lock) out.push(lock);
  }
  // The plain line a client reads in their report: never the agency's name, never "disavow".
  for (const { row } of changed("workItem")) {
    const line = str(row.clientLine);
    const code = line ? ruleBrokenBy(line) : null;
    if (code) out.push({ table: "workItem", id: str(row.id), code, field: "clientLine", message: code === "agency-name" ? "The agency's name can never appear in a client's report line (found in clientLine). Remove it." : "\"Disavow\" is not used anywhere (found in clientLine)." });
  }
  // Ordering a link that has a kit: the kit must pass the hard rules and name a saved author.
  for (const { row, before } of changed("linkPlanItem")) {
    if (!ORDERED.has(str(row.status)) || ORDERED.has(str(before?.status))) continue;
    const kit = kits.find((k) => k.linkPlanItemId === row.id);
    if (!kit) continue;
    const id = str(row.id);
    if (!kit.authorProfileId) {
      out.push({ table: "linkPlanItem", id, code: "author-required", message: "This link's kit has no author: pick one of the client's saved author profiles before ordering." });
    }
    for (const v of kitViolations(kit, profiles)) out.push({ ...v, table: "linkPlanItem", id, message: `Can't order: ${v.message}` });
  }
  return out;
}

export const GUARDED_TABLES = ["placementKit", "prRelease", "authorProfile", "linkPlanItem", "workItem"] as const;
