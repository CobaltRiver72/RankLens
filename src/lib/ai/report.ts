// The AI visibility section of the monthly client report: what the AIs said about the client in the month, in words a client reads, from
// the stored runs. Every number is "named in 7 of 9 answers", never a bare percentage; Claude and Perplexity are labelled API answers.
// Nothing is invented: a month with no answers has no section. Pure: the server builds it, the app and the MCP show it.

import { cellStats, changes, citedPages, competitorBoard, latestCycle, previousCycle, sentimentBoard, sourceLeaderboard, type Rate, type RunRow, type SentimentTally } from "./metrics.ts";
import { platformOf, type PlatformId } from "./platforms.ts";

export interface AiReportPart {
  /** yyyy-mm. */
  month: string;
  cycleAt: number;
  runs: number;
  platforms: { platform: PlatformId; label: string; apiAnswer: boolean; named: Rate; cited: Rate; avgRank: number | null; changePoints: number | null; /** Named in how many of the answers of the cycle before (absent: not asked then, or stored before this was kept). */ namedBefore?: Rate | null }[];
  /** The tracked competitors the AI answers named, and in how many of this cycle's answers (most first). Absent in a part stored before this was kept. */
  competitors?: { name: string; named: Rate }[];
  /** Businesses the answers named that are neither the client nor a tracked competitor: in how many answers. */
  alsoNamed?: { name: string; named: Rate }[];
  /** The client's own pages the answers cited, most cited first: in how many answers. */
  citedPages?: { url: string; cited: Rate }[];
  lost: { prompt: string; platform: string; before: Rate; now: Rate }[];
  gained: { prompt: string; platform: string; before: Rate; now: Rate }[];
  topSources: { domain: string; citations: number }[];
  sentiment: Partial<Record<PlatformId, SentimentTally>> | null;
  notes: string[];
}

const monthOf = (ms: number) => new Date(ms).toISOString().slice(0, 7);

/**
 * The newest cycle read in `month` (or, for a month still going, so far), against the cycle before it. Null when no answer of a cycle
 * was read in the month.
 */
export function aiReportPart(rows: readonly RunRow[], prompts: readonly { id: string; text: string }[], o: { month: string; clientDomain?: string | null }): AiReportPart | null {
  const inMonth = rows.filter((r) => monthOf(r.at) <= o.month);
  const now = latestCycle(inMonth);
  if (now.cycleAt == null || monthOf(now.cycleAt) !== o.month) return null;
  const before = previousCycle(inMonth, now.cycleAt);
  const ids = [...new Set(now.rows.map((r) => r.platform))];
  const platforms = ids.map((platform) => {
    const a = cellStats(now.rows.filter((r) => r.platform === platform));
    const b = before.rows.filter((r) => r.platform === platform);
    const bb = b.length ? cellStats(b) : null;
    const change = bb && a.mentioned.of && bb.mentioned.of ? Math.round((a.mentioned.hits / a.mentioned.of - bb.mentioned.hits / bb.mentioned.of) * 100) : null;
    return { platform, label: platformOf(platform)?.label ?? platform, apiAnswer: platformOf(platform)?.source === "api", named: a.mentioned, cited: a.cited, avgRank: a.avgRank, changePoints: change, namedBefore: bb ? bb.mentioned : null };
  });
  const text = (id: string) => prompts.find((p) => p.id === id)?.text ?? id;
  const ch = changes(inMonth).map((c) => ({ prompt: text(c.promptId), platform: platformOf(c.platform)?.label ?? c.platform, before: c.before, now: c.now, kind: c.kind }));
  const notes: string[] = [];
  if (platforms.some((p) => p.apiAnswer)) notes.push("Some of our AI checks read the answer straight from the AI provider, so they can differ a little from what a person sees in the app.");
  notes.push("AI answers change from one check to the next, so each number says how many answers it is made of.");
  return {
    month: o.month,
    cycleAt: now.cycleAt,
    runs: now.rows.length,
    platforms,
    lost: ch.filter((c) => c.kind === "lost").slice(0, 5).map(({ kind: _k, ...c }) => c),
    gained: ch.filter((c) => c.kind === "gained").slice(0, 5).map(({ kind: _k, ...c }) => c),
    ...(() => {
      const cb = competitorBoard(inMonth);
      const of = cb.runs;
      return {
        competitors: cb.competitors.filter((c) => c.mentions > 0).slice(0, 5).map((c) => ({ name: c.name, named: { hits: c.mentions, of } })),
        alsoNamed: cb.alsoNamed.slice(0, 5).map((c) => ({ name: c.name, named: { hits: c.count, of } })),
        citedPages: citedPages(now.rows).slice(0, 5).map((c) => ({ url: c.url, cited: { hits: c.citations, of: now.rows.length } })),
      };
    })(),
    topSources: sourceLeaderboard(now.rows, o.clientDomain ?? null).filter((s) => !s.clientCited).slice(0, 5).map((s) => ({ domain: s.domain, citations: s.citations })),
    sentiment: sentimentBoard(inMonth),
    notes,
  };
}
