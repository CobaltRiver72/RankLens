// change_results: "What changed after" for one note or change, keyword by keyword (docs/PROMPT-TIMELINE-NOTES.md). The same read as the table
// in the app (Timeline, the chart notes): the 28 days before against the first 28, 56 and 90 days after, from /api/learn/keyword-outcome.
import { z } from "zod";
import { authedFetch } from "../vaultSource.mjs";
import { DAY, PROJECT, guarded, json, projectRef, resolveProject } from "../toolkit.mjs";
import { AFTER_WINDOWS, BEFORE_DAYS, CLICKS_VERDICT_TEXT, VERDICT_TEXT, WINDOW_NOTE, countChangeText, countMoveText, posChangeText, posMoveText, rowVerdict, spanOf, stateText } from "../../src/lib/work/beforeAfter.ts";

async function learn(pathAndQuery) {
  const res = await authedFetch(`/api/learn/${pathAndQuery}`);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(`Change results: HTTP ${res.status}${body?.message ? ` — ${body.message}` : body?.code ? ` (${body.code})` : ""}`);
  return body;
}

const pos = (w, maps = false) => (w ? { change: posChangeText(w, maps), ...(posMoveText(w) ? { move: posMoveText(w) } : {}), verdict: w.verdict, readings: { before: w.before.n, after: w.after?.n ?? 0 }, ...(w.controlChange != null ? { untouchedKeywordsMoved: w.controlChange } : {}) } : null);
// Search Console counts: read to the last settled day, so a window can be "so far" while Google's own are complete; the days counted are said.
const cnt = (w, clicks) =>
  w
    ? {
        change: countChangeText(w),
        ...(countMoveText(w) ? { move: countMoveText(w) } : {}),
        ...(clicks ? { verdict: w.verdict } : {}),
        ...(w.state === "complete" ? {} : { state: stateText(w.days, w.elapsed, w.state) }),
        days: { before: w.before.days, after: w.after?.days ?? 0 },
        ...(w.historyShort ? { note: "Search Console history is stored from too late to cover the 28 days before: not enough history before." } : {}),
      }
    : null;

/** One keyword table (server/learnData.mjs outcomeByKeyword) as change_results shows it. */
export const keywordResultsView = (o, windows = AFTER_WINDOWS) => ({
  day: o.day,
  ...(o.event ? { change: o.event } : {}),
  scope: o.scope,
  windowsAre: `${BEFORE_DAYS} days before the day against the first N days after it`,
  summary: Object.fromEntries(windows.map((n) => [`${n} days`, o.summary[AFTER_WINDOWS.indexOf(n)]])),
  state: Object.fromEntries(windows.map((n) => [`${n} days`, stateText(n, spanOf(o.day, o.today, n).elapsed, spanOf(o.day, o.today, n).state)])),
  keywords: o.rows.map((r) => ({
    keyword: r.keyword,
    source: r.source,
    page: r.page,
    results: Object.fromEntries(
      windows.map((n) => {
        const i = AFTER_WINDOWS.indexOf(n);
        const v = rowVerdict(r, i);
        return [
          `${n} days`,
          {
            result: v.verdict === "improved" || v.verdict === "declined" || v.verdict === "flat" ? VERDICT_TEXT[v.verdict] : VERDICT_TEXT[v.verdict],
            judgedOn: v.basis,
            googleComputer: pos(r.google.find((g) => g.device === "desktop")?.windows[i]),
            googlePhone: pos(r.google.find((g) => g.device === "mobile")?.windows[i]),
            maps: pos(r.maps?.[i], true),
            searchConsolePosition: pos(r.gscPosition?.[i]),
            clicks: cnt(r.clicks?.[i], true),
            impressions: cnt(r.impressions?.[i], false),
            ...(r.clicks?.[i]?.verdict === "too-few" ? { clicksNote: CLICKS_VERDICT_TEXT["too-few"] } : {}),
          },
        ];
      }),
    ),
  })),
  comparison: o.control.why ? `No control for Google ranks: ${o.control.why}.` : `Google ranks are judged against ${o.control.keywords} tracked keywords nobody changed near this day. Maps, Search Console and the counts are not adjusted.`,
  alsoNearThisDay: o.overlaps.map((e) => ({ day: e.day, source: e.source, title: e.title })),
  label: o.label,
  ...(o.truncated ? { moreKeywordsNotShown: o.truncated } : {}),
  notes: o.notes,
  ...(o.settledTo ? { searchConsoleReadTo: o.settledTo } : {}),
  howToRead: WINDOW_NOTE,
});

export function registerChangeResultsTools(server) {
  server.registerTool(
    "change_results",
    {
      title: "What changed after (a note or change, keyword by keyword)",
      description:
        "Read-only. Did it work? For one note or change (give its id: from list_annotations, client_timeline or change_log) the table of every keyword in its scope: where Google had it before → after (computer and phone apart), Maps, Search Console position, clicks and impressions, the 28 days before against the first 28, 56 and 90 days after. A page note: the keywords the page ranks for (tracked ones and Search Console's); a site note: the tracked keywords; a note naming keywords: those keywords. Google ranks are judged beyond tracked keywords nobody changed near the day; a window not over is 'so far', under 7 days is 'too soon', and a keyword with too few readings or clicks is 'too few to tell', never a number. The other changes near the day are listed beside it: indicative, not proof. Without an id, give a day and a scope (site, page, keyword or keywords). Same table as the app's 'What changed after'. After logging a note, read this when asked 'did it work'.",
      inputSchema: {
        project: PROJECT,
        id: z.string().max(500).optional().describe("A note's id (list_annotations), a timeline event id (client_timeline) or a change Log entry id (change_log)."),
        day: DAY.optional().describe("With no id: the day of the change."),
        scope: z.enum(["site", "page", "keyword", "keywords"]).optional().describe("With no id: what the change was about (default the whole client)."),
        value: z.string().max(2000).optional().describe("The page address, or the keyword, for scope page or keyword."),
        keywords: z.array(z.string().min(1).max(120)).max(20).optional().describe("The keywords, for scope keywords (or extra keywords of a page change)."),
        windowDays: z.union([z.literal(28), z.literal(56), z.literal(90)]).optional().describe("One window only; default all three."),
      },
    },
    guarded(async ({ project, id, day, scope = "site", value, keywords, windowDays }) => {
      const p = await resolveProject(project);
      let q = `client=${encodeURIComponent(p.id)}`;
      if (id) q += `&event=${encodeURIComponent(id)}`;
      else {
        if (!day) throw new Error("Give the note's id, or a day and a scope.");
        if ((scope === "page" || scope === "keyword") && !value) throw new Error("A page or keyword scope needs a value.");
        if (scope === "keywords" && !keywords?.length) throw new Error("scope keywords needs keywords.");
        q += `&day=${day}&kind=${scope}${value ? `&value=${encodeURIComponent(value)}` : ""}${keywords?.length ? `&keywords=${encodeURIComponent(keywords.join("|"))}` : ""}`;
      }
      const o = await learn(`keyword-outcome?${q}`);
      return json({ project: projectRef(p), ...keywordResultsView(o, windowDays ? [windowDays] : AFTER_WINDOWS) });
    }),
  );
}
