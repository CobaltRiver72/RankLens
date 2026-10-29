// ---------------------------------------------------------------------------
// Whose links is this export? (2026-10-29: detaillounge.com's Ahrefs file was saved as roughrate.com's links, a
// competitor of the same client, five seconds after roughrate.com's own file, and became the one counted.)
//
// A backlinks export says whose it is twice: the pages its links point TO (every row's target URL), and the file
// name the tool gives it ("detaillounge.com-backlinks-subdomains_….csv", "roughrate.com-backlinks.csv",
// "linkminer_roughrate_com.csv"). The rows win when most of them point to one site; a referring-domains report has
// no target, so its file name speaks.
//
// Pure: the import dialog, the server's commit check and the tests load it.
// ---------------------------------------------------------------------------

const clean = (raw: unknown): string | null => {
  const h = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#:\s].*$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? h : null;
};

/** The same site: equal, or one a subdomain of the other (orlando.turbotint.com and turbotint.com). */
export function sameSite(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = clean(a);
  const y = clean(b);
  if (!x || !y) return false;
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

/** The site a tool's file name is about, or null: "roughrate.com-backlinks.csv", "linkminer_roughrate_com.csv". */
export function fileNameSite(fileName: string | null | undefined): string | null {
  const base = String(fileName ?? "").split(/[\\/]/).pop()?.toLowerCase() ?? "";
  const mangools = /^linkminer_(.+?)\.(csv|xlsx?)$/.exec(base);
  if (mangools) return clean(mangools[1].replace(/_/g, "."));
  const named = /^((?:[a-z0-9-]+\.)+[a-z]{2,})[-_ ](?:backlinks|refdomains|referring|linked|broken|anchors|best-by-links)/.exec(base);
  return named ? clean(named[1]) : null;
}

export interface WhoseLinks {
  /** The site the file's links are for, or null when it can't tell. */
  site: string | null;
  /** How it knows: most rows point there, or the file name says so. */
  by: "rows" | "file name" | null;
  /** The share of rows (with a target) that point to `site`, 0..1, when read from the rows. */
  share: number | null;
  rowsRead: number;
  /** A Mangools file name writes both "." and "-" as "_" ("linkminer_vive_houston_com"): the name as it is, compared loosely. */
  loose?: string;
}

/** At least this share of the rows with a target, and this many of them, before the rows say whose the file is. */
const MIN_SHARE = 0.6;
const MIN_ROWS = 10;

/** Whose links a file holds (rows as the server stores them, targetUrl, or as the browser parses them, targetUrlRaw), from its rows' target pages (most of them on one site) or else its file name. */
export function whoseLinks(file: { fileName?: string | null; rows?: readonly { targetUrl?: string | null; targetUrlRaw?: string | null }[] | null }, max = 5000): WhoseLinks {
  const counts = new Map<string, number>();
  let read = 0;
  for (const r of (file.rows ?? []).slice(0, max)) {
    const h = clean(r?.targetUrl ?? r?.targetUrlRaw);
    if (!h) continue;
    read++;
    counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  // Subdomains of one site count together (www., shop., orlando.): grouped under the shortest host that covers them.
  const hosts = [...counts.keys()].sort((a, b) => a.length - b.length);
  const groups = new Map<string, number>();
  for (const h of hosts) {
    const root = [...groups.keys()].find((g) => h === g || h.endsWith(`.${g}`)) ?? h;
    groups.set(root, (groups.get(root) ?? 0) + (counts.get(h) ?? 0));
  }
  const top = [...groups.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top && read >= MIN_ROWS && top[1] / read >= MIN_SHARE) return { site: top[0], by: "rows", share: top[1] / read, rowsRead: read };
  const named = fileNameSite(file.fileName);
  const mangools = /^linkminer_(.+?)\.(csv|xlsx?)$/.exec(String(file.fileName ?? "").split(/[\\/]/).pop()?.toLowerCase() ?? "");
  return named ? { site: named, by: "file name", share: null, rowsRead: read, ...(mangools ? { loose: mangools[1] } : {}) } : { site: null, by: null, share: null, rowsRead: read };
}

/** Does this file belong to `expected`? Null when the file can't say whose it is (nothing to stop). */
export function wrongSite(file: Parameters<typeof whoseLinks>[0], expected: string): (WhoseLinks & { expected: string }) | null {
  const w = whoseLinks(file);
  if (!w.site || sameSite(w.site, expected)) return null;
  const looseExpected = (clean(expected) ?? "").replace(/[.-]/g, "_");
  if (w.loose && looseExpected && (w.loose === looseExpected || w.loose.endsWith(`_${looseExpected}`))) return null;
  return { ...w, expected: clean(expected) ?? expected };
}

/** "detaillounge.com's links (98% of its rows point there)", for the warning. */
export function whoseWords(w: WhoseLinks): string {
  return w.by === "rows" ? `${w.site}'s links (${Math.round((w.share ?? 0) * 100)}% of its rows point there)` : `${w.site}'s links (its file name says so)`;
}
