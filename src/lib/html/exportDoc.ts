// ---------------------------------------------------------------------------
// Export (docs/PR-EDITOR-PLAN.md, Export): a release or article for a distribution service or a vendor, as HTML, plain text, Markdown
// and Word (.docx). The pieces are built here, purely; the browser fetches the pictures' bytes (the server hands them over at
// /api/files/<sha>?raw=1) and does the clipboard and the download.
//
//   composeHtml      the whole piece as HTML: headline, subheadline, dateline, body, boilerplate, media contact
//   fragmentHtml     the same, for pasting: pictures point at images/<name> (the .html/.docx downloads carry the pictures themselves)
//   standaloneHtml   a whole page, pictures embedded as data: URIs
//   toMarkdown       Markdown, pictures as ![alt](images/<name>)
//   buildDocx        a .docx (JSZip is passed in so it loads lazily), pictures embedded
// ---------------------------------------------------------------------------
import { htmlToDoc, runsText, type DocBlock, type Run } from "./doc.ts";
import { htmlToPlain } from "./extract.ts";
import { esc } from "./blocks.ts";
import type { FileRef } from "../placement/types.ts";

export interface ExportPiece {
  /** The headline (a release) or the title (an article). */
  title: string;
  subheadline?: string;
  /** "DENVER, CO — November 2, 2026". */
  dateline?: string;
  /** Sanitized HTML. */
  bodyHtml: string;
  boilerplate?: string;
  contact?: string;
  /** An article's author: printed under the text. */
  author?: { name: string; bio?: string };
}

export interface ExportPicture {
  file: FileRef;
  bytes: Uint8Array;
}

const para = (s: string) => `<p>${esc(s).replace(/\n/g, "<br>")}</p>`;

/** The piece as HTML (h1 for the title, which the editor's own HTML never has). */
export function composeHtml(p: ExportPiece): string {
  return [
    `<h1>${esc(p.title)}</h1>`,
    p.subheadline?.trim() ? `<p><em>${esc(p.subheadline.trim())}</em></p>` : "",
    p.dateline?.trim() ? `<p><strong>${esc(p.dateline.trim())}</strong></p>` : "",
    p.bodyHtml,
    p.author?.name ? `<h3>About ${esc(p.author.name)}</h3>${p.author.bio?.trim() ? para(p.author.bio.trim()) : ""}` : "",
    p.boilerplate?.trim() ? `<h3>About</h3>${para(p.boilerplate.trim())}` : "",
    p.contact?.trim() ? `<h3>Media contact</h3>${para(p.contact.trim())}` : "",
  ].join("");
}

