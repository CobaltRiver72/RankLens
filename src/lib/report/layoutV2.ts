import { leadRateWords, listingVisitLabels, leadDropAction } from './clientAnalyticsWords.ts';
import { importLabel } from "../grid/import.ts";
import {packageReport} from '../packages/report.ts';
import {packageAllowsWebsite} from '../packages/model.ts';
import { isHiddenGridNote } from './local.ts';
import { wentLiveOn } from "../pr/pressLine.ts";
import { mergeRivals, notACompetitor } from './rivalNames.ts';
import { plainAttributeWords, isOwnServiceIdea, isOffTradeCategory, isAttributeIdea } from './gbpPart.ts';
import { workMonthHtml, workDateLabel, dedupeWorkList } from './workDate.ts';
import {firstLookDate,lateTrackingLine,renderFirstLook} from './firstLook.ts';
import {marketRank,basedOn,homeFirst} from './serviceRanks.ts';
import {cleanPriorities,internalWording} from './clientCopy.ts';
import {visibilityScore,moveOf,type ScoreKey} from './visibilityScore.ts';
import {mapReadRows,mapTop3Reading} from './mapDefinition.ts';
import {fitToTotals, FORM_SENT} from "./leadPages.ts";
import {positionText,uniqueRankRows,displayedRankRows,rowSearchLabels,rankNote,corePositions,winningNow,groupedHonest,printedQueries,ownerPressStatus,methodFreeText,promiseCovered} from './numericResults.ts';
import { authoredResultBlock } from './authoredResults.ts';
import { cloudDone, cloudPriority } from './cloudWords.ts';
import { competingShop, marketWin, priorityHope, clientResultText } from './resultWords.ts';
import { findOutletLogo, publicationCardKey, verifiedOutletLogo, type VerifiedOutletLogo } from "../pr/outletLogos.ts";
import { renderGoalsHtml } from "./goals.ts";
import { normalizeSyndicationUrl } from "../pr/syndication.ts";
import type { PublicationCampaign, PublicIndexObservation } from "../pr/publicationEvidence.ts";
import { renderAiKeywordsHtml, aiTotalOf, AI_COUNTED_MIN } from "./aiSearch.ts";
import { phoneReport } from "./phoneView.ts";
import { settingsOf } from "./settings.ts";
import { queryInArea, reportAreas } from "./queryArea.ts";
// Monthly report layout approved on 2026-11-04. Pure: no fetches or new checks.
import type { ClientReport } from "./monthly.ts";
import { SP_BRAND, brandKey, type BrandSpec } from "./brand/brands.ts";
import { ORBITRON_TTF } from "./brand/assets.ts";
import { esc } from "./brand/parts.ts";
import { clientReason, plainText, pageName } from "./brand/plain.ts";
import { withId, layOut, type IdSection } from "./custom.ts";
import { reportCopy, priorityDescriptionEdits, clientWorkVolumeHtml, clientPresentationHtml, stripAiHtml, dropRepeatedSentences } from "./content.ts";
import { hasAiTrace } from "./aiOff.ts";
import { serviceQueryTable } from "./serviceQueryTable.ts";
import { priorityGroupCards } from "./priorityGroups.ts";
import { resolveEditorial, noteHtml, glossaryEntries } from "./editorial.ts";
import { applySelection } from "./selectionApply.ts";
import { listedOf, listedText, tracksLine } from "./reportSearches.ts";
import { resolvedCards } from "./cards.ts";
import { LAYOUT_V2_CSS } from "./layoutV2Css.ts";
import { LAYOUT_V2_FONTS } from "./layoutV2Fonts.ts";
import { pointChange } from "./change.ts";
import { mergePageRows, pageLabels, isSystemPage } from "./pageUrl.ts";
import { outletDisplayName } from "../pr/outletNames.ts";
import { comparableScans, top3Spots, type PicScan } from "./gridPicture.ts";
import { renderKpiHtml, METRICS } from "./kpi.ts";
import { TRACKING_KINDS, internalSetupLine } from "./workGroups.ts";
import { cleanTable, cleanTiles, pruneBody, takePending, dropPending, notePending, dropEmptyColumns, unifyCutoffs, type LeftOut } from "./neverEmpty.ts";

/** The default order of every report (Kalraj, 2026-11-12). The first eight are Part 1, the rest Part 2: the details. */
export const V2_PART1 = ["overview","platformCards","onpageWork","next","analytics","search","honest","wins","baselineSetup"] as const;
/** The words the contents list uses for each numbered section. */
const TOC_NAMES: Record<string, string> = { overview: "At a glance", onpageWork: "What we did", next: "Next priorities", analytics: "Visits and leads", search: "What Google sent you", honest: "What went down", wins: "Wins", baselineSetup: "Core services", marketShare: "Results by service", rankings: "Google results", mapGrid: "Map", pr: "Press and links", gbp: "Google listing", ai: "AI", aiKeywords: "AI by search" };
export const V2_ORDER = [...V2_PART1,"marketShare","rankings","mapGrid","pr","gbp","ai","aiKeywords"];
/** The one line a client reads about tracking setup, in the client's starting month only. */
export const TRACKING_LINE = "Saved your starting point and started checking where you show up on Google and the map.";
/** FIX 20 item 3: a client whose first results came after the work began (a first look) was not checked yet in the work month, so the line says only that the starting point was saved. */
export const TRACKING_LINE_LATE = "Saved your starting point.";
/** The words a client reads for a stored text (E without the escaping): what a sentence that quotes another part of the page must match. */
const shownText = (s: unknown) => {
  // Kept word for word: the three tool names, and the owner-approved "Progress We Made For You" sentence that says "redirects" (src/lib/report/progressLines.ts).
  const names = ["Google Search Console","Google Analytics","RankLens","Fixed broken pages and redirects so visitors and Google reach the right page."];
  let text=String(s??"").replace(/\bGoogle AI Overviews?\b/g,"Google AI box");
  names.forEach((name,i)=>{text=text.split(name).join(`REPORTTOOL${i}TOKEN`)});
  text=plainText(text);
  names.forEach((name,i)=>{text=text.split(`REPORTTOOL${i}TOKEN`).join(name)});
  return text;
};
const E = (s: unknown) => esc(shownText(s));
const source = (_s: string) => "";
const empty = (reason: string) => `<p class="empty">${E(reason)}</p>`;
const rawTable = (heads: string[], rows: string) => `<table><thead><tr>${heads.map((h,i)=>`<th${i ? ' class="n"' : ""}>${E(h)}</th>`).join("")}</tr></thead><tbody>${rows.replace(/<tr([^>]*)>([\s\S]*?)<\/tr>/g,(_match,attrs:string,cells:string)=>{let i=0;return `<tr${attrs}>${cells.replace(/<td([^>]*)>/g,(_cell,props:string)=>`<td${props} data-label="${E(heads[i++]??"")}">`)}</tr>`;})}</tbody></table>`;
// Fix 15: a column nobody has data for, a row with nothing measured and a "Not available yet" cell never reach the page (neverEmpty.ts).
const table = (heads: string[], rows: string) => cleanTable(heads, rows, (h, rs) => rawTable(h, rs.map(r=>`<tr${r.attrs}>${r.cells.map(c=>`<td${c.props}>${c.html}</td>`).join("")}</tr>`).join("")));
const row = (xs: string[], cls = "") => `<tr${cls ? ` class="${cls}"` : ""}>${xs.map((x,i)=>`<td${i?' class="n"':""}>${x}</td>`).join("")}</tr>`;
const num = (n: number | null | undefined, digits = 0) => n == null ? "Not available yet" : n.toLocaleString("en-US",{maximumFractionDigits:digits});
const day = (d: string | null | undefined) => d && /^\d{4}-(0[1-9]|1[0-2])(?:-\d{2})?/.test(d) ? new Date(d.slice(0,7)+"-01T00:00:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"}) : "Date not recorded";
const period = (p: {start:string;end:string} | undefined) => p ? `${day(p.start)} to ${day(p.end)}` : "Date range not recorded";
const change = (v: number | null | undefined, lower = false, suffix = "%") => v == null ? '<span class="flat">No earlier reading</span>' : Math.round(Math.abs(v) * 10) / 10 === 0 ? '<span class="flat">No change</span>' : `<span class="${v === 0 ? "flat" : (lower ? v < 0 : v > 0) ? "up" : "dn"}">${v===0 ? "" : (lower ? v<0 : v>0) ? '<span class="trend-icon rise" aria-hidden="true"></span>' : '<span class="trend-icon fall" aria-hidden="true"></span>'} ${num(Math.abs(v),1)}${E(suffix)}</span>`;
const tile = (label: string, value: string, sub: string, id: string) => `<div class="tile" ${id==='visibility'?'data-visibility-tile="true" ':id==='leadRate'?'data-lead-rate-tile="true" ':id==='page1'?'data-page1-tile="true" ':''}data-report-key="${id}"><div class="lab">${E(label)}</div><div class="num">${value}</div><div class="small">${sub}</div></div>`;
const tiles = (body: string) => {
  const kept = cleanTiles(body);
  // A row of fewer than four tiles fills its width (no gap at the end of the row); a wide first-tracking card keeps the usual grid.
  const n = (kept.match(/<div class="tile"/g) ?? []).length;
  return kept ? `<div class="tiles"${n > 0 && n < 4 && !/grid-column:span/.test(kept) ? ` data-n="${n}"` : ""}>${kept}</div>` : "";
};
/** FIX 21 item 3: a grey cell is a spot where the shop was not found in the top results of the scan (20, or 100 for a deeper scan): "not in top 20", never "not yet" (which reads as never checked). */
const legendOf = (depths: readonly (number | undefined)[]) => {
  const ds = [...new Set(depths.map((d) => d ?? 20))].sort((x, y) => x - y);
  return `<p class="legend">Colors: <span class="pos p1">1 to 3</span> <span class="pos p2">4 to 6</span> <span class="pos p3">7 to 10</span> <span class="pos p4">11 or lower</span> <span class="pos p0">not in top ${ds.join(" or ")}</span></p>`;
};
const noEarlier = "No earlier reading";
/** Visits (Analytics) and clicks (Search Console) are two counts. When they move opposite ways by a lot, the page says so and that the cause is not known yet (Mr. Dentless: clicks up, visits down 63%). */
export const clicksVisitsNote=(clicksPct:number|null|undefined,visitsPct:number|null|undefined):string=>{
 const plain="Visits come from Google Analytics and clicks from Google Search Console. They are counted in different ways, so visits are not the same number as clicks.";
 if(clicksPct==null||visitsPct==null||Math.abs(visitsPct)<20||Math.abs(clicksPct)<2||(clicksPct>0)===(visitsPct>0))return plain;
 return `${plain} This month clicks ${clicksPct>0?"rose":"fell"} ${num(Math.abs(clicksPct),1)}% while visits ${visitsPct>0?"rose":"fell"} ${num(Math.abs(visitsPct),1)}%. The two tools count in different ways, so they do not always move together.`;
};
const main = (r: ClientReport, word: string) => r.rankings?.keywords.some(k=>k.keyword.toLowerCase()===word.toLowerCase() && k.tier===1);
const aiTotals = (r:ClientReport) => aiTotalOf(r.ai?.platforms);

function page1Words(summary:NonNullable<ClientReport['rankings']>['summary']|undefined):{value:string;detail:string} {
 const value=summary?.googleChecked===0 ? 'Not available yet' : num(summary?.googlePage1Now);
 const detail=!summary ? 'No ranking checks saved.' : summary.googleChecked===undefined ? 'Search check coverage is not available.' : summary.googleChecked===0 ? `No Google checks saved${summary.googleMissing?`; ${num(summary.googleMissing)} tracked searches not checked`:''}.` : summary.googleMissing===undefined ? `of ${num(summary.googleChecked)} checked; complete coverage is not available.` : `of ${num(summary.googleChecked)} checked${summary.googleMissing?`; ${num(summary.googleMissing)} tracked searches not checked`:''}.`;
 return {value,detail};
}

