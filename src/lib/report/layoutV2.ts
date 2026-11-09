import { OUTLET_LOGOS } from "../pr/outletLogos.ts";
import { richText } from "./content.ts";
import { normalizeSyndicationUrl } from "../pr/syndication.ts";
import type { PublicationCampaign, PublicIndexObservation } from "../pr/publicationEvidence.ts";
import { measurementWords } from "./measurement.ts";
import { renderAiKeywordsHtml } from "./aiSearch.ts";
import { normalizeIdentity } from "../identity/classifier.ts";
import { phoneReport } from "./phoneView.ts";
import { renderGoalsHtml } from "./goals.ts";
import { settingsOf } from "./settings.ts";
import { queryInArea, reportAreas } from "./queryArea.ts";
// Monthly report layout approved on 2026-11-04. Pure: no fetches or new checks.
import type { ClientReport } from "./monthly.ts";
import { SP_BRAND, brandKey, type BrandSpec } from "./brand/brands.ts";
import { ORBITRON_TTF } from "./brand/assets.ts";
import { esc } from "./brand/parts.ts";
import { plainText, pageName } from "./brand/plain.ts";
import { withId, layOut, type IdSection } from "./custom.ts";
import { reportCopy, priorityDescriptionEdits } from "./content.ts";
import { serviceQueryTable } from "./serviceQueryTable.ts";
import { marketShareScope } from "./marketShare.ts";
import { groupedPriorityBacklog, priorityGroupCards } from "./priorityGroups.ts";
import { resolveEditorial, noteHtml, glossaryEntries } from "./editorial.ts";
import { applySelection } from "./selectionApply.ts";
import { resolvedCards } from "./cards.ts";
import { LAYOUT_V2_CSS } from "./layoutV2Css.ts";
import { LAYOUT_V2_FONTS } from "./layoutV2Fonts.ts";
import { sameLayout, type PicScan } from "./gridPicture.ts";
import { renderKpiHtml } from "./kpi.ts";
import { businessLabel } from "../market/businessLabel.ts";

