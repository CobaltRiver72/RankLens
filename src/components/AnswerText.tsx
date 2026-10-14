// An AI's answer shown the way its app shows it: headings, bold, lists, tables, and links as their words (the business name, the
// site), never raw "**" or a two-line Google address. Built as React elements from the text: nothing from an answer is ever rendered
// as HTML, and a link only becomes a link when it is http(s) (safeHref). The client's names are marked in the good colour, tracked
// competitors in the warning colour. An answer's own markdown table is content, not a page table: it may scroll sideways inside its own box.
//
// Only what the AIs actually write is handled: # headings, **bold**, *italic*, `code`, [text](url), - / * / 1. lists (indented ones
// nested), | tables |, --- rules and paragraphs. Anything else stays as plain text.

import * as React from "react";
import { safeHref } from "@/lib/safeHref";
import { cn } from "@/lib/utils";

export type Mark = { term: string; kind: "me" | "them" };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function marker(marks: readonly Mark[]) {
  const terms = marks.filter((m) => m.term.length >= 4).sort((a, b) => b.term.length - a.term.length);
  if (!terms.length) return null;
  // "&" and "and" are the same in a name ("So Fresh & So Clean"), and any run of spaces is one.
  const pat = (t: string) => t.split(/\s+/).map(esc).join("\\s+(?:(?:&|and)\\s+)?");
  return { re: new RegExp(`(${terms.map((m) => pat(m.term)).join("|")})`, "gi"), kindOf: (s: string) => terms.find((m) => new RegExp(`^${pat(m.term)}$`, "i").test(s))?.kind ?? "them" };
}
type Marker = ReturnType<typeof marker>;

function marked(text: string, mk: Marker, key: string): React.ReactNode {
  if (!mk || !text) return text;
  const parts = text.split(mk.re);
  if (parts.length === 1) return text;
  return parts.map((p, i) =>
    i % 2 === 1 ? (
      <mark key={`${key}m${i}`} className={cn("rounded px-0.5 text-foreground", mk.kindOf(p) === "me" ? "bg-good/20" : "bg-warning/20")}>
        {p}
      </mark>
    ) : (
      <React.Fragment key={`${key}t${i}`}>{p}</React.Fragment>
    ),
  );
}

