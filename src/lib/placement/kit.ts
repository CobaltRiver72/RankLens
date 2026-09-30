// ---------------------------------------------------------------------------
// Round 7 (Session B): the placement kit and the client's author profiles.
//
// A kit is everything that goes out for one link plan item: the article (text
// and HTML), the link and where it sits, the images with alt text, and the
// author. There is one kit per link plan item, with a deterministic id, so
// creating it twice is the same kit. Authors are picked from the client's saved
// list (AuthorProfile), so every placement shows the same name and the same
// bio; nothing here invents a person or a social profile.
//
// Pure builders: no database, no network. Shared by the app and the MCP.
// Checks live in checks.ts; the server's copy of the hard rules is guards.ts.
// ---------------------------------------------------------------------------

import type { AuthorProfile, CheckFinding, FileRef, KitImage, PlacementKit, PlacementVersion } from "./types.ts";
import { checksSummary, decodeEntities, htmlLinks, htmlToText, pageId, runPlacementChecks, wordsOf } from "./checks.ts";
import type { PlacementCheckInput, PlacementCheckResult } from "./checks.ts";

/** "claude" for rows written through the MCP, "operator" for the app (see provenance.ts). */
type Actor = string;

/** One kit per link plan item. */
export const kitId = (linkPlanItemId: string) => `kit|${linkPlanItemId}`;

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

/** One profile per name per client, so saving the same person twice is the same profile. */
export const authorProfileId = (projectId: string, name: string) => `ap|${projectId}|${slug(name)}`;

export const countWords = (text: string) => wordsOf(text).length;

// ---- where the link sits -----------------------------------------------------

export interface LinkPosition {
  found: boolean;
  /** 1-based, among the article's paragraphs. */
  paragraph?: number;
  /** The sentence around the anchor. */
  sentence?: string;
  /** The anchor as it reads in the copy. */
  anchorText?: string;
}

/** Find the link to `targetUrl` in the article HTML: its paragraph number and the sentence around it. */
export function locateLink(copyHtml: string, targetUrl: string): LinkPosition {
  const want = pageId(targetUrl);
  const blocks = copyHtml.split(/<\/\s*(?:p|div|h[1-6]|li|blockquote)\s*>/i).filter((b) => htmlToText(b).length > 0);
  for (let i = 0; i < blocks.length; i++) {
    const re = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(blocks[i]))) {
      const href = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[1]);
      if (!href || pageId(decodeEntities((href[2] ?? href[3] ?? href[4] ?? "").trim())) !== want) continue;
      const anchorText = htmlToText(m[2]).replace(/\s+/g, " ");
      const marker = "\u0000";
      const flat = htmlToText(blocks[i].slice(0, m.index) + marker + blocks[i].slice(m.index + m[0].length)).replace(/\s+/g, " ");
      const pos = flat.indexOf(marker);
      const sentences = flat.split(/(?<=[.!?])\s+/);
      let at = 0;
      let sentence = flat;
      for (const s of sentences) {
        if (pos < at + s.length + 1) {
          sentence = s;
          break;
        }
        at += s.length + 1;
      }
      return { found: true, paragraph: i + 1, sentence: sentence.replace(marker, anchorText).trim(), anchorText };
    }
  }
  return { found: false };
}

// ---- building a kit ----------------------------------------------------------

export interface KitInput {
  projectId: string;
  linkPlanItemId: string;
  title: string;
  /** The article as HTML. Either this or copyText. */
  copyHtml?: string;
  copyText?: string;
  anchorText: string;
  anchorType?: string;
  targetUrl: string;
  authorProfileId?: string;
  byline?: string;
  images?: KitImage[];
  extraLinks?: { url: string; anchor: string; rel?: string }[];
  evidence?: string;
  dedupeKey?: string;
}

/** Text from whichever of HTML / text was given; the HTML from the text when only that was given. */
export function copyBoth(copyHtml?: string, copyText?: string): { copyHtml: string; copyText: string } {
  const html = copyHtml?.trim() ?? "";
  const text = copyText?.trim() ?? "";
  if (html) return { copyHtml: html, copyText: text || htmlToText(html) };
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return { copyHtml: text ? text.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("\n") : "", copyText: text };
}

