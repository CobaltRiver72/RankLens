// ---------------------------------------------------------------------------
// What is read OUT of the editor's (sanitized) HTML: the plain text, the links, the images.
//
// The release keeps `body` (plain text) and `links[]` / `images[]` in step with `bodyHtml`, so every
// reader that never learned about HTML (reports, the MCP's older answers, the checks) keeps working.
// These functions read sanitized HTML: well formed, quotes always double. Pure.
// ---------------------------------------------------------------------------
import { decodeAttr, sanitizeHtml } from "./sanitize.ts";

export interface HtmlLink {
  url: string;
  anchor: string;
  rel?: "nofollow" | "sponsored" | "ugc";
  newTab?: boolean;
  anchorType?: string;
}

export interface HtmlImage {
  src: string;
  /** The file store id, when the picture is one of ours. */
  sha256?: string;
  alt: string;
  caption?: string;
  /** Who made it, and the licence (shown under the picture as a credit). */
  source?: string;
  license?: string;
  size?: "full" | "half";
  align?: "left" | "center" | "right";
  featured?: boolean;
}

const attrOf = (tagSrc: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}="([^"]*)"`, "i").exec(tagSrc);
  return m ? decodeAttr(m[1]) : undefined;
};

/** Text only: tags dropped, entities decoded, spaces folded. */
const strip = (html: string) => decodeAttr(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/** Paragraphs from plain text (blank line = new paragraph, single newline = <br>), sanitized. The old releases open this way. */
export function textToHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const t = (text ?? "").replace(/\r\n?/g, "\n").trim();
  return t ? t.split(/\n{2,}/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, "<br>")}</p>`).join("") : "";
}

/**
 * The text a person reads: block ends become blank lines, list items get a bullet or a number, a table row is its
 * cells joined with " | ", images and embeds are left out. Entities decoded.
 */
export function htmlToPlain(html: string): string {
  const clean = sanitizeHtml(html);
  const listStack: { ordered: boolean; n: number }[] = [];
  let cell = 0; // inside a table cell: a paragraph break there would split the row
  let rowAt = 0; // where the current table row starts in the text, so trimming a cell never eats what came before the row
  let out = "";
  const re = /<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    if (m[4] !== undefined) {
      out += decodeAttr(m[4]);
      continue;
    }
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    if (tag === "br") out += "\n";
    else if (tag === "hr") out += "\n\n---\n\n";
    else if (tag === "ul" || tag === "ol") {
      if (closing) {
        listStack.pop();
        out += "\n\n";
      } else listStack.push({ ordered: tag === "ol", n: 0 });
    } else if (tag === "li") {
      if (!closing) {
        const top = listStack[listStack.length - 1];
        if (top) top.n++;
        out += `${"  ".repeat(Math.max(0, listStack.length - 1))}${top?.ordered ? `${top.n}. ` : "• "}`;
      } else out += "\n";
    } else if (tag === "td" || tag === "th") {
      if (closing) {
        cell = Math.max(0, cell - 1);
        out = out.slice(0, rowAt) + out.slice(rowAt).replace(/\s+$/, "") + " | ";
      } else cell++;
    } else if (tag === "tr") {
      if (!closing) {
        if (out && !out.endsWith("\n")) out += "\n";
        rowAt = out.length;
      } else out = out.replace(/ \| $/, "") + "\n";
    } else if (["p", "div", "h2", "h3", "h4", "blockquote", "figure", "figcaption", "table", "footer"].includes(tag)) {
      if (closing) out += cell ? " " : tag === "figcaption" ? "\n" : "\n\n";
    }
  }
  return out
    .replace(/[ \t\f\v\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Every link in the HTML, in order: the anchor is the text inside it. */
export function extractLinks(html: string): HtmlLink[] {
  const clean = sanitizeHtml(html);
  const out: HtmlLink[] = [];
  const re = /<a((?:\s[^>]*)?)>([\s\S]*?)<\/a>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    const url = attrOf(m[1], "href");
    if (!url) continue;
    const rels = (attrOf(m[1], "rel") ?? "").split(/\s+/);
    const rel = rels.includes("sponsored") ? "sponsored" : rels.includes("ugc") ? "ugc" : rels.includes("nofollow") ? "nofollow" : undefined;
    const type = attrOf(m[1], "data-anchor-type");
    out.push({ url, anchor: strip(m[2]), ...(rel ? { rel } : {}), ...(attrOf(m[1], "target") === "_blank" ? { newTab: true } : {}), ...(type ? { anchorType: type } : {}) });
  }
  return out;
}

/** Every image in the HTML, in order, with its caption (the <figcaption> of the figure it sits in). */
export function extractImages(html: string): HtmlImage[] {
  const clean = sanitizeHtml(html);
  const out: HtmlImage[] = [];
  const re = /<figure((?:\s[^>]*)?)>([\s\S]*?)<\/figure>|<img((?:\s[^>]*)?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    const fig = m[2] !== undefined;
    const img = fig ? /<img((?:\s[^>]*)?)>/.exec(m[2]) : [m[0], m[3]];
    if (!img) continue;
    const src = attrOf(img[1], "src");
    if (!src) continue;
    // The caption is the figcaption's own text; the credit span in it is rebuilt from data-source / data-license.
    const caption = fig ? strip((/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/.exec(m[2])?.[1] ?? "").replace(/<span class="rl-credit">[\s\S]*?<\/span>/g, "")) : "";
    const size = attrOf(m[1] ?? "", "data-size");
    const align = attrOf(m[1] ?? "", "data-align");
    out.push({
      src,
      ...(attrOf(img[1], "data-file") ? { sha256: attrOf(img[1], "data-file") } : {}),
      alt: attrOf(img[1], "alt") ?? "",
      ...(caption ? { caption } : {}),
      ...(attrOf(img[1], "data-source") ? { source: attrOf(img[1], "data-source") } : {}),
      ...(attrOf(img[1], "data-license") ? { license: attrOf(img[1], "data-license") } : {}),
      ...(size === "full" || size === "half" ? { size } : {}),
      ...(align === "left" || align === "center" || align === "right" ? { align } : {}),
      ...(attrOf(m[1] ?? "", "data-featured") === "true" ? { featured: true } : {}),
    });
  }
  return out;
}

/** Every iframe's src (the embeds), in order. */
export function extractEmbeds(html: string): string[] {
  const clean = sanitizeHtml(html);
  return [...clean.matchAll(/<iframe((?:\s[^>]*)?)>/g)].map((m) => attrOf(m[1], "src")).filter((s): s is string => !!s);
}
