// The AI visibility section of the monthly client report: what the AIs said about the client in the month, in words a client reads, from
// the stored runs. Every number is "named in 7 of 9 answers", never a bare percentage; Claude and Perplexity are labelled API answers.
// Nothing is invented: a month with no answers has no section. Pure: the server builds it, the app and the MCP show it.

import { cellStats, changes, citedPages, competitorBoard, latestCycle, previousCycle, sentimentBoard, sourceLeaderboard, type Rate, type RunRow, type SentimentTally } from "./metrics.ts";
import { platformOf, type PlatformId } from "./platforms.ts";

export interface AiReportPart {
  /** yyyy-mm. */
  month: string;
  cycleAt: number;
  previousCycleAt?: number | null;
  comparison?: "previous-check";
  unread?: number;
  unavailableCounts?:Record<string,number>;
  cohortChanged?: boolean;
  brandRuns?: number;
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
  const unique = [...new Map(rows.map(r=>[r.id,r])).values()];
  const unavailable=unique.filter(r=>monthOf(r.at)===o.month && ["failed","error","unread","no-answer","queued","posted"].includes(String((r as RunRow & {status?:string}).status??"")));
  const unavailableCounts=Object.fromEntries(["failed","error","unread","no-answer","queued","posted"].map(status=>[status,unavailable.filter(r=>(r as RunRow & {status?:string}).status===status).length]));
  const eligible = unique.filter(r => !["failed","error","unread","no-answer","queued","posted"].includes(String((r as RunRow & {status?:string}).status??"")));
  const inMonth = eligible.filter((r) => monthOf(r.at) <= o.month);
  const now = latestCycle(inMonth);
  if (now.cycleAt == null || monthOf(now.cycleAt) !== o.month) {if(!unavailable.length)return null;return {month:o.month,cycleAt:Math.max(...unavailable.map(r=>r.cycleAt)),runs:0,platforms:[],unread:unavailable.length,unavailableCounts,competitors:[],alsoNamed:[],citedPages:[],lost:[],gained:[],topSources:[],sentiment:null,notes:["Stored attempts have no readable answer in this month. They are excluded from mention and citation samples."]};}
  const before = previousCycle(inMonth, now.cycleAt);
  const cohort = (r:RunRow) => `${r.promptId}|${r.promptText?.trim().toLowerCase()??"unverified-text"}|${r.platform}|${r.sample}`;
  const nowKeys=new Set(now.rows.map(cohort)), beforeKeys=new Set(before.rows.map(cohort));
  const cohortChanged=!now.rows.every(r=>!!r.promptText) || !before.rows.every(r=>!!r.promptText) || nowKeys.size!==beforeKeys.size || [...nowKeys].some(k=>!beforeKeys.has(k));
  const ids = [...new Set(now.rows.map((r) => r.platform))];
  const platforms = ids.map((platform) => {
    const a = cellStats(now.rows.filter((r) => r.platform === platform));
    const b = before.rows.filter((r) => r.platform === platform);
    const matchedNow=now.rows.filter(r=>r.platform===platform && beforeKeys.has(cohort(r)));
    const matchedBefore=b.filter(r=>nowKeys.has(cohort(r)));
    const bb = !cohortChanged && matchedBefore.length ? cellStats(matchedBefore) : null;
    const change = bb && matchedNow.length>=10 && bb.mentioned.of>=10 ? Math.round((a.mentioned.hits / a.mentioned.of - bb.mentioned.hits / bb.mentioned.of) * 100) : null;
    return { platform, label: platformOf(platform)?.label ?? platform, apiAnswer: platformOf(platform)?.source === "api", named: a.mentioned, cited: a.cited, avgRank: a.avgRank, changePoints: change, namedBefore: bb ? bb.mentioned : null };
  });
  const text = (id: string) => prompts.find((p) => p.id === id)?.text ?? id;
  const ch = changes(inMonth).filter(c=>!cohortChanged && c.before.of>=10 && c.now.of>=10).map((c) => ({ prompt: text(c.promptId), platform: platformOf(c.platform)?.label ?? c.platform, before: c.before, now: c.now, kind: c.kind }));
  const notes: string[] = [];
  if(cohortChanged)notes.push("The saved question wording or tool sample changed or could not be verified. These checks are not comparable.");
  notes.push("The comparison is with the previous check, not necessarily the previous month. Fewer than ten answers is an observation, not a trend.");
  if (platforms.some((p) => p.apiAnswer)) notes.push("Some of our AI checks read the answer straight from the AI provider, so they can differ a little from what a person sees in the app.");
  notes.push("AI answers change from one check to the next, so each number says how many answers it is made of.");
  return {
    month: o.month,
    cycleAt: now.cycleAt, previousCycleAt:before.cycleAt, comparison:"previous-check", cohortChanged, unavailableCounts, unread:unique.filter(r=>monthOf(r.at)===o.month && ["failed","error","unread","no-answer","queued","posted"].includes(String((r as RunRow & {status?:string}).status??""))).length,
    runs: now.rows.length,
    platforms,
    lost: ch.filter((c) => c.kind === "lost").slice(0, 5).map(({ kind: _k, ...c }) => c),
    gained: ch.filter((c) => c.kind === "gained").slice(0, 5).map(({ kind: _k, ...c }) => c),
    ...(() => {
      const cb = competitorBoard(now.rows);
      const of = cb.runs;
      return {
        competitors: cb.competitors.filter((c) => c.mentions > 0).slice(0, 5).map((c) => ({ name: c.name, named: { hits: c.mentions, of } })),
        alsoNamed: cb.alsoNamed.slice(0, 5).map((c) => ({ name: c.name, named: { hits: c.count, of } })),
        citedPages: citedPages(now.rows).slice(0, 5).map((c) => ({ url: c.url, cited: { hits: c.citations, of: now.rows.length } })),
      };
    })(),
    topSources: sourceLeaderboard(now.rows, o.clientDomain ?? null).filter((s) => !s.clientCited && !/^(images\.openai\.com|.*\.gstatic\.com|.*\.googleusercontent\.com)$/i.test(s.domain)).slice(0, 5).map((s) => ({ domain: s.domain, citations: s.citations })),
    sentiment: sentimentBoard(now.rows),
    notes,
  };
}