function derived(k: Pick<PlacementKit, "copyHtml" | "copyText" | "link">): Pick<PlacementKit, "wordCount" | "link"> {
  const pos = k.copyHtml ? locateLink(k.copyHtml, k.link.targetUrl) : { found: false as const };
  return {
    wordCount: countWords(k.copyText),
    link: { ...k.link, ...(pos.found ? { paragraph: pos.paragraph, sentence: pos.sentence } : { paragraph: undefined, sentence: undefined }) },
  };
}

export function buildKit(input: KitInput, now: number, actor: Actor): PlacementKit {
  const { copyHtml, copyText } = copyBoth(input.copyHtml, input.copyText);
  const base = {
    copyHtml,
    copyText,
    link: { anchorText: input.anchorText.trim(), ...(input.anchorType ? { anchorType: input.anchorType } : {}), targetUrl: input.targetUrl.trim() },
  };
  return {
    id: kitId(input.linkPlanItemId),
    projectId: input.projectId,
    linkPlanItemId: input.linkPlanItemId,
    title: input.title.trim(),
    copyText,
    copyHtml,
    ...derived(base),
    ...(input.extraLinks?.length ? { extraLinks: input.extraLinks } : {}),
    images: input.images ?? [],
    ...(input.authorProfileId ? { authorProfileId: input.authorProfileId } : {}),
    ...(input.byline ? { byline: input.byline.trim() } : {}),
    status: "draft",
    evidence: input.evidence,
    dedupeKey: input.dedupeKey,
    createdBy: actor,
    updatedBy: actor,
    createdAt: now,
    updatedAt: now,
  };
}

export interface KitPatch {
  title?: string;
  copyHtml?: string;
  copyText?: string;
  anchorText?: string;
  anchorType?: string;
  targetUrl?: string;
  authorProfileId?: string | null;
  byline?: string | null;
  images?: KitImage[];
  extraLinks?: { url: string; anchor: string; rel?: string }[];
  status?: PlacementKit["status"];
  evidence?: string;
}

/**
 * A kit with a change applied. Anything that changes the copy, link or author
 * drops the stored findings (they were for different content) and puts the kit
 * back to draft, unless the kit has already been sent: then it is refused,
 * because the sent version is a record; the change belongs in a new kit.
 */
export function patchKit(cur: PlacementKit, patch: KitPatch, now: number, actor: Actor): PlacementKit {
  const content = ["title", "copyHtml", "copyText", "anchorText", "anchorType", "targetUrl", "authorProfileId", "byline", "images", "extraLinks"] as const;
  const touches = content.some((f) => patch[f] !== undefined);
  if (cur.status === "sent" && touches) throw new Error("This kit has been sent. What was sent is a record and can't be edited; make a new kit for a changed version.");
  let copyHtml = cur.copyHtml;
  let copyText = cur.copyText;
  if (patch.copyHtml !== undefined || patch.copyText !== undefined) {
    const b = copyBoth(patch.copyHtml ?? (patch.copyText !== undefined ? undefined : cur.copyHtml), patch.copyText ?? (patch.copyHtml !== undefined ? undefined : cur.copyText));
    copyHtml = b.copyHtml;
    copyText = b.copyText;
  }
  const link = {
    ...cur.link,
    ...(patch.anchorText !== undefined ? { anchorText: patch.anchorText.trim() } : {}),
    ...(patch.anchorType !== undefined ? { anchorType: patch.anchorType } : {}),
    ...(patch.targetUrl !== undefined ? { targetUrl: patch.targetUrl.trim() } : {}),
  };
  const next: PlacementKit = {
    ...cur,
    ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
    copyHtml,
    copyText,
    ...derived({ copyHtml, copyText, link }),
    ...(patch.images !== undefined ? { images: patch.images } : {}),
    ...(patch.extraLinks !== undefined ? { extraLinks: patch.extraLinks } : {}),
    ...(patch.evidence !== undefined ? { evidence: patch.evidence } : {}),
    updatedBy: actor,
    updatedAt: now,
  };
  if (patch.authorProfileId !== undefined) {
    if (patch.authorProfileId === null) delete next.authorProfileId;
    else next.authorProfileId = patch.authorProfileId;
  }
  if (patch.byline !== undefined) {
    if (patch.byline === null || !patch.byline.trim()) delete next.byline;
    else next.byline = patch.byline.trim();
  }
  if (touches) {
    delete next.findings;
    delete next.checkedAt;
    next.status = "draft";
  }
  if (patch.status) next.status = patch.status;
  return next;
}

