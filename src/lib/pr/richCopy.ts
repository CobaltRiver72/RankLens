// ---------------------------------------------------------------------------
// The editor's copy and the fields kept in step with it (docs/PR-EDITOR-PLAN.md, Storage).
//
//   PrRelease.bodyHtml   the editor's sanitized HTML: the source of truth when present
//   PrRelease.body       the plain text made from it (reports, the MCP's older answers, the checks read this)
//   PrRelease.links      the links in the HTML, plus the ones added by hand (`manual`, not in the text)
//   PrRelease.images     the pictures in the HTML (with their file reference), plus any added by hand
//
// A release made before the editor has no bodyHtml: it opens as paragraphs of its text, and its links are all "by hand".
// Placement kits do the same with copyHtml / copyText / extraLinks / images (kitLinks, kitImages below).
// Pure: the app, the MCP and the tests load it.
// ---------------------------------------------------------------------------
import { extractImages, extractLinks, htmlToPlain, textToHtml, type HtmlImage } from "../html/extract.ts";
import { sanitizeHtml } from "../html/sanitize.ts";
import type { FileRef, KitImage, PrRelease } from "../placement/types.ts";

export type PrLink = PrRelease["links"][number];

/** The HTML a release is edited and shown as: its bodyHtml, else paragraphs of its text. */
export function releaseHtml(r: Pick<PrRelease, "bodyHtml" | "body">): string {
  return r.bodyHtml?.trim() ? r.bodyHtml : textToHtml(r.body ?? "");
}

/** The links added by hand (not in the text). Before the editor, every stored link was one. */
export function manualLinksOf(r: Pick<PrRelease, "bodyHtml" | "links">): PrLink[] {
  const links = r.links ?? [];
  return r.bodyHtml?.trim() ? links.filter((l) => l.manual) : links.map((l) => ({ ...l, manual: true }));
}

const same = (a: PrLink, b: PrLink) => a.url === b.url && a.anchor === b.anchor;
/** A web link: a phone number or an email address in the text stays in the text but is not a link for the counts, the checks or the report. */
const isWeb = (url: string) => /^https?:\/\//i.test(url);

/** The links of a release: the ones in the HTML first (with rel, new tab and anchor type), then those added by hand that the text does not already carry. */
export function mergeLinks(html: string, manual: readonly PrLink[] = []): PrLink[] {
  const fromHtml: PrLink[] = extractLinks(html).filter((l) => isWeb(l.url)).map((l) => ({ url: l.url, anchor: l.anchor, ...(l.rel ? { rel: l.rel } : {}), ...(l.newTab ? { newTab: true } : {}), ...(l.anchorType ? { anchorType: l.anchorType } : {}) }));
  const extra = manual.filter((m) => m.url.trim() && !fromHtml.some((l) => same(l, m))).map((m) => ({ ...m, manual: true }));
  return [...fromHtml, ...extra];
}

const imageRow = (found: HtmlImage, file: FileRef): KitImage => ({
  file,
  alt: found.alt,
  ...(found.caption ? { caption: found.caption } : {}),
  ...(found.source ? { source: found.source } : {}),
  ...(found.license ? { license: found.license } : {}),
  ...(found.size ? { size: found.size } : {}),
  ...(found.align ? { align: found.align } : {}),
  ...(found.featured ? { featured: true } : {}),
});

/**
 * The images of a piece: the pictures in the HTML (each needs a file reference, from `known` or the stored list) and, kept as they
 * are, the stored images the previous HTML never carried (added by hand, or the featured image kept apart). A picture taken out of
 * the text leaves the list.
 */
export function mergeImages(html: string, stored: readonly KitImage[] = [], known: readonly FileRef[] = [], prevHtml = ""): KitImage[] {
  const files = new Map<string, FileRef>([...known, ...stored.map((i) => i.file)].map((f) => [f.sha256, f]));
  const prevShas = new Set(extractImages(prevHtml).map((i) => i.sha256).filter(Boolean));
  const out: KitImage[] = [];
  const seen = new Set<string>();
  for (const found of extractImages(html)) {
    const file = found.sha256 ? files.get(found.sha256) : undefined;
    if (!file || seen.has(file.sha256)) continue;
    seen.add(file.sha256);
    out.push(imageRow(found, file));
  }
  for (const im of stored) if (!seen.has(im.file.sha256) && !prevShas.has(im.file.sha256)) out.push(im);
  return out;
}

