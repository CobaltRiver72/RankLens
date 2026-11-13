// AI in the client report (Kalraj, 2026-11-13, Fix 11): only a package with "AI in report" on (Foundation, Clarity, Growth) shows AI data. For every other
// package, and for "Package not set", this takes EVERY trace of AI out of the report, not just the AI section: the two AI sections, the "named you" tile, the
// headline line, the AI win cards, the AI column of "Results by service and city", the AI work lines, the AI priorities, the two AI glossary words and the
// "AI" in the search visibility line. The search visibility score itself is computed without AI when the report is built (src/lib/market/share.ts
// withoutPlaces); this file only removes what is left of AI in an already-built report.
//
// The opening note may still say people ask ChatGPT (general news, no client data), so the note is never touched.
// Pure: the stored report is not changed; the caller gets a copy.

import { aiInReportOf } from "../packages/model.ts";
import { withoutSentences } from "./neverEmpty.ts";
import type { ClientReport } from "./monthly.ts";
import { AI_WORK_KINDS, LINE } from "./progressLines.ts";
import type { WorkGroup } from "./workGroups.ts";

/** Any word that points at AI: "AI" (as capitals), the AI tools by name, Google's AI box, AI Mode and Overviews. */
export const hasAiTrace = (s: unknown): boolean => {
  const t = String(s ?? "");
  return /\bAI\b/.test(t) || /\b(?:ChatGPT|Gemini|Perplexity|Copilot|AI Overviews?|AI Mode|answer engines?)\b/i.test(t);
};
const aiKind = (k: unknown) => AI_WORK_KINDS.has(String(k ?? ""));

/** True when this report's package shows AI data. A report with no package information is left as it is. */
export const showsAi = (r: Pick<ClientReport, "clientPackage">): boolean => aiInReportOf(r.clientPackage);