/** The kit with the result of a check run stored on it. A blocked kit is never "ready". */
export function withChecks(kit: PlacementKit, result: PlacementCheckResult, now: number): PlacementKit {
  const next: PlacementKit = { ...kit, findings: result.findings as CheckFinding[], checkedAt: now, updatedAt: now };
  if (!result.canOrder && next.status === "ready") next.status = "draft";
  return next;
}

/** Check a kit and store the result on it, in one step. */
export function checkKit(kit: PlacementKit, ctx: Omit<PlacementCheckInput, "kit">, now: number): { kit: PlacementKit; result: PlacementCheckResult; summary: string } {
  const result = runPlacementChecks({ ...ctx, kit, now: ctx.now ?? now });
  return { kit: withChecks(kit, result, now), result, summary: checksSummary(result) };
}

/**
 * Whether a kit may be marked ready / sent. Hard blocks stop it; warnings do
 * not. Also requires the kit to have been checked since its last edit.
 */
export function readiness(kit: PlacementKit, result: PlacementCheckResult): { ok: boolean; reasons: string[] } {
  const reasons = result.blocks.map((b) => b.message);
  if (!kit.copyText.trim()) reasons.push("The kit has no copy yet.");
  if (!kit.link.anchorText || !kit.link.targetUrl) reasons.push("The kit has no link.");
  return { ok: reasons.length === 0, reasons };
}

// ---- the Sent version ---------------------------------------------------------

export const sentVersionId = (kitId: string) => `pv|sent|${kitId}`;

/**
 * The record of what went to the vendor: the copy and every link in it, as they
 * were. Session D diffs the Live version against this one.
 */
export function sentVersionFor(kit: PlacementKit, now: number, actor: Actor): PlacementVersion {
  return {
    id: sentVersionId(kit.id),
    projectId: kit.projectId,
    kitId: kit.id,
    linkPlanItemId: kit.linkPlanItemId,
    kind: "sent",
    capturedAt: now,
    title: kit.title,
    copyText: kit.copyText,
    copyHtml: kit.copyHtml,
    links: htmlLinks(kit.copyHtml).map((l) => ({ href: l.href, anchor: l.text, rel: l.rel })),
    createdBy: actor,
    updatedBy: actor,
    createdAt: now,
    updatedAt: now,
  };
}

// ---- pressure from the rest of the plan ---------------------------------------

/** Plan statuses whose link is (or will be) on the page, as the anchor_plan_check counts them. */
const COUNTING = new Set(["planned", "ordered", "live", "verified"]);

export interface PlanRow {
  id: string;
  projectId: string;
  month: string;
  targetPage: string;
  anchorType?: string;
  status: string;
  liveUrl?: string;
}

/**
 * The plan's other links to the same page: how many are on their way (and how
 * many of those are exact), and how many exact ones are in this item's month.
 * `imported` are page ids of live URLs already in the backlink data, so a link
 * the backlinks already carry is not counted twice.
 */
export function planPressure(items: readonly PlanRow[], item: Pick<PlanRow, "id" | "projectId" | "month" | "targetPage">, imported: ReadonlySet<string> = new Set()) {
  const page = pageId(item.targetPage);
  let plannedTotal = 0;
  let plannedExact = 0;
  let exactThisMonth = 0;
  for (const i of items) {
    if (i.id === item.id || i.projectId !== item.projectId || pageId(i.targetPage) !== page || !COUNTING.has(i.status)) continue;
    const exact = i.anchorType === "exact";
    if (exact && i.month === item.month) exactThisMonth++;
    if (i.liveUrl && imported.has(pageId(i.liveUrl))) continue;
    plannedTotal++;
    if (exact) plannedExact++;
  }
  return { plannedTotal, plannedExact, exactThisMonth };
}

// ---- the copy buttons --------------------------------------------------------

export interface CopyField {
  key: string;
  label: string;
  value: string;
}

/** The text of the author block, the same wherever this person is used. */
export function authorBlock(p: Pick<AuthorProfile, "name" | "bio">): string {
  return [p.name, p.bio].filter(Boolean).join("\n");
}