/** A file name for a picture: its own name, else its id, made safe and given the right extension; the same name every time for the same file. */
export function pictureName(f: Pick<FileRef, "sha256" | "name" | "contentType">): string {
  const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" }[f.contentType] ?? "bin";
  const base = (f.name ?? "").replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[^a-z0-9._-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${base || `picture-${f.sha256.slice(0, 8)}`}-${f.sha256.slice(0, 4)}.${ext}`;
}

const sha = (src: string) => /\/api\/files\/([0-9a-f]{64})/.exec(src)?.[1];

/** HTML with every picture's source replaced (the app's /api/files/<sha> means nothing outside the app). */
export function withPictureSources(html: string, src: (sha256: string) => string | null): string {
  return html.replace(/<img\b([^>]*)>/g, (m, attrs: string) => {
    const s = /\ssrc="([^"]*)"/.exec(attrs)?.[1] ?? "";
    const id = sha(s);
    const to = id ? src(id) : null;
    return to ? m.replace(/\ssrc="[^"]*"/, ` src="${esc(to)}"`) : m;
  });
}

/** For pasting into a service's HTML box: clean markup, pictures as images/<name>. */
export function fragmentHtml(p: ExportPiece, files: readonly FileRef[]): string {
  const by = new Map(files.map((f) => [f.sha256, f]));
  return withPictureSources(composeHtml(p), (id) => (by.has(id) ? `images/${pictureName(by.get(id)!)}` : null));
}

const bytesToBase64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

/** A whole page: pictures embedded as data: URIs, so one file carries everything. */
export function standaloneHtml(p: ExportPiece, pictures: readonly ExportPicture[]): string {
  const by = new Map(pictures.map((x) => [x.file.sha256, x]));
  const body = withPictureSources(composeHtml(p), (id) => (by.has(id) ? `data:${by.get(id)!.file.contentType};base64,${bytesToBase64(by.get(id)!.bytes)}` : null));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(p.title)}</title>
<style>body{font:16px/1.6 Georgia,serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1a1a1a}h1,h2,h3,h4{font-family:Helvetica,Arial,sans-serif;line-height:1.25}img{max-width:100%;height:auto}figure{margin:1rem 0}figcaption{font-size:.85rem;color:#555}table{border-collapse:collapse;width:100%}td,th{border:1px solid #bbb;padding:.35rem .55rem;text-align:left}blockquote{border-left:3px solid #bbb;margin-left:0;padding-left:1rem;color:#444}iframe{width:100%;border:0}</style></head>
<body>${body}</body></html>
`;
}

const mdEsc = (s: string) => s.replace(/([\\`*_{}[\]<>])/g, "\\$1");
const BR = "\u0000";
/** One run with its bold / italic marks, the spaces around it kept outside the marks. */
function mdStyled(r: Run): string {
  const marks = r.bold && r.italic ? "***" : r.bold ? "**" : r.italic ? "*" : "";
  const t = mdEsc(r.text);
  if (!marks || !t.trim()) return t;
  return `${/^\s/.test(t) ? " " : ""}${marks}${t.trim()}${marks}${/\s$/.test(t) ? " " : ""}`;
}
function mdRuns(runs: readonly Run[]): string {
  const parts: string[] = [];
  for (let i = 0; i < runs.length; ) {
    const r = runs[i];
    if (r.br) {
      parts.push(BR);
      i++;
    } else if (r.href) {
      // Consecutive runs of one link ("paint protection <b>film</b>") are one link.
      let inner = "";
      let j = i;
      while (j < runs.length && !runs[j].br && runs[j].href === r.href) inner += mdStyled(runs[j++]);
      parts.push(`[${inner.trim()}](${r.href})`);
      i = j;
    } else {
      parts.push(mdStyled(r));
      i++;
    }
  }
  return parts.join("").replace(/[ \t]+/g, " ").replace(/ ?\u0000 ?/g, "  \n").trim();
}

/** Markdown for the piece; pictures as ![alt](images/<name>). */
export function toMarkdown(p: ExportPiece, files: readonly FileRef[]): string {
  const by = new Map(files.map((f) => [f.sha256, f]));
  const out: string[] = [];
  let inList = false;
  for (const b of htmlToDoc(composeHtml(p), false)) {
    if (b.type === "item") {
      const line = `${"  ".repeat(b.depth)}${b.ordered ? `${b.n}.` : "-"} ${mdRuns(b.runs)}`;
      // A new top-level list (its first item) starts a block of its own.
      if (inList && !(b.depth === 0 && b.n === 1)) out[out.length - 1] += `\n${line}`;
      else out.push(line);
      inList = true;
      continue;
    }
    inList = false;
    if (b.type === "heading") out.push(`${"#".repeat(b.level)} ${mdRuns(b.runs)}`);
    else if (b.type === "para") out.push(b.quote ? mdRuns(b.runs).split("\n").map((l) => `> ${l}`).join("\n") : mdRuns(b.runs));
    else if (b.type === "rule") out.push("---");
    else if (b.type === "image") {
      const f = by.get(b.sha256);
      out.push(`![${mdEsc(b.alt)}](${f ? `images/${pictureName(f)}` : `${b.sha256}`})${b.caption ? `\n*${mdEsc(b.caption)}*` : ""}${b.credit ? `\n*${mdEsc(b.credit)}*` : ""}`);
    } else if (b.type === "embed") out.push(`[${mdEsc(b.title)}](${b.url})`);
    else if (b.type === "table" && b.rows.length) {
      const cells = b.rows.map((r) => r.map((c) => mdRuns(c).replace(/\|/g, "\\|")));
      const width = Math.max(...cells.map((r) => r.length));
      const pad = (r: string[]) => `| ${[...r, ...Array(width - r.length).fill("")].join(" | ")} |`;
      out.push([pad(cells[0]), `| ${Array(width).fill("---").join(" | ")} |`, ...cells.slice(1).map(pad)].join("\n"));
    }
  }
  return out.join("\n\n") + "\n";
}

// ---- Word ------------------------------------------------------------------------------------------------------

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

/** Width and height in pixels of a PNG, JPEG, GIF or WebP, or null. */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) return { w: dv.getUint32(16), h: dv.getUint32(20) };
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49) return { w: dv.getUint16(6, true), h: dv.getUint16(8, true) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: dv.getUint16(i + 7), h: dv.getUint16(i + 5) };
      i += 2 + dv.getUint16(i + 2);
    }
    return null;
  }
  if (b.length > 30 && b[8] === 0x57 && b[9] === 0x45) {
    const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (kind === "VP8 ") return { w: dv.getUint16(26, true) & 0x3fff, h: dv.getUint16(28, true) & 0x3fff };
    if (kind === "VP8L") {
      const bits = dv.getUint32(21, true);
      return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (kind === "VP8X") return { w: (b[24] | (b[25] << 8) | (b[26] << 16)) + 1, h: (b[27] | (b[28] << 8) | (b[29] << 16)) + 1 };
  }
  return null;
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const EMU = 9525; // per pixel at 96 dpi
const MAX_W = 6 * 96; // six inches
const EXT = (ct: string) => ({ "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif", "image/webp": "webp" })[ct] ?? "png";

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="60"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/></w:pPr><w:rPr><w:b/><w:i/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>
</w:styles>`;

/** A .docx for the piece, pictures embedded. `JSZip` is the constructor (loaded by the caller, lazily). */
export async function buildDocx(JSZip: new () => { file(name: string, data: string | Uint8Array, options?: { createFolders?: boolean }): unknown; generateAsync(o: { type: "uint8array"; compression?: string }): Promise<Uint8Array> }, p: ExportPiece, pictures: readonly ExportPicture[]): Promise<Uint8Array> {
  const by = new Map(pictures.map((x) => [x.file.sha256, x]));
  const rels: string[] = ['<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'];
  let nextRel = 1;
  const media = new Map<string, string>(); // sha256 -> rel id
  const links = new Map<string, string>(); // url -> rel id
  const linkRel = (url: string) => {
    if (!links.has(url)) {
      const id = `rIdL${nextRel++}`;
      links.set(url, id);
      rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xml(url)}" TargetMode="External"/>`);
    }
    return links.get(url)!;
  };
  const files: [string, Uint8Array][] = [];
  const mediaRel = (x: ExportPicture) => {
    if (!media.has(x.file.sha256)) {
      const id = `rIdM${nextRel++}`;
      media.set(x.file.sha256, id);
      const name = `media/image${media.size}.${EXT(x.file.contentType)}`;
      rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${name}"/>`);
      files.push([`word/${name}`, x.bytes]);
    }
    return media.get(x.file.sha256)!;
  };

  const run = (r: Run, base = ""): string => {
    if (r.br) return "<w:r><w:br/></w:r>";
    const props = `${r.href ? '<w:rStyle w:val="Hyperlink"/>' : ""}${r.bold ? "<w:b/>" : ""}${r.italic ? "<w:i/>" : ""}${base}`;
    const w = `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${xml(r.text)}</w:t></w:r>`;
    return r.href && /^(https?:|mailto:|tel:)/i.test(r.href) ? `<w:hyperlink r:id="${linkRel(r.href)}">${w}</w:hyperlink>` : w;
  };
  const runsXml = (runs: readonly Run[], base = "") => runs.map((r) => run(r, base)).join("");
  const P = (inner: string, ppr = "") => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ""}${inner}</w:p>`;
  let drawingId = 1;

  const body: string[] = [];
  for (const b of htmlToDoc(composeHtml(p), false) as DocBlock[]) {
    if (b.type === "heading") body.push(P(runsXml(b.runs), `<w:pStyle w:val="Heading${b.level}"/>`));
    else if (b.type === "para") body.push(P(runsXml(b.runs, b.quote ? "<w:i/>" : ""), b.quote ? '<w:ind w:left="720"/>' : ""));
    else if (b.type === "item") body.push(P(`<w:r><w:t xml:space="preserve">${b.ordered ? `${b.n}.` : "•"} </w:t></w:r>${runsXml(b.runs)}`, `<w:spacing w:after="60"/><w:ind w:left="${720 + b.depth * 360}" w:hanging="360"/>`));
    else if (b.type === "rule") body.push(P("", '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr>'));
    else if (b.type === "embed") body.push(P(run({ text: `${b.title}: ${b.url}`, href: b.url })));
    else if (b.type === "table" && b.rows.length) {
      const cols = Math.max(...b.rows.map((r) => r.length));
      const w = Math.floor(9000 / cols);
      const border = ["top", "left", "bottom", "right", "insideH", "insideV"].map((k) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`).join("");
      body.push(
        `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${border}</w:tblBorders></w:tblPr><w:tblGrid>${Array(cols).fill(`<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${b.rows
          .map((r, ri) => `<w:tr>${Array.from({ length: cols }, (_, ci) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${P(runsXml(r[ci] ?? [], ri === 0 ? "<w:b/>" : ""))}</w:tc>`).join("")}</w:tr>`)
          .join("")}</w:tbl>`,
      );
      body.push(P(""));
    } else if (b.type === "image") {
      const pic = by.get(b.sha256);
      if (!pic) {
        body.push(P(run({ text: `[Picture: ${b.alt}]`, italic: true })));
        continue;
      }
      const dim = imageSize(pic.bytes) ?? { w: 400, h: 300 };
      const target = Math.min(dim.w, b.size === "half" ? MAX_W / 2 : MAX_W);
      const cx = Math.round(target * EMU);
      const cy = Math.round((dim.h / dim.w) * target * EMU);
      const rid = mediaRel(pic);
      const id = drawingId++;
      body.push(
        P(
          `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${xml(b.alt)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${xml(pictureName(pic.file))}" descr="${xml(b.alt)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
          '<w:keepNext/><w:spacing w:after="40"/>',
        ),
      );
      const cap = [b.caption, b.credit].filter(Boolean).join(" ");
      if (cap) body.push(P(run({ text: cap, italic: true }), '<w:spacing w:after="200"/>'));
    }
  }
  if (!body.length) body.push(P(""));

  const exts = [...new Set([...media.keys()].map((id) => EXT(by.get(id)!.file.contentType)))];
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts.map((e) => `<Default Extension="${e}" ContentType="image/${e}"/>`).join("")}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
  const zip = new JSZip();
  // No folder entries: Word expects the bare parts.
  const put = (name: string, data: string | Uint8Array) => zip.file(name, data, { createFolders: false });
  put("[Content_Types].xml", types);
  put("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  put("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`);
  put("word/styles.xml", STYLES);
  put("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${NS}><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  for (const [name, bytes] of files) put(name, bytes);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

/** The piece's plain text, for "Copy as text". */
export function plainText(p: ExportPiece): string {
  return htmlToPlain(composeHtml(p));
}

export { runsText };