export const comparableGrids = (a: PicScan | null | undefined, b: PicScan) => comparableScans(a, b);
function grid(scan: PicScan, keyword: string) {
  return `<div class="g" role="img" aria-label="Map grid for ${E(keyword)} on ${E(scan.day)}" style="grid-template-columns:repeat(${scan.size},minmax(0,1fr))">${scan.cells.flat().map(n=>`<div class="${n==null?'r0':n<=3?'r1':n<=6?'r2':n<=10?'r3':'r4'}">${n??"·"}</div>`).join("")}</div>`;
}
const indexNames = {google:"Google", "google-news":"Google News", bing:"Bing", yahoo:"Yahoo"} as const;
function indexText(items: readonly PublicIndexObservation[]): string {
  const phrases = items.filter(i=>i.status!=="unknown").map(i=>`${indexNames[i.channel]}: ${i.status === "reported-indexed" ? "reported indexed" : i.status === "reported-not-indexed" ? "reported not indexed" : i.status === "indexed" ? "indexed" : "not indexed"}`);
  return phrases.length ? `Indexing: ${phrases.join("; ")}.` : "";
}
function publisherHost(raw:string):string {const url=normalizeSyndicationUrl(raw);return url?new URL(url).hostname.toLowerCase().replace(/^www\./,''):'';}
const distributor=(p:{url:string;outlet:string})=>/(?:^|\.)abnewswire\.com$/i.test(publisherHost(p.url))||/\bab\s*newswire\b/i.test(p.outlet);
const outletRank=(p:{url:string;outlet:string})=>{const host=publisherHost(p.url);return host==='apnews.com'?0:host==='usatoday.com'?1:host==='streetinsider.com'?2:findOutletLogo(p.outlet,p.url)||/\b(?:abc|cbs|nbc|fox|news|television)\b/i.test(p.outlet)||/^(?:k|w)[a-z]{3}(?:\.|\d)/i.test(host)?3:4;};
function publicationStrip(campaigns: readonly PublicationCampaign[],selection?:{include?:string[];pin?:string[];limit?:number},highlightOrder?:readonly string[],_reportMonth?:string): string {
  const entries=campaigns.flatMap(c=>c.placements.filter(p=>normalizeSyndicationUrl(p.url)&&p.outlet.trim()&&!distributor(p)).map(p=>({c,p})));
  const include=selection?.include??[],pin=selection?.pin??[],manual=include.length>0||pin.length>0||selection?.limit!==undefined;
  const rank=(list:readonly string[],item:typeof entries[number])=>{const a=list.indexOf(item.p.url),b=list.indexOf(item.c.releaseId);return Math.min(a<0?Infinity:a,b<0?Infinity:b);};
  if(highlightOrder){const order=new Map(highlightOrder.map((url,i)=>[normalizeSyndicationUrl(url)??url,i]));entries.sort((a,b)=>(order.get(normalizeSyndicationUrl(a.p.url)??a.p.url)??Infinity)-(order.get(normalizeSyndicationUrl(b.p.url)??b.p.url)??Infinity));}
  else entries.sort((a,b)=>rank(pin,a)-rank(pin,b)||(manual?rank(include,a)-rank(include,b):outletRank(a.p)-outletRank(b.p)));
  const cleanHeadline=(headline:string)=>headline.replace(/\s*\b(?:via|distributed by|from)\s+AB\s*Newswire(?:\.com)?\b/gi,'').replace(/\bAB\s*Newswire(?:\.com)?\b/gi,'').replace(/\s{2,}/g,' ').trim();
  // FIX 17 stage 6: an outlet is listed once (The Chronicle-Journal twice, USA Today twice): the placement of the newest campaign stays. The generic "Press release" is not a title.
  const outletKey=(e:typeof entries[number])=>outletDisplayName(e.p.outlet,e.p.url).toLowerCase().replace(/[^a-z0-9]/g,'');
  const keep=new Set<typeof entries[number]>();const outletSeen=new Set<string>();
  for(const e of [...entries].sort((a,b)=>b.c.campaignMonth.localeCompare(a.c.campaignMonth))){const k=outletKey(e);if(!k||outletSeen.has(k))continue;outletSeen.add(k);keep.add(e);}
  const once=entries.filter(e=>keep.has(e));
  const realHeadline=(h:string)=>{const t=cleanHeadline(h);return t&&!/^press release$/i.test(t)?t:'';};
  // each release's title carries its month when there are several, so an August title is never read as November's
  // FIX 18 (R9): one release's outlets are never mixed with another's. The newest release (by its campaign month) is "Your press release appeared on" with its own outlets;
  // each earlier release is its own small block, "Earlier release (August 2026)", with its own outlets, after it.
  const monthWords=(m:string)=>new Date(m+'-01T00:00:00Z').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'});
  const newestMonth=once.map(e=>e.c.campaignMonth).sort().pop()??'';
  const current=once.filter(e=>e.c.campaignMonth===newestMonth),earlier=once.filter(e=>e.c.campaignMonth!==newestMonth);
  const headlinesOf=(list:typeof once)=>[...new Map(list.map(e=>[e.c.releaseId,e.c])).values()].filter(c=>realHeadline(c.headline)).map(c=>realHeadline(c.headline));
  const linkOf=({c,p}:typeof entries[number])=>{
    const url=normalizeSyndicationUrl(p.url)!;
    const stored=p.logoAsset;
    const originOK=stored?.sourceType==='owner-file'?!!stored.provenance?.trim():stored?.sourceType==='official-url'&&!!stored.sourceUrl&&/^https:\/\//i.test(stored.sourceUrl)&&publisherHost(stored.sourceUrl)===publisherHost(url);
    const fromStored=stored&&originOK&&/^[a-f0-9]{64}$/.test(stored.sha256)&&Number.isFinite(stored.verifiedAt)?{host:stored.host,dataUri:stored.dataUri,background:stored.background,key:`stored:${stored.host}`} as VerifiedOutletLogo:undefined;
    const runtime=p.verifiedLogo??fromStored;
    const asset=verifiedOutletLogo(url,runtime,p.logoKey)??findOutletLogo(p.outlet,url,p.logoKey)?.logo;
    const logo=asset && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(asset.dataUri) ? `<span class="publication-logo${asset.background==='dark'?' dark':''}"><img src="${asset.dataUri}" alt="" /></span>` : "";
    const indexing=indexText(p.indexing??[]);
    const parts=[...((p.publishedOn||c.publishedOn)?[`Published ${day((p.publishedOn||c.publishedOn)!)}`]:[])];
    const campaign=parts.join(' · ');
    return `<a class="publication-outlet" data-report-key="${esc(publicationCardKey(c.releaseId,url))}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${logo}<span>${E(outletDisplayName(p.outlet,url))}${campaign?`<small>${campaign}</small>`:''}${indexing?`<small>${esc(indexing)}</small>`:''}</span></a>`;
  };
  const block=(list:typeof once,key:string,title:string)=>`<div class="publication-campaign" data-report-key="${key}"><h3 class="s">${title}</h3>${headlinesOf(list).map(h=>`<p class="publication-headline">${E(h)}</p>`).join('')}<div class="publication-highlight"><div class="publication-outlets">${list.map(linkOf).join('')}</div></div></div>`;
  const earlierBlocks=[...new Set(earlier.map(e=>e.c.campaignMonth))].sort().reverse().map(m=>block(earlier.filter(e=>e.c.campaignMonth===m),`publication-earlier-${m}`,`Earlier release (${E(monthWords(m))})`)).join('');
  return once.length?block(current,'publication-gallery','Your press release appeared on')+earlierBlocks:'';
}