export const V2_ORDER = ["overview","onpageWork","baselineSetup","wins","honest","next","marketShare","rankings","mapGrid","analytics","search","pr","gbp","ai","aiKeywords","sources"];
const E = (s: unknown) => {
  const names = ["Google Search Console","Google Analytics","RankLens"];
  let text=String(s??"").replace(/\bGoogle AI Overviews?\b/g,"Google AI box");
  names.forEach((name,i)=>{text=text.split(name).join(`REPORTTOOL${i}TOKEN`)});
  text=plainText(text);
  names.forEach((name,i)=>{text=text.split(`REPORTTOOL${i}TOKEN`).join(name)});
  return esc(text);
};
const num = (n: number | null | undefined, digits = 0) => n == null ? "Not available yet" : n.toLocaleString("en-US",{maximumFractionDigits:digits});
const day = (d: string | null | undefined) => d && /^\d{4}-\d{2}$/.test(d) ? new Date(d+"-01T00:00:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"}) : d ? new Date(d.slice(0,10)+"T00:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}) : "Date not recorded";
const period = (p: {start:string;end:string} | undefined) => p ? `${day(p.start)} to ${day(p.end)}` : "Date range not recorded";
const source = (s: string) => `<p class="src">${E(s)}</p>`;
const empty = (reason: string) => `<p class="empty">${E(reason)}</p>`;
const table = (heads: string[], rows: string) => `<table><thead><tr>${heads.map((h,i)=>`<th${i ? ' class="n"' : ""}>${E(h)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
const row = (xs: string[], cls = "") => `<tr${cls ? ` class="${cls}"` : ""}>${xs.map((x,i)=>`<td${i?' class="n"':""}>${x}</td>`).join("")}</tr>`;
const change = (v: number | null | undefined, lower = false, suffix = "%") => v == null ? '<span class="flat">No earlier reading</span>' : `<span class="${v === 0 ? "flat" : (lower ? v < 0 : v > 0) ? "up" : "dn"}">${v===0 ? "" : (lower ? v<0 : v>0) ? '<span class="trend-icon rise" aria-hidden="true"></span>' : '<span class="trend-icon fall" aria-hidden="true"></span>'} ${num(Math.abs(v),1)}${E(suffix)}</span>`;
const tile = (label: string, value: string, sub: string, id: string) => `<div class="tile" data-report-key="${id}"><div class="lab">${E(label)}</div><div class="num">${value}</div><div class="small">${sub}</div></div>`;
const tiles = (body: string) => `<div class="tiles">${body}</div>`;
const badge = (n: number | null | undefined) => `<span class="pos ${n == null ? "p0" : n <= 3 ? "p1" : n <= 6 ? "p2" : n <= 10 ? "p3" : "p4"}">${n == null ? "not yet" : num(n)}</span>`;
const legend = `<p class="legend">Colors: <span class="pos p1">1 to 3</span> <span class="pos p2">4 to 6</span> <span class="pos p3">7 to 10</span> <span class="pos p4">11 or lower</span> <span class="pos p0">not yet</span></p>`;
const noEarlier = "No earlier reading";
const main = (r: ClientReport, word: string) => r.rankings?.keywords.some(k=>k.keyword.toLowerCase()===word.toLowerCase() && k.tier===1);
const picsCount = (r:ClientReport) => r.local?.grid?.pictures?.length??0;
const aiTotals = (r:ClientReport) => r.ai?.platforms.some(p=>p.named.of>0) ? {hits:r.ai.platforms.reduce((s,p)=>s+p.named.hits,0),of:r.ai.platforms.reduce((s,p)=>s+p.named.of,0), before:r.ai.platforms.every(p=>p.namedBefore) ? r.ai.platforms.reduce((s,p)=>s+(p.namedBefore?.hits??0),0) : null} : null;
export const comparableGrids = sameLayout;
function grid(scan: PicScan, keyword: string) {
  return `<div class="g" role="img" aria-label="Map grid for ${E(keyword)} on ${E(scan.day)}" style="grid-template-columns:repeat(${scan.size},minmax(0,1fr))">${scan.cells.flat().map(n=>`<div class="${n==null?'r0':n<=3?'r1':n<=6?'r2':n<=10?'r3':'r4'}">${n??"·"}</div>`).join("")}</div>`;
}
const indexNames = {google:"Google", "google-news":"Google News", bing:"Bing", yahoo:"Yahoo"} as const;
function indexText(items: readonly PublicIndexObservation[]): string {
  const phrases = items.filter(i=>i.status!=="unknown").map(i=>`${indexNames[i.channel]}: ${i.status === "reported-indexed" ? "reported indexed" : i.status === "reported-not-indexed" ? "reported not indexed" : i.status === "indexed" ? "indexed" : "not indexed"}`);
  return phrases.length ? `Indexing: ${phrases.join("; ")}.` : "";
}
function distributionNote(c: PublicationCampaign): string {
  const d=c.distributionSummary; if(!d) return "";
  const count=d.count.toLocaleString("en-US"), quantity=d.precision === "approximate" ? `around ${count}` : count;
  const highlighted=c.placements.length === 6 ? "The six outlets above are selected highlights" : "The outlets above are selected highlights";
  return d.scope === "published-placement-count" ? `Your press release has ${quantity} reported publication placements. ${highlighted} from that coverage.` : `The reported distribution network includes ${quantity} sites. ${highlighted}.`;
}
function publicationCards(c: PublicationCampaign): string {
  const links=c.placements.flatMap(p=>{
      const url=normalizeSyndicationUrl(p.url);
      if(!url || !p.outlet.trim()) return [];
      const asset=OUTLET_LOGOS[p.outlet];
      const logo=asset && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(asset.dataUri) ? `<img src="${asset.dataUri}" alt="" />` : "";
      const indexing=indexText(p.indexing ?? []);
      return [`<a class="publication-outlet" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${logo}<span>${E(p.outlet)}${indexing ? `<small>${esc(indexing)}</small>` : ""}</span></a>`];
    }).join("");
  return links ? `<div class="publication-highlight"><div class="publication-outlets">${links}</div>${distributionNote(c) ? `<p class="small">${esc(distributionNote(c))}</p>` : ""}</div>` : "";
}
function publicationStrip(campaigns: readonly PublicationCampaign[]): string {
  return campaigns.map(c=>{
    const cards=publicationCards(c); if(!cards) return "";
    const indexing=indexText(c.indexing ?? []);
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(c.campaignMonth) ? new Date(`${c.campaignMonth}-01T00:00:00Z`).toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"}) : c.campaignMonth;
    return `<div class="publication-campaign"><h3 class="s">Your press release appeared on</h3><p class="sub">${E(c.headline)} · ${E(month)} campaign${c.publishedOn ? ` · Published ${day(c.publishedOn)}` : ""}</p>${cards}${indexing ? `<p class="small">${esc(indexing)}</p>` : ""}</div>`;
  }).join("");
}
export function v2Sections(input: ClientReport, _brand?: BrandSpec): IdSection[] {
  const r = phoneReport(applySelection(input)), cards = resolvedCards(r), sections: IdSection[] = [];
  const stablePriorities=!r.custom?.priorities&&!!(r.next.groups&&priorityGroupCards(r.next.groups,r.next.month));
  const nextBacklog=groupedPriorityBacklog(r.next);
  const hidden = new Set([...(r.hidden??[]),...(r.custom?.hidden??[])]);
  const add = (id: string, n: number, label: string, title: string, body: string, cls = "") => {
    sections.push(withId(id,n<=5?"part1":"part2",`<section id="${id === "rankings"?"rank-sec":id === "mapGrid"?"map-sec":id}"${cls?` class="${cls}"`:""}><div class="ey">${n} · ${E(label)}</div><h2>${E(title)}</h2>${body}</section>`));
  };
  const queryAreas = reportAreas(input);
  const s = hidden.has("search") ? null : r.search ? {...r.search, topQueries:r.search.topQueries.filter(q=>queryInArea(q.query,queryAreas,r.client.knownQueryAreas))} : null;
  const a = hidden.has("analytics") ? undefined : r.analytics;
  const m = hidden.has("marketShare") ? undefined : r.marketShare;
  const ai = hidden.has("ai") ? null : aiTotals(r);
  const statChoices: Record<string,string> = {
    clicks:tile("People who clicked from Google",num(s?.totals.clicks),s?change(s.vsPrevious?.clicks):"Search data is not connected.","clicks"),
    leads:tile("Leads from Google visits",num(a?.leads?.now),a?.leads?change(a.leads.changePct):"Lead tracking is not available.","leads"),
    visibility:tile("Search visibility",m?`${num(m.overall.share)}<small> /100</small>`:"Not available yet",m?`${m.overall.was==null?"First measured overall score":change(m.overall.share-m.overall.was,false," points")} · ${m.overall.markets} ${m.overall.was==null?"measured":"comparable"} market${m.overall.markets===1?"":"s"}`:"No visibility reading this month.","visibility"),
    ai:tile("AI answers that named you",ai?`${ai.hits}<small> of ${ai.of}</small>`:"Not available yet",ai?ai.before==null?noEarlier:change(ai.hits-ai.before,false," answers"):"No AI answers saved this month.","ai"),
    page1:tile("Searches on page 1",num(r.rankings?.summary.googlePage1Now),r.rankings?`of ${r.rankings.summary.tracked} tracked`:"No ranking checks saved.","page1"),
    impressions:tile("Times shown in Google",num(s?.totals.impressions),s?change(s.vsPrevious?.impressions):"Search data is not connected.","impressions"),
    links:tile("New links confirmed live",num(r.links?.items.filter(l=>l.status==="verified").length??0),"From saved link checks.","links"),
    work:tile("Pieces of work finished",num(r.work.total),"From this month's Work Log.","work"),
  };
  const authored = r.builtHeadline && JSON.stringify(r.headline)!==JSON.stringify(r.builtHeadline) ? `<div class="summary-lines" data-report-scope="short">${r.headline.map(line=>`<p>${E(line)}</p>`).join("")}</div>` : "";
  add("overview",1,"At a glance","This month at a glance",`<p class="sub">Available measurements. Traffic changes compare monthly totals; AI compares dated checks.</p>${tiles((r.custom?.numberStrip??["clicks","leads","visibility","ai"]).map(id=>statChoices[id]??"").join(""))}${authored}${source(`Google Search Console, Google Analytics and RankLens. ${r.monthLabel}.`)}`);
  const liveLinks = (r.links?.items??[]).filter(l=>["live","verified"].includes(l.status) && (l.evidenceOn??l.liveAt)?.slice(0,7)===r.month);
  const campaigns = r.publicationCampaigns ?? [];
  // cb9 is an existing 407 October draft containing this same campaign and cloud-link copy.
  const keep407Block = r.client.id === "14685b31-1ece-49df-9fbc-4edc679bdba6" && r.month === "2026-10" && r.custom?.blocks?.some(b=>b.id === "cb9");
  const visibleCampaigns = campaigns.filter(c=>!(keep407Block && c.releaseId === "pr|claude|14685b31-1ece-49df-9fbc-4edc679bdba6|407-pr-2026-11-v1"));
  const publication = publicationStrip(visibleCampaigns);
  const campaignIds = new Set(campaigns.map(c=>c.releaseId));
  const laterPublications=(r.pr?.afterMonth??[]).filter(p=>!p.releaseId || !campaignIds.has(p.releaseId));
  const undatedPublications=(r.pr?.undated??[]).filter(p=>!p.releaseId || !campaignIds.has(p.releaseId));
  const releases = (r.pr?.releases??[]).filter(p=>["sent","published"].includes(p.status) && (!p.id || !campaignIds.has(p.id)));
  const sentThisMonth = releases.filter(p=>p.sentAt?.slice(0,7)===r.month);
  const checks = [r.rankings ? `Stored ranking checks covered ${r.rankings.summary.tracked} searches.` : null,picsCount(r) ? `${r.local?.grid?.rows.length??0} searches have map scans in this report month. Selected pictures, including later previews, are shown separately.` : null,ai ? `Read ${ai.of} AI answers this month.` : null].filter((x):x is string=>!!x);
  const eligibleWork = (r.workGroups??[]).flatMap(g=>g.items).filter(w=>!r.startedOn || (w.doneOn.length===7 ? w.doneOn >= r.startedOn.slice(0,7) : w.doneOn>=r.startedOn));
  // Keep month-only cloud delivery visible if the generic work list is hidden.
  const cloudDeliveries = publication && !hidden.has("pr") ? eligibleWork.filter(w=>w.kind === "cloud-links" && w.doneOn.length === 7) : [];
  const work = eligibleWork.filter(w=>!cloudDeliveries.includes(w));
  add("onpageWork",2,"Our work","What we did this month",`<div class="did">${[[r.work.total,"pieces of work finished"],[r.setup?.completedScans??r.local?.grid?.rows.length??"Not available yet","map scans in this month"],[sentThisMonth.length,"PR submissions recorded"],[liveLinks.length,"links confirmed this month"]].map(([n,t])=>`<div class="chip"><b${typeof n==="string"?' class="missing-count"':""}>${n}</b>${E(t)}${typeof n==="string"?'<span class="chip-reason">No saved checks this month.</span>':""}</div>`).join("")}</div>${work.length||checks.length?`<ul class="check">${checks.map(line=>`<li>${E(line)}</li>`).join("")}${work.map(w=>`<li data-report-key="work.${E(w.id)}">${E(w.line)}<span class="work-date">${day(w.doneOn)}</span></li>`).join("")}</ul>`:empty("No finished work was recorded for this month.")}${source(`Work Log, ranking checks and live link records. ${r.monthLabel}.`)}`);
  const setup=r.setup;
  add("baselineSetup",2,"Starting point","Where we started and what we check",setup?`<p class="sub">Current setup read ${day(setup.asOf)}. This inventory is separate from work completed in ${E(r.monthLabel)}.</p>${table(["Coverage","Saved configuration or result"],[row(["Baseline",setup.baselineOn?day(setup.baselineOn):"No dated baseline is saved"]),row(["Keywords watched",num(setup.keywords)]),row(["Grids scheduled",num(setup.scheduledGrids)]),row(["Scans completed in this month",num(setup.completedScans)]),row(["Questions configured",num(setup.prompts)]),row(["Readable question answers in the selected check",num(setup.answers)])].join(""))}<h3 class="s">Your core services</h3>${table(["Service","Measurement status","Supporting search and date"],setup.services.map(v=>row([E(v.name),E(v.state),E(v.query?`${v.query}; ${v.date??"date not recorded"}`:"No eligible reading in this period")])).join(""))}<p class="small">New monitoring expands coverage. It is not a performance loss. Service ranks elsewhere are the best measured search variant, not every search for that service.</p>${source(`Configuration read ${day(setup.asOf)}. Calculation ${setup.version}. The service, search, weight and source set is retained with this draft.`)}`:empty("No dated setup inventory was available to this build. Save the client configuration and baseline; no setup date is assumed."));
  add("wins",3,"Wins","What got better",(cards.wins.length?`<div class="cards">${cards.wins.map((w,i)=>`<div class="win" data-report-key="win.${i}"><div class="big">${E(w.number)}</div><b>${E(w.title)}</b><p>${E(w.sentence)}</p></div>`).join("")}</div>`:empty("There are no confirmed gains to show yet."))+source(`RankLens summary. ${r.monthLabel}. Readings come from the tables in this report.`),"keep-source");
  add("honest",4,"The honest part","What went down, and what we are doing",`${cards.drops.length?cards.drops.map((d,i)=>`<div class="down" data-report-key="drop.${i}"><h3>${E(d.title)}</h3><div class="row"><b>Why</b><span>${E(d.why)}</span><b>What we do</b><span>${E(d.whatWeDo)}</span></div></div>`).join(""):empty("No drop was found in the readings shown here.")}<p class="aside">Google makes both big changes and small ones. We do not control these changes. We track your checks, pages, listings and reviews.</p>${source(`Saved comparisons. ${r.monthLabel}. Causes are unknown unless recorded.`)}`);
  add("next",5,"Next","Our next 3 priorities",`<div class="steps">${cards.priorities.map((p,i)=>`<div class="step" data-report-key="priority.${i}"><div class="n">${i+1}</div><p${stablePriorities?' data-report-key="description"':''}>${E(p.text)}</p><span class="d">${E(p.date)}</span></div>`).join("")}</div>${nextBacklog.length?`<h3 class="s">Carried-forward work</h3>${table(["Work","Status","Original plan or due date"],nextBacklog.map(w=>row([E(w.title),E(w.status),E(w.dueOn??w.plannedFor??"No date set")])).join(""))}`:""}${source(`Saved work plan. ${r.monthLabel}. Dates remain unset unless agreed.`)}`);
  if (m) {
    const bars=m.charts?.bars??[];
    const serviceRows=m.markets.map(service=>row([E(service.title),...(["organic","mapPack","ai"] as const).map(place=>(()=>{const cell=service.rows.find(x=>x.place===place);return E(`${cell?.now??"Not checked in this period"}${cell?.supportingQuery?`; best measured search: ${cell.supportingQuery}; ${cell.checkedAt?.slice(0,10)??"date not recorded"}`:""}`);})()),E(service.rows.find(x=>x.place==="organic")?.leader?.you?"You":service.rows.find(x=>x.place==="organic")?.leader?.name??"No leader recorded")])).join("");
    add("marketShare",6,"Search visibility","Your search visibility",`<p class="sub">How well you show up across the searches we track, out of 100. ${E(marketShareScope(m))}</p><div class="vis" data-report-key="charts">${r.custom?.charts.donut===false?"":`<div class="donut" data-chart="share-donut" style="--score:${m.overall.share}"><div><b>${m.overall.share}</b><span>out of 100</span></div></div>`}<div>${r.custom?.charts.bars===false?"":bars.map(b=>`<div class="bar" data-chart="share-bars"><span>${E(b.word)}</span><div class="track"><div class="fill${b.place.startsWith("ai")?" ai":""}" style="width:${b.value}%"></div></div><b>${b.value}</b></div>`).join("")}<p class="small">${m.charts?.strongest?`Strongest: ${E(bars.find(b=>b.place===m.charts?.strongest)?.word)}. `:""}${m.charts?.weakest?`Most room to grow: ${E(bars.find(b=>b.place===m.charts?.weakest)?.word)}. `:""}${(m.charts?.leaders??[]).filter(l=>businessLabel(l.name)).map(l=>`${E(l.name)} leads ${l.leads}.`).join(" ")}</p></div></div><h3 class="s">By service</h3><div class="svc">${m.markets.map(v=>`<div><b>${v.share}</b>${E(v.title)}</div>`).join("")}</div>${table(["Service","Google","Google map","AI answers","Who leads on Google"],serviceRows)}${source(`RankLens, ${r.monthLabel}. Average of measured places within each service and city, then weighted by saved search demand when available; otherwise equal weights. Saved search volume is kept; Search Console impressions supply missing demand. Unmeasured places are excluded. This is not a share of sales.`)}`);
  } else add("marketShare",6,"Search visibility","Your search visibility",empty("Not available yet. No search visibility reading is saved for this month."));
  const ranks = r.rankings;
  if (ranks) {
    const z=ranks.summary, device=ranks.primaryDevice==="desktop"?"computer":"phone", both=settingsOf(r.custom).device==="both";
    const checked=[...new Set(ranks.keywords.map(k=>k.checkedOn?.computer??k.dates?.after).filter((d):d is string=>!!d))].sort();
    const reading=(k:typeof ranks.keywords[number],which:"google"|"map")=>{
      const m=k.measurements?.[which]??{state:(which==="map"?k.mapRead===false:k.computerRead===false)?"not-checked-in-period":k[which].end==null?"checked-not-found":"measured",value:k[which].end};
      return m.state==="measured"?`${badge(m.value)}<div class="small">${day(m.at?new Date(m.at).toISOString().slice(0,10):k.dates?.after)}</div>`:E(measurementWords(m as Parameters<typeof measurementWords>[0],r.monthLabel));
    };
    const phoneReading=(k:typeof ranks.keywords[number])=>k.phone?`${k.phone.end==null?E(measurementWords({state:"checked-not-found",value:null},r.monthLabel)):badge(k.phone.end)}<div class="small">${day(k.checkedOn?.phone)}</div>`:E(measurementWords({state:"not-checked-in-period",value:null},r.monthLabel));
    const gscCell=(keyword:string)=>{const q=r.search?.queryRows?.find(q=>q.query.toLowerCase()===keyword.toLowerCase())??s?.topQueries.find(q=>q.query.toLowerCase()===keyword.toLowerCase());return q?`${num(q.position,1)} average<br>${num(q.clicks)} clicks; ${num(q.impressions)} shown; ${num(q.impressions?q.clicks/q.impressions*100:0,1)}% clicked`:(r.search?"Query not in available Google rows":"Search Console unavailable");};
    add("rankings",7,"Google rankings","Where you rank on Google",`<p class="sub">DataForSEO tracker, ${both?"computer and phone":device}. Each reading has its own date. Google's average uses the full Search Console period and all recorded devices; it is a separate measurement.</p>${tiles(tile("On page 1 of Google",`${z.googlePage1Now}<small> of ${z.tracked}</small>`,z.comparable?`${z.googlePage1ComparableNow??z.googlePage1Now} from ${z.googlePage1Start} on the same ${z.comparable} measured searches`:"Starting point","page1")+tile("In Google's top 3",num(z.googleTop3Now),z.comparable?`${z.googleTop3ComparableNow??z.googleTop3Now} from ${z.googleTop3Start} on common searches`:"Starting point","top3")+tile("Top 3 on the Google map",num(z.mapTop3Now),z.mapComparable?`${z.mapTop3ComparableNow} from ${z.mapTop3Start} on ${z.mapComparable} common searches`:"Starting point; no comparable earlier map sample","map3")+tile("Checked",`<span class="date-num">${E(checked.map(day).join(", "))}</span>`,device,"dates"))}${table(["Search",`Google (${device})`,...(both?["Google (phone)"]:[]),"Google map","Google's measured average"],ranks.keywords.map(k=>row([`${E(k.keyword)}${k.tier===1?'<span class="mk">main</span>':""}`,reading(k,"google"),...(both?[phoneReading(k)]:[]),reading(k,"map"),gscCell(k.keyword)])).join(""))}${legend}${source(`DataForSEO tracker: ${period(ranks.period)}. Search Console: ${period(r.search?.period)}, Pacific source days, all recorded devices and places. Not checked differs from checked outside the stored result depth. Google averages are not a live local rank or a manual phone search.`)}`,ranks.keywords.length>20?"dense":"");
  } else add("rankings",7,"Google rankings","Where you rank on Google",empty("No eligible ranking checks are saved for the selected device in this month."));
  const pics=r.local?.grid?.pictures??[];
  if (pics.length) {
    const byShare=pics.filter(p=>p.now.day.slice(0,7)===r.month && p.now.shareTop3!=null).sort((a,b)=>(b.now.shareTop3??0)-(a.now.shareTop3??0));
    add("mapGrid",8,"The map","Where you show on the Google map",`<p class="sub">Each square is one map check. Before and after use matching grids.</p><div class="grids">${pics.map(p=>{
      const preview=p.now.day.slice(0,7)>r.month;
      const before=!preview && p.before && p.before.day<p.now.day && comparableGrids(p.before,p.now)?p.before:null;
      const tags=[...(main(r,p.keyword)?['<span class="gtag main">Main search</span>']:[]),...(byShare[0]===p?['<span class="gtag best">Strongest</span>']:[]),...(byShare[byShare.length-1]===p && byShare.length>1?['<span class="gtag weak">Weakest</span>']:[])].join(" ");
      const one=(s:PicScan,label:string)=>`<div><div class="dt"><b>${label}</b> · ${day(s.day)}<br>${s.size} × ${s.size} · ${s.spacingMiles} miles apart · Top 3: ${s.shareTop3==null?"not available yet":`${s.shareTop3}%`}</div>${grid(s,p.keyword)}</div>`;
      return `<div class="gcard">${tags}<h3>${E(p.keyword)}</h3><div class="${before?"grid-pair":"grid-single"}">${before?one(before,"Before"):""}${one(p.now,preview?"Later preview, starting point; outside this month":before?"After":"Starting point")}</div></div>`;
    }).join("")}${pics.length%2?'<div class="gcard how"><h3>How to read the map</h3><p>Your shop sits in the middle. Each square is a map check.</p><p>Green means nearby customers can see you near the top.</p><p>Main searches are marked above. Use these checks to guide the next work.</p></div>':""}</div>${legend}${source(`RankLens map grid and recorded imports. ${[...new Set(pics.flatMap(p=>[p.now.day,...(p.before&&comparableGrids(p.before,p.now)?[p.before.day]:[])]))].sort().map(day).join(", ")}.`)}`);
  } else add("mapGrid",8,"The map","Where you show on the Google map",empty("Not available yet. No map grids are saved for this month."));
  if (a) add("analytics",9,"Visits and leads","Visits and leads from Google",`<p class="sub">People who came from Google search, and what they did next.</p>${tiles(tile("Visits from Google",num(a.visits.now),change(a.visits.changePct),"visits")+tile("Stayed and looked around",`${num(a.stayed.now*100)}%`,a.stayed.prev==null?noEarlier:`${num(a.stayed.prev*100)}% before`,"stayed")+tile("Leads",num(a.leads?.now),a.leads?change(a.leads.changePct):"Lead tracking is not connected.","leads")+tile("Leads per visit",a.leadRate?`${num(a.leadRate.now*100,1)}%`:"Not available yet",a.leadRate?.prev==null?"Lead tracking is not connected.":`${num(a.leadRate.prev*100,1)}% before`,"leadRate"))}<h3 class="s">Pages that brought the leads</h3>${a.topPages.length?table(["Page","Visits","Leads"],a.topPages.map(p=>row([E(pageName(p.page,{cap:true})),num(p.visits),num(p.leads)])).join("")):empty("No page visits were recorded this month.")}${source(`Google Analytics. ${period(a.period)}. Changes compare monthly totals. Previous period: ${period(a.previousPeriod??undefined)}. Source days: ${a.timeZone??"property time zone not recorded"}. Lead events: ${(a.leadEvents??[]).join(", ")||"none configured"}; these are events, not unique customers.${a.approx?" Some days are approximate.":""}`)}`);
  else add("analytics",9,"Visits and leads","Visits and leads from Google",empty(r.dataStates?.analytics?.reason??"No eligible Google Analytics source period is available for this month."));
  const queryCoverage=s?.queryCoverage;
  const coverageHtml=queryCoverage?`<h3 class="s">Which searches we can identify</h3>${table(["Search group","Clicks"],[row(["Known business-name searches",num(s?.brand?.clicks??0)]),row(["Known searches without the business name",num(queryCoverage.nonBrandClicks)]),row(["Searches needing a brand check",num(queryCoverage.unclassifiedClicks)]),row(["Clicks in available query rows",num(queryCoverage.clicks)]),row(["Property total, all searches",num(queryCoverage.propertyClicks)]),row(["Remaining query clicks unavailable",num(queryCoverage.unavailableClicks)])].join(""))}<p class="small">Google can withhold private searches, and query rows use a different grouping from the property total. The remaining clicks are unavailable query coverage, not proven searches without the business name.</p>`:"";
  const pageRows=[...(s?.pageRows??[])].sort((a,b)=>b.clicks-a.clicks||b.impressions-a.impressions).slice(0,8);
  const pageEvidence=pageRows.length?`<h3 class="s">Google results by page</h3>${table(["Page","Clicks","Times shown","Clicked","Average place"],pageRows.map(p=>row([E(pageName(p.page,{cap:true})),num(p.clicks),num(p.impressions),`${num(p.impressions?p.clicks/p.impressions*100:0,1)}%`,num(p.position,1)])).join(""))}<p class="small">${E(period(s?.period))}; all recorded devices. This table groups results by page. It is separate from the search rows and does not match one page to each search.</p>`:"";
  if (s) add("search",10,"Google search","What Google sent you",`<p class="sub">Clicks are people who tapped your site in Google's results.</p>${tiles(tile("Clicks",num(s.totals.clicks),change(s.vsPrevious?.clicks),"clicks")+tile("Times shown",num(s.totals.impressions),change(s.vsPrevious?.impressions),"impressions")+tile("Shown and clicked",s.totals.ctr==null?"Not available yet":`${num(s.totals.ctr*100,1)}%`,change(s.vsPrevious?.ctr),"ctr")+tile("Average place",num(s.totals.position,1),change(s.vsPrevious?.position,true," places"),"position"))}<p class="small">Average place is Google's measured average across the search appearances it recorded. It varies by query, device, place and date; it is not one live local rank.</p><h3 class="s">Top searches that found you</h3>${s.topQueries.length?table(["Search","Clicks","Times shown","Place"],s.topQueries.map(q=>row([`${E(q.query)}${main(r,q.query)?'<span class="mk">main</span>':""}`,num(q.clicks),num(q.impressions),num(q.position,1)])).join("")):empty("No local searches were recorded this month.")}${coverageHtml}${pageEvidence}${source(`Google Search Console. ${period(s.period)}. Far-away searches outside your area are left out of this table. Totals include all searches. Changes compare monthly totals. Earlier period: ${period(s.previousPeriod)}. Pacific source days; all recorded devices.`)}`);
  else add("search",10,"Google search","What Google sent you",empty(r.dataStates?.search?.reason??"No eligible Google Search Console source period is available for this month."));
  const datedLinkTable=(items:NonNullable<ClientReport['links']>['items'])=>table(["Website","Points to","Link words","Dated evidence"],items.map(l=>row([E(l.vendor),E(pageName(l.target,{cap:true})),E(l.anchor),E(`${l.dateBasis??"Recorded date"}: ${day(l.evidenceOn??l.liveAt)}`)])).join(""));
  add("pr",11,"Press release and links","Your press release and new links",`<p class="sub">Recorded submissions, verified copies and links are separate measures.</p>${hidden.has("pr") ? "" : publication}${cloudDeliveries.length ? `<div class="panel">${cloudDeliveries.map(w=>`<p>${E(w.line)} <span class="small">${day(w.doneOn)}</span></p>`).join("")}</div>` : ""}${(r.publicationReview??[]).filter(p=>!campaignIds.has(p.id)).map(p=>`<p class="panel">${E(p.headline)}: a submission date of ${day(p.submittedOn)} is recorded, but the release is still ${E(p.status)}. Approval and live publication need to be checked. It is excluded from sent and published totals.</p>`).join("")}${hidden.has("pr")?"":releases.length?releases.map(p=>`<div class="prcard"><div><b>Headline</b>${E(p.headline)}</div><div><b>Recorded state</b>${E(p.status)}<b>Approval date</b>${p.approvedOn?day(p.approvedOn):"No approval date recorded"}<b>Recorded submission date</b>${p.sentAt?day(p.sentAt):"No submission date recorded"}<b>Publication evidence in this month</b>${p.live} copies confirmed live, of ${p.placements} dated records; ${p.independentSources} independent sites.${p.verifiedOn?` Verification recorded: ${day(p.verifiedOn)}.`:" No verified publication date in this month."}</div></div>`).join(""):campaigns.length ? "" : empty("No approved or submitted release has dated activity in this month.")}${!hidden.has("pr")&&laterPublications.length?`<h3 class="s">Dated updates after this month</h3><ul>${laterPublications.slice(0,8).map(p=>`<li>${E(p.headline)}: ${p.kind==="submitted"?"submission recorded":"a public copy verified"} ${day(p.on)}. Outside this month's totals.</li>`).join("")}</ul>${laterPublications.length>8?`<p class="small">${laterPublications.length-8} more dated updates are retained in the report data.</p>`:""}`:""}${!hidden.has("pr")&&undatedPublications.length?`<h3 class="s">Publication dates still needed</h3><ul>${undatedPublications.map(p=>`<li>${E(p.headline)} (${E(p.status)}): ${E(p.reason)}</li>`).join("")}</ul>`:""}<div data-report-scope="links"><h3 class="s">Links confirmed in this month</h3>${hidden.has("links")?"":liveLinks.length?datedLinkTable(liveLinks):empty("No new live-link evidence was dated in this month.")}${!hidden.has("links")&&(r.links?.afterMonth??[]).length?`<h3 class="s">Later link evidence</h3>${datedLinkTable(r.links!.afterMonth!.slice(0,8))}<p class="small">These dated later updates are outside this month's totals.</p>`:""}${!hidden.has("links")&&(r.links?.undated??[]).length?`<p class="small">${r.links!.undated!.length} saved live-link record${r.links!.undated!.length===1?" has":"s have"} no usable live or verification date. They are excluded from monthly new-link totals.</p>`:""}</div>${source(`Saved release approval, submission and dated publication evidence; live or verified Link Plan items. ${r.monthLabel}. Verification timestamps use ${r.pr?.sourceTimeZone??r.links?.sourceTimeZone??"the saved source time zone"}. A verification date does not establish the publication date.`)}`);

  const b=r.gbp;
  const profileAttribution=b?`<h3 class="s">Website visits from your profile link</h3>${b.visits?tiles(tile("Profile-attributed website sessions",num(b.visits.visits),b.visits.before==null?noEarlier:`${num(b.visits.before)} before`,"gbp-sessions")+tile("Recorded lead events from those sessions",num(b.visits.leads),"Events, not unique customers.","gbp-leads")):empty(b.visitsStatus?.reason??"Profile-link attribution is unavailable. Zero tagged visits would not prove zero profile traffic.")}${source(`Google Analytics profile-link attribution. ${period(b.visitsStatus?.period)}. ${b.visitsStatus?.timeZone??"Property time zone not recorded"}. Lead events: ${(b.visitsStatus?.leadEvents??[]).join(", ")||"not configured"}. This is separate from native profile actions.`)}`:"";

  if (b) add("gbp",12,"Google Business Profile","Your Google listing",`<p class="sub">Your shop next to other shops in the saved Google listing checks.</p>${b.businesses.length?table(["Business","Rating","Reviews","Replied to","Posts","Photos added"],b.businesses.filter(p=>p.isYou || businessLabel(p.name)).map(p=>row([E(p.isYou?r.client.name:p.name),num(p.rating,1),num(p.totalReviews),p.replies?`${p.replies.answered} of ${p.replies.of}`:"Not available yet",num(p.posts?.month),p.photosAdded?`${p.photosAdded.count}; ${p.photosAdded.from&&p.photosAdded.to?`${day(p.photosAdded.from)} to ${day(p.photosAdded.to)}`:"source interval dates not recorded"}`:"Not available yet"],p.isYou?"you":"")).join("")):empty("No rival listing checks are saved yet.")}${b.checklist?`<div class="todo"><div><div class="big">${b.checklist.done}<small> /${b.checklist.total}</small></div><p>Things the top shops have that you have too.</p></div><div><b>Ideas from the top shops</b><ul>${b.checklist.open.map(x=>`<li>${E(x.line)}: ${E(x.topShops)} shops.</li>`).join("")}</ul><p class="small">Only add categories that match work your shop does.</p></div></div>`:empty("Not available yet. No profile checklist is saved.")}${profileAttribution}${source(`Saved Google Business Profile checks, read ${day(r.local?.gbp?.asOf??r.builtOn)}. Reviews are totals. No new-review count is shown.`)}`);
  else add("gbp",12,"Google Business Profile","Your Google listing",empty("Not available yet. No Google listing data is saved for this month."));
  const aiPart=r.ai;
  const rivals=new Map<string,{name:string;named:{hits:number;of:number}}>();
  for(const c of [...(aiPart?.competitors??[]),...(aiPart?.alsoNamed??[])]){const k=normalizeIdentity(c.name),old=rivals.get(k);if(!old||old.named.hits<c.named.hits)rivals.set(k,c);}
  const aiRivals=[...rivals.values()].sort((a,b)=>b.named.hits-a.named.hits);
  if (aiPart) add("ai",13,"AI search","Do AI tools name your shop?",`<p class="sub">We asked AI tools questions customers ask. These are stored readable answers; questions naming your brand are separate. Current check: ${day(new Date(aiPart.cycleAt).toISOString().slice(0,10))}. Previous check: ${aiPart.previousCycleAt?day(new Date(aiPart.previousCycleAt).toISOString().slice(0,10)):"Date not recorded"}. ${aiPart.cohortChanged?"The question or platform sample changed; no trend is claimed.":""}</p><div class="ai-bars">${aiPart.platforms.map(p=>p.named.of<10?`<p>${E(p.label)}: ${p.named.hits} of ${p.named.of}. Too few readings for a bar.</p>`:`<div class="bar"><span>${E(p.label)}</span><div class="track"><div class="fill ai" style="width:${p.named.of?p.named.hits/p.named.of*100:0}%"></div></div><b>${p.named.hits}/${p.named.of}</b></div>`).join("")}</div>${table(["Tool","Named you in this check","Previous check","Cited your site"],aiPart.platforms.map(p=>row([E(p.label),`${p.named.hits} of ${p.named.of}`,p.namedBefore?`${p.namedBefore.hits} of ${p.namedBefore.of}`:noEarlier,`${p.cited.hits} of ${p.cited.of}`])).join(""))}${aiPart.gained.length?`<h3 class="s">Questions where AI now names you</h3><div>${aiPart.gained.map(g=>`<p class="pillok">${E(g.prompt)} (${E(g.platform)})</p>`).join("")}</div>`:""}${aiPart.lost.length?`<div>${aiPart.lost.map(g=>`<p class="pillwarn">No longer named: ${E(g.prompt)} (${E(g.platform)})</p>`).join("")}</div>`:""}<h3 class="s">Who AI names instead</h3>${aiRivals.length?table(["Business","Named in"],aiRivals.filter(c=>businessLabel(c.name)).map(c=>row([E(c.name),`${c.named.hits} of ${c.named.of}`])).join("")):empty("No other shop names were recorded.")}${aiPart.citedPages?.length?`<h3 class="s">Your pages cited</h3>${table(["Page","Unique answers"],aiPart.citedPages.map(c=>row([E(pageName(c.url,{cap:true})),`${c.cited.hits} of ${c.cited.of}`])).join(""))}`:""}<p class="small">${E(aiPart.notes.join(" "))}</p>${aiPart.unread?`<p class="small">Stored attempts without a readable answer: ${aiPart.unread}. ${E(Object.entries(aiPart.unavailableCounts??{}).filter(([,n])=>n>0).map(([state,n])=>`${state}: ${n}`).join("; "))}. These attempts are excluded from mention and citation samples.</p>`:""}${source(`Stored AI answers. ${r.monthLabel}. Latest saved cycle: ${day(new Date(aiPart.cycleAt).toISOString().slice(0,10))}. Each count names its sample size.`)}`);
  else add("ai",13,"AI search","Do AI tools name your shop?",empty("Not available yet. No AI answers are saved for this month."));
  if(r.aiKeywords)add("aiKeywords",13,"AI by search","AI answers for your main searches",renderAiKeywordsHtml(r.aiKeywords).replace(/^<section[^>]*>|<\/section>$/g,"").replace(/^<h2>[^<]*<\/h2>/,"")+source(`Stored keyword answers, ${r.monthLabel}. Google AI boxes are observed separately from customer-question checks. Small samples are observations.`));
  else add("aiKeywords",13,"AI by search","AI answers for your main searches",empty("No eligible keyword answer sample is stored for this month."));
  add("sources",14,"About these numbers","Where the numbers come from",`<ul><li>Google clicks: Google Search Console. ${E(period(s?.period))}.</li><li>Visits and leads: Google Analytics. ${E(period(a?.period))}.</li><li>Rankings: saved tracker checks on the selected devices. ${E(period(ranks?.period))}.</li><li>Map: saved grids, each labeled with its scan date.</li><li>AI: saved answers, each shown with its sample size.</li><li>Work, links and press: saved work and publication records.</li><li>Missing data says why. Different tools count different things.</li></ul>`,"about");
  const nest = (parent:string,id:string,html:string) => {
    if (!html || hidden.has(id)) return;
    const slot=sections.find(s=>s.id===parent);
    if(slot)slot.html=slot.html.replace(/<\/section>$/,`<div data-report-scope="${id}">${html.replace(/^<section[^>]*>|<\/section>$/g,"")}${r.custom?.notes[id]?`<p class="panel">${E(r.custom.notes[id])}</p>`:""}</div></section>`);
  };
  if(r.goals)nest("next","goals",renderGoalsHtml(r.goals,{month:r.monthLabel,next:r.next.monthLabel}));
  if(settingsOf(r.custom).fakeListings && r.gbp?.spam?.listings.length) nest("gbp","gbpFake",`<h3>Fake listings in your results</h3><p>These are signs to review. They do not prove a listing is fake.</p><ul>${r.gbp.spam.listings.map(l=>`<li>${E(l.name)}${l.signs.length?`: ${E(l.signs.join(" "))}`:""}</li>`).join("")}</ul>`);
  return sections;
}

export const V2_EXTRA_CSS = `
.publication-campaign{margin:18px 0}.publication-outlets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.publication-outlet{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:8px;min-height:80px;padding:12px;border:1px solid #e6e6e6;border-radius:8px;color:#111;font-weight:650;text-decoration:underline;overflow-wrap:anywhere}.publication-outlet small{display:block;font-weight:400;text-decoration:none}.publication-outlet img{max-width:150px;width:auto;height:30px;object-fit:contain;object-position:left center}.publication-outlet:focus-visible{outline:3px solid #1f5fbf}@media screen and (max-width:760px){.publication-outlets{grid-template-columns:repeat(2,minmax(0,1fr))}}@media screen and (max-width:430px){.publication-outlets{grid-template-columns:1fr}}@media print{.publication-highlight,.publication-outlets{break-inside:avoid;page-break-inside:avoid}.publication-outlet{break-inside:avoid;page-break-inside:avoid}.publication-outlets{grid-template-columns:repeat(3,minmax(0,1fr))}}

.num small{font:700 15px Inter,sans-serif}.tile .date-num{font:700 18px/1.3 Inter,sans-serif;display:block}
.trend-icon{display:inline-block;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;vertical-align:middle;margin-right:4px}.trend-icon.rise{border-bottom:8px solid currentColor}.trend-icon.fall{border-top:8px solid currentColor}
ul.check li:after{content:"";position:absolute;left:12px;top:10px;width:6px;height:11px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}
.up{color:var(--green);font-weight:700}.dn{color:var(--amber);font-weight:700}.flat{color:var(--muted)}
.chip b.missing-count{font-size:18px}.chip-reason{display:block;font-size:11px;margin-top:4px}
.empty{color:var(--muted);margin-bottom:0}.small{font-size:14px}.win p{margin:6px 0 0}.step p{margin:6px 0}
.bar .track{background:#eee;border-radius:6px;height:16px;overflow:hidden}.bar .fill{display:block;height:100%;background:var(--red)}.bar .fill.ai{background:var(--purple)}.step .n{text-align:left}
.steps{grid-template-columns:repeat(3,minmax(0,1fr))}.step{min-width:0;overflow-wrap:anywhere}
.work-date{display:block;color:var(--muted);font-size:12px}.legend{font-size:12px;color:var(--muted);line-height:2}.legend .pos{font-size:11px;min-width:0}
.grid-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.grid-single{margin-top:8px}.g{width:100%;max-width:260px}.g div{min-width:0}
.g .r1{background:#2e7d4f;color:white}.g .r2{background:#8fbf6f;color:white}.g .r3{background:#e0a64e;color:white}.g .r4{background:#ecd067;color:#333}.g .r0{background:#d9d9d9;color:#666}.gcard .dt{margin:6px 0}.grid-pair .g div{font-size:8px}.how{background:var(--soft)}
.gcard .gtag{display:inline-block}.donut{width:180px;height:180px;border-radius:50%;background:conic-gradient(var(--red) calc(var(--score)*1%),#e6e6e6 0);display:grid;place-items:center;margin:auto}.donut>div{width:132px;height:132px;border-radius:50%;background:white;display:flex;flex-direction:column;align-items:center;justify-content:center}.donut b{font:800 40px 'Exo 2',sans-serif}.donut span{font-size:12px}.svc{grid-template-columns:repeat(auto-fit,minmax(100px,1fr));margin-bottom:16px}.svc b{display:block}.ai-bars{max-width:100%}.ai-bars .bar{grid-template-columns:150px minmax(0,1fr) 70px}.pillok,.pillwarn{display:inline-block;max-width:100%}
.report-note{background:var(--soft);border-left:6px solid var(--ink)}.report-note p{margin:0 0 10px;font-size:15.5px;line-height:1.55}.report-note h2{font-size:20px}.report-note p:last-child{margin-bottom:0}
section,table,.tiles,.cards,.steps,.grids,.prcard,.vis{min-width:0}td,th{overflow-wrap:break-word}.n{text-align:right}.panel{background:var(--soft);padding:12px;margin-top:12px}.gloss{display:grid;grid-template-columns:1fr 1fr}.gloss p{margin:0 0 10px}.end .f{font-size:12px}
@media screen and (max-width:760px){html,body{max-width:100%;overflow-x:hidden}.page{width:100%}.tiles,.did,.cards,.steps,.grids,.prcard,.svc,.toc{grid-template-columns:repeat(2,minmax(0,1fr))}.tile{padding:12px}.tile .num{font-size:26px}.cover h1{font-size:25px}.grid-pair{grid-template-columns:1fr}.gloss{grid-template-columns:1fr}.bar,.ai-bars .bar{grid-template-columns:85px minmax(0,1fr) 42px;font-size:12px}.vis{grid-template-columns:1fr}table{table-layout:fixed;font-size:11px}td,th{padding:6px 3px;overflow-wrap:anywhere}.down .row{grid-template-columns:80px minmax(0,1fr)}.donut{margin:12px auto}.step .n{font-size:24px}.win .big{font-size:23px}}
@media screen and (max-width:560px){.steps{grid-template-columns:1fr}}
@media print{#rank-sec.dense table{font-size:14px;line-height:1.25}#rank-sec.dense td{padding:3px 6px}#rank-sec.dense .pos{font-size:13px;line-height:16px}#rank-sec.dense .mk{line-height:16px}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}.page{width:auto}thead{display:table-header-group}tfoot{display:table-footer-group}.tile,.chip,.win,.down,.step,.gcard,.todo,.prcard,.svc>div,tr,.bar,.gloss p,.about,.end{break-inside:avoid;page-break-inside:avoid}.keep-source{break-inside:avoid;page-break-inside:avoid}.src,.legend{break-before:avoid;page-break-before:avoid}.part{break-before:page;page-break-before:always;break-after:avoid}#rank-sec,#map-sec,#glossary{break-before:page;page-break-before:always}h2,h3,.ey,.sub{break-after:avoid;page-break-after:avoid}.gloss{display:block;columns:2;column-gap:32px}.gloss p{break-inside:avoid-column}.end{break-inside:avoid}}
/* Table date captions must not chain adjacent cells/rows across print pages. */
@media print{.table-wrap .sub{break-after:auto;page-break-after:auto}[data-report-authored]{break-inside:avoid;page-break-inside:avoid}}
/* Print-only flow and continuity; source content and screen layout stay unchanged. */
@page {
  size: Letter;
  margin: 7mm 0 12mm;
  @bottom-center {
    content: "Page " counter(page) " of " counter(pages);
    font: 10.5pt Inter, Arial, sans-serif;
    color: #555;
    vertical-align: middle;
  }
}
@media print {
  body { font-size: 14px; line-height: 1.35; }
  section { padding: 14px 28px; break-inside: auto; page-break-inside: auto; }
  .part, #rank-sec, #map-sec, #gloss-sec, #glossary {
    break-before: auto !important;
    page-break-before: auto !important;
  }
  .part { padding: 9px 28px; font-size: 14px; line-height: 1.3; break-inside: avoid; page-break-inside: avoid; }
  .cover { padding: 28px 28px 22px; }
  .cover h1 { font-size: 32px; margin-top: 12px; }
  .cover .m { margin-top: 14px; padding-top: 10px; font-size: 14px; }
  .toc { margin-top: 14px; font-size: 14px; }
  h2 { font-size: 18px; line-height: 1.3; margin-bottom: 7px; }
  h3.s { font-size: 14.5px; margin: 14px 0 6px; }
  h2, h3, .ey, .part { break-after: avoid; page-break-after: avoid; }
  p { orphans: 3; widows: 3; break-inside: avoid; page-break-inside: avoid; }
  section p { margin-top: 0; margin-bottom: 8px; }
  .sub { font-size: 14px; line-height: 1.35; margin-bottom: 10px; }
  .report-note p { font-size: 14px; line-height: 1.35; margin-bottom: 8px; }
  .report-note h2 { font-size: 18px; }
  table, #rank-sec.dense table { font-size: 14px; line-height: 1.35; }
  td, #rank-sec.dense td { padding: 4px 5px; }
  th { font-size: 14px; padding: 6px 5px; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  .service-query-section { break-inside: auto !important; page-break-inside: auto !important; }
  .service-query-table table, .service-query-table th, .service-query-table td { font-size: 14px !important; line-height: 1.35; }
  .service-query-table th, .service-query-table td { padding: 5px !important; }
  .table-wrap .sub { break-after: auto; page-break-after: auto; }
  [data-report-authored] { break-inside: auto !important; page-break-inside: auto !important; }
  .about, .publication-highlight, .publication-outlets { break-inside: auto; page-break-inside: auto; }
  .tile, .chip, .win, .down, .step, .gcard, .publication-outlet { padding: 12px; }
  .tiles, .cards, .steps, .grids, .grid-pair { gap: 10px; }
  .small, .src, .legend, .gloss, .about ul, .tile .lab, .step .d, .work-date { font-size: 14px; line-height: 1.35; }
  #map-sec > .sub { break-after: auto; page-break-after: auto; }
  .g { max-width: 240px; }
  .gloss { column-gap: 24px; }
  .gloss p { margin-bottom: 7px; }
  .end { padding: 16px 28px; }
}
`;
/** Same renderer serves the app, shared pages, HTML exports and headless PDF. */
export function renderV2(input:ClientReport,brand:BrandSpec=SP_BRAND,automaticCopy=false):string {
  const r=phoneReport(applySelection(input)),editorial=r.editorial??resolveEditorial();
  const gone=[...new Set([...(r.hidden??[]),...(r.custom?.hidden??[])])];
  const kpiBlocks=(r.custom?.kpis??[]).flatMap(k=>{const result=r.kpis?.find(x=>x.id===k.id);return result?[{id:k.id,title:k.title??"",text:"",after:k.after,html:renderKpiHtml(k,result,brand)}]:[]});
  const custom={order:[],notes:{},charts:{donut:true,bars:true},...r.custom,hidden:gone,blocks:[...(r.custom?.blocks??[]),...kpiBlocks]};
  const copyEdits={...r.custom?.content,...r.custom?.clientContent,...r.custom?.draftContent};
  const legacyCampaign=(r.client.id === "14685b31-1ece-49df-9fbc-4edc679bdba6" && r.month === "2026-10" && !gone.includes("pr")) ? r.publicationCampaigns?.find(c=>c.releaseId === "pr|claude|14685b31-1ece-49df-9fbc-4edc679bdba6|407-pr-2026-11-v1") : undefined;
  const expectedNames=["AP News","StreetInsider","FinancialContent","Business Insurance","The Chronicle-Journal","openPR"];
  if(legacyCampaign && expectedNames.every(n=>legacyCampaign.placements.some(p=>p.outlet===n))) custom.blocks=custom.blocks.map(b=>{
    if(b.id!=="cb9" || Object.entries(copyEdits).some(([id,edit])=>(id===b.id||id.startsWith(`${b.id}/`))&&!edit.auto)) return b;
    const pattern=/\*\*Your press release appeared on:\*\*\s*\nAP News\nStreetInsider\nFinancialContent\nBusiness Insurance\nThe Chronicle-Journal\nopenPR(?=\n|$)/;
    const match=pattern.exec(b.text); if(!match) return b;
    const before=b.text.slice(0,match.index),after=b.text.slice(match.index+match[0].length);
    return {...b,html:`<section><h2>${E(b.title)}</h2><div>${richText(before)}<h3 class="s">Your press release appeared on</h3>${publicationCards(legacyCampaign)}${richText(after)}</div></section>`};
  });
  custom.blocks=custom.blocks.map(b=>Object.entries(copyEdits).some(([id,edit])=>(id===b.id||id.startsWith(`${b.id}/`))&&!edit.auto)?b:{...b,html:serviceQueryTable(b)??b.html});
  const authoredIds=new Set(custom.blocks.map(b=>b.id));
  const laid=(layOut(v2Sections(r),custom).sections as IdSection[]).map(s=>authoredIds.has(s.id)?{...s,html:s.html.replace(/<section\b/,'<section data-report-authored="true"')}:s);
  let part="";
  const sections=laid.map(s=>{const group=s.group==="part1"||s.group==="custom"?"part1":"part2";const band=group!==part?`<div class="part${group==="part2"?" two":""}" data-report-scope="${group}">${group==="part1"?'Part 1 · The one-minute read<small>The main results, our work, the honest part and what comes next.</small>':'Part 2 · The details<small>Every number behind Part 1, with where it came from.</small>'}</div>`:"";part=group;return band+s.html}).join("");
  const note=noteHtml(editorial.note);
  const closing=`<footer class="end" data-report-scope="closing"><h2>${E(r.monthLabel)} in review</h2><p>Ask us about any part of this report.</p><!--sp:brand--><div class="f">&copy; ${brand.kind==="sp"?"Shop Positioner LLC":esc(brand.name)} ${E((r.builtOn??r.month).slice(0,4))}${r.preparedBy?` · prepared by ${esc(r.preparedBy)}`:""}${brand.website?` · ${esc(brand.website)}`:""}</div><!--/sp:brand--></footer>`;
  const coverBits=[day(r.builtOn),r.client.domain,r.startedOn?`SEO work began ${day(r.startedOn)}`:null].filter(Boolean).map(E).join(" · ");
  let html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><!--sp:brand--><meta name="report-brand" content="${esc(brandKey(brand))}"><meta name="report-brand-name" content="${esc(brand.name)}"><!--/sp:brand--><title>${E(r.client.name)} · ${E(r.monthLabel)} SEO report</title><style id="sp-assets">@font-face{font-family:Orbitron;font-style:normal;font-weight:400 900;src:url(data:font/ttf;base64,${ORBITRON_TTF}) format('truetype')}${LAYOUT_V2_FONTS}</style><style>${LAYOUT_V2_CSS}${V2_EXTRA_CSS}</style></head><body><main class="page" data-report-layout="v2"><header class="cover" data-report-scope="cover"><div class="k">SEO progress report</div><h1>${E(r.client.name)}<br>${E(r.monthLabel)}<span>SEO Report</span></h1><div class="m">${coverBits}</div><div class="toc"><div><b>Part 1 · The one-minute read</b><br>At a glance · What we did · Wins · What went down · Next priorities</div><div><b>Part 2 · The details</b><br>Visibility · Rankings · Map · Visits · Google · Press and links · Google listing · AI · Words used</div></div></header>${note}${sections}<!--report:glossary-->${closing}</main></body></html>`;
  // Generic edits apply before matching glossary terms. Fixed note/glossary have dedicated controls.
  const stablePriorities=!r.custom?.priorities&&!!(r.next.groups&&priorityGroupCards(r.next.groups,r.next.month));
  html=automaticCopy?html:reportCopy(html,stablePriorities?priorityDescriptionEdits(r.custom?.clientContent??r.custom?.content):r.custom?.clientContent??r.custom?.content,stablePriorities?priorityDescriptionEdits(r.custom?.draftContent):r.custom?.draftContent).html;
  const terms=glossaryEntries(html.replace(closing,""),editorial);
  const glossary=`<section id="glossary"><div class="ey" data-report-scope="glossaryLabel">Words used</div><h2 data-report-scope="glossaryTitle">Words used in this report</h2><div class="gloss">${terms.map(t=>`<p data-report-scope="glossaryEntry.${encodeURIComponent(t.term.toLowerCase())}"><strong>${esc(t.term)}:</strong> ${esc(t.definition)}</p>`).join("")}</div></section>`;
  const glossaryEdits = (edits:Record<string,unknown> | undefined) => Object.fromEntries(Object.entries(edits??{}).filter(([key])=>/^glossary(?:Label|Title|Entry\.)/.test(key)));
  const finalGlossary=automaticCopy?glossary:reportCopy(glossary,glossaryEdits(r.custom?.clientContent??r.custom?.content) as never,glossaryEdits(r.custom?.draftContent) as never).html;
  return html.replace("<!--report:glossary-->",finalGlossary).replace(/—|&mdash;|&#8212;/g,",");
}
