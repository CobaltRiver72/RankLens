// "Where you rank on Google" for the monthly client report: each tracked search on a computer, on a phone and on the Google map, a month ago and now, and at the start of
// the work; the counts with their change; the biggest moves. At most `max` searches are listed (main ones first); the rest are summed. Numbers only from the stored checks.
// Pure.

import { esc, kpi } from "./brand/parts.ts";
import { splitKeywords, type KeywordRank, type RankingsPart } from "./rankings.ts";
import { prettyLocation } from "./brand/plain.ts";

/** "8 Aug → 28 Oct" (the year is added when the two days are in different years). A missing before says so. */
export function datesWords(d: { before: string | null; after: string | null } | undefined): string {
  if (!d?.after) return "";
  const f = (x: string, year: boolean) => {
    const dt = new Date(`${x}T00:00:00Z`);
    return `${dt.getUTCDate()} ${dt.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}${year ? ` ${dt.getUTCFullYear()}` : ""}`;
  };
  const y = !!d.before && d.before.slice(0, 4) !== d.after.slice(0, 4);
  return d.before ? `${f(d.before, y)} → ${f(d.after, y)}` : `${f(d.after, false)} (no earlier check)`;
}

/** "30 Oct" (the year is left off: the report's month is on the page). */
export const dayWords = (d: string): string => {
  const dt = new Date(`${d}T00:00:00Z`);
  return `${dt.getUTCDate()} ${dt.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}`;
};

const pos = (n: number | null) => (n == null ? "Not showing" : `Position ${n}`);

/** The headline lines this section gives the report's opening. */
export function rankingsHeadline(k: RankingsPart): { s: number; t: string }[] {
  const out: { s: number; t: string }[] = [];
  const r = k.summary;
  const device = k.primaryDevice === "mobile" ? "phone" : "computer";
  const list = (xs: string[]) => `${xs.slice(0, 3).join(", ")}${xs.length > 3 ? ` and ${xs.length - 3} more` : ""}`;
  if (r.reachedTop3.length) out.push({ s: 90, t: `${r.reachedTop3.length} search${r.reachedTop3.length === 1 ? "" : "es"} reached the top 3 on Google: ${list(r.reachedTop3)}.` });
  if (r.mapReachedTop3.length) out.push({ s: 88, t: `${r.mapReachedTop3.length} search${r.mapReachedTop3.length === 1 ? "" : "es"} reached the top 3 on the Google map: ${list(r.mapReachedTop3)}.` });
  if (r.reachedPage1.length) out.push({ s: 85, t: `${r.reachedPage1.length} search${r.reachedPage1.length === 1 ? "" : "es"} reached page 1 of Google: ${list(r.reachedPage1)}.` });
  if (r.googlePage1Now) out.push({ s: r.reachedPage1.length ? 45 : 60, t: `${r.googlePage1Now} of the ${r.tracked} searches we track are on page 1 of Google${r.comparable ? `, against ${r.googlePage1Start} of ${r.comparable} at the start of the month` : ""}.` });
  if (r.phone && r.phone.tracked) out.push({ s: 44, t: `On a phone, ${r.phone.page1Now} of the ${r.phone.tracked} searches checked on a phone are on page 1 of Google.` });
  return out.map((h) => ({ ...h, t: h.t.replace(/on Google/g, `on Google (${device})`).replace(/of Google/g, `of Google (${device})`) }));
}