// [text](url) | **bold** | `code` | *italic* | a bare web address
const INLINE = /\[([^\]\n]+)\]\(\s*([^)\s]+)\s*\)|\*\*(.+?)\*\*|`([^`\n]+)`|(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])|(https?:\/\/[^\s)\]]+)/g;

/** A web address as a few readable words: its site (and short path), never tracking codes. Google's place cards read "Google listing". */
export function shortUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\./, "");
    if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && /^\/(searchviewer|maps)\b/.test(u.pathname)) return "Google listing";
    const path = decodeURIComponent(u.pathname).replace(/\/$/, "");
    const p = path.length > 32 ? `${path.slice(0, 30)}…` : path;
    return host + p;
  } catch {
    return raw.length > 40 ? `${raw.slice(0, 38)}…` : raw;
  }
}

function inline(text: string, mk: Marker, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(<React.Fragment key={`${key}-${i++}`}>{marked(text.slice(last, at), mk, `${key}-${i}`)}</React.Fragment>);
    const k = `${key}-${i++}`;
    if (m[1] != null) {
      const href = safeHref(m[2]);
      const words = inline(m[1], mk, k);
      // A link whose words are just a site ("wanderboat.ai", "[1]") is a citation: a small tag, not a word glued to the sentence.
      const cite = /^(\[?\d{1,2}\]?|(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?)$/i.test(m[1].trim());
      out.push(
        href ? (
          <a key={k} href={href} target="_blank" rel="noopener noreferrer nofollow" title={shortUrl(href)} className={cite ? "mx-0.5 inline-block rounded-full bg-muted px-2 align-[1px] text-[11px] leading-5 text-muted-foreground no-underline hover:bg-accent hover:text-foreground" : "text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary"}>
            {words}
          </a>
        ) : (
          <React.Fragment key={k}>{words}</React.Fragment>
        ),
      );
    } else if (m[3] != null) out.push(<strong key={k} className="font-semibold">{inline(m[3], mk, k)}</strong>);
    else if (m[4] != null) out.push(<code key={k} className="rounded bg-muted px-1 text-[0.9em]">{m[4]}</code>);
    else if (m[5] != null) out.push(<em key={k}>{inline(m[5], mk, k)}</em>);
    else if (m[6] != null) {
      const href = safeHref(m[6]);
      out.push(
        href ? (
          <a key={k} href={href} target="_blank" rel="noopener noreferrer nofollow" title={href} className="text-primary underline decoration-primary/30 underline-offset-2">
            {shortUrl(href)}
          </a>
        ) : (
          <React.Fragment key={k}>{m[6]}</React.Fragment>
        ),
      );
    }
    last = at + m[0].length;
  }
  if (last < text.length) out.push(<React.Fragment key={`${key}-${i++}`}>{marked(text.slice(last), mk, `${key}-e`)}</React.Fragment>);
  return out;
}

type Block =
  | { t: "h"; level: number; text: string }
  | { t: "p"; lines: string[] }
  | { t: "list"; items: { indent: number; marker: string; text: string }[] }
  | { t: "table"; head: string[]; rows: string[][] }
  | { t: "hr" };

const LIST = /^(\s*)([-*•+]|\d{1,3}[.)])\s+(.*)$/;
const RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

/** The answer's blocks: headings, paragraphs, lists, tables, rules. */
export function blocks(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = /^\s*(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      out.push({ t: "h", level: h[1].length, text: h[2].replace(/\s*#+\s*$/, "") });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push({ t: "hr" });
      i++;
      continue;
    }
    if (line.trim().startsWith("|") && i + 1 < lines.length && RULE.test(lines[i + 1])) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(cells(lines[i++]));
      out.push({ t: "table", head, rows });
      continue;
    }
    if (LIST.test(line)) {
      const items: { indent: number; marker: string; text: string }[] = [];
      while (i < lines.length) {
        const l = lines[i];
        const m = LIST.exec(l);
        if (m) {
          items.push({ indent: Math.min(3, Math.floor(m[1].replace(/\t/g, "  ").length / 2)), marker: /\d/.test(m[2]) ? m[2].replace(")", ".") : "•", text: m[3] });
          i++;
        } else if (l.trim() && /^\s+/.test(l) && items.length) {
          items[items.length - 1].text += ` ${l.trim()}`; // a wrapped line of the item above
          i++;
        } else if (!l.trim() && i + 1 < lines.length && LIST.test(lines[i + 1])) i++; // a blank line between items
        else break;
      }
      out.push({ t: "list", items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !LIST.test(lines[i]) && !/^\s*#{1,6}\s/.test(lines[i]) && !(lines[i].trim().startsWith("|") && i + 1 < lines.length && RULE.test(lines[i + 1]))) para.push(lines[i++].trim());
    out.push({ t: "p", lines: para });
  }
  return out;
}

export function AnswerText({ markdown, marks = [], className }: { markdown: string; marks?: readonly Mark[]; className?: string }) {
  const mk = React.useMemo(() => marker(marks), [marks]);
  const bs = React.useMemo(() => blocks(markdown), [markdown]);
  return (
    <div className={cn("space-y-3 text-sm leading-relaxed [overflow-wrap:anywhere]", className)}>
      {bs.map((b, n) => {
        const k = `b${n}`;
        if (b.t === "h") return <h4 key={k} className={cn("font-semibold", b.level <= 2 ? "pt-1 text-base" : "text-sm")}>{inline(b.text, mk, k)}</h4>;
        if (b.t === "hr") return <hr key={k} className="border-border" />;
        if (b.t === "p")
          return (
            <p key={k}>
              {b.lines.map((l, j) => (
                <React.Fragment key={j}>
                  {j > 0 && <br />}
                  {inline(l, mk, `${k}-${j}`)}
                </React.Fragment>
              ))}
            </p>
          );
        if (b.t === "list")
          return (
            <ul key={k} className="space-y-1.5">
              {b.items.map((it, j) => (
                <li key={j} className="flex gap-2" style={{ paddingLeft: `${it.indent * 1.25}rem` }}>
                  <span className={cn("shrink-0 tabular-nums text-muted-foreground", it.marker === "•" ? "w-3" : "min-w-[1.25rem] font-medium")}>{it.marker}</span>
                  <span className="min-w-0">{inline(it.text, mk, `${k}-${j}`)}</span>
                </li>
              ))}
            </ul>
          );
        return (
          <div key={k} className="overflow-x-auto rounded-lg border scrollbar-thin">
            <table className="w-full min-w-[30rem] text-sm [overflow-wrap:break-word]">
              <thead className="bg-muted/60">
                <tr>
                  {b.head.map((c, j) => (
                    <th key={j} className="min-w-[6rem] px-3 py-2 text-left align-top font-semibold">
                      {inline(c, mk, `${k}-h${j}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j} className="border-t align-top">
                    {r.map((c, x) => (
                      <td key={x} className={cn("px-3 py-2", x === 0 && "min-w-[7rem] font-medium")}>
                        {inline(c, mk, `${k}-${j}-${x}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
