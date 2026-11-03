// ---------------------------------------------------------------------------
// What is in a piece of editor HTML, with an id for each thing, so Claude (and the tests) can point at one block, link or picture
// without sending the body again (docs/PR-EDITOR-PLAN.md, Claude (MCP)).
//
// The ids are worked out from the copy as it is now, never stored in it: the nth thing of its kind, in order.
//   blocks   p1 h1 list1 quote1 pullquote1 table1 image1 gbp1 youtube1 directions1 nap1 about1 contact1 cta1 faq1 hr1 other1
//   links    link1 link2 … in document order (all links, a phone or email too)
// Removing or adding something earlier renumbers what follows, so a write's answer lists the ids again: read them from the answer,
// not from memory. A picture is also addressed by its file id (its sha256).
// Pure.
// ---------------------------------------------------------------------------
import { splitBlocks } from "./edit.ts";
import { extractImages, extractLinks, htmlToPlain, type HtmlImage, type HtmlLink } from "./extract.ts";
import { sanitizeHtml } from "./sanitize.ts";

export type BlockKind = "p" | "h" | "list" | "quote" | "pullquote" | "table" | "image" | "gbp" | "youtube" | "directions" | "nap" | "about" | "contact" | "cta" | "faq" | "hr" | "other";

export interface OutlineBlock {
  id: string;
  kind: BlockKind;
  /** The block's text, shortened. */
  preview: string;
  /** Position among the top-level blocks, 1-based. */
  position: number;
}
export interface OutlineLink extends HtmlLink {
  id: string;
}
export interface OutlineImage extends HtmlImage {
  id: string;
}
export interface Outline {
  blocks: OutlineBlock[];
  links: OutlineLink[];
  images: OutlineImage[];
}

/** What a top-level piece of HTML is. */
export function kindOf(part: string): BlockKind {
  const open = /^<([a-z0-9]+)((?:\s[^>]*)?)>/i.exec(part);
  if (!open) return "other";
  const tag = open[1].toLowerCase();
  const attrs = open[2] ?? "";
  if (tag === "p") return "p";
  if (tag === "h2" || tag === "h3" || tag === "h4") return "h";
  if (tag === "ul" || tag === "ol") return "list";
  if (tag === "hr") return "hr";
  if (tag === "table") return "table";
  if (tag === "figure") return "image";
  if (tag === "blockquote") return /rl-pullquote/.test(attrs) ? "pullquote" : "quote";
  if (tag === "div") {
    const block = /data-block="([a-z]+)"/.exec(attrs)?.[1];
    if (block === "nap" || block === "about" || block === "contact" || block === "cta" || block === "faq") return block;
    if (/rl-embed/.test(attrs)) {
      const kind = /data-kind="([a-z]+)"/.exec(attrs)?.[1];
      return kind === "youtube" ? "youtube" : kind === "directions" ? "directions" : "gbp";
    }
  }
  return "other";
}

/** The blocks of the HTML, each with its id. */
export function outlineBlocks(html: string): OutlineBlock[] {
  const seen: Partial<Record<BlockKind, number>> = {};
  return splitBlocks(sanitizeHtml(html)).map((part, i) => {
    const kind = kindOf(part);
    seen[kind] = (seen[kind] ?? 0) + 1;
    const text = htmlToPlain(part).replace(/\s+/g, " ");
    return { id: `${kind}${seen[kind]}`, kind, preview: text.length > 90 ? `${text.slice(0, 87)}…` : text, position: i + 1 };
  });
}

export function outline(html: string): Outline {
  const clean = sanitizeHtml(html);
  return {
    blocks: outlineBlocks(clean),
    links: extractLinks(clean).map((l, i) => ({ id: `link${i + 1}`, ...l })),
    images: extractImages(clean).map((im, i) => ({ id: `image${i + 1}`, ...im })),
  };
}

/** The 0-based index of a block among the top-level pieces, by its id ("nap1", "p3") or, for a picture, its file id. -1 when there is none. */
export function blockIndex(html: string, id: string): number {
  const clean = sanitizeHtml(html);
  const parts = splitBlocks(clean);
  const want = id.trim().toLowerCase();
  if (/^[0-9a-f]{64}$/.test(want)) return parts.findIndex((p) => kindOf(p) === "image" && p.includes(`data-file="${want}"`));
  const hit = outlineBlocks(clean).find((b) => b.id === want);
  return hit ? hit.position - 1 : -1;
}