/** Every field a person pastes into a vendor's order form, each with its own copy button. Empty ones are left out. */
export function copyFields(kit: PlacementKit, profile?: Pick<AuthorProfile, "name" | "bio" | "socials"> | null): CopyField[] {
  const out: CopyField[] = [
    { key: "title", label: "Title", value: kit.title },
    { key: "copyText", label: "Article (text)", value: kit.copyText },
    { key: "copyHtml", label: "Article (HTML)", value: kit.copyHtml },
    { key: "anchor", label: "Anchor text", value: kit.link.anchorText },
    { key: "target", label: "Target URL", value: kit.link.targetUrl },
    { key: "sentence", label: "Sentence with the link", value: kit.link.sentence ?? "" },
  ];
  if (profile) {
    out.push({ key: "byline", label: "Byline", value: kit.byline || profile.name }, { key: "authorName", label: "Author name", value: profile.name }, { key: "authorBio", label: "Author bio", value: profile.bio });
    profile.socials.forEach((s, i) => out.push({ key: `social${i}`, label: `Author ${s.network ?? "profile"}`, value: s.url }));
  } else if (kit.byline) out.push({ key: "byline", label: "Byline", value: kit.byline });
  kit.images.forEach((im, i) => {
    out.push({ key: `image${i}Alt`, label: `Image ${i + 1} alt text`, value: im.alt });
    if (im.caption) out.push({ key: `image${i}Caption`, label: `Image ${i + 1} caption`, value: im.caption });
    if (im.source) out.push({ key: `image${i}Source`, label: `Image ${i + 1} source`, value: im.source });
  });
  (kit.extraLinks ?? []).forEach((l, i) => out.push({ key: `extra${i}`, label: `Other link ${i + 1}`, value: `${l.anchor} → ${l.url}` }));
  return out.filter((f) => f.value.trim());
}

// ---- author profiles ---------------------------------------------------------

export interface SocialInput {
  url: string;
  network?: string;
  /** How it was confirmed this is the person's own profile. Required: a profile is never guessed. */
  evidence: string;
}

export interface AuthorInput {
  projectId: string;
  name: string;
  bio: string;
  headshot?: FileRef | null;
  socials?: SocialInput[];
  evidence?: string;
  archived?: boolean;
}

/** Throws when a social profile has no evidence or isn't an http(s) URL. */
export function validSocials(socials: readonly SocialInput[] | undefined, now: number): AuthorProfile["socials"] {
  return (socials ?? []).map((s) => {
    let u: URL;
    try {
      u = new URL(s.url.trim());
    } catch {
      throw new Error(`"${s.url}" is not a URL.`);
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error(`"${s.url}" is not a web address.`);
    if (!s.evidence?.trim()) throw new Error(`The profile ${s.url} needs evidence that it is this person's own (for example the link to it from the client's website). Profiles are never guessed.`);
    return { url: u.toString(), ...(s.network ? { network: s.network } : {}), evidence: s.evidence.trim(), confirmedAt: now };
  });
}

export function buildAuthorProfile(input: AuthorInput, cur: AuthorProfile | undefined, now: number, actor: Actor, meta: { evidence?: string; dedupeKey?: string } = {}): AuthorProfile {
  const name = input.name.trim();
  if (!name) throw new Error("An author needs a name.");
  const id = cur?.id ?? authorProfileId(input.projectId, name);
  const next: AuthorProfile = {
    ...(cur ?? { createdAt: now, createdBy: actor }),
    id,
    projectId: input.projectId,
    name,
    bio: input.bio.trim(),
    socials: input.socials ? validSocials(input.socials, now) : cur?.socials ?? [],
    updatedAt: now,
    updatedBy: actor,
  };
  if (input.headshot !== undefined) {
    if (input.headshot === null) delete next.headshot;
    else next.headshot = input.headshot;
  }
  if (input.evidence !== undefined) next.evidence = input.evidence.trim() || undefined;
  if (input.archived !== undefined) next.archived = input.archived || undefined;
  if (meta.evidence) next.evidence = next.evidence ?? meta.evidence;
  if (meta.dedupeKey) next.dedupeKey = meta.dedupeKey;
  return next;
}

/** The client's profiles that can be picked: not archived. */
export const pickableProfiles = (profiles: readonly AuthorProfile[], projectId: string) =>
  profiles.filter((p) => p.projectId === projectId && !p.archived).sort((a, b) => a.name.localeCompare(b.name));
