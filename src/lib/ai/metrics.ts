import { normalizeIdentity } from "../identity/classifier.ts";
// The numbers of the AI Visibility screen, from stored runs (one analysed answer each). Every number says how many runs it is made of
// ("named in 2 of 3"), so a small sample is never passed off as a rate. docs/LOCAL-AND-AI-PLAN.md, "Metrics".
//
// Pure: the app, the server and the MCP load it.

import type { PlatformId } from "./platforms.ts";

/** One finished run, as the store returns it. */
export interface RunRow {
  id: string;
  promptId: string;
  promptText?:string;
  promptKind?:string;
  platform: PlatformId;
  sample: number;
  /** When the answer was read (ms). */
  at: number;
  /** The cycle it belongs to (the cycle's start, ms), or the day for a daily run. */
  cycleAt: number;
  kind: "cycle" | "daily" | "manual" | "pilot";
  mentioned: boolean;
  rank: number | null;
  cited: boolean;
  citedUrls: string[];
  competitors: { key: string; name: string; mentioned: boolean; rank: number | null; cited: boolean }[];
  sources: { domain: string; url?: string; rank: number }[];
  /** The searches the AI ran to build its answer (ChatGPT's fan-out queries). */
  fanOut?: string[];
  /** Every business or brand the answer named, tracked or not. */
  named?: { name: string; who: string | null }[];
  /** The sentiment of the sentence that names the client (positive | neutral | negative | unclear), when the client's sentiment switch is on. */
  sentiment?: string | null;
  /** Some runs of this run's cycle are still queued or waiting for their answer, so the cycle is only half read. */
  cyclePending?: boolean;
}

export interface Rate {
  /** Runs that named / cited the client, of runs read. */
  hits: number;
  of: number;
}
export const rateText = (r: Rate) => (r.of ? `${r.hits} of ${r.of}` : "no runs");
export const share = (r: Rate): number | null => (r.of ? r.hits / r.of : null);

export interface CellStats {
  mentioned: Rate;
  cited: Rate;
  /** Average position among the runs that named the client (null: never named). */
  avgRank: number | null;
  bestRank: number | null;
  runs: number;
  lastAt: number | null;
}

const rate = (rows: readonly RunRow[], f: (r: RunRow) => boolean): Rate => ({ hits: rows.filter(f).length, of: rows.length });
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function cellStats(rows: readonly RunRow[]): CellStats {
  const ranks = rows.filter((r) => r.mentioned && r.rank != null).map((r) => r.rank as number);
  return {
    mentioned: rate(rows, (r) => r.mentioned),
    cited: rate(rows, (r) => r.cited),
    avgRank: ranks.length ? +(mean(ranks) as number).toFixed(1) : null,
    bestRank: ranks.length ? Math.min(...ranks) : null,
    runs: rows.length,
    lastAt: rows.length ? Math.max(...rows.map((r) => r.at)) : null,
  };
}

/**
 * The runs of the newest cycle that is fully read (weekly or monthly cycle runs, not the daily or manual extras). A cycle that still has runs
 * queued or waiting is half read: its numbers (and the alerts built on them) would jump as the answers come in, so the newest settled cycle is
 * shown instead. Only when no cycle has settled yet (the very first one) is the half-read cycle used.
 */
export function latestCycle(rows: readonly RunRow[]): { cycleAt: number | null; rows: RunRow[] } {
  const cyc = rows.filter((r) => r.kind === "cycle");
  if (!cyc.length) return { cycleAt: null, rows: [] };
  const ats = [...new Set(cyc.map((r) => r.cycleAt))].sort((a, b) => b - a);
  const at = ats.find((t) => !cyc.some((r) => r.cycleAt === t && r.cyclePending)) ?? ats[0];
  return { cycleAt: at, rows: cyc.filter((r) => r.cycleAt === at) };
}

/** The cycle before the one given. */
export function previousCycle(rows: readonly RunRow[], before: number | null): { cycleAt: number | null; rows: RunRow[] } {
  if (before == null) return { cycleAt: null, rows: [] };
  const cyc = rows.filter((r) => r.kind === "cycle" && r.cycleAt < before);
  if (!cyc.length) return { cycleAt: null, rows: [] };
  const at = Math.max(...cyc.map((r) => r.cycleAt));
  return { cycleAt: at, rows: cyc.filter((r) => r.cycleAt === at) };
}

