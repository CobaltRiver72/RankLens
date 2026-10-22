// "Where you rank on Google" for the monthly client report: each tracked search on a computer, on a phone and on the Google map, a month ago and now, and at the start of
// the work; the counts with their change; the biggest moves. At most `max` searches are listed (main ones first); the rest are summed. Numbers only from the stored checks.
// Pure.

import { esc, kpi } from "./brand/parts.ts";
import { tableKeywords, type KeywordRank, type RankingsPart } from "./rankings.ts";
import { prettyLocation } from "./brand/plain.ts";

const pos = (n: number | null) => (n == null ? "Not showing" : `Position ${n}`);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** The headline lines this section gives the report's opening. */
export function rankingsHeadline(k: RankingsPart): { s: number; t: string }[] {
  const out: { s: number; t: string }[] = [];
  const r = k.summary;
  const list = (xs: string[]) => `${xs.slice(0, 3).join(", ")}${xs.length > 3 ? ` and ${xs.length - 3} more` : ""}`;
  if (r.reachedTop3.length) out.push({ s: 90, t: `${r.reachedTop3.length} search${r.reachedTop3.length === 1 ? "" : "es"} reached the top 3 on Google: ${list(r.reachedTop3)}.` });
  if (r.mapReachedTop3.length) out.push({ s: 88, t: `${r.mapReachedTop3.length} search${r.mapReachedTop3.length === 1 ? "" : "es"} reached the top 3 on the Google map: ${list(r.mapReachedTop3)}.` });
  if (r.reachedPage1.length) out.push({ s: 85, t: `${r.reachedPage1.length} search${r.reachedPage1.length === 1 ? "" : "es"} reached page 1 of Google: ${list(r.reachedPage1)}.` });
  if (r.googlePage1Now) out.push({ s: r.reachedPage1.length ? 45 : 60, t: `${r.googlePage1Now} of the ${r.tracked} searches we track are on page 1 of Google${r.comparable ? `, against ${r.googlePage1Start} of ${r.comparable} at the start of the month` : ""}.` });
  if (r.phone && r.phone.tracked) out.push({ s: 44, t: `On a phone, ${r.phone.page1Now} of the ${r.phone.tracked} searches checked on a phone are on page 1 of Google.` });
  return out;
}

export function renderRankingsHtml(k: RankingsPart, monthLabel: string, o: { max?: number } = {}): string {
  const s = k.summary;
  const { shown, rest } = tableKeywords(k, o.max ?? 15);
  const hasPhone = k.keywords.some((x) => x.phone);
  const hasSince = k.keywords.some((x) => x.since);
  const alone = s.tracked - s.comparable;
  const table = (head: string, rows: string) => `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  const change = (...bits: (string | null)[]) => bits.filter(Boolean).join(", ");
  const kp: string[] = [];
  const since = s.sinceStart;
  kp.push(kpi("Searches on page 1 of Google", `${s.googlePage1Now} of ${s.tracked}`, change(s.comparable ? `${s.googlePage1Start} of ${s.comparable} a month ago` : null, since ? `${since.page1.start} of ${since.checked} at the start` : null)));
  kp.push(kpi("In Google's top 3", String(s.googleTop3Now), change(s.googleTop3Start != null && s.comparable ? `${s.googleTop3Start} a month ago` : null, since ? `${since.top3.start} at the start` : null), s.googleTop3Start != null && s.googleTop3Now > s.googleTop3Start ? "good" : ""));
  kp.push(kpi("In the top 3 on the Google map", String(s.mapTop3Now), change(s.mapTop3Start != null && s.comparable ? `${s.mapTop3Start} a month ago` : null, since ? `${since.mapTop3.start} at the start` : null), s.mapTop3Start != null && s.mapTop3Now > s.mapTop3Start ? "good" : ""));
  if (s.phone) kp.push(kpi("On page 1 on a phone", `${s.phone.page1Now} of ${s.phone.tracked}`, s.phone.top3Now ? `${s.phone.top3Now} in the top 3` : ""));
  const move = (m: { keyword: string; from: number | null; to: number | null }) => `<li><strong>${esc(m.keyword)}</strong> <span class="sub">from ${esc(pos(m.from).toLowerCase())} to ${esc(pos(m.to).toLowerCase())}</span></li>`;
  const moves = s.moves && (s.moves.up.length || s.moves.down.length) ? `<div class="cols">${s.moves.up.length ? `<div><h3>Biggest moves up</h3><ul class="work">${s.moves.up.map(move).join("")}</ul></div>` : ""}${s.moves.down.length ? `<div><h3>Biggest moves down</h3><ul class="work">${s.moves.down.map(move).join("")}</ul></div>` : ""}</div>` : "";
  const short = (n: number | null) => (n == null ? "not showing" : String(n));
  const cellOf = (now: number | null, was: number | null, comparable: boolean) => `<td class="n"><span class="now">${esc(pos(now))}</span>${comparable && now == null && was == null ? "" : ` <span class="sub">${comparable ? `was ${esc(short(was))}` : "no earlier check"}</span>`}</td>`;
  const row = (w: KeywordRank) =>
    `<tr><td>${esc(w.keyword)}${w.location ? ` <span class="sub">${esc(prettyLocation(w.location))}</span>` : ""}${w.tier === 1 ? ' <span class="tag">main search</span>' : ""}</td>${cellOf(w.google.end, w.google.start, w.comparable)}${hasPhone ? (w.phone ? cellOf(w.phone.end, w.phone.start, w.phone.start != null || w.comparable) : `<td class="n was">Not checked</td>`) : ""}${w.mapRead === false ? `<td class="n was">Not checked</td>` : cellOf(w.map.end, w.map.start, w.comparable)}${hasSince ? (w.since?.checked ? `<td class="n was">${esc(pos(w.since.google))}</td>` : `<td class="n was">Not checked</td>`) : ""}</tr>`;
  const head = `<th>Search</th><th class="n">On Google, computer</th>${hasPhone ? '<th class="n">On Google, phone</th>' : ""}<th class="n">On the Google map</th>${hasSince ? '<th class="n">At the start</th>' : ""}`;
  return `<section><h2>Where you rank on Google</h2><div class="keep"><p class="sub">Where the searches we track stood a month ago and now, in ${esc(monthLabel)}${hasPhone ? ", on a computer, on a phone" : ", on a computer"} and on the Google map. Position 1 is the top.${alone > 0 ? ` ${alone} ${plural(alone, "search was", "searches were")} only checked once this month, so ${plural(alone, "it has", "they have")} no month-ago position to compare.` : ""}</p>
<div class="kpis">${kp.join("")}</div></div>${moves}
${table(head, shown.map(row).join(""))}${rest.count ? `<p class="sub">+${rest.count} more search${rest.count === 1 ? "" : "es"} tracked; ${rest.page1} on page 1.</p>` : ""}</section>`;
}
