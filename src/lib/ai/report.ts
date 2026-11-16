// The AI visibility section of the monthly client report: what the AIs said about the client in the month, in words a client reads, from
// the stored runs. Every number is "named in 7 of 9 answers", never a bare percentage; Claude and Perplexity are labelled API answers.
// Nothing is invented: a month with no answers has no section. Pure: the server builds it, the app and the MCP show it.

import { dayIn, monthIn } from "../report/clientZone.ts";
import { cellStats, changes, citedPages, competitorBoard, sentimentBoard, sourceLeaderboard, type Rate, type RunRow, type SentimentTally } from "./metrics.ts";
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

const monthOfIn = (ms: number, zone?: string | null) => monthIn(ms, zone);

/**
 * FIX 21 item 6: the cycle each AI tool is read from. A tool's cycles of the month are listed newest first; the report reads the newest FULL one (at least 90% of the answers of the
 * tool's biggest cycle of the month), never an early or half-read one (Miracle, Moro, FD). A cycle still waiting on answers is skipped for a settled one, as before. `cycleDay`
 * (selection.ai.cycle) names a day: the tool's cycle that began that day is read instead, when it has one.
 * Returns each tool's chosen cycle and the cycle before it (the newest earlier settled one).
 */
export function chooseCycles(rows: readonly RunRow[], o: { month: string; zone?: string | null; cycleDay?: string | null }): { now: RunRow[]; before: RunRow[]; cycleAt: number | null; previousCycleAt: number | null; byPlatform: Record<string, { cycleAt: number; previousAt: number | null; answers: number; biggest: number }> } {
  const cyc = rows.filter((r) => r.kind === "cycle");
  const out = { now: [] as RunRow[], before: [] as RunRow[], cycleAt: null as number | null, previousCycleAt: null as number | null, byPlatform: {} as Record<string, { cycleAt: number; previousAt: number | null; answers: number; biggest: number }> };
  for (const platform of [...new Set(cyc.map((r) => r.platform))]) {
    const mine = cyc.filter((r) => r.platform === platform);
    const at = new Map<number, RunRow[]>();
    for (const r of mine) at.set(r.cycleAt, [...(at.get(r.cycleAt) ?? []), r]);
    const inMonth = [...at.entries()].filter(([t]) => monthOfIn(t, o.zone) === o.month).sort((a, b) => b[0] - a[0]);
    if (!inMonth.length) continue;
    const settled = inMonth.filter(([, rs]) => !rs.some((r) => r.cyclePending));
    const biggest = Math.max(...(settled.length ? settled : inMonth).map(([, rs]) => rs.length));
    const full = (settled.length ? settled : inMonth).filter(([, rs]) => rs.length >= Math.ceil(0.9 * biggest));
    const named = o.cycleDay ? inMonth.find(([t]) => dayIn(t, o.zone) === o.cycleDay) : undefined;
    const [cycleAt, chosen] = named ?? full[0] ?? inMonth[0];
    const earlier = [...at.entries()].filter(([t, rs]) => t < cycleAt && !rs.some((r) => r.cyclePending)).sort((a, b) => b[0] - a[0])[0];
    out.now.push(...chosen);
    if (earlier) out.before.push(...earlier[1]);
    out.byPlatform[platform] = { cycleAt, previousAt: earlier?.[0] ?? null, answers: chosen.length, biggest };
  }
  const nows = Object.values(out.byPlatform);
  out.cycleAt = nows.length ? Math.max(...nows.map((x) => x.cycleAt)) : null;
  const prev = nows.map((x) => x.previousAt).filter((x): x is number => x != null);
  out.previousCycleAt = prev.length ? Math.max(...prev) : null;
  return out;
}

/**
 * The newest cycle read in `month` (or, for a month still going, so far), against the cycle before it. Null when no answer of a cycle
 * was read in the month.
 */
export function aiReportPart(rows: readonly RunRow[], prompts: readonly { id: string; text: string }[], o: { month: string; clientDomain?: string | null; /** The client's own time zone (FIX 21 item 1). */ zone?: string | null; /** A chosen cycle day, "yyyy-mm-dd" (selection.ai.cycle). */ cycleDay?: string | null }): AiReportPart | null {
  const monthOf = (ms: number) => monthOfIn(ms, o.zone);
  const unique = [...new Map(rows.map(r=>[r.id,r])).values()];
  const unavailable=unique.filter(r=>monthOf(r.at)===o.month && ["failed","error","unread","no-answer","queued","posted"].includes(String((r as RunRow & {status?:string}).status??"")));
  const unavailableCounts=Object.fromEntries(["failed","error","unread","no-answer","queued","posted"].map(status=>[status,unavailable.filter(r=>(r as RunRow & {status?:string}).status===status).length]));
  const eligible = unique.filter(r => !["failed","error","unread","no-answer","queued","posted"].includes(String((r as RunRow & {status?:string}).status??"")));
  const inMonth = eligible.filter((r) => monthOf(r.at) <= o.month);
  const picked = chooseCycles(inMonth, { month: o.month, zone: o.zone, cycleDay: o.cycleDay });
  const now = { cycleAt: picked.cycleAt, rows: picked.now };
  if (now.cycleAt == null || monthOf(now.cycleAt) !== o.month) {if(!unavailable.length)return null;return {month:o.month,cycleAt:Math.max(...unavailable.map(r=>r.cycleAt)),runs:0,platforms:[],unread:unavailable.length,unavailableCounts,competitors:[],alsoNamed:[],citedPages:[],lost:[],gained:[],topSources:[],sentiment:null,notes:["Stored attempts have no readable answer in this month. They are excluded from mention and citation samples."]};}
  const before = { cycleAt: picked.previousCycleAt, rows: picked.before };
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
  const ch = [...new Set(now.rows.map((r) => r.platform))].flatMap((pl) => changes([...now.rows.filter((r) => r.platform === pl), ...before.rows.filter((r) => r.platform === pl)])).filter(c=>!cohortChanged && c.before.of>=10 && c.now.of>=10).map((c) => ({ prompt: text(c.promptId), platform: platformOf(c.platform)?.label ?? c.platform, before: c.before, now: c.now, kind: c.kind }));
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