export interface PlatformScore {
  platform: PlatformId;
  now: CellStats;
  before: CellStats | null;
  /** Change in the share of runs naming the client since the cycle before (percentage points; null: nothing to compare). */
  visibilityChange: number | null;
  citationChange: number | null;
}

/** The score card per platform: this cycle's visibility, rank, citation rate, and what changed since the cycle before. */
export function platformScores(rows: readonly RunRow[], platforms: readonly PlatformId[]): PlatformScore[] {
  const now = latestCycle(rows);
  const before = previousCycle(rows, now.cycleAt);
  return platforms.map((platform) => {
    const a = cellStats(now.rows.filter((r) => r.platform === platform));
    const bRows = before.rows.filter((r) => r.platform === platform);
    const b = bRows.length ? cellStats(bRows) : null;
    const d = (x: Rate, y: Rate | undefined) => (y && x.of && y.of ? Math.round((share(x)! - share(y)!) * 100) : null);
    return { platform, now: a, before: b, visibilityChange: d(a.mentioned, b?.mentioned), citationChange: d(a.cited, b?.cited) };
  });
}

/** Share of voice: the client's mentions of all the tracked brands' mentions in a set of runs (the client and each competitor). */
export function shareOfVoice(rows: readonly RunRow[]): { key: string; name: string; mentions: number; citations: number; share: number | null; citationShare: number | null }[] {
  const tally = new Map<string, { key: string; name: string; mentions: number; citations: number }>();
  const bump = (key: string, name: string, m: boolean, c: boolean) => {
    const e = tally.get(key) ?? { key, name, mentions: 0, citations: 0 };
    if (m) e.mentions++;
    if (c) e.citations++;
    tally.set(key, e);
  };
  for (const r of rows) {
    bump("client", "You", r.mentioned, r.cited);
    for (const c of r.competitors) bump(c.key, c.name, c.mentioned, c.cited);
  }
  const all = [...tally.values()];
  const m = all.reduce((n, e) => n + e.mentions, 0);
  const c = all.reduce((n, e) => n + e.citations, 0);
  return all
    .map((e) => ({ ...e, share: m ? e.mentions / m : null, citationShare: c ? e.citations / c : null }))
    .sort((a, b) => (a.key === "client" ? -1 : b.key === "client" ? 1 : b.mentions - a.mentions || a.name.localeCompare(b.name)));
}

export interface Change {
  promptId: string;
  platform: PlatformId;
  /** "lost": named before and not now. "gained": the reverse. */
  kind: "lost" | "gained";
  before: Rate;
  now: Rate;
}

