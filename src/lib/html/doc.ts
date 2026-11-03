// ---------------------------------------------------------------------------
// The editor's HTML as a short list of document blocks: what Markdown and Word export from (docs/PR-EDITOR-PLAN.md, Export).
// One reader, so the exports agree with each other and with the text the release stores.
//
// Reads sanitized HTML (well formed, double quotes) plus the h1 the exports add for a headline. Pure.
// ---------------------------------------------------------------------------
import { decodeAttr, sanitizeHtml } from "./sanitize.ts";

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  href?: string;
  /** A line break. */
  br?: boolean;
}

export type DocBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4; runs: Run[] }
  | { type: "para"; runs: Run[]; quote?: boolean }
  | { type: "item"; ordered: boolean; n: number; depth: number; runs: Run[] }
  | { type: "image"; sha256: string; alt: string; caption?: string; credit?: string; size: "full" | "half" }
  | { type: "table"; rows: Run[][][] }
  | { type: "rule" }
  | { type: "embed"; url: string; title: string };

const attr = (src: string, name: string): string | undefined => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(src);
  return m ? decodeAttr(m[1]) : undefined;
};

/** Read HTML into blocks. `clean` false skips the sanitizer, for the exporter's own h1. */
export function htmlToDoc(html: string, clean = true): DocBlock[] {
  const src = clean ? sanitizeHtml(html) : html;
  const out: DocBlock[] = [];
  let runs: Run[] = [];
  let heading: 1 | 2 | 3 | 4 | null = null;
  let bold = 0;
  let italic = 0;
  const hrefs: string[] = [];
  const lists: { ordered: boolean; n: number }[] = [];
  let item: { ordered: boolean; n: number; depth: number } | null = null;
  let quote = 0;
  let table: Run[][][] | null = null;
  let row: Run[][] | null = null;
  let cell: Run[] | null = null;
  let fig: { sha256: string; alt: string; source?: string; license?: string; size: "full" | "half"; caption: Run[] } | null = null;
  let inCaption = false;
  let inCredit = 0;

  const add = (text: string) => {
    if (!text) return;
    const run: Run = { text, ...(bold ? { bold: true } : {}), ...(italic ? { italic: true } : {}), ...(hrefs.length ? { href: hrefs[hrefs.length - 1] } : {}) };
    if (cell) cell.push(run);
    else if (inCaption && fig) fig.caption.push(run);
    else runs.push(run);
  };
  const flush = () => {
    const text = runs.map((r) => r.text).join("").trim();
    if (!text && !runs.some((r) => r.br)) {
      runs = [];
      return;
    }
    if (heading) out.push({ type: "heading", level: heading, runs });
    else if (item) out.push({ type: "item", ...item, runs });
    else out.push({ type: "para", runs, ...(quote ? { quote: true } : {}) });
    runs = [];
  };

  const re = /<(\/?)([a-z0-9]+)((?:\s[^>]*)?)>|([^<]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[4] !== undefined) {
      if (inCredit) continue;
      add(decodeAttr(m[4]).replace(/\s+/g, " "));
      continue;
    }
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    const a = m[3] ?? "";
    switch (tag) {
      case "h1":
      case "h2":
      case "h3":
      case "h4":
        if (closing) {
          flush();
          heading = null;
        } else {
          flush();
          heading = Number(tag[1]) as 1 | 2 | 3 | 4;
        }
        break;
      case "p":
      case "footer":
        if (cell) {
          if (closing) add(" ");
        } else flush();
        break;
      case "div":
      case "section":
        if (!cell) flush();
        break;
      case "blockquote":
        flush();
        quote += closing ? -1 : 1;
        break;
      case "strong":
      case "b":
        bold += closing ? -1 : 1;
        break;
      case "em":
      case "i":
        italic += closing ? -1 : 1;
        break;
      case "a":
        if (closing) hrefs.pop();
        else hrefs.push(attr(a, "href") ?? "");
        break;
      case "span":
        if (!closing && /class="rl-credit"/.test(a)) inCredit++;
        else if (closing && inCredit) inCredit--;
        break;
      case "br":
        (cell ?? runs).push({ text: "\n", br: true });
        break;
      case "hr":
        flush();
        out.push({ type: "rule" });
        break;
      case "ul":
      case "ol":
        flush();
        if (closing) lists.pop();
        else lists.push({ ordered: tag === "ol", n: 0 });
        break;
      case "li":
        if (closing) {
          flush();
          item = null;
        } else {
          flush();
          const top = lists[lists.length - 1];
          if (top) top.n++;
          item = { ordered: !!top?.ordered, n: top?.n ?? 1, depth: Math.max(0, lists.length - 1) };
        }
        break;
      case "table":
        if (closing) {
          if (table) out.push({ type: "table", rows: table });
          table = null;
        } else {
          flush();
          table = [];
        }
        break;
      case "tr":
        if (closing) {
          if (table && row) table.push(row);
          row = null;
        } else row = [];
        break;
      case "td":
      case "th":
        if (closing) {
          if (row && cell) row.push(cell);
          cell = null;
        } else cell = [];
        break;
      case "figure":
        if (closing) {
          if (fig) {
            const caption = fig.caption.map((r) => r.text).join("").replace(/\s+/g, " ").trim();
            const credit = [fig.source ? `Photo: ${fig.source}` : "", fig.license ? `Licence: ${fig.license}` : ""].filter(Boolean).join(" · ");
            out.push({ type: "image", sha256: fig.sha256, alt: fig.alt, ...(caption ? { caption } : {}), ...(credit ? { credit } : {}), size: fig.size });
          }
          fig = null;
          inCaption = false;
        } else {
          flush();
          fig = { sha256: "", alt: "", size: attr(a, "data-size") === "half" ? "half" : "full", caption: [] };
        }
        break;
      case "figcaption":
        inCaption = !closing;
        break;
      case "img": {
        const sha = attr(a, "data-file") ?? /\/api\/files\/([0-9a-f]{64})/.exec(attr(a, "src") ?? "")?.[1] ?? "";
        if (!sha) break;
        if (fig) Object.assign(fig, { sha256: sha, alt: attr(a, "alt") ?? "", source: attr(a, "data-source"), license: attr(a, "data-license") });
        else out.push({ type: "image", sha256: sha, alt: attr(a, "alt") ?? "", size: "full" });
        break;
      }
      case "iframe":
        if (!closing) {
          flush();
          const url = attr(a, "src");
          if (url) out.push({ type: "embed", url, title: attr(a, "title") ?? "Embedded map or video" });
        }
        break;
      default:
        break;
    }
  }
  flush();
  return out;
}

/** The runs as plain text. */
export const runsText = (runs: readonly Run[]) => runs.map((r) => r.text).join("").replace(/[ \t]+/g, " ").trim();