export interface RichPrCopy {
  bodyHtml: string;
  body: string;
  links: PrLink[];
  images: KitImage[];
}

/**
 * Everything a release stores for an editor's HTML: it is sanitized here (so every writer cleans it the same way), the text and
 * links are read from it, and the images are matched to their files.
 */
export function copyFromHtml(html: string, o: { manualLinks?: readonly PrLink[]; storedImages?: readonly KitImage[]; files?: readonly FileRef[]; prevHtml?: string } = {}): RichPrCopy {
  const bodyHtml = sanitizeHtml(html);
  return {
    bodyHtml,
    body: htmlToPlain(bodyHtml),
    links: mergeLinks(bodyHtml, o.manualLinks ?? []),
    images: mergeImages(bodyHtml, o.storedImages ?? [], o.files ?? [], o.prevHtml ?? ""),
  };
}

/** The copy fields of a patch, as the stored release needs them kept in step. */
interface RichFields {
  body?: string;
  bodyHtml?: string;
  links?: PrLink[];
  images?: KitImage[];
}

/**
 * Make a patch keep the release's copy in step with itself, whoever wrote it (the editor, the MCP, a test):
 *  - bodyHtml in the patch is sanitized, and the text, links and images are read from it;
 *  - plain `body` text that differs from what the current HTML says replaces the HTML with paragraphs (so the two never disagree);
 *  - `links` or `images` alone (by hand) are merged with those already in the HTML.
 * Anything else is returned as it came.
 */
export function normalizeRichPatch<P extends RichFields>(base: Pick<PrRelease, "body" | "bodyHtml" | "links" | "images"> | null, patch: P): P {
  let html: string | undefined = patch.bodyHtml;
  if (html === undefined && patch.body !== undefined && base?.bodyHtml?.trim() && patch.body.trim() !== base.body.trim()) html = textToHtml(patch.body);
  if (html === undefined && (patch.links !== undefined || patch.images !== undefined) && base?.bodyHtml?.trim()) html = base.bodyHtml;
  if (html === undefined) return patch;
  const copy = copyFromHtml(html, {
    manualLinks: patch.links ?? (base ? manualLinksOf(base) : []),
    storedImages: patch.images ?? base?.images ?? [],
    files: base?.images.map((i) => i.file) ?? [],
    prevHtml: base ? releaseHtml(base) : "",
  });
  // Only the links were given and the text is unchanged: leave the text fields as they were.
  const textGiven = patch.bodyHtml !== undefined || (patch.body !== undefined && base?.bodyHtml?.trim() && patch.body.trim() !== base.body.trim());
  return { ...patch, ...(textGiven ? { bodyHtml: copy.bodyHtml, body: copy.body } : {}), links: copy.links, images: copy.images };
}

// ---- placement kits: the same, with the kit's own fields ---------------------------------------------

/** The kit's extra links (everything but the main link) read from its HTML, keeping any added by hand. */
export function kitExtraLinks(html: string, mainUrl: string, stored: readonly { url: string; anchor: string; rel?: string }[] = [], prevHtml = ""): { url: string; anchor: string; rel?: string }[] {
  const norm = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
  const inText = extractLinks(html)
    .filter((l) => isWeb(l.url) && norm(l.url) !== norm(mainUrl))
    .map((l) => ({ url: l.url, anchor: l.anchor, ...(l.rel ? { rel: l.rel } : {}) }));
  const prev = extractLinks(prevHtml);
  const byHand = stored.filter((s) => !prev.some((p) => p.url === s.url && p.anchor === s.anchor) && !inText.some((l) => l.url === s.url && l.anchor === s.anchor));
  return [...inText, ...byHand];
}