/** What changed since the cycle before: prompts × platforms where the client went from named to not named (or the reverse), by majority of samples. */
export function changes(rows: readonly RunRow[]): Change[] {
  const now = latestCycle(rows);
  const before = previousCycle(rows, now.cycleAt);
  const by = (rs: readonly RunRow[]) => {
    const m = new Map<string, RunRow[]>();
    for (const r of rs) {
      const k = `${r.promptId}|${r.platform}`;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  };
  const a = by(now.rows);
  const b = by(before.rows);
  const out: Change[] = [];
  for (const [k, cur] of a) {
    const prev = b.get(k);
    if (!prev) continue;
    const x = rate(cur, (r) => r.mentioned);
    const y = rate(prev, (r) => r.mentioned);
    const named = (r: Rate) => r.hits * 2 > r.of;
    if (named(x) === named(y)) continue;
    // A prompt id may itself contain "|"; a platform id never does.
    const cut = k.lastIndexOf("|");
    const promptId = k.slice(0, cut);
    const platform = k.slice(cut + 1);
    out.push({ promptId, platform: platform as PlatformId, kind: named(x) ? "gained" : "lost", before: y, now: x });
  }
  return out.sort((p, q) => (p.kind === q.kind ? 0 : p.kind === "lost" ? -1 : 1));
}

/** A 4-cycle rolling visibility (share of runs naming the client), oldest first, for the trend line. */
export function visibilityTrend(rows: readonly RunRow[], window = 4): { cycleAt: number; share: number | null; rolling: number | null }[] {
  const cycles = [...new Set(rows.filter((r) => r.kind === "cycle").map((r) => r.cycleAt))].sort((a, b) => a - b);
  const pts = cycles.map((c) => ({ cycleAt: c, rate: rate(rows.filter((r) => r.kind === "cycle" && r.cycleAt === c), (r) => r.mentioned) }));
  return pts.map((p, i) => {
    const win = pts.slice(Math.max(0, i + 1 - window), i + 1);
    const hits = win.reduce((n, x) => n + x.rate.hits, 0);
    const of = win.reduce((n, x) => n + x.rate.of, 0);
    return { cycleAt: p.cycleAt, share: share(p.rate), rolling: of ? hits / of : null };
  });
}

/** Sources AI cites across runs, most cited first, each with whether the client is listed there (cited at least once on that domain). */
export function sourceLeaderboard(rows: readonly RunRow[], clientDomain: string | null): { domain: string; citations: number; promptsCiting: number; clientCited: boolean; example?: string }[] {
  const by = new Map<string, { citations: number; prompts: Set<string>; example?: string }>();
  for (const r of rows) {
    const seen=new Set<string>();
    for (const s of r.sources) {
      if(seen.has(s.domain))continue;seen.add(s.domain);
      const e = by.get(s.domain) ?? { citations: 0, prompts: new Set<string>() };
      e.citations++;
      e.prompts.add(r.promptId);
      e.example ??= s.url;
      by.set(s.domain, e);
    }
  }
  return [...by.entries()]
    .map(([domain, e]) => ({ domain, citations: e.citations, promptsCiting: e.prompts.size, clientCited: !!clientDomain && (domain === clientDomain || domain.endsWith(`.${clientDomain}`)), ...(e.example ? { example: e.example } : {}) }))
    .sort((a, b) => b.citations - a.citations || a.domain.localeCompare(b.domain));
}

const majority = (r: Rate) => r.hits * 2 > r.of;

export interface CompetitorRow {
  key: string;
  name: string;
  mentions: number;
  share: number | null;
  /** Named in how many of the newest cycle's runs, per platform. */
  byPlatform: Partial<Record<PlatformId, Rate>>;
  /** Prompts × platforms where they are named (in most runs) and the client is not. */
  ahead: { promptId: string; platform: PlatformId; theirs: Rate; ours: Rate }[];
}

/**
 * Who the AIs recommend: each tracked competitor's visibility per platform in the newest cycle, and the prompts where they are named and
 * the client isn't. `alsoNamed` is what the answers named that is neither the client nor a tracked competitor (most often first).
 */
export function competitorBoard(rows: readonly RunRow[]): { competitors: CompetitorRow[]; alsoNamed: { name: string; count: number }[]; runs: number } {
  const now = latestCycle(rows).rows;
  const sov = shareOfVoice(now).filter((x) => x.key !== "client");
  const competitors = sov.map((e) => {
    const byPlatform: Partial<Record<PlatformId, Rate>> = {};
    const cells = new Map<string, { theirs: Rate; ours: Rate; promptId: string; platform: PlatformId }>();
    for (const r of now) {
      const c = r.competitors.find((x) => x.key === e.key);
      const p = (byPlatform[r.platform] ??= { hits: 0, of: 0 });
      p.of++;
      if (c?.mentioned) p.hits++;
      const k = `${r.promptId}|${r.platform}`;
      const cell = cells.get(k) ?? { theirs: { hits: 0, of: 0 }, ours: { hits: 0, of: 0 }, promptId: r.promptId, platform: r.platform };
      cell.theirs.of++;
      cell.ours.of++;
      if (c?.mentioned) cell.theirs.hits++;
      if (r.mentioned) cell.ours.hits++;
      cells.set(k, cell);
    }
    const ahead = [...cells.values()].filter((c) => majority(c.theirs) && !majority(c.ours)).sort((a, b) => a.promptId.localeCompare(b.promptId) || a.platform.localeCompare(b.platform));
    return { key: e.key, name: e.name, mentions: e.mentions, share: e.share, byPlatform, ahead };
  });
  const tracked = new Set(now.flatMap((r) => r.competitors.map((c) => normalizeIdentity(c.name))));
  const tally = new Map<string, { name: string; count: number }>();
  for (const r of now) {
    const seen=new Set<string>();
    for (const n of r.named ?? []) {
      const k = normalizeIdentity(n.name);
      if(seen.has(k))continue;seen.add(k);
      // `who` is set when the answer's entity matched the client or a tracked competitor (by name, alias or domain): not "also named".
      if (!k || n.who || tracked.has(k) || k === "you") continue;
      const e = tally.get(k) ?? { name: n.name.trim(), count: 0 };
      e.count++;
      tally.set(k, e);
    }
  }
  return { competitors, alsoNamed: [...tally.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 15), runs: now.length };
}

export function citationKey(raw:string):string {
  try {const u=new URL(raw);u.hash="";u.hostname=u.hostname.toLowerCase().replace(/^www\./,"");u.protocol="https:";for(const k of [...u.searchParams.keys()])if(/^utm_|^(gclid|fbclid)$/i.test(k))u.searchParams.delete(k);u.pathname=u.pathname.replace(/\/$/,"")||"/";return u.toString();}catch{return raw;}
}
/** The client's own pages the AIs cited, most cited first (how many runs cited each, and for how many prompts). */
export function citedPages(rows: readonly RunRow[]): { url: string; citations: number; prompts: number }[] {
  const by = new Map<string, { citations: number; prompts: Set<string> }>();
  for (const r of rows) {
    for (const u of new Set(r.citedUrls.map(citationKey))) {
      const e = by.get(u) ?? { citations: 0, prompts: new Set<string>() };
      e.citations++;
      e.prompts.add(r.promptId);
      by.set(u, e);
    }
  }
  return [...by.entries()].map(([url, e]) => ({ url, citations: e.citations, prompts: e.prompts.size })).sort((a, b) => b.citations - a.citations || a.url.localeCompare(b.url));
}

/** The searches the AIs ran (fan-out), most frequent first: what people's questions break down into, as content ideas. */
export function fanOutBoard(rows: readonly RunRow[]): { query: string; count: number; prompts: number }[] {
  const by = new Map<string, { query: string; count: number; prompts: Set<string> }>();
  for (const r of rows) {
    for (const q of new Set(r.fanOut ?? [])) {
      const k = q.trim().toLowerCase();
      if (!k) continue;
      const e = by.get(k) ?? { query: q.trim(), count: 0, prompts: new Set<string>() };
      e.count++;
      e.prompts.add(r.promptId);
      by.set(k, e);
    }
  }
  return [...by.values()].map((e) => ({ query: e.query, count: e.count, prompts: e.prompts.size })).sort((a, b) => b.count - a.count || a.query.localeCompare(b.query));
}

/** One line for a client in the Portfolio: the share of the newest cycle's runs that named the client, and the change since the cycle before. */
export function portfolioLine(rows: readonly RunRow[]): { cycleAt: number | null; named: Rate; change: number | null; lost: number } {
  const now = latestCycle(rows);
  const before = previousCycle(rows, now.cycleAt);
  const a = rate(now.rows, (r) => r.mentioned);
  const b = rate(before.rows, (r) => r.mentioned);
  return { cycleAt: now.cycleAt, named: a, change: a.of && b.of ? Math.round((share(a)! - share(b)!) * 100) : null, lost: changes(rows).filter((c) => c.kind === "lost").length };
}

export type SentimentTally = { positive: number; neutral: number; negative: number; unclear: number };

/** The sentiment of the sentences that name the client in the newest cycle, by platform (only platforms with any); null when none was read. */
export function sentimentBoard(rows: readonly RunRow[]): Partial<Record<PlatformId, SentimentTally>> | null {
  const out: Partial<Record<PlatformId, SentimentTally>> = {};
  for (const r of latestCycle(rows).rows) {
    if (!r.sentiment) continue;
    const t = (out[r.platform] ??= { positive: 0, neutral: 0, negative: 0, unclear: 0 });
    if (r.sentiment in t) t[r.sentiment as keyof SentimentTally]++;
    else t.unclear++;
  }
  return Object.keys(out).length ? out : null;
}