/** The month's own package decides, even before its start date (every other package rule waits for that date). */
export function withoutAi(r: ClientReport): ClientReport {
  if (showsAi(r)) return r;
  const gone = ["ai", "aiKeywords"];
  // The client's own name is never read as AI wording (a shop called "AI Auto Spa" keeps its name).
  const mine = (s: unknown) => (r.client?.name ? String(s ?? "").split(r.client.name).join(" ") : String(s ?? ""));
  const trace = (s: unknown) => hasAiTrace(mine(s));
  const noAi = <T extends { title?: string; text?: string; why?: string; sentence?: string; number?: string; whatWeDo?: string }>(x: T) => !trace(`${x.title ?? ""} ${x.text ?? ""} ${x.why ?? ""} ${x.sentence ?? ""} ${x.number ?? ""} ${x.whatWeDo ?? ""}`);
  const metricAi = (m: string) => /^ai\./.test(m) || m === "share.ai" || m === "share.aiOverview";
  const custom = { order: [], hidden: [], blocks: [], notes: {}, charts: { donut: true, bars: true }, ...(r.custom ?? {}) } as NonNullable<ClientReport["custom"]>;
  {
    custom.hidden = [...new Set([...(custom.hidden ?? []), ...gone])];
    custom.numberStrip = (custom.numberStrip ?? ["clicks", "leads", "visibility", "ai"]).filter((id) => id !== "ai");
    if (custom.wins) custom.wins = custom.wins.filter(noAi);
    if (custom.drops) custom.drops = custom.drops.filter(noAi);
    if (custom.priorities) custom.priorities = custom.priorities.filter(noAi);
    if (custom.extraWork) custom.extraWork = custom.extraWork.filter((x) => !trace(x.text));
    if (custom.kpis) custom.kpis = custom.kpis.filter((k) => !metricAi(k.metric));
  }
  const keepItem = (w: { title?: string; why?: string; kind?: string }) => !trace(`${w.title ?? ""} ${w.why ?? ""}`) && !aiKind(w.kind);
  const workGroups: WorkGroup[] = (r.workGroups ?? [])
    .map((g) => ({
      ...g,
      items: g.items
        .filter((w) => !trace(w.line) && !aiKind(w.kind))
        // The FAQ line that says "answer-style" is the AI wording; a client without AI reads the plain one.
        .map((w) => (w.kind === "faq" && w.line === LINE.faqAi ? { ...w, line: LINE.faqPlain } : w)),
    }))
    .filter((g) => g.items.length);
  const ms = r.marketShare;
  const marketShare = ms
    ? {
        ...ms,
        markets: ms.markets.map((m) => ({ ...m, rows: m.rows.filter((row) => row.place !== "ai" && row.place !== "aiOverview") })),
        // A report built before this rule has a score that includes AI, and it cannot be recomputed from what the page keeps: it waits for the rebuild.
        ...(ms.aiFree ? {} : { charts: undefined, scorePending: true }),
      }
    : ms;
  const goalRows = <T extends { rows: { key: string }[] }>(g: T | null): T | null => (g ? { ...g, rows: g.rows.filter((row) => row.key !== "ai" && row.key !== "aiOverview") } : g);
  const out: ClientReport = {
    ...r,
    aiOff: true,
    ai: null,
    aiKeywords: undefined,
    hidden: [...new Set([...(r.hidden ?? []), ...gone])],
    // A line keeps its other sentences (an owner's own words are changed only by taking the AI sentence out of them).
    headline: (r.headline ?? []).map((l) => withoutSentences(l, trace)).filter(Boolean),
    ...(r.builtHeadline ? { builtHeadline: r.builtHeadline.map((l) => withoutSentences(l, trace)).filter(Boolean) } : {}),
    notes: (r.notes ?? []).filter((n) => !trace(n)),
    workGroups,
    didItWork: (r.didItWork ?? []).filter((d) => !trace(d.line)),
    market: (r.market ?? []).filter((m) => !trace(`${m.text} ${m.kind ?? ""}`)),
    ...(r.kpis ? { kpis: r.kpis.filter((k) => !metricAi(k.metric)) } : {}),
    ...(marketShare ? { marketShare } : {}),
    ...(r.goals ? { goals: { ...r.goals, lastMonth: goalRows(r.goals.lastMonth), next: goalRows(r.goals.next) } } : {}),
    ...(r.firstLook ? { firstLook: { ...r.firstLook, ai: [] } } : {}),
    next: {
      ...r.next,
      items: (r.next.items ?? []).filter(keepItem),
      ...(r.next.backlog ? { backlog: r.next.backlog.filter(keepItem) } : {}),
      ...(r.next.groups ? { groups: r.next.groups.map((g) => ({ ...g, items: g.items.filter((w) => !trace(`${w.title} ${w.clientLine ?? ""}`) && !aiKind(w.kind)) })).filter((g) => g.items.length) } : {}),
    },
    custom,
  };
  return out;
}

// "Since we started" and "Year in review" (Kalraj, 2026-11-13, Fix 15): the same package rule as the monthly report. A client whose package shows no AI data gets
// no AI part, number, word or work line in these two reports. They are made from frozen snapshots, so the AI part of every snapshot is taken out before anything
// is worked out (the figures, headline, wins, notes, table columns and page all follow), and the gaps are checked for AI words. These reports show no
// search visibility score, so there is no score to work out again without AI.
import type { Snapshot } from "./snapshot.ts";
export const snapshotWithoutAi = <T extends Snapshot | null | undefined>(s: T): T =>
  (s ? { ...s, ai: null, gaps: (s.gaps ?? []).filter((g) => !hasAiTrace(g)) } : s) as T;
/** Finished-work groups without the AI lines (the AI work kinds and any line that points at AI). */
export const workGroupsWithoutAi = (groups: WorkGroup[]): WorkGroup[] =>
  groups.map((g) => ({ ...g, items: g.items.filter((w) => !hasAiTrace(w.line) && !AI_WORK_KINDS.has(String(w.kind ?? ""))).map((w) => (w.kind === "faq" && w.line === LINE.faqAi ? { ...w, line: LINE.faqPlain } : w)) })).filter((g) => g.items.length);
