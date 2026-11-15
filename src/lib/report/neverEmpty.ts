// Fix 15 (Kalraj, 2026-11-13): one report template, never an empty part. A section, part, card, table column, table row or line with no real data this month
// is LEFT OUT, not printed empty: no "Not available yet", no "Not measured" rows across a table, no empty column, no heading with nothing under it.
// (The one exception is a "Where you show up" card, which may say "Not measured this month".)
//
// Pure helpers used by the layout (layoutV2.ts). Everything left out is also written to a list ("LeftOut") for the Reports screen. That list is for the
// owner only and never reaches the client's page.

export interface LeftOut {
  /** The section's id ("mapGrid"), or the id of the section a smaller part belonged to. */
  id: string;
  /** What was left out, in plain words ("Map: the whole section", "Posts column in Your Google listing"). */
  label: string;
  /** Why, in plain words ("no valid scan", "package Level 2"). */
  why: string;
  /** True for something smaller than a section (a column, a row, a tile, a heading). */
  part?: boolean;
}

/** The words a cell or tile says when it has nothing to show. An empty cell counts too. */
const NO_DATA = /^(?:not available yet|not available|not measured(?: this month)?|not checked|few answers|no data)$/i;
export const textOfHtml = (html: string): string =>
  html.replace(/<[^>]+>/g, "").replace(/&nbsp;|&#160;/g, " ").replace(/&#39;|&#x27;|&rsquo;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
/** True when a cell or tile value has no data in it. */
export const hasNoData = (html: string): boolean => {
  const t = textOfHtml(html);
  return t === "" || NO_DATA.test(t);
};

/** What the helpers below noticed while one section's body was being put together. The layout drains it into the section's own list. */
let pending: { what: string; why: string }[] = [];
export const takePending = () => {
  const p = pending;
  pending = [];
  return p;
};
export const dropPending = () => {
  pending = [];
};
/** A part the layout decided not to build at all (so the helpers never saw it). */
export const notePending = (what: string, why: string) => {
  pending.push({ what, why });
};

/**
 * A table without the columns nobody has data for and without the rows with nothing to show. A cell with nothing in it is left blank (class `blank`, which
 * the phone layout does not print). Returns "" when no row is left. `rows` is the rows' html (`<tr>…</tr>` with `<td>` cells); the first cell is the row's name.
 */
export function cleanTable(heads: string[], rows: string, build: (heads: string[], rows: { attrs: string; cells: { props: string; html: string }[] }[]) => string): string {
  const parsed = [...rows.matchAll(/<tr([^>]*)>([\s\S]*?)<\/tr>/g)].map((m) => ({
    attrs: m[1],
    cells: [...m[2].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)].map((c) => ({ props: c[1], html: c[2] })),
  }));
  if (!parsed.length) return "";
  const keep = heads.map((_h, j) => j === 0 || parsed.some((r) => r.cells[j] && !hasNoData(r.cells[j].html)));
  heads.forEach((h, j) => {
    if (!keep[j]) pending.push({ what: `${h} column`, why: "no shop or search in the table has data for it" });
  });
  const keptHeads = heads.filter((_h, j) => keep[j]);
  if (keptHeads.length < 2 && heads.length > 1) {
    pending.push({ what: "the table", why: "no data in any column" });
    return "";
  }
  const kept = parsed
    .map((r) => ({ ...r, cells: r.cells.filter((_c, j) => keep[j]) }))
    // A row where every cell after its name has nothing to show is left out ("Not measured" rows across a table).
    .filter((r) => {
      const live = keptHeads.length < 2 || r.cells.slice(1).some((c) => !hasNoData(c.html));
      if (!live) pending.push({ what: `row ${textOfHtml(r.cells[0]?.html ?? "")}`, why: "nothing measured for it this month" });
      return live;
    });
  if (!kept.length) return "";
  return build(
    keptHeads,
    kept.map((r) => ({
      ...r,
      cells: r.cells.map((c, j) => (j > 0 && hasNoData(c.html) ? { props: /class="/.test(c.props) ? c.props.replace(/class="([^"]*)"/, 'class="$1 blank"') : ' class="blank"', html: "" } : c)),
    })),
  );
}

/** A row of number tiles without the tiles that have no number. Tiles are `<div class="tile">` with a `.lab`, a `.num` and a `.small`. */
export function cleanTiles(body: string): string {
  const TILE = /<div class="tile"[^>]*><div class="lab">[\s\S]*?<\/div><div class="num">([\s\S]*?)<\/div><div class="small">[\s\S]*?<\/div><\/div>/g;
  const out = body.replace(TILE, (all, value: string) => {
    if (!hasNoData(value)) return all;
    pending.push({ what: `${textOfHtml(all.match(/<div class="lab">([\s\S]*?)<\/div>/)?.[1] ?? "a number")} tile`, why: "no number this month" });
    return "";
  });
  return /<div class="tile"/.test(out) ? out : "";
}

/** The message inside a `<p class="empty">` paragraph (what the layout would have said), used as the reason a part is left out. */
const emptyMessage = (html: string): string => textOfHtml(html.match(/<p class="empty">([\s\S]*?)<\/p>/)?.[1] ?? "");

/**
 * A section's body with every empty paragraph, every heading that has nothing under it and every empty card row taken out. `real` is false when nothing
 * but the subtitle is left, so the section itself has to go; `why` is then the reason the layout wanted to print.
 */
export function pruneBody(body: string): { html: string; real: boolean; why: string; parts: { what: string; why: string }[] } {
  const parts: { what: string; why: string }[] = [];
  const why = emptyMessage(body);
  const noEmptyCards = (s: string) => s.replace(/<div class="(?:tiles|cards|steps|grids|did)">\s*<\/div>/g, "");
  const chunks = body.split(/(?=<h3 class="s">)/);
  const out = chunks.filter((chunk, i) => {
    const content = noEmptyCards(chunk.replace(/<p class="empty">[\s\S]*?<\/p>/g, ""));
    if (i === 0 || !/^<h3 class="s">/.test(chunk)) return true;
    const live = textOfHtml(content.replace(/^<h3 class="s">[\s\S]*?<\/h3>/, "")) !== "" || /<(?:img|svg)\b/.test(content);
    if (!live) parts.push({ what: `${textOfHtml(chunk.match(/^<h3 class="s">([\s\S]*?)<\/h3>/)?.[1] ?? "a part")}`, why: emptyMessage(chunk) || "no data this month" });
    return live;
  });
  const html = noEmptyCards(out.join("").replace(/<p class="empty">[\s\S]*?<\/p>/g, ""));
  // Subtitles and small print do not make a section; a picture, a table or any other words do.
  const substance = html.replace(/<p class="(?:sub|small)">[\s\S]*?<\/p>/g, "");
  const real = textOfHtml(substance) !== "" || /<(?:img|svg|table)\b/.test(substance);
  return { html, real, why, parts };
}

// --- Fix 13: the agency never replies to Google reviews; only the shop owner does ---------------------------------------------------------------------

/**
 * True for words that say, or suggest, that WE replied to (or will reply to) reviews. The owner's own numbers are fine and pass: "Reviews you replied to",
 * "3 of your 10 reviews have no reply from you". Only agency work lines, priorities, wins and headlines go through this.
 */
export const sayWeReplied = (s: unknown): boolean => {
  const t = String(s ?? "");
  const mentions = /\brepl(?:y|ied|ies|ying)\b|\brespon(?:d|ded|ding) to\b[^.]*\breviews?\b/i.test(t);
  const ownersOwn = /\b(?:you|your)\b[^.]*\brepl|\brepl[^.]*\b(?:from|by) you\b|\bowner\b[^.]*\brepl/i.test(t);
  return mentions && !ownersOwn;
};

/**
 * The last pass over a finished client page: a table column that is empty in every row is taken out. Later steps empty cells on purpose (the work-volume guard
 * blanks the numbers under "Posts" and "Photos added", for example), so what is empty can only be known here. Rows left with nothing after their name go too.
 * A table is left alone when no data column would remain. `<th>`/`<td>` attributes (classes, data-label) are kept as they are.
 */
/**
 * FIX 18 R13: ONE cut-off per rank column on the whole page. A search checked to depth 50 that was found at #25 beside one checked to depth 20 that says "Not in top 20" mixes two
 * cut-offs ("#25", "Not in top 20" and "Not in top 50" in one table). Every "Google" column and every "Google map" column is read at the smallest depth any of its cells names; a rank
 * beyond it, and a longer "Not in top N", say "Not in top <that depth>" (which is true of both).
 */
export function unifyCutoffs(html: string): string {
  const kinds = ["Google", "Google map"];
  const cap = new Map<string, number>(kinds.map((k) => [k, Infinity]));
  const heads = (table: string) => [...(/<thead>([\s\S]*?)<\/thead>/.exec(table)?.[1] ?? "").matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
  for (const t of html.matchAll(/<table>[\s\S]*?<\/table>/g)) {
    const h = heads(t[0]);
    for (const row of t[0].matchAll(/<tr[^>]*>(?:(?!<th)[\s\S])*?<\/tr>/g)) {
      [...row[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].forEach((c, j) => {
        const kind = h[j];
        const m = kinds.includes(kind) ? /^Not in (?:the )?top (\d+)$/.exec(c[1].trim()) : null;
        if (m) cap.set(kind, Math.min(cap.get(kind)!, Number(m[1])));
      });
    }
  }
  if (kinds.every((k) => cap.get(k) === Infinity)) return html;
  return html.replace(/<table>[\s\S]*?<\/table>/g, (table) => {
    const h = heads(table);
    if (!h.some((x) => kinds.includes(x))) return table;
    return table.replace(/<tr([^>]*)>((?:(?!<th)[\s\S])*?)<\/tr>/g, (_whole, attrs: string, inner: string) => {
      let j = -1;
      const cells = inner.replace(/<td([^>]*)>([\s\S]*?)<\/td>/g, (cell, props: string, text: string) => {
        j++;
        const kind = h[j];
        if (!kinds.includes(kind) || /</.test(text)) return cell;
        const c = cap.get(kind)!, t = text.trim();
        const rank = /^#(\d+)$/.exec(t), out = /^Not in (?:the )?top (\d+)$/.exec(t);
        if ((rank && Number(rank[1]) > c) || (out && Number(out[1]) > c)) return `<td${props}>Not in top ${c}</td>`;
        return cell;
      });
      return `<tr${attrs}>${cells}</tr>`;
    });
  });
}

export function dropEmptyColumns(html: string): string {
  return html.replace(/<table>([\s\S]*?)<\/table>/g, (whole, inner: string) => {
    const head = /<thead>([\s\S]*?)<\/thead>/.exec(inner)?.[1];
    const bodyHtml = /<tbody>([\s\S]*?)<\/tbody>/.exec(inner)?.[1];
    if (head === undefined || bodyHtml === undefined) return whole;
    const ths = [...head.matchAll(/<th([^>]*)>([\s\S]*?)<\/th>/g)];
    const rows = [...bodyHtml.matchAll(/<tr([^>]*)>([\s\S]*?)<\/tr>/g)].map((m) => ({ attrs: m[1], cells: [...m[2].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)] }));
    if (!rows.length || rows.some((r) => r.cells.length !== ths.length)) return whole;
    const live = ths.map((_t, j) => j === 0 || rows.some((r) => textOfHtml(r.cells[j][2]) !== ""));
    if (live.every(Boolean) || live.filter(Boolean).length < 2) return whole;
    const keptRows = rows.filter((r) => r.cells.some((c, j) => j > 0 && live[j] && textOfHtml(c[2]) !== ""));
    if (!keptRows.length) return whole;
    const th = ths.filter((_t, j) => live[j]).map((t) => `<th${t[1]}>${t[2]}</th>`).join("");
    const tr = keptRows.map((r) => `<tr${r.attrs}>${r.cells.filter((_c, j) => live[j]).map((c) => `<td${c[1]}>${c[2]}</td>`).join("")}</tr>`).join("");
    return `<table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>`;
  });
}

/**
 * A headline line without the sentences `bad` names. The owner's own words are never changed except by taking out a sentence that breaks a rule (an AI sentence for
 * a client whose package shows no AI, a sentence that says we replied to reviews): every other sentence stays word for word. "" when nothing is left.
 */
export const withoutSentences = (line: string, bad: (sentence: string) => boolean): string => {
  const parts = String(line ?? "").split(/(?<=[.!?])\s+/);
  return parts.some(bad) ? parts.filter((x) => !bad(x)).join(" ").trim() : line;
};