// The "SERP" in the map card title is written with an entity for the same reason (the wording pass turns "SERP" into "Google's results").
// The empty-card words use an entity inside "measured" on purpose: the client-wording pass (methodFreeText) strips that word from every text node, and Kalraj asked for these exact words.
// "Where you show up" (Kalraj, 2026-11-13): four cards, each a share of stored readings, never invented. No reading this month = "Not measured this month", never 0%.
const pct=(n:number,of:number)=>Math.round(n/of*100);
const pointsWords=(now:number,before:number|null)=>before==null?"":now===before?"no change":`${now>before?"up":"down"} ${Math.abs(now-before)} point${Math.abs(now-before)===1?"":"s"}`;
type PlatformCard={key:string;name:string;tag?:string;icon:string;line:string;value:number|null;change:string;/** last month's number for the same searches (null: none, or not the same searches) */before?:number|null};
const ICONS:Record<string,string>={google:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',map:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.6 7-12a7 7 0 0 0-14 0c0 5.4 7 12 7 12Z" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="10" r="2.6" fill="currentColor"/></svg>',area:'<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor"><rect x="3" y="3" width="5" height="5" rx="1"/><rect x="9.5" y="3" width="5" height="5" rx="1"/><rect x="16" y="3" width="5" height="5" rx="1"/><rect x="3" y="9.5" width="5" height="5" rx="1"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><rect x="16" y="9.5" width="5" height="5" rx="1"/><rect x="3" y="16" width="5" height="5" rx="1"/><rect x="9.5" y="16" width="5" height="5" rx="1"/><rect x="16" y="16" width="5" height="5" rx="1"/></g></svg>',ai:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4Z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><circle cx="9" cy="10.5" r="1.3" fill="currentColor"/><circle cx="12.5" cy="10.5" r="1.3" fill="currentColor"/><circle cx="16" cy="10.5" r="1.3" fill="currentColor"/></svg>'};
/** The four cards' numbers, from the same stored readings as the headline, rankings, map and AI sections. Exported so a check can read them. */
/** The report as the page reads it: the package, the selection and the phone view applied (the headline is re-synced to that view's numbers). */
/**
 * FIX 18 (Kalraj, 14 Nov 2026, option B): a report whose first tracked results are dated AFTER its month (`firstLook`, the rule in server/marketApi.mjs) holds the month's own rank checks
 * as setup: no rank row, service rank, map grid, win, score or headline line of the month is printed; the first look is the only place ranks appear. A draft stored before the
 * rule reached the builder is drawn the same way. Lines the owner edited into the headline are kept as written (the gate says when one prints a result).
 */
export function heldAsSetup(r:ClientReport):ClientReport {
  if(!r.firstLook)return r;
  const built=!!r.builtHeadline&&JSON.stringify(r.headline)===JSON.stringify(r.builtHeadline);
  const rankLine=/\bpage 1\b|\btop 3\b|on the map|Google map|search visibility|\bsearches we track\b|\bbaseline\b|\bmap grid/i;
  const local=r.local?{...r.local,grid:null as never}:r.local;
  // an authored block that is the month's rank baseline ("Your October baseline on the Google map") is a result of the month too
  const blocks=r.custom?.blocks?.filter(b=>!/^Your \w+ baseline\b/i.test(b.title??""));
  const custom=r.custom&&blocks&&blocks.length!==r.custom.blocks.length?{...r.custom,blocks}:r.custom;
  return {...r,...(custom?{custom}:{}),rankings:null as never,marketShare:undefined,...(local?{local}:{}),market:[],...(built?{headline:r.headline.filter(l=>!rankLine.test(l)),builtHeadline:r.builtHeadline!.filter(l=>!rankLine.test(l))}:{})};
}
/**
 * FIX 18 R9: the press line of "Progress We Made For You" names the stations that carried the release, whatever the stored client line says (a Work Log item keeps the wording it was
 * saved with: "…ABC 12 and local TV news sites"). It is rewritten from the report's own press data when drawn; a line the owner edited on the page is not touched here.
 */
export function namedPressLines(r:ClientReport):ClientReport {
  const camps=r.publicationCampaigns??[];
  if(!camps.length||!(r.workGroups??[]).some(g=>g.items.some(w=>/local TV news sites?/i.test(w.line))))return r;
  const newest=[...camps].sort((a,b)=>b.campaignMonth.localeCompare(a.campaignMonth))[0];
  const tail=wentLiveOn(newest.placements);
  const fix=(l:string)=>/local TV news sites?/i.test(l)?l.replace(/It went live on [^.]*?local TV news sites?/i,`It went live on ${tail}`):l;
  return {...r,workGroups:r.workGroups.map(g=>({...g,items:g.items.map(w=>({...w,line:fix(w.line)}))}))};
}
/**
 * FIX 18: the cover's start line agrees with the page. "June 2026 is your starting month" is the month the work began; when the first tracked results came in a later month (a first-look
 * client: November; Precision: tracked from October) the page also says "first month we measured it this way", so the cover names both: "Working with us since June 2026 · Tracking since October 2026".
 */
export function startLine(r:ClientReport):string {
  const began=String(r.startedOn).slice(0,7);
  const tracked=r.firstLook?new Date(r.firstLook.firstAt).toLocaleDateString('en-CA',{timeZone:'America/Los_Angeles'}).slice(0,7):(r.rankings?.keywords??[]).map(k=>k.dates?.before??k.dates?.after).filter((d):d is string=>!!d).sort()[0]?.slice(0,7);
  return tracked&&/^\d{4}-\d{2}$/.test(tracked)&&tracked>began?`Working with us since ${day(r.startedOn!)} · Tracking since ${day(`${tracked}-01`)}`:`${day(r.startedOn!)} is your starting month`;
}
const settled=(input:ClientReport):ClientReport=>namedPressLines(heldAsSetup(input));
export const presentedReport=(input:ClientReport):ClientReport=>withCardScore(phoneReport(applySelection(packageReport(settled(input)))));
/** The stored report with its score, its headline line and its goals' starting number replaced by the card-based ones (the owner's editor and the goals read the same score as the page). */
export function cardScored(base:ClientReport):ClientReport{
  if(!base.marketShare)return base;
  const pres=presentedReport(base),ps=pres.marketShare;
  if(!ps)return base;
  const ms=base.marketShare,swap=(l:string)=>l===ms.line?ps.line:l.replace(/((?:Across your \d+ markets your search visibility|Your search visibility(?: for .+?)?) is about )\d+( out of 100)/,`$1${ps.overall.share}$2`);
  const { scorePending:_p, ...rest }=ms;
  return {...base,marketShare:{...rest,overall:ps.overall,line:ps.line,...(ps.scoreLine?{scoreLine:ps.scoreLine}:{}),...(ps.scorePending?{scorePending:true}:{})},headline:base.headline.map(swap),...(base.builtHeadline?{builtHeadline:base.builtHeadline.map(l=>l===ms.line?ps.line:l)}:{})};
}
/** The search visibility score is the average of the cards beside it (src/lib/report/visibilityScore.ts); the report's own market-weighted score is replaced by it, in the part, the headline line and every number read from them. */
function withCardScore(r:ClientReport):ClientReport{
  const ms=r.marketShare;
  if(!ms)return r;
  const cards=cardValues(r,!r.aiOff&&!!r.ai);
  const score=visibilityScore(cards.map(c=>({key:c.key as ScoreKey,now:c.value,before:c.before??null})));
  if(!score)return {...r,marketShare:{...ms,scorePending:true}};
  const { scorePending:_p, ...rest }=ms;
  const line=`Your search visibility is about ${score.share} out of 100${score.was==null?". This is the first month we have measured it this way, so there is nothing to compare with yet.":score.share-score.was>=2?`, up from ${score.was} out of 100 last month.`:score.was-score.share>=2?`, down from ${score.was} out of 100 last month.`:`, about the same as last month (${score.was} out of 100).`} ${score.line}`;
  const part={...rest,overall:{...ms.overall,share:score.share,was:score.was,move:moveOf(score.share,score.was)},line,scoreLine:score.line};
  // the built headline line about the score says the new one; an owner's own line keeps its words and takes the new number
  const headline=r.headline.map(l=>l===ms.line?line:l.replace(/((?:Across your \d+ markets your search visibility|Your search visibility(?: for .+?)?) is about )\d+( out of 100)/,`$1${score.share}$2`));
  const built=r.builtHeadline?.map(l=>l===ms.line?line:l);
  return {...r,marketShare:part as typeof ms,headline,...(built?{builtHeadline:built}:{})};
}
export const platformCardValues=(input:ClientReport,aiOn=true):PlatformCard[]=>cardValues(presentedReport(input),aiOn);
function cardValues(r:ClientReport,aiOn:boolean):PlatformCard[]{
  const rk=r.rankings,cohort=rk?.cohortKeywords??rk?.keywords??[],sum=rk?.summary;
  // FIX 17 stage 3: a card's change is printed only when the searches it is measured on are the searches its number is over (Precision: "24%, up 50 points", the change measured on two searches, the number on 100), so the change can never put last month's value outside 0 to 100.
  // Google search: the headline's count (page 1 of the searches with a Google reading).
  const gChecked=sum?(sum.googleChecked??sum.tracked):0;
  const gNow=sum&&gChecked>0?pct(sum.googlePage1Now,gChecked):null;
  const gPair=cohort.filter(k=>k.google.start!=null&&k.google.end!=null);
  const gBefore=gNow!=null&&gPair.length&&r.startedOn&&r.startedOn.slice(0,7)<r.month?pct(gPair.filter(k=>k.google.start!<=10).length,gPair.length):null;
  const gNowPair=gPair.length?pct(gPair.filter(k=>k.google.end!<=10).length,gPair.length):null;
  // Google map: tracked searches in the map top 3 of those with a map reading.
  const mapRead=mapReadRows(rk);
  const mNow=mapRead.length?pct(mapTop3Reading(rk)!.now,mapRead.length):null;
  const mPair=cohort.filter(k=>k.map.start!=null&&k.map.end!=null);
  const mBefore=mPair.length&&r.startedOn&&r.startedOn.slice(0,7)<r.month?pct(mPair.filter(k=>k.map.start!<=3).length,mPair.length):null;
  const mNowPair=mPair.length?pct(mPair.filter(k=>k.map.end!<=3).length,mPair.length):null;
  // Map area: average share of grid points in the top 3 across this month's grids that are shown.
  const pics=(r.local?.grid?.pictures??[]).filter(p=>p.now.day.slice(0,7)===r.month&&p.now.shareTop3!=null);
  const areaNow=pics.length?Math.round(pics.reduce((n,p)=>n+(p.now.shareTop3??0),0)/pics.length):null;
  const prs=pics.filter(p=>p.before&&p.before.day<p.now.day&&p.before.day.slice(0,7)<r.month&&p.before.shareTop3!=null&&comparableGrids(p.before,p.now));
  const areaBefore=prs.length?Math.round(prs.reduce((n,p)=>n+(p.before!.shareTop3??0),0)/prs.length):null;
  const areaNowPair=prs.length?Math.round(prs.reduce((n,p)=>n+(p.now.shareTop3??0),0)/prs.length):null;
  // AI answers: answers that name the shop of the answers read.
  const at=aiTotals(r);
  const aNow=at&&at.of>0?pct(at.hits,at.of):null;
  const aBefore=at?.before!=null&&at.before>0&&(at.beforeOf??0)>0?pct(at.before,at.beforeOf!):null;
  const cards:PlatformCard[]=[
    {key:"google",name:"Google search",icon:ICONS.google,line:sum&&gChecked===sum.tracked?`of your ${gChecked} tracked searches on page 1`:`of the ${gChecked} searches with a Google reading, on page 1`,value:gNow,before:gPair.length===gChecked?gBefore:null,change:gNow!=null&&gBefore!=null&&gNowPair!=null&&gPair.length===gChecked?pointsWords(gNow,gBefore):""},
    {key:"map",name:"SE&#82;P top 3 map",tag:"Google map box",icon:ICONS.map,line:"of searches in the top 3",value:mNow,before:mPair.length===mapRead.length?mBefore:null,change:mNow!=null&&mBefore!=null&&mNowPair!=null&&mPair.length===mapRead.length?pointsWords(mNow,mBefore):""},
    {key:"area",name:"Map grids",tag:"Google Maps",icon:ICONS.area,line:"of map spots in the top 3, averaged over your grids",value:areaNow,before:prs.length===pics.length?areaBefore:null,change:areaNow!=null&&areaBefore!=null&&areaNowPair!=null&&prs.length===pics.length?pointsWords(areaNow,areaBefore):""},
  ];
  if(aiOn)cards.push({key:"ai",name:"AI answers",icon:ICONS.ai,line:"of answers name you",value:aNow,before:aBefore,change:aNow!=null&&aBefore!=null?pointsWords(aNow,aBefore):""});
  return cards;
}
function platformCardsHtml(r:ClientReport,o:{ai:unknown;aiOn:boolean}):string{
  // FIX 17 stage 6: a card with no reading for the month says where the first results are when the page shows them (a first look or a starting baseline), never "Not measured" beside numbers.
  // FIX 19 item 3: "shown above" only for a card whose kind of result IS in the first look (ranks: Google search, Google map box; AI answers). Map grids are never in a first look: they start in the next report.
  const cards=cardValues(r,o.aiOn),fl=r.firstLook,nextName=r.next.monthLabel.replace(/\s+\d{4}$/,'');
  const inFirstLook=(key:string)=>!!fl&&(key==='google'?fl.ranks.some(k=>k.google):key==='map'?fl.ranks.some(k=>k.map):key==='ai'?fl.ai.length>0:false);
  const noneText=(key:string)=>inFirstLook(key)?'First results are shown above':fl?`${({google:'Google search results',map:'Map box results',area:'Map grids',ai:'AI answers'} as Record<string,string>)[key]??'These results'} start in the ${E(nextName)} report`:'Not meas&#117;red this month';
  return `<section id="platformCards" data-platform-cards="${cards.length}"><h2>Where you show up</h2><div class="platforms" data-count="${cards.length}">${cards.map(c=>`<div class="platform" data-report-key="platform.${c.key}" data-platform="${c.key}"${c.value==null?'':` data-percent="${c.value}"`}><div class="pn"><span class="pi">${c.icon}</span>${c.name.includes("&#")?c.name:E(c.name)}</div>${c.tag?`<div class="ptag">${E(c.tag)}</div>`:""}${c.value==null?`<div class="pv none">${noneText(c.key)}</div>`:`<div class="pv">${c.value}%</div><div class="pbar" role="img" aria-label="${c.value}%"><span style="width:${c.value}%"></span></div><div class="pl">${E(c.line)}</div>${c.change?`<div class="pc">${E(c.change)}</div>`:""}`}</div>`).join("")}</div></section>`;
}

export function v2Sections(input: ClientReport, _brand?: BrandSpec): IdSection[] { return buildSections(input).sections; }

/** Everything the page leaves out and why (Fix 15), for the Reports screen. Owner only: it is never part of the client's page. */
export function reportLeftOut(input: ClientReport): LeftOut[] {
  const { left, r } = buildSections(input);
  const out: LeftOut[] = [...left];
  const p = r.clientPackage, name = p?.packageName ?? "Package not set";
  if (r.aiOff) out.unshift({ id: "ai", label: "AI: the AI section, AI answers for your main searches, the AI card, tile, column, work lines and words", why: p?.state === "not-set" || !p ? "no package set" : `package ${name}` });
  const mapsOnly = (p?.state === "set" && !packageAllowsWebsite(p)) || (r.nextClientPackage?.state === "set" && !packageAllowsWebsite(r.nextClientPackage));
  if (mapsOnly) out.push({ id: "website", label: "Website work: finished website lines, blog, location page and website priorities", why: `package ${name} (Google Maps only)` });
  const was = new Set([...(input.hidden ?? []), ...(input.custom?.hidden ?? [])]);
  const owner = new Set(r.hiddenByOwner ?? []);
  for (const id of r.hidden ?? []) {
    if (!SECTION_NAMES[id] || id === "aiKeywords" || (id === "ai" && r.aiOff) || out.some((x) => x.id === id && !x.part)) continue;
    out.push({ id, label: `${SECTION_NAMES[id] ?? id}: the whole section`, why: was.has(id) ? (owner.has(id) ? "left out on this draft" : "left out by a client preference or a draft edit") : p?.effective?.reportSections ? `chosen sections of package ${name}` : `${p?.effective?.reportType ?? "short"} report type of package ${name}` });
  }
  for (const n of new Set((r.notes ?? []).filter(isHiddenGridNote))) out.push({ id: "mapGrid", label: `Map: ${n.replace(/ hidden: .*$/, "").replace(/^Map grid/, "the grid")}`, why: "no valid scan (the month's scan found the shop nowhere, a later scan found it)", part: true });
  return out;
}
/** A grid under this share of spots in the top 3 is "weak" beside a search that is top 3 from the shop's own spot (FIX 18 R3), and "Strongest" needs at least STRONGEST_MIN. */
export const GRID_NOTE_BELOW=70,STRONGEST_MIN=25;
/** A finished-work line about AI tools (checks, comparisons, sources). */
export const AI_WORK_LINE=/\bAI\b|ChatGPT|Gemini/;
const SECTION_NAMES: Record<string, string> = { overview: "At a glance", platformCards: "Where you show up", onpageWork: "Progress We Made For You", baselineSetup: "Your core services", wins: "Wins", honest: "The honest part", next: "Next priorities", marketShare: "Results by service and city", rankings: "Where you show up on Google", mapGrid: "Map", analytics: "Visits and leads", search: "Google search", pr: "Press release and links", gbp: "Your Google listing", ai: "AI", aiKeywords: "AI answers for your main searches" };

function buildSections(input: ClientReport): { sections: IdSection[]; left: LeftOut[]; r: ClientReport } {
  dropPending();
  const r = presentedReport(input), cards = resolvedCards(r), sections: IdSection[] = [], left: LeftOut[] = [];
  const stablePriorities=!r.custom?.priorities&&!!(r.next.groups&&priorityGroupCards(r.next.groups,r.next.month));
  const hidden = new Set(["aiKeywords",...(r.hidden??[]),...(r.custom?.hidden??[])]);
  // The printed number is the section's final position among the shown sections, never a fixed value: it is filled in at the end of this function
  // (default order) and again by renderV2 once a client's or a draft's own order, and any hidden section, are applied.
  // Fix 15: a section whose body has no real data left (only empty words, empty cards or headings with nothing under them) is not printed at all, and a part inside a kept
  // section that has none is cut out; both are written to `left` for the Reports screen.
  const add = (id: string, label: string, title: string, body: string, cls = "") => {
    const found = takePending(), pruned = pruneBody(body);
    if (!pruned.real) {
      // A section the owner, a client preference or the package already hides stays in this list (the editor offers to show it again); the page layout drops it.
      if (hidden.has(id)) sections.push(withId(id,(V2_PART1 as readonly string[]).includes(id)?"part1":"part2",`<section id="${id === "rankings"?"rank-sec":id === "mapGrid"?"map-sec":id}"${cls?` class="${cls}"`:""}><div class="ey">0 · ${E(label)}</div><h2>${E(title)}</h2>${body}</section>`));
      else left.push({ id, label: `${title}: the whole section`, why: pruned.why || found[0]?.why || "no data this month" });
      return;
    }
    for (const f of [...found, ...pruned.parts]) left.push({ id, label: `${title}: ${f.what}`, why: f.why, part: true });
    sections.push(withId(id,(V2_PART1 as readonly string[]).includes(id)?"part1":"part2",`<section id="${id === "rankings"?"rank-sec":id === "mapGrid"?"map-sec":id}"${cls?` class="${cls}"`:""}><div class="ey">0 · ${E(label)}</div><h2>${E(title)}</h2>${pruned.html}</section>`));
  };
  const queryAreas = reportAreas(input);
  const s = hidden.has("search") ? null : r.search ? {...r.search, topQueries:r.search.topQueries.filter(q=>queryInArea(q.query,queryAreas,r.client.knownQueryAreas))} : null;
  const a = hidden.has("analytics") ? undefined : r.analytics;
  const m = hidden.has("marketShare") ? undefined : r.marketShare;

  const ai = aiTotals(r);
  const page1=page1Words(r.rankings?.summary);
  const statChoices: Record<string,string> = {
    clicks:tile("People who clicked from Google",num(s?.totals.clicks),s?change(s.vsPrevious?.clicks):"Search data is not connected.","clicks"),
    leads:tile("Leads from Google visits",num(a?.leads?.now),a?.leads?(a.leads.changePct==null&&a.leads.prev!=null?(a.leads.prev===a.leads.now?'<span class="flat">No change</span>':`${num(a.leads.prev)} before`):change(a.leads.changePct)):"Lead tracking is not available.","leads"),
    visibility:tile("Search visibility",m&&!m.scorePending?`${num(m.overall.share)}<small> /100</small>`:"Not available yet",m&&!m.scorePending?`${m.overall.was==null?"Starting point. ":`${change(m.overall.share-m.overall.was,false," points")} `}${E(m.scoreLine??"")}`:"No visibility reading this month.","visibility"),
    ai:r.aiOff?"":tile("AI answers that named you",ai?`${num(ai.hits)}<small> of ${num(ai.of)}</small>`:"Not available yet",ai?ai.before==null?noEarlier:change(ai.hits-ai.before,false," answers"):"No AI answers saved this month.","ai"),
    page1:tile("Searches on page 1",page1.value,page1.detail,"page1"),
    impressions:tile("Times shown in Google",num(s?.totals.impressions),s?change(s.vsPrevious?.impressions):"Search data is not connected.","impressions"),
    links:tile("New links confirmed live",num(r.links?.items.filter(l=>l.status==="verified").length??0),"From saved link checks.","links"),
    work:tile("Pieces of work finished",num(r.work.total),"From this month's Work Log.","work"),
  };
  const authored = r.builtHeadline && JSON.stringify(r.headline)!==JSON.stringify(r.builtHeadline) ? `<div class="summary-lines" data-report-scope="short">${r.headline.map(line=>`<p>${esc(line)}</p>`).join("")}</div>` : "";
  const strip=(r.custom?.numberStrip??["clicks","leads","visibility","impressions"]).map(id=>id==="ai"?"impressions":id).filter((id,i,all)=>all.indexOf(id)===i);
  const late=r.firstLook;
  const stripHtml=strip.filter(id=>!['links','work'].includes(id)&&(!late||!['visibility','ai'].includes(id))).map(id=>statChoices[id]??'').join('')+(late?`<div class="tile" style="grid-column:span 2" data-first-tracking-card="true"><p>${E(lateTrackingLine(late,r.next.monthLabel.replace(/\s+\d{4}$/, '')))}</p></div>`:'');
  add("overview","At a glance","This month at a glance",`<p class="sub">Your results for the month.</p>${tiles(stripHtml)}${authored}${source(`Google Search Console, Google Analytics and RankLens. ${r.monthLabel}.`)}`);
  if(late)sections.push(withId('firstLook','part1',renderFirstLook(late,r.monthLabel,!(r.workGroups??[]).some(g=>g.items.some(w=>w.line==='Updated saved tracking settings during the month. Setup is separate from receiving results.')))));
  if(!hidden.has("platformCards"))sections.push(withId("platformCards","part1",platformCardsHtml(r,{ai:hidden.has("ai")?null:ai,aiOn:!hidden.has("ai")})));
  const liveLinks = (r.links?.items??[]).filter(l=>["live","verified"].includes(l.status) && (l.evidenceOn??l.liveAt)?.slice(0,7)===r.month);
  const campaigns = r.publicationCampaigns ?? [];
  // cb9 is an existing 407 October draft containing this same campaign and cloud-link copy.
  const releases = (r.pr?.releases??[]).filter(p=>["sent","published"].includes(p.status));

  const eligibleWork = (r.workGroups??[]).flatMap(g=>g.items).filter(w=>!r.startedOn || (w.doneOn.length===7 ? w.doneOn >= r.startedOn.slice(0,7) : w.doneOn>=r.startedOn));
  // Tracking housekeeping is ONE line, in the client's starting month only; in later months it never reaches the client.
  const startingMonth=!!r.startedOn&&r.startedOn.slice(0,7)===r.month;
  const trackingRows=eligibleWork.filter(w=>TRACKING_KINDS.has(w.kind??""));
  const trackingWork=startingMonth&&trackingRows.length?[{id:"tracking-setup",kind:"tracking-setup",line:r.firstLook?TRACKING_LINE_LATE:TRACKING_LINE,doneOn:trackingRows.map(w=>w.doneOn).sort()[0],proven:true}]:[];
  const workWords=new Set<string>();
  // Cloud links, citations, press releases, page and schema work and Google listing work all stay here, once. The press section does not repeat them.
  const work = [...trackingWork,...eligibleWork.filter(w=>!TRACKING_KINDS.has(w.kind??"")&&!internalSetupLine(w.line))].filter(w=>{const line=methodFreeText(E(cloudDone(w.line,w.kind)));if(workWords.has(line))return false;workWords.add(line);return true;}).filter(w=>{
    // FIX 17 stage 5: a finished-work line with internal wording is not printed (the Reports screen says which and why).
    const bad=internalWording(cloudDone(w.line,w.kind)),why=bad?`it has ${bad}`:null;
    if(why)left.push({id:"onpageWork",label:`Progress We Made For You: "${w.line.length>110?w.line.slice(0,109)+"…":w.line}"`,why:`left out because ${why}`,part:true});
    return !why;
  });
  const extraWork=(r.custom?.extraWork??[]).filter(x=>{const line=methodFreeText(E(x.text));if(workWords.has(line))return false;workWords.add(line);return true;});
  // FIX 19 item 3: AI tracking began after this report month (a first look with AI answers): an AI work line is dated when the AI work happened (the month of the first AI checks), never
  // the report month, which would read as October AI results.
  const firstAi=late?.ai.length?Math.min(...late.ai.map(a=>a.at)):null,aiStartsLater=firstAi!=null&&new Date(firstAi).toLocaleDateString('en-CA',{timeZone:'America/Los_Angeles'}).slice(0,7)>r.month;
  const workDated=(w:{line:string;doneOn:string;startedMonth?:string})=>aiStartsLater&&AI_WORK_LINE.test(w.line)?firstLookDate(firstAi!):workDateLabel(w);
  const workItems=work.map(w=>`<li data-report-key="work.${E(w.id)}">${E(cloudDone(w.line,w.kind))}<span class="work-date">${E(workDated(w))}</span></li>`).concat(extraWork.map((x,i)=>`<li data-report-key="work.extra.${i}">${E(x.text)}<span class="work-date">${E(x.date)}</span></li>`));
  add("onpageWork","Our work","Progress We Made For You",workItems.length?`<ul class="check">${workItems.join("")}</ul>`:empty("No finished work was recorded for this month."));
  const setup=r.setup;
  const listed=listedOf(r);
  // FIX 24: on a listed search a set-aside reading says which month; without a list the words are as before
  const ownWords=(t:string)=>listed?listedText(t):t;
  // FIX 24: with report searches set, a service whose search (or any search of it) is not listed has no row (never an empty one); the wording of a set-aside reading says "this month".
  const serviceResults=(setup?.services??[]).map(service=>({service,...corePositions(service,r)})).filter(v=>!listed||(v.keyword!==null&&(v.google.checked||v.map.checked))).sort((a,b)=>b.win-a.win);
  add("baselineSetup","Your services","Your core services",serviceResults.length?table(["Service","Google","Google map","Based on"],serviceResults.map(v=>row([E(v.service.name),E(ownWords(v.google.text)),E(ownWords(v.map.text)),E(basedOn(v))])).join("")):empty("No service results are saved for your shop this month."));
  const currentWins=cards.wins.length?[]:winningNow(r),wins=cards.wins.length?cards.wins:currentWins;
  add("wins","Wins",currentWins.length?"Where you are winning":"What got better",wins.length?`<div class="cards" data-n="${wins.length}">${wins.map((w,i)=>`<div class="win" data-report-key="win.${i}"><div class="big">${E(w.number)}</div><b>${E(w.title)}</b><p>${E(w.sentence)}</p></div>`).join("")}</div>`:empty(r.aiOff?"No leading positions are saved for your shop yet.":"No leading positions or AI mentions are saved for your shop yet."),"keep-source");
  const leadDrop=leadDropAction(a);
  const drops=leadDrop&&!cards.drops.some(d=>/\bleads?\b/i.test(d.title))?[...cards.drops,leadDrop]:cards.drops;
  // FIX 17 stage 5: Next priorities say what is NEW and still to do: no finished work, no internal wording, no task this month's work list already says (the owner's own cards are left as written).
  const cleaned=cleanPriorities(cards.priorities,{done:[...work.map(w=>cloudDone(w.line,w.kind)),...extraWork.map(x=>x.text)],clientName:r.client.name,owner:!!r.custom?.priorities}),priorities=cleaned.cards;
  for(const x of cleaned.removed)left.push({id:"next",label:`Next priorities: "${x.text.length>110?x.text.slice(0,109)+"…":x.text}"`,why:`left out because ${x.why}`,part:true});
  const ownerEdits={...r.custom?.content,...r.custom?.clientContent,...r.custom?.draftContent} as Record<string,{text?:string}|undefined>;
  // FIX 20 item 5: "This is in Next priorities: <step>" quotes the priority as the Next section prints it (the plain-word pass changes some stored wording), so the quote is always found there.
  const honest=groupedHonest(r,drops,priorities.map((p,i)=>{const edited=ownerEdits[`next/div.steps/priority.${i}/description/raw/text`]?.text;return {...p,text:typeof edited==="string"&&edited.trim()?edited.trim():shownText(cloudPriority(p.text,r.nextClientPackage??r.clientPackage)).replace(/\. (?=\()/g,' ')};}));
  add("honest","The honest part","What went down, and what we are doing",honest?`<div class="down" data-report-key="drop.0"><h3>${E(honest.title)}</h3><ul>${[...new Set(drops.map(d=>d.title))].map(t=>`<li>${E(t)}</li>`).join('')}</ul><div class="row">${honest.why.trim()?`<b>Why</b><span>${E(honest.why)}</span>`:""}${honest.whatWeDo.trim()?`<b>What we do</b><span>${E(honest.whatWeDo)}</span>`:""}</div></div>`:empty("No confirmed drop was found in the results for this month."));
  const shownHopes=new Set<string>();
  const hope=(text:string)=>{const line=priorityHope(text);if(!line||shownHopes.has(line))return '';shownHopes.add(line);return `<p class="hope">${E(line)}</p>`;};
  add("next","Next",priorities.length===3?"Our next 3 priorities":"Our next priorities",`${!priorities.length?empty("No new work is planned for next month."):""}<div class="steps" data-n="${priorities.length}">${priorities.map((p,i)=>`<div class="step" data-report-key="priority.${i}"><div class="n">${i+1}</div><p${stablePriorities?' data-report-key="description"':''}>${E(cloudPriority(p.text,r.nextClientPackage??r.clientPackage)).replace(/\. (?=\()/g,' ')}</p>${p.text.includes("cloud")?"":hope(p.text)}<span class="d">${E(p.date)}</span></div>`).join("")}</div>${source(`Saved work plan. ${r.monthLabel}. Dates remain unset unless agreed.`)}`);
  if(m){
    // FIX 24: with report searches set, a market none of whose searches is listed (or has no reading from a listed one) has no row.
    const services=homeFirst(r,[...m.markets].sort((a,b)=>marketWin(b)-marketWin(a))).filter(v=>{if(!listed)return true;const x=marketRank(r,v);return x.keyword!==null&&(x.google.checked||x.map.checked);});
    const leader=(service:typeof services[number])=>{const lead=service.rows.find(x=>x.place==='organic')?.leader;return lead?.you?'':competingShop(lead?.name)??'';};
    const hasLeader=services.some(leader);
    // FIX 17 stage 2: the Google and map cells are the ONE reading of the service in this city (the same one Your core services and the wins read), with its search and day.
    const one=new Map(services.map(v=>[v,marketRank(r,v)] as const));
    const value=(service:typeof services[number],place:'organic'|'mapPack'|'ai')=>{const cell=service.rows.find(c=>c.place===place);if(!cell){/* FIX 23: a market whose cell came from a check since set aside still has its one reading (the same-day computer check), as Your core services shows it */if(place==='ai')return 'Not checked';const x=one.get(service)!,pl=place==='organic'?x.google:x.map;return pl.checked?ownWords(pl.text):'Not checked';}if(place==='ai'){const n=/named in (\d+) of (\d+)/i.exec(cell.now);return n?Number(n[2])>=5?`${n[1]} of ${n[2]} answers`:'Few answers':'Not checked';}const x=one.get(service)!;return ownWords((place==='organic'?x.google:x.map).text);};
    add("marketShare","Search results","Results by service and city",table(["Service","Google","Google map","Based on",...(r.aiOff?[]:["AI answers"]),...(hasLeader?["Who leads on Google"]:[])],services.map(v=>row([E(v.title),E(value(v,'organic')),E(value(v,'mapPack')),E(basedOn(one.get(v)!)),...(r.aiOff?[]:[E(value(v,'ai'))]),...(hasLeader?[`<span data-competitor-cell="true">${E(leader(v))}</span>`]:[])])).join('')));
  }else add("marketShare","Search results","Results by service and city",empty("No service comparison is saved for your shop this month."));
  const ranks = r.rankings;
  const curatedRankTable=r.custom?.blocks?.some(b=>/^.+?: Google (?:\d+|not found); Maps /im.test(b.text));
  const rankRows=displayedRankRows(r),rowLabel=rowSearchLabels(rankRows,[...printedQueries(r).map(q=>q.query),...(r.local?.grid?.pictures??[]).map(p=>p.keyword),...(r.local?.grid?.rows??[]).map(x=>x.keyword)]),rankMonth=r.monthLabel.replace(/\s+\d{4}$/,'');
  const noRanks=ranks?.keywords.length?'No searches are selected for this report.':`Your rank tracking has no results for ${rankMonth} yet.`;
  if(!curatedRankTable)add("rankings","Google results","Where you show up on Google",rankRows.length?(s?'<p class="small">Each rank here is one search checked on one day. It is not the average place in What Google sent you, which is Google Search Console\'s average over everyone who searched.</p>':'')+(listed?(()=>{const line=tracksLine(r.rankings?.summary.tracked??0,rankRows.length);return line?`<p class="small" data-report-key="tracks">${E(line)}</p>`:"";})():"")+table(["Search","Google","Google map","Note"],rankRows.map(k=>row([E(rowLabel(k.keyword,k.location)),E(ownWords(positionText(k.google.end,k.measurements?.google,k.computerRead!==false))),E(ownWords(positionText(k.map.end,k.measurements?.map,k.mapRead!==false))),E(rankNote(k))])).join(''))+(()=>{const m=mapTop3Reading(r.rankings),all=uniqueRankRows(r.rankings?.keywords??[]).length;return m?`<p class="small">${m.now} of the ${m.of} searches with a Google map reading ${m.now===1?"is":"are"} in the top 3 on the Google map.${!listed&&rankRows.length<all?` This table lists ${rankRows.length} of the ${all} searches we track.`:""}</p>`:"";})():empty(noRanks));
  const pics=r.local?.grid?.pictures??[];
  if (pics.length) {
    // FIX 17 stage 3: strongest and weakest are the highest and lowest share among this month's grids, a 0% grid included, and only when the grids differ (all equal: neither).
    const inMonth=pics.filter(p=>p.now.day.slice(0,7)===r.month && p.now.shareTop3!=null),shares=inMonth.map(p=>p.now.shareTop3 as number),hi=Math.max(...shares),lo=Math.min(...shares);
    // FIX 19 item 1: a tie at the top or the bottom labels NO grid (the 5-reader read: "Weakest" on one of three 2% grids is arbitrary). Only a grid that is alone at the top (and at a real level) is Strongest, alone at the bottom Weakest.
    const only=(v:number)=>inMonth.filter(p=>p.now.shareTop3===v);
    const strongPic=hi>lo&&hi>=STRONGEST_MIN&&only(hi).length===1?only(hi)[0]:undefined,weakPic=hi>lo&&only(lo).length===1?only(lo)[0]:undefined;
    // "Starting point" only when the scan is in the client's starting month (Precision: June is the starting month, the October scan is not the starting point)
    const startMonth=r.startedOn?.slice(0,7);
    const anyAfter=pics.some(p=>p.now.day.slice(0,7)<=r.month&&comparableGrids(p.before,p.now));
    add("mapGrid","The map","Where you show on the Google map",`<p class="sub">Each square is one map check.${anyAfter?" Before and after use matching grids.":""}</p><div class="grids">${pics.map(p=>{
      const preview=p.now.day.slice(0,7)>r.month;
      const before=!preview && comparableGrids(p.before,p.now)?p.before:null;
      // FIX 19 item 1 (was FIX 18 R11): at most ONE grid is "Strongest" and ONE "Weakest", only when it is alone at that share (a tie is labelled on none), and "Strongest" only at a real level (STRONGEST_MIN%: a 2% grid is not strong).
      const strong=p===strongPic,weak=p===weakPic;
      const tags=[...(main(r,p.keyword)?['<span class="gtag main">Main search</span>']:[]),...(strong?['<span class="gtag best">Strongest</span>']:[]),...(weak?['<span class="gtag weak">Weakest</span>']:[])].join(" ");
      const one=(s:PicScan,label:string)=>`<div><div class="dt"><b>${label}</b> · ${day(s.day)}${s.source?` · ${E(importLabel({source:s.source,size:s.size,spacingMiles:s.spacingMiles,depth:s.depth}))}`:""}<br>Top 3: ${s.shareTop3==null?"not available yet":`${s.shareTop3}%${s.spots?` (${top3Spots(s)} of ${s.spots} spots)`:""}`}</div>${grid(s,p.keyword)}</div>`;
      // One search can be the top shop on the map from the shop's own spot and still the weakest grid: say why, so the two are not read as a contradiction.
      // FIX 18 R2: the note says "in the Google results table" ONLY for a search that is a row of that table (the row the table prints decides the rank); a search the table does not
      // show is explained in place ("checked from your shop's own spot"), and only when every reading of it says #1.
      const same=(k:{keyword:string})=>k.keyword.toLowerCase().trim().replace(/\s+/g,' ')===p.keyword.toLowerCase().trim().replace(/\s+/g,' ');
      const inTable=!curatedRankTable?rankRows.filter(same):[],reads=inTable.length?inTable:uniqueRankRows(r.rankings?.keywords??[]).filter(same);
      // FIX 18 R3: any search that is in the top 3 on the map from the shop's own spot (not only #1) beside a grid under GRID_NOTE_BELOW% gets the note.
      const spot=reads.length>0&&reads.every(k=>k.mapRead!==false&&k.map.end!=null&&k.map.end>=1&&k.map.end<=3)?Math.max(...reads.map(k=>k.map.end as number)):null;
      // FIX 18 R2 (batch 7): a map note only cites a reading the page shows: no row of the Google results table for this search, no note.
      const topShop=spot!=null&&inTable.length>0&&p.now.shareTop3!=null&&(weak||p.now.shareTop3<GRID_NOTE_BELOW);
      const place=spot===1?"the top shop on the map":`#${spot} on the map (top 3)`;
      const why=topShop?`<p class="sub">In the Google results table this search is ${place}. That is the map as seen from your shop's own spot. This grid checks spots all around it, and here you are in the top 3 at ${p.now.shareTop3}% of them.</p>`:"";
      // a scan that read only some of its spots (Mr. Dentless "ceramic coating greeley": 24 of 49): say so, so the grey dots are not read as misses
      const partial=p.now.spots&&p.now.spots<p.now.size*p.now.size?`<p class="sub">Only ${p.now.spots} of the ${p.now.size*p.now.size} spots were read in this scan. The grey dots are spots that were not read, and they are not counted.</p>`:"";
      return `<div class="gcard">${tags}<h3>${E(p.keyword)}</h3><div class="${before?"grid-pair":"grid-single"}">${before?one(before,"Before"):""}${one(p.now,preview?"Later preview, starting point; outside this month":before?"After":startMonth&&p.now.day.slice(0,7)>startMonth?"First scan":"Starting point")}</div>${partial}${why}</div>`;
    }).join("")}${pics.length%2?'<div class="gcard how"><h3>How to read the map</h3><p>Your shop sits in the middle. Each square is a map check.</p><p>Green means nearby customers can see you near the top.</p><p>Main searches are marked above. Use these checks to guide the next work.</p></div>':""}</div>${legendOf(pics.flatMap(p=>[p.now.depth,...(p.before?[p.before.depth]:[])]))}${source(`RankLens map grid and recorded imports. ${[...new Set(pics.flatMap(p=>[p.now.day,...(p.before&&comparableGrids(p.before,p.now)?[p.before.day]:[])]))].sort().map(day).join(", ")}.`)}`);
  } else add("mapGrid","The map","Where you show on the Google map",empty("No map results are saved for your shop this month."));
  if (a) add("analytics","Visits and leads","Visits and leads from Google",`<p class="sub">People who came from Google search, and what they did next.</p>${tiles(tile("Visits from Google",num(a.visits.now),change(a.visits.changePct),"visits")+tile("Stayed and looked around",`${num(a.stayed.now*100)}%`,a.stayed.prev==null||a.stayed.prev===0?noEarlier:`${num(a.stayed.prev*100)}% before`,"stayed")+tile("Leads",num(a.leads?.now),a.leads?(a.leads.changePct==null&&a.leads.prev!=null?(a.leads.prev===a.leads.now?'<span class="flat">No change</span>':`${num(a.leads.prev)} before`):change(a.leads.changePct)):"Lead tracking is not connected.","leads")+tile("Leads per visit",E(leadRateWords(a).value),E(leadRateWords(a).detail),"leadRate"))}${s?`<p class="small">${E(clicksVisitsNote(s.vsPrevious?.clicks,a.visits.changePct))}</p>`:''}<h3 class="s">Pages that brought the leads</h3>${a.topPages.length?(()=>{const fit=fitToTotals(a.topPages.filter(x=>!isSystemPage(x.page)),{leads:a.leads?.now,visits:a.visits.now}),names=pageLabels(fit.rows.map(x=>x.page),pg=>pageName(pg,{cap:true}));return table(["Page","Visits","Leads"],fit.rows.map((p,i)=>row([E(p.label===FORM_SENT?`${FORM_SENT} (no page recorded)`:p.label??names[i]),p.visits==null||!fit.showVisits?"–":num(p.visits),num(p.leads)])).join(""))+(fit.note?`<p class="small">${E(fit.note)}</p>`:"");})():empty("No page visits were recorded this month.")}${source(`Google Analytics. ${period(a.period)}. Changes compare monthly totals. Previous period: ${period(a.previousPeriod??undefined)}. Source days: ${a.timeZone??"property time zone not recorded"}. Lead events: ${(a.leadEvents??[]).join(", ")||"none configured"}; these are events, not unique customers.${a.approx?" Some days are approximate.":""}`)}`);
  else add("analytics","Visits and leads","Visits and leads from Google",empty(clientReason(r.dataStates?.analytics?.reason,"No eligible Google Analytics source period is available for this month.")));
  // (a duplicate page the site's editor made, "Copy of ceramic coating", is not a page of the shop's to report on)
  const pageRows=mergePageRows((s?.pageRows??[]).filter(p=>!/(?:^|[\/_-])copy-of-|[-_]copy(?:-\d+)?\/?$/i.test(p.page)&&!isSystemPage(p.page))).sort((a,b)=>b.clicks-a.clicks||b.impressions-a.impressions).slice(0,8);
  const pageNames=pageLabels(pageRows.map(p=>p.page),pg=>pageName(pg,{cap:true}));
  // FIX 18 R7: Search Console counts a page on its own: the rows can add up to more than the site's clicks (a visit counted under two address spellings) and a search can show
  // two pages, so the pages' times shown add up to more than the site's. That is said. A single page shown more often than the whole site cannot be true: that column is not printed.
  const overShown=!!s&&pageRows.some(p=>p.impressions>s.totals.impressions),overClicks=!!s&&pageRows.reduce((n,p)=>n+p.clicks,0)>s.totals.clicks,overSum=!!s&&pageRows.reduce((n,p)=>n+p.impressions,0)>s.totals.impressions;
  const pageNote=overShown||overClicks||overSum?`<p class="small">Search Console counts each page on its own, so the pages can add up to more than the whole site${overShown?"; the times shown per page are left out because one page is shown more often than the site total":""}.</p>`:"";
  const pageEvidence=pageRows.length?`<h3 class="s">Google results by page</h3>${overShown?table(["Page","Clicks","Clicked","Average place"],pageRows.map((p,i)=>row([E(pageNames[i]),num(p.clicks),`${num(p.impressions?p.clicks/p.impressions*100:0,1)}%`,num(p.position,1)])).join("")):table(["Page","Clicks","Times shown","Clicked","Average place"],pageRows.map((p,i)=>row([E(pageNames[i]),num(p.clicks),num(p.impressions),`${num(p.impressions?p.clicks/p.impressions*100:0,1)}%`,num(p.position,1)])).join(""))}${pageNote}`:"";
  if (s) add("search","Google search","What Google sent you",`<p class="sub">Clicks are people who tapped your site in Google's results.</p>${tiles(tile("Clicks",num(s.totals.clicks),change(s.vsPrevious?.clicks),"clicks")+tile("Times shown",num(s.totals.impressions),change(s.vsPrevious?.impressions),"impressions")+tile("Shown and clicked",s.totals.ctr==null?"Not available yet":`${num(s.totals.ctr*100,1)}%`,change(s.totals.ctr==null||s.previous?.ctr==null?null:pointChange(s.totals.ctr*100,s.previous.ctr*100),false," points"),"ctr")+tile("Average place",num(s.totals.position,1),change(s.vsPrevious?.position,true,s.vsPrevious?.position!=null&&s.vsPrevious.position>0?" places worse":" places better"),"position"))}<p class="small">Average place is where your site appeared in Google on average, over everyone who searched and on every device (Google Search Console). It is a different measure from the tracked ranks under Google results, which are one search checked on one day.</p><h3 class="s">Top searches that found you</h3>${s.topQueries.filter(q=>!/^\s*(?:site|inurl|intitle|intext|cache|related|link|filetype):/i.test(q.query)).length?table(["Search","Clicks","Times shown","Average place"],s.topQueries.filter(q=>!/^\s*(?:site|inurl|intitle|intext|cache|related|link|filetype):/i.test(q.query)).map(q=>row([`${E(q.query)}`,num(q.clicks),num(q.impressions),num(q.position,1)])).join("")):empty("No local searches were recorded this month.")}${pageEvidence}${source(`Google Search Console. ${period(s.period)}. Far-away searches outside your area are left out of this table. Totals include all searches. Changes compare monthly totals. Earlier period: ${period(s.previousPeriod)}. Pacific source days; all recorded devices.`)}`);
  else add("search","Google search","What Google sent you",empty(clientReason(r.dataStates?.search?.reason,"No eligible Google Search Console source period is available for this month.")));
  const webLinkTable=(items:NonNullable<ClientReport['links']>['items'])=>table(["Website","Points to","Link words","Dated evidence"],items.map(l=>row([E(l.vendor),E(pageName(l.target,{cap:true})),E(l.anchor),E(`${l.dateBasis??"Recorded date"}: ${day(l.evidenceOn??l.liveAt)}`)])).join(""));
  const listingLinkTable=(items:NonNullable<ClientReport['links']>['items'])=>table(["Website","Points to","Link words","Dated evidence"],items.map(l=>row([E(l.vendor),E("Your Google listing"),E(l.anchor),E(`${l.dateBasis??"Recorded date"}: ${day(l.evidenceOn??l.liveAt)}`)])).join(""));
  // FIX 16: links to the website and links to the Google listing are never in one table; a link planned for both is in each.
  const datedLinkTable=(items:NonNullable<ClientReport['links']>['items'])=>{
    const web=items.filter(l=>l.pointsTo!=='listing'),listing=items.filter(l=>l.pointsTo==='listing'||l.pointsTo==='both');
    if(!listing.length)return webLinkTable(items);
    return `${web.length?`<h3 class="s">Links to your website</h3>${webLinkTable(web)}`:''}<h3 class="s">Links to your Google listing</h3>${listingLinkTable(listing)}`;
  };
  const press=ownerPressStatus(r),published=press?.state==='published'||(!press&&releases.some(p=>p.status==='published'));
  const prLine=press?.line??(published?'Your press release is published.':'Your press release is being prepared.');
  const publicCampaigns=campaigns;
  const hasPress=!!press?.line||releases.length>0||publicCampaigns.some(c=>c.placements.length>0)||liveLinks.length>0;
  add("pr","Press release and links","Your press release and new links",`${hasPress?`<p data-report-key="publication-status">${esc(prLine)}</p>`:""}${publicationStrip(publicCampaigns,r.custom?.selection?.pr,(r as ClientReport & {publicationHighlightOrder?:string[]}).publicationHighlightOrder,r.month)}${liveLinks.length?datedLinkTable(liveLinks):''}`);

  const b=r.gbp;
  // Fix 13: "Photos: 2 of 3 shops." is the only shape of an idea line. A line with no count is left out, and so is the whole block when none is left.
  const ideaLines=(()=>{const seen=new Set<string>();return (b?.checklist?.open??[]).filter(x=>x.line?.trim()&&x.topShops&&/\d/.test(x.topShops)).map(x=>({...x,line:plainAttributeWords(x.line),category:/categor/i.test(x.line)})).filter(x=>!isOwnServiceIdea(x.line,(r.setup?.services??[]).map(v=>v.name))&&!isOffTradeCategory(x.line,(r.setup?.services??[]).map(v=>v.name))).filter(x=>{const k=x.line.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();if(seen.has(k))return false;seen.add(k);return true;});})();
  // FIX 18 R12: details Google lists on a profile (wheelchair entrance, Wi-Fi) are their own short list, not "ideas" under the category caution; a category the shop already offers is no idea
  const attributeIdeas=ideaLines.filter(x=>isAttributeIdea(x.line)),categoryIdeas=ideaLines.filter(x=>!isAttributeIdea(x.line));
  // FIX 17 stage 6: a rival is listed once under the name it has; a same-name business that is not the shop (a body shop called the same) and a stray number on a name ("American Car Craft 3") are not printed.
  const clientKey=r.client.name.toLowerCase().replace(/[^a-z0-9]+/g,'');
  const rivalName=(n:string)=>n.replace(/\s+\d{1,2}$/,'').trim();
  const rivalSeen=new Set<string>();
  const rivals=(b?.businesses??[]).filter(p=>p.isYou||(competingShop(p.name)&&p.name.toLowerCase().replace(/[^a-z0-9]+/g,'')!==clientKey&&!notACompetitor(p.name,r.client.name,(r.setup?.services??[]).map(v=>v.name)))).filter(p=>{if(p.isYou)return true;const k=rivalName(p.name).toLowerCase().replace(/[^a-z0-9]+/g,'');if(rivalSeen.has(k))return false;rivalSeen.add(k);return true;});
  // Fix 13/15: no visits measured from the profile link means the part is left out (it never says "tagged profile sessions" or "does not prove").
  const listingIsPart=!b?.visits||!a||((b.visits.visits==null||b.visits.visits<=a.visits.now)&&(b.visits.leads==null||a.leads==null||b.visits.leads<=a.leads.now));
  const profileAttribution=b&&b.visits?`<h3 class="s">Website visits from your profile link</h3>${tiles(tile(listingIsPart?listingVisitLabels.visits:'Visits counted from your Google listing link',num(b.visits.visits),b.visits.before==null?noEarlier:`${num(b.visits.before)} before`,"gbp-sessions")+tile(listingIsPart?listingVisitLabels.leads:'Leads counted from that link',num(b.visits.leads),"Events, not unique customers.","gbp-leads"))}<p class="small">These are only the visits that came through the link on your Google listing, counted from that link. ${listingIsPart?'They are a part of your Google visits and leads, counted a different way, so they are not added to the totals in Visits and leads.':'They are counted by a different tool from the Visits and leads above, so they are not a part of those totals and are not added to them.'}</p>${source("")}`:"";
  if(b&&!b.visits)notePending("Website visits from your profile link",b.visitsStatus?.state==="disconnected"?"Google Analytics is not connected":"no visits from the profile link were measured this month");

  if (b) add("gbp","Google Business Profile","Your Google listing",`<p class="sub">Your shop next to other shops in the saved Google listing checks.</p>${b.businesses.length?(()=>{
    // FIX 18 R12: a column nobody has a value for is left out; a cell with no value in a column that has some says "Not checked" (a blank cell shifted the row's text one place left).
    const cols:[string,(p:typeof rivals[number])=>string|null][]=[["Rating",p=>p.rating==null?null:num(p.rating,1)],["Reviews",p=>p.totalReviews==null?null:num(p.totalReviews)],["Reviews you replied to",p=>p.replies?`${num(p.replies.answered)} of ${num(p.replies.of)}`:null],["Posts",p=>p.posts?.month==null?null:num(p.posts.month)],["Photos added",p=>p.photosAdded?num(p.photosAdded.count):null]];
    const live=cols.filter(([,f])=>rivals.some(p=>f(p)!=null));
    return table(["Business",...live.map(([h])=>h)],rivals.map(p=>row([E(p.isYou?r.client.name:rivalName(p.name)),...live.map(([,f])=>f(p)??"Not checked")],p.isYou?"you":"")).join(""));
  })():empty("No rival listing checks are saved yet.")}${b.checklist?`<h3 class="s">How complete your listing is</h3><div class="todo"><div><div class="big">${num(b.checklist.done)}<small> /${num(b.checklist.total)}</small></div><p>You have ${num(b.checklist.done)} of the ${num(b.checklist.total)} things the top shops have on their Google listing.</p></div>${categoryIdeas.length?`<div><b>Ideas from the top shops</b><ul>${categoryIdeas.map(x=>`<li>${E(x.line)}: ${E(x.topShops)} shops.</li>`).join("")}</ul>${categoryIdeas.some(x=>x.category)?'<p class="small">Only add categories that match work your shop does.</p>':''}</div>`:""}${attributeIdeas.length?`<div><b>Details the top shops list on their profile</b><ul>${attributeIdeas.map(x=>`<li>${E(x.line)}: ${E(x.topShops)} shops.</li>`).join("")}</ul><p class="small">Add a detail only if it is true for your shop.</p></div>`:""}</div>`:empty("No profile checklist is saved.")}${profileAttribution}${source(`Saved Google Business Profile checks, read ${day(r.local?.gbp?.asOf??r.builtOn)}. Reviews are totals. No new-review count is shown.`)}`);
  else add("gbp","Google Business Profile","Your Google listing",empty("No Google listing data is saved for this month."));
  const aiPart=r.ai;
  if(aiPart){
    const valid=aiPart.platforms.filter(p=>p.named.of>=AI_COUNTED_MIN);
    const rivals=mergeRivals([...(aiPart.competitors??[]),...(aiPart.alsoNamed??[])].filter(c=>c.named.hits>0&&competingShop(c.name)));
    const seen=new Set<string>();
    add("ai","AI search","Do AI tools name your shop?",`<p class="sub">We ask AI tools the same sample questions each month. Answers change from one ask to the next, so this is a sample, not a full count.</p>`+(valid.length?table(["Tool","Named you","Cited your site"],valid.map(p=>row([E(p.label),`${num(p.named.hits)} of ${num(p.named.of)} answers`,`${num(p.cited.hits)} of ${num(p.cited.of)} answers`])).join('')):rivals.length?'':empty("Too few AI answers were read this month to say anything (at least 5 from one tool)."))+(rivals.length?`<h3 class="s">Other shops AI tools mention</h3>${table(['Shop','Named in'],rivals.filter(c=>{const k=c.name.toLowerCase().replace(/\b(?:llc|inc|co|the)\b/g,'').replace(/[^a-z0-9]+/g,'');if(!k||seen.has(k))return false;seen.add(k);return true;}).map(c=>row([`<span data-competitor-cell="true">${E(c.name)}</span>`,`${num(c.named.hits)} answers`])).join(''))}<p class="small">Each shop is counted once, over all the answers read this month, however its name is written.</p>`:''));
  }else add("ai","AI search","Do AI tools name your shop?",empty("No AI answers are saved for your shop this month."));
  if(r.aiKeywords){const aiBySearch=renderAiKeywordsHtml(r.aiKeywords,1000);if(!(/Too few AI answers yet for:/i.test(aiBySearch)&&!/<table\b/i.test(aiBySearch)))add("aiKeywords","AI by search","AI answers for your main searches",aiBySearch.replace(/^<section[^>]*>|<\/section>$/g,'').replace(/^<h2>[^<]*<\/h2>/,''));}
  else add("aiKeywords","AI by search","AI answers for your main searches",empty("No search-based AI answers are saved for your shop this month."));
  const nest = (parent:string,id:string,html:string) => {
    if (!html || hidden.has(id)) return;
    let slot=sections.find(s=>s.id===parent);
    // Fix 15: a month with goals but no planned priorities keeps the goals (the goals carry their own heading); the empty priorities part is what is left out.
    if(!slot&&parent==="next"&&id==="goals"){slot=withId("next","part1",`<section id="next"><div class="ey">0 · Next</div></section>`);sections.push(slot);}
    if(slot)slot.html=slot.html.replace(/<\/section>$/,`<div data-report-scope="${id}">${html.replace(/^<section[^>]*>|<\/section>$/g,"")}${r.custom?.notes[id]?`<p class="panel">${E(r.custom.notes[id])}</p>`:""}</div></section>`);
  };
  if(r.goals)nest("next","goals",renderGoalsHtml(r.goals,{month:r.monthLabel,next:r.next.monthLabel}).replace(/<p class="sub">[\s\S]*?<\/p>/g,'').replace(/Not measured/g,'Not checked'));
  if(settingsOf(r.custom).fakeListings && r.gbp?.spam?.listings.length) nest("gbp","gbpFake",`<h3>Fake listings in your results</h3><p>These are signs to review. They do not prove a listing is fake.</p><ul>${r.gbp.spam.listings.map(l=>`<li>${E(l.name)}${l.signs.length?`: ${E(l.signs.join(" "))}`:""}</li>`).join("")}</ul>`);
  // The default order, with the first-look note (only a late-start report has one) right after the overview; numbers follow the final position.
  const place=(id:string)=>id==='firstLook'?V2_ORDER.indexOf('overview')+0.5:V2_ORDER.indexOf(id)<0?99:V2_ORDER.indexOf(id);
  return { sections: numberSections(sections.map((x,i)=>({x,i})).sort((a,b)=>place(a.x.id)-place(b.x.id)||a.i-b.i).map(e=>e.x)), left, r };
}

/**
 * FIX 17 stage 8: a sentence that sends the reader to a part of the report that is not there ("Your map results are in the map section below." in a report with no map,
 * "Your October baseline near the top shows…" with no baseline above it) is left out of the paragraph it is in; a paragraph left with nothing is left out too. A
 * sentence about a part that IS there stays. Only paragraphs are read: the owner's headline lines are held back as tokens while this runs.
 */
export function dropDeadReferences(html:string,shown:ReadonlySet<string>):string {
  const GONE:[RegExp,string][]=[[/\bmap section (?:below|above)\b/i,"mapGrid"],[/\bpress section (?:below|above)\b/i,"pr"],[/\bAI section (?:below|above)\b/i,"ai"],[/\blisting section (?:below|above)\b/i,"gbp"]];
  return html.replace(/<p(\b[^>]*)>([^<]*)<\/p>/g,(m:string,attrs:string,text:string,at:number)=>{
    if(/OWNERHEADLINE\d+TOKEN/.test(text))return m;
    if(!/\bbaseline near the top\b|\b(?:map|press|AI|listing) section (?:below|above)\b/i.test(text))return m;
    // Only a baseline SECTION HEADING above counts ("Your October baseline…" as an <h2>); the words alone elsewhere above (a contents list, a data label) do not.
    const above=/\bbaseline near the top\b/i.test(text)?(html.slice(0,at).match(/<h2\b[^>]*>\s*Your \w+ baseline\b[^<]*<\/h2>/gi)??[]).join(" "):"";
    const parts=text.split(/(?<=[.!?])\s+/);
    const keep=parts.filter(x=>!GONE.some(([re,id])=>re.test(x)&&!shown.has(id))&&!(/\bbaseline near the top\b/i.test(x)&&!/\bYour \w+ baseline\b/.test(above)));
    if(keep.length===parts.length)return m;
    return keep.length?`<p${attrs}>${keep.join(" ")}</p>`:"";
  });
}

/** Number the sections that carry a numbered eyebrow 1, 2, 3 in the order given (hidden or missing sections leave no gap). */
export function numberSections<T extends {html:string}>(sections:T[]):T[] {
  let n=0;
  return sections.map(s=>/<div class="ey">\d+ · /.test(s.html)?{...s,html:s.html.replace(/(<div class="ey">)\d+( · )/,`$1${++n}$2`)}:s);
}

export const V2_EXTRA_CSS = `
.platforms{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:10px 0}.platform{border:1px solid #ddd;border-radius:10px;padding:14px;min-width:0;break-inside:avoid;page-break-inside:avoid}.platform .pn{display:flex;align-items:center;gap:8px;font-weight:700;font-size:14px}.platform .pi{display:inline-flex;width:22px;height:22px;color:#1d5fd1}.platform .pi svg{width:22px;height:22px}.platform .ptag{font-size:12px;line-height:1.3;color:#6b7280;margin:2px 0 0 30px;white-space:nowrap;overflow:hidden;text-overflow:clip}.platform .pv{font:800 34px/1.1 Orbitron,Inter,sans-serif;margin:10px 0 8px}.platform .pv.none{font:700 15px/1.4 Inter,sans-serif;color:var(--muted);margin:14px 0}.platform .pbar{height:6px;border-radius:3px;background:#e6e9ef;overflow:hidden}.platform .pbar span{display:block;height:100%;background:#1d5fd1}.platform .pl{font-size:13px;margin-top:8px}.platform .pc{font-size:12px;color:var(--muted);margin-top:4px}
.platforms[data-count="3"]{grid-template-columns:repeat(3,minmax(0,1fr))}.platforms[data-count="2"]{grid-template-columns:repeat(2,minmax(0,1fr))}.platforms[data-count="1"]{grid-template-columns:minmax(0,1fr)}
@media screen and (max-width:760px){.platforms,.platforms[data-count]{grid-template-columns:repeat(2,minmax(0,1fr))}.platforms[data-count="3"] .platform:last-child,.platforms[data-count="1"] .platform{grid-column:1/-1}}
.tiles[data-n="3"]{grid-template-columns:repeat(3,minmax(0,1fr))}.tiles[data-n="2"]{grid-template-columns:repeat(2,minmax(0,1fr))}.tiles[data-n="1"]{grid-template-columns:minmax(0,1fr)}
@media screen and (max-width:760px){.tiles[data-n="3"]{grid-template-columns:repeat(2,minmax(0,1fr))}.tiles[data-n="3"] .tile:last-child{grid-column:1/-1}}
.cards[data-n="1"],.steps[data-n="1"]{grid-template-columns:minmax(0,1fr)}.cards[data-n="2"],.steps[data-n="2"]{grid-template-columns:repeat(2,minmax(0,1fr))}
@media screen and (max-width:560px){.steps[data-n="2"]{grid-template-columns:minmax(0,1fr)}}
td.blank{color:transparent}@media screen and (max-width:600px){#baselineSetup td.blank,#marketShare td.blank,#rank-sec td.blank,#aiKeywords td.blank,#ai td.blank,#map-sec td.blank,#gbp td.blank{display:none}}

#baselineSetup td,#marketShare td,#rank-sec td,#aiKeywords td,#ai td,#map-sec td,#gbp td{text-align:left;vertical-align:top}
#baselineSetup th.n,#baselineSetup td.n{text-align:center}
.hope{font-weight:600}
@media screen and (max-width:600px){
#baselineSetup thead,#marketShare thead,#rank-sec thead,#aiKeywords thead,#ai thead,#map-sec thead,#gbp thead{display:none}
#baselineSetup table,#marketShare table,#rank-sec table,#aiKeywords table,#ai table,#map-sec table,#gbp table,
#baselineSetup tbody,#marketShare tbody,#rank-sec tbody,#aiKeywords tbody,#ai tbody,#map-sec tbody,#gbp tbody,
#baselineSetup tr,#marketShare tr,#rank-sec tr,#aiKeywords tr,#ai tr,#map-sec tr,#gbp tr{display:block;width:100%}
#baselineSetup tr,#marketShare tr,#rank-sec tr,#aiKeywords tr,#ai tr,#map-sec tr,#gbp tr{border-bottom:1px solid #ddd;padding:12px 0}
#baselineSetup td,#marketShare td,#rank-sec td,#aiKeywords td,#ai td,#map-sec td,#gbp td{display:block;width:auto;border:0;padding:5px 0;font-size:14px;line-height:1.5;overflow-wrap:break-word}
#baselineSetup td:first-child,#marketShare td:first-child,#rank-sec td:first-child,#aiKeywords td:first-child,#ai td:first-child,#map-sec td:first-child,#gbp td:first-child{font-weight:700}
#baselineSetup td.n{text-align:left}
#baselineSetup td:not(:first-child):before,#marketShare td:not(:first-child):before,#rank-sec td:not(:first-child):before,#gbp td:not(:first-child):before{content:attr(data-label) ": ";font-weight:700}
}

.publication-campaign{margin:18px 0}.publication-outlets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.publication-outlet{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:8px;min-height:80px;padding:12px;border:1px solid #e6e6e6;border-radius:8px;color:#111;font-weight:650;text-decoration:underline;overflow-wrap:anywhere}.publication-outlet small{display:block;font-weight:400;text-decoration:none}.publication-logo{display:inline-flex;align-items:center;justify-content:flex-start;max-width:100%;padding:4px;border-radius:3px;background:#fff}.publication-logo.dark{background:#29313b}.publication-outlet img{max-width:min(150px,100%);width:auto;height:30px;object-fit:contain;object-position:left center}.publication-outlet:focus-visible{outline:3px solid #1f5fbf}@media screen and (max-width:760px){.publication-outlets{grid-template-columns:repeat(2,minmax(0,1fr))}}@media screen and (max-width:430px){.publication-outlets{grid-template-columns:1fr}}@media print{.publication-campaign,.publication-highlight,.publication-outlets{break-inside:auto!important;page-break-inside:auto!important}.publication-outlets{display:block}.publication-outlet{display:inline-flex;vertical-align:top;width:calc(33.333% - 10px);margin:0 10px 10px 0;break-inside:avoid;page-break-inside:avoid}}

.num small{font:700 15px Inter,sans-serif}.tile .date-num{font:700 18px/1.3 Inter,sans-serif;display:block}
.trend-icon{display:inline-block;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;vertical-align:middle;margin-right:4px}.trend-icon.rise{border-bottom:8px solid currentColor}.trend-icon.fall{border-top:8px solid currentColor}
@media print{ul.check li,.work-date{break-inside:avoid;page-break-inside:avoid}.work-date{break-before:avoid;page-break-before:avoid}}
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
/** The leads "Next month we will review …" line, only when a Next priority names that work (FIX 18 R4: a promise of work is never printed unless the priorities say it). */
function leadPromise(r:ClientReport,a:ClientReport['analytics']|null|undefined):string|undefined {
  const say=leadDropAction(a)?.whatWeDo;
  if(!say)return undefined;
  const texts=cleanPriorities(resolvedCards(r).priorities,{done:[],clientName:r.client.name,owner:!!r.custom?.priorities}).cards.map(c=>c.text);
  return promiseCovered(say,texts)?say:undefined;
}
export function renderV2(input:ClientReport,brand:BrandSpec=SP_BRAND,automaticCopy=false,internalCatalog=false):string {
  const r=phoneReport(applySelection(packageReport(settled(input)))),editorial=r.editorial??resolveEditorial();
  const gone=[...new Set(["aiKeywords",...(r.hidden??[]),...(r.custom?.hidden??[])])];
  const kpiBlocks=(r.custom?.kpis??[]).filter(k=>Object.prototype.hasOwnProperty.call(METRICS,k.metric) && !/\b(?:links?|listings?|citations?|articles?|posts?|placements?|distribution network|publication copies|work|tasks?)\b/i.test(`${k.title??""} ${k.caption??""}`)).flatMap(k=>{const result=r.kpis?.find(x=>x.id===k.id);return result?[{id:k.id,title:k.title??"",text:"",after:k.after,html:renderKpiHtml({...k,caption:undefined},result,brand).replace(/<p class="sub">[\s\S]*?<\/p>/g,'')}]:[]});
  const custom={order:[],notes:{},charts:{donut:true,bars:true},...r.custom,hidden:gone,blocks:[...(r.custom?.blocks??[]).filter(b=>!/(?:tracking setup|not connected|agency team|unassigned|Indexing will be checked|scheduled for November|Planned outlets|Your services in Google.s own search data|AI answers for your main searches|Too few AI answers|went out today|are publishing it now|We will check where it appears)/i.test(`${b.title} ${b.text}`)).map(b=>({...b,text:String(b.text??'').split('\n').filter(l=>!/^\s*[^\n:]{2,40}:\s*$/.test(l)).join('\n')})),...kpiBlocks]}; // (FIX 17 stage 6: a block line that is only a label, "Tracking:", is not printed; nor is press wording that has gone stale)
  const copyEdits={...r.custom?.content,...r.custom?.clientContent,...r.custom?.draftContent};
  custom.blocks=custom.blocks.map(b=>({...b,html:authoredResultBlock(b,r)??(Object.entries(copyEdits).some(([id,edit])=>(id===b.id||id.startsWith(`${b.id}/`))&&!edit.auto)?b.html:serviceQueryTable(b)??b.html)}));
  const authoredIds=new Set(custom.blocks.map(b=>b.id));
  const laid=(layOut(v2Sections(r),custom).sections as IdSection[]).map(s=>authoredIds.has(s.id)?{...s,html:s.html.replace(/<section\b/,'<section data-report-authored="true"')}:s);
  // Numbers and parts come from the final position among the shown sections. The first eight default sections (V2_PART1) are Part 1: that many positions are
  // Part 1 (fewer when one is hidden), whatever order the client or the draft chose, and the Part 2 band prints once, before the first section after them.
  const numbered=(s:IdSection)=>/<div class="ey">\d+ · /.test(s.html);
  const part1Count=laid.filter(s=>numbered(s)&&(V2_PART1 as readonly string[]).includes(s.id)).length;
  // FIX 20 item 7: the Part 1 line names "the honest part" only when the report has that section.
  const hasHonest=laid.some(s=>s.id==="honest"&&numbered(s));
  let position=0,part="";const shownParts=new Set<string>();
  // The contents list at the top names the sections the page really has, in the order it has them (Fix 15: nothing left out is listed).
  const toc:{part1:string[];part2:string[]}={part1:[],part2:[]};
  const sections=numberSections(laid).map(s=>{
    const group=numbered(s)?(++position<=part1Count?"part1":"part2"):(part||"part1");
    if(numbered(s)&&TOC_NAMES[s.id])toc[group==="part2"?"part2":"part1"].push(TOC_NAMES[s.id]);
    const band=group!==part&&!shownParts.has(group)?`<div class="part${group==="part2"?" two":""}" data-report-scope="${group}">${group==="part1"?`Part 1 · The one-minute read<small>The main results, our work${hasHonest?", the honest part and what comes next":" and what comes next"}.</small>`:'Part 2 · The details<small>Where drivers can find you and what comes next.</small>'}</div>`:"";
    part=group;shownParts.add(group);return band+s.html;
  }).join("");
  const note=noteHtml(editorial.note);
  const closing=`<footer class="end" data-report-scope="closing"><h2>${E(r.monthLabel)} in review</h2><p>Ask us about any part of this report.</p><!--sp:brand--><div class="f">&copy; ${brand.kind==="sp"?"Shop Positioner LLC":esc(brand.name)} ${E((r.builtOn??r.month).slice(0,4))}${r.preparedBy?` · prepared by ${esc(r.preparedBy)}`:""}${brand.website?` · ${esc(brand.website)}`:""}</div><!--/sp:brand--></footer>`;
  const coverBits=[r.client.domain,r.startedOn&&/^\d{4}-(0[1-9]|1[0-2])(?:-\d{2})?$/.test(r.startedOn)?startLine(r):null].filter(Boolean).map(E).join(" · ");
  let html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><!--sp:brand--><meta name="report-brand" content="${esc(brandKey(brand))}"><meta name="report-brand-name" content="${esc(brand.name)}"><!--/sp:brand--><title>${E(r.client.name)} · ${E(r.monthLabel)} SEO report</title><style id="sp-assets">@font-face{font-family:Orbitron;font-style:normal;font-weight:400 900;src:url(data:font/ttf;base64,${ORBITRON_TTF}) format('truetype')}${LAYOUT_V2_FONTS}</style><style>${LAYOUT_V2_CSS}${V2_EXTRA_CSS}</style></head><body><main class="page" data-report-layout="v2"><header class="cover" data-report-scope="cover"><div class="k">SEO progress report</div><h1>${E(r.client.name)}<br>${E(r.monthLabel)}<span>SEO Report</span></h1><div class="m">${coverBits}</div><!--sp:toc--><div class="toc">${toc.part1.length?`<div><b>Part 1 · The one-minute read</b><br>${toc.part1.join(" · ")}</div>`:""}<!--toc:part2--></div><!--/sp:toc--></header>${note}${sections}<!--report:glossary-->${closing}</main></body></html>`;
  // Generic edits apply before matching glossary terms. Fixed note/glossary have dedicated controls.
  const stablePriorities=!r.custom?.priorities&&!!(r.next.groups&&priorityGroupCards(r.next.groups,r.next.month));
  html=automaticCopy?html:reportCopy(html,stablePriorities?priorityDescriptionEdits(r.custom?.clientContent??r.custom?.content):r.custom?.clientContent??r.custom?.content,stablePriorities?priorityDescriptionEdits(r.custom?.draftContent):r.custom?.draftContent).html;
  // The owner's own headline lines (At a glance) are kept out of every pass below that rewrites words, numbers, dates or statuses (plain words, work volumes, dates,
  // "press release is published", the AI guard) and put back word for word at the end. Only the AI sentence of an AI-off client was taken out earlier (aiOff.ts).
  const ownerLines:string[]=[];
  html=html.replace(/(<div class="summary-lines"[^>]*>)([\s\S]*?)(<\/div>)/,(_m,a:string,b:string,c:string)=>a+b.replace(/<p>([\s\S]*?)<\/p>/g,(_x,t:string)=>{ownerLines.push(t);return `<p>OWNERHEADLINE${ownerLines.length-1}TOKEN</p>`;})+c);
  const putBack=(h:string)=>h.replace(/OWNERHEADLINE(\d+)TOKEN/g,(_m,i:string)=>ownerLines[Number(i)]??"");
  const catalogHtml=html;
  html=clientResultText(html,r.setup?.services.map(s=>s.name));
  html=dropDeadReferences(html,new Set(laid.filter(numbered).map(s=>s.id)));
  const terms=glossaryEntries(putBack(html).replace(closing,"").replace(/<!--sp:toc-->[\s\S]*?<!--\/sp:toc-->/,""),editorial,{ai:!r.aiOff});
  const part2Toc=(h:string)=>h.replace("<!--toc:part2-->",[...toc.part2,...(terms.length?["Words used"]:[])].length?`<div><b>Part 2 · The details</b><br>${[...toc.part2,...(terms.length?["Words used"]:[])].join(" · ")}</div>`:"");
  const glossary=!terms.length?"":`<section id="glossary"><div class="ey" data-report-scope="glossaryLabel">Words used</div><h2 data-report-scope="glossaryTitle">Words used in this report</h2><div class="gloss">${terms.map(t=>`<p data-report-scope="glossaryEntry.${encodeURIComponent(t.term.toLowerCase())}"><strong>${esc(t.term).replace(/SERP/g,'SE&#82;P')}:</strong> ${esc(t.definition)}</p>`).join("")}</div></section>`;
  const glossaryEdits = (edits:Record<string,unknown> | undefined) => Object.fromEntries(Object.entries(edits??{}).filter(([key])=>/^glossary(?:Label|Title|Entry\.)/.test(key)&&!key.startsWith("glossaryEntry.cloud%20links")&&!key.startsWith("glossaryEntry.search%20visibility")));
  const finalGlossary=automaticCopy||!glossary?glossary:reportCopy(glossary,glossaryEdits(r.custom?.clientContent??r.custom?.content) as never,glossaryEdits(r.custom?.draftContent) as never).html;
  const result=clientResultText(part2Toc(html).replace("<!--report:glossary-->",finalGlossary),r.setup?.services.map(s=>s.name)).replace(/—|&mdash;|&#8212;/g,",");
  const finished=internalCatalog ? part2Toc(catalogHtml).replace("<!--report:glossary-->",glossary) : clientPresentationHtml(workMonthHtml(dedupeWorkList(clientWorkVolumeHtml(result))),r.startedOn,r.month,gone.includes('search')?undefined:r.search?.period,leadPromise(r,gone.includes('analytics')?null:r.analytics),!gone.includes('marketShare')&&!!r.marketShare&&!r.marketShare.scorePending,!gone.includes('ai')&&!!r.ai,!gone.includes('analytics')&&r.analytics&&((r.analytics.leadEvents?.length??0)>0||r.analytics.leads!=null)?leadRateWords(r.analytics).detail:undefined,page1Words(r.rankings?.summary),r.publicationCampaigns?.some(c=>c.campaignMonth===r.month&&c.placements.length>0),!!r.aiOff,!!r.firstLook);
  const aiClean=r.aiOff&&!internalCatalog?stripAiHtml(finished,t=>hasAiTrace(r.client?.name?t.split(r.client.name).join(' '):t)):finished;
  // The last pass: inside one card or section a sentence that repeats an earlier one exactly is left out (never reworded; the owner headline is still a token here).
  // Pointers to parts of the page are checked again here: the AI guard above can remove a part (an AI-off client's "Your October baseline in AI answers") that a
  // pointer sentence relied on (Eclipse Auto Pros, 2026-11-13). The owner headline is still a token, so it is never touched.
  const clientPage=internalCatalog?aiClean:dropRepeatedSentences(dropDeadReferences(aiClean,new Set(laid.filter(numbered).map(s=>s.id))));
  // Fix 15: the guards above blank some cells on purpose (work volumes); a column that ends up empty in every row is not printed.
  return putBack(internalCatalog?clientPage:dropEmptyColumns(unifyCutoffs(clientPage)));
}

/** Internal editor catalog only: exposes original source-copy IDs; never serve as client HTML. */
export const renderV2CatalogHtml = (input:ClientReport,brand:BrandSpec=SP_BRAND):string => renderV2(input,brand,true,true);