export function renderRankingsHtml(k: RankingsPart, monthLabel: string, o: { max?: number } = {}): string {
  const s = k.summary;
  const { shown, moreListed, nowhere } = splitKeywords(k, o.max ?? 15);
  // The place the searches were made from is said once; a search made from somewhere else says so on its row.
  const places = new Map<string, number>();
  for (const x of k.keywords) if (x.location) places.set(x.location, (places.get(x.location) ?? 0) + 1);
  const home = [...places.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const primary = k.primaryDevice === "mobile" ? "phone" : "computer";
  const hasPhone = k.keywords.some((x) => x.phone);
  const hasSince = k.keywords.some((x) => x.since);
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
  // A position is red; "not showing" is grey, never a wall of red. The month-ago figure is only there when there was a check a month ago (the intro says so once).
  const cellOf = (now: number | null, was: number | null, comparable: boolean, on?: string | null) => `<td class="n">${now == null ? '<span class="was">Not showing</span>' : `<span class="now">${esc(pos(now))}</span>`}${comparable && !(now == null && was == null) ? ` <span class="sub">was ${esc(short(was))}</span>` : ""}${on ? `<div class="sub">checked ${esc(dayWords(on))}</div>` : ""}</td>`;
  const row = (w: KeywordRank) =>
    `<tr data-report-key="keyword.${esc(w.keyword)}"><td>${esc(w.keyword)}${w.location && w.location !== home ? ` <span class="sub">${esc(prettyLocation(w.location))}</span>` : ""}${w.checkedFrom || w.from ? `<div class="sub">Checked from ${esc(w.checkedFrom || w.from!)}</div>` : ""}${w.tier === 1 ? ' <span class="tag">main search</span>' : ""}${k.datesShown && w.dates ? `<div class="sub">${esc(datesWords(w.dates))}</div>` : ""}</td>${w.computerRead === false ? `<td class="n was">No ${primary} check</td>` : cellOf(w.google.end, w.google.start, w.comparable, w.checkedOn?.computer)}${hasPhone ? (w.phone ? cellOf(w.phone.end, w.phone.start, w.phone.start != null || w.comparable, w.checkedOn?.phone) : `<td class="n was">Computer check only</td>`) : ""}${w.mapRead === false ? `<td class="n was">No check</td>` : cellOf(w.map.end, w.map.start, w.comparable)}${hasSince ? (w.since?.checked ? `<td class="n was">${esc(w.since.google == null ? "Not showing" : pos(w.since.google))}</td>` : `<td class="n was">No check</td>`) : ""}</tr>`;
  const head = `<th>Search</th><th class="n">On Google, ${primary}</th>${hasPhone ? '<th class="n">On Google, phone</th>' : ""}<th class="n">On the Google map</th>${hasSince ? '<th class="n">At the start</th>' : ""}`;
  const anyNoEarlier = shown.some((w) => !w.comparable);
  const intro = `${k.datesShown ? "Where each search stood on the two days shown under its name" : `Where the searches we track stood a month ago and now, in ${esc(monthLabel)}`}${hasPhone ? ", on a computer, on a phone" : `, on a ${primary}`} and on the Google map${home ? `, for searches made around ${esc(prettyLocation(home))}` : ""}. Position 1 is the top.${anyNoEarlier ? ' A search with no "was" had no check a month ago.' : ""}${hasPhone ? " A computer and a phone often show different places, so each has the day it was checked; \"Computer check only\" means that search has no phone check on file, and \"Phone check only\" the other way round." : ""}${hasSince ? ' "No check" means we have no check of that kind on file.' : ""}`;
  const profiles = k.profiles?.length ? `<h3>Your social and directory listings</h3><p class="sub">Your own pages, shown separately from your website.</p>${table('<th>Search</th><th>Your page</th><th>Device</th><th class="n">Position</th><th>Checked</th>', k.profiles.map((p) => `<tr><td>${esc(p.keyword)}</td><td><a href="${esc(p.url)}">${esc(p.platform)}</a></td><td>${esc(p.device)}</td><td class="n">${p.position}</td><td>${esc(p.checkedOn)}</td></tr>`).join(""))}` : "";
  const tail = [
    moreListed.count ? `+${moreListed.count} more search${moreListed.count === 1 ? "" : "es"} tracked; ${moreListed.page1} on page 1.` : "",
    nowhere ? `${nowhere} more search${nowhere === 1 ? "" : "es"} we track ${nowhere === 1 ? "isn't" : "aren't"} on Google's first pages or the map yet; we're working on ${nowhere === 1 ? "it" : "them"}.` : "",
  ].filter(Boolean);
  return `<section><h2>Where you rank on Google</h2><div class="keep"><p class="sub">${intro}</p><p class="sub">DataForSEO rank tracker. Device: ${hasPhone ? "Computer and phone" : primary === "phone" ? "Phone" : "Computer"}. Each search shows the city or point checked from and the date of each check.</p>
<div class="kpis">${kp.join("")}</div></div>${moves}
${table(head, shown.map(row).join(""))}${tail.map((t) => `<p class="sub">${t}</p>`).join("")}${profiles}</section>`;
}
