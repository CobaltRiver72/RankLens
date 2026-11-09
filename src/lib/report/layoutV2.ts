import {packageReport} from '../packages/report.ts';
import { authoredResultBlock } from './authoredResults.ts';
import { cloudDone, cloudPriority } from './cloudWords.ts';
import { aiWords, competingShop, coreResult, EARLY_WORDS, marketWin, marketWords, measurementResult, priorityHope, topicLabel, clientResultText } from './resultWords.ts';
import { OUTLET_LOGOS } from "../pr/outletLogos.ts";
import { richText } from "./content.ts";
import { normalizeSyndicationUrl } from "../pr/syndication.ts";
import type { PublicationCampaign, PublicIndexObservation } from "../pr/publicationEvidence.ts";
import { renderAiKeywordsHtml } from "./aiSearch.ts";
import { phoneReport } from "./phoneView.ts";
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
import { groupedPriorityBacklog, priorityGroupCards } from "./priorityGroups.ts";
import { resolveEditorial, noteHtml, glossaryEntries } from "./editorial.ts";
import { applySelection } from "./selectionApply.ts";
import { resolvedCards } from "./cards.ts";
import { LAYOUT_V2_CSS } from "./layoutV2Css.ts";
import { LAYOUT_V2_FONTS } from "./layoutV2Fonts.ts";
import { sameLayout } from "./gridPicture.ts";
import { METRICS } from "./kpi.ts";

export const V2_ORDER = ["overview","onpageWork","baselineSetup","wins","honest","next","marketShare","rankings","mapGrid","analytics","search","pr","gbp","ai","aiKeywords","sources"];
const E = (s: unknown) => {
  const names = ["Google Search Console","Google Analytics","RankLens"];
  let text=String(s??"").replace(/\bGoogle AI Overviews?\b/g,"Google AI box");
  names.forEach((name,i)=>{text=text.split(name).join(`REPORTTOOL${i}TOKEN`)});
  text=plainText(text);
  names.forEach((name,i)=>{text=text.split(`REPORTTOOL${i}TOKEN`).join(name)});
  return esc(text);
};
const day = (d: string | null | undefined) => d && /^\d{4}-\d{2}$/.test(d) ? new Date(d+"-01T00:00:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"}) : d ? new Date(d.slice(0,10)+"T00:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}) : "Date not recorded";
const source = (_s: string) => "";
const empty = (reason: string) => `<p class="empty">${E(reason)}</p>`;
const table = (heads: string[], rows: string) => `<table><thead><tr>${heads.map((h,i)=>`<th${i ? ' class="n"' : ""}>${E(h)}</th>`).join("")}</tr></thead><tbody>${rows.replace(/<tr([^>]*)>([\s\S]*?)<\/tr>/g,(_match,attrs:string,cells:string)=>{let i=0;return `<tr${attrs}>${cells.replace(/<td([^>]*)>/g,(_cell,props:string)=>`<td${props} data-label="${E(heads[i++]??"")}">`)}</tr>`;})}</tbody></table>`;
const row = (xs: string[], cls = "") => `<tr${cls ? ` class="${cls}"` : ""}>${xs.map((x,i)=>`<td${i?' class="n"':""}>${x}</td>`).join("")}</tr>`;
export const comparableGrids = sameLayout;
const indexNames = {google:"Google", "google-news":"Google News", bing:"Bing", yahoo:"Yahoo"} as const;
function indexText(items: readonly PublicIndexObservation[]): string {
  const phrases = items.filter(i=>i.status!=="unknown").map(i=>`${indexNames[i.channel]}: ${i.status === "reported-indexed" ? "reported indexed" : i.status === "reported-not-indexed" ? "reported not indexed" : i.status === "indexed" ? "indexed" : "not indexed"}`);
  return phrases.length ? `Indexing: ${phrases.join("; ")}.` : "";
}
function distributionNote(c: PublicationCampaign): string {
  const d=c.distributionSummary; if(!d) return "";
  return "Your press release appeared across news and business websites. These outlets are selected highlights.";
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
  const r = phoneReport(applySelection(packageReport(input))), cards = resolvedCards(r), sections: IdSection[] = [];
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

  const direction=(now:number|null|undefined,before:number|null|undefined,what:string)=>now==null?EARLY_WORDS:before==null?`${what} are being tracked. We will watch how this changes each month.`:now>before?`${what} increased this month.`:now<before?`${what} fell this month. The next steps are in the honest part below.`:`${what} stayed about the same this month.`;
  const authored = r.builtHeadline && JSON.stringify(r.headline)!==JSON.stringify(r.builtHeadline) ? `<div class="summary-lines" data-report-scope="short">${r.headline.map(line=>`<p>${E(line)}</p>`).join("")}</div>` : "";
  add("overview",1,"At a glance","This month at a glance",`<p>${E(direction(s?.totals.clicks,s?.previous?.clicks,'Visits from Google search'))}</p><p>${E(direction(a?.leads?.now,a?.leads?.prev,'Leads from Google'))}</p>${authored}`);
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

  const eligibleWork = (r.workGroups??[]).flatMap(g=>g.items).filter(w=>!r.startedOn || (w.doneOn.length===7 ? w.doneOn >= r.startedOn.slice(0,7) : w.doneOn>=r.startedOn));
  // Keep month-only cloud delivery visible if the generic work list is hidden.
  const cloudDeliveries = publication && !hidden.has("pr") ? eligibleWork.filter(w=>w.kind === "cloud-links" && w.doneOn.length === 7) : [];
  const work = eligibleWork.filter(w=>!cloudDeliveries.includes(w));
  add("onpageWork",2,"Our work","What we did this month",work.length?`<ul class="check">${work.map(w=>`<li data-report-key="work.${E(w.id)}">${E(cloudDone(w.line,w.kind))}<span class="work-date">${day(w.doneOn)}</span></li>`).join("")}</ul>`:empty("No finished work was recorded for this month."));
  const setup=r.setup;
  const serviceResults=(setup?.services??[]).map(service=>({service,...coreResult(service,r)})).sort((a,b)=>b.win-a.win);
  add("baselineSetup",2,"Your services","Your core services",serviceResults.length?table(["Service","Where you stand"],serviceResults.map(v=>row([E(v.service.name),E(v.text)])).join("")):empty("Too early to tell. We are checking your services every month."));
  add("wins",3,"Wins","What got better",(cards.wins.length?`<div class="cards">${cards.wins.map((w,i)=>`<div class="win" data-report-key="win.${i}"><b>${E(w.title)}</b><p>${E(r.custom?.wins?w.sentence:w.title.includes("AI")||/answers naming you/i.test(w.title)?"AI tools mention your shop more often. We will keep checking each month.":"More people found your website through Google this month.")}</p></div>`).join("")}</div>`:empty("There are no confirmed gains to show yet."))+source(`RankLens summary. ${r.monthLabel}. Results come from the details in this report.`),"keep-source");
  add("honest",4,"The honest part","What went down, and what we are doing",`${cards.drops.length?cards.drops.map((d,i)=>`<div class="down" data-report-key="drop.${i}"><h3>${E(r.custom?.drops?d.title:d.title.split(":")[0]+" fell this month.")}</h3><div class="row"><b>Why</b><span>${E(d.why)}</span><b>What we do</b><span>${E(r.custom?.drops?d.whatWeDo:`In ${r.next.monthLabel}, we will review the affected searches, pages and related work.`)}</span></div></div>`).join(""):empty("No confirmed drop was found this month.")}<p class="aside">Google makes both big changes and small ones. We do not control these changes. We track your checks, pages, listings and reviews.</p>${source(`Saved comparisons. ${r.monthLabel}. Causes are unknown unless recorded.`)}`);
  add("next",5,"Next",cards.priorities.length===3?"Our next 3 priorities":"Our next priorities",`<div class="steps">${cards.priorities.map((p,i)=>`<div class="step" data-report-key="priority.${i}"><div class="n">${i+1}</div><p${stablePriorities?' data-report-key="description"':''}>${E(cloudPriority(p.text,r.clientPackage))}</p>${p.text.includes("cloud")?"":priorityHope(p.text)?`<p class="hope">${E(priorityHope(p.text))}</p>`:""}<span class="d">${E(p.date)}</span></div>`).join("")}</div>${nextBacklog.length?`<h3 class="s">Carried-forward work</h3>${table(["Work","Status","Original plan or due date"],nextBacklog.map(w=>row([E(w.title),E(w.status),E(w.dueOn||w.plannedFor?day(w.dueOn??w.plannedFor):"No date set")])).join(""))}`:""}${source(`Saved work plan. ${r.monthLabel}. Dates remain unset unless agreed.`)}`);
  if (m) {
    const services=[...m.markets].sort((a,b)=>marketWin(b)-marketWin(a));
    const leader=(service:typeof services[number])=>{
      const lead=service.rows.find(x=>x.place==='organic')?.leader;
      return lead?.you?'':competingShop(lead?.name)??'';
    };
    const hasLeader=services.some(service=>leader(service));
    const serviceRows=services.map(service=>row([E(service.title.replace(/\bPPF\b/g,'paint protection film')),...(["organic","mapPack","ai"] as const).map(place=>E(marketWords(service.rows.find(x=>x.place===place),service.title.replace(/\bPPF\b/g,'paint protection film')))),...(hasLeader?[`<span data-competitor-cell="true">${E(leader(service))}</span>`]:[])])).join("");
    add("marketShare",6,"Search results","Where drivers can find you",table(["Service","Google","Google map","AI answers",...(hasLeader?["Who leads on Google"]:[])],serviceRows));
  } else add("marketShare",6,"Search results","Where drivers can find you",empty(EARLY_WORDS));
  const ranks = r.rankings;
  if (ranks) {
    const label=(query:string)=>topicLabel(query,reportAreas(r),(r.setup?.services??[]).map(s=>s.name));
    const sorted=[...ranks.keywords].sort((a,b)=>Number(b.google.end!==null&&b.google.end<=10||b.map.end!==null&&b.map.end<=3)-Number(a.google.end!==null&&a.google.end<=10||a.map.end!==null&&a.map.end<=3));
    add("rankings",7,"Google results","Where you show up on Google",table(["Service","Google","Google map"],sorted.map(k=>row([E(label(k.keyword)),E(measurementResult('organic',k.measurements?.google,k.google.end,label(k.keyword),k.computerRead!==false)),E(measurementResult('mapPack',k.measurements?.map,k.map.end,label(k.keyword),k.mapRead!==false))])).join("")));
  } else add("rankings",7,"Google results","Where you show up on Google",empty(EARLY_WORDS));
  const pics=r.local?.grid?.pictures??[];
  if(pics.length)add("mapGrid",8,"The map","Where drivers find you on the map",table(["Service","What this means"],[...pics].sort((a,b)=>(b.now.shareTop3??-1)-(a.now.shareTop3??-1)).map(p=>{
    const topic=topicLabel(p.keyword,reportAreas(r),(r.setup?.services??[]).map(s=>s.name));
    const line=p.now.day.slice(0,7)>r.month||p.now.shareTop3===null?EARLY_WORDS:p.now.shareTop3>=50?`Drivers can find your shop near the top of the map around ${topic}. This helps nearby drivers find you.`:p.now.shareTop3>0?`Your shop shows near the top of the map in some areas for ${topic}. We are working on the gaps.`:`Your shop is not near the top of the map around ${topic} yet. This is a focus area.`;
    return row([E(topic),E(line)]);
  }).join("")));
  else add("mapGrid",8,"The map","Where drivers find you on the map",empty(EARLY_WORDS));
  if(a)add("analytics",9,"Visits and leads","Visits and leads from Google",`<p>${E(direction(a.visits.now,a.visits.prev,'Visits from Google'))}</p><p>${E(direction(a.leads?.now,a.leads?.prev,'Leads from Google'))}</p>`);
  else add("analytics",9,"Visits and leads","Visits and leads from Google",empty("We cannot tell how visits and leads changed yet. We will review the website tracking."));
  if(s)add("search",10,"Google search","How Google is helping drivers find you",`<p>${E(direction(s.totals.clicks,s.previous?.clicks,'Visits from Google search'))}</p><p>${E(direction(s.totals.impressions,s.previous?.impressions,'Appearances in Google'))}</p>`);
  else add("search",10,"Google search","How Google is helping drivers find you",empty("We cannot tell how Google visits changed yet. We will review the search tracking."));
  const datedLinkTable=(items:NonNullable<ClientReport['links']>['items'])=>table(["Website","Points to","Link words","Dated evidence"],items.map(l=>row([E(l.vendor),E(pageName(l.target,{cap:true})),E(l.anchor),E(`${l.dateBasis??"Recorded date"}: ${day(l.evidenceOn??l.liveAt)}`)])).join(""));
  add("pr",11,"Press release and links","Your press release and new links",`<p class="sub">Recorded submissions, verified copies and links are separate measures.</p>${hidden.has("pr") ? "" : publication}${cloudDeliveries.length ? `<div class="panel">${cloudDeliveries.map(w=>`<p>${E(cloudDone(w.line,w.kind))} <span class="small">${day(w.doneOn)}</span></p>`).join("")}</div>` : ""}${(r.publicationReview??[]).filter(p=>!campaignIds.has(p.id)).map(p=>`<p class="panel">${E(p.headline)}: a submission date of ${day(p.submittedOn)} is recorded, but the release is still ${E(p.status)}. Approval and live publication need to be checked. It is excluded from sent and published totals.</p>`).join("")}${hidden.has("pr")?"":releases.length?releases.map(p=>`<div class="prcard"><div><b>Headline</b>${E(p.headline)}</div><div><b>Recorded state</b>${E(p.status)}<b>Approval date</b>${p.approvedOn?day(p.approvedOn):"No approval date recorded"}<b>Recorded submission date</b>${p.sentAt?day(p.sentAt):"No submission date recorded"}<b>Publication evidence in this month</b>${p.live?"Public copies are confirmed live.":"We are checking the public copies."}${p.verifiedOn?` Verification recorded: ${day(p.verifiedOn)}.`:" No verified publication date in this month."}</div></div>`).join(""):campaigns.length ? "" : empty("No approved or submitted release has dated activity in this month.")}${!hidden.has("pr")&&laterPublications.length?`<h3 class="s">Dated updates after this month</h3><ul>${laterPublications.slice(0,8).map(p=>`<li>${E(p.headline)}: ${p.kind==="submitted"?"submission recorded":"a public copy verified"} ${day(p.on)}. Outside this month's totals.</li>`).join("")}</ul>${laterPublications.length>8?`<p class="small">${laterPublications.length-8} more dated updates are retained in the report data.</p>`:""}`:""}${!hidden.has("pr")&&undatedPublications.length?`<h3 class="s">Publication dates still needed</h3><ul>${undatedPublications.map(p=>`<li>${E(p.headline)} (${E(p.status)}): ${E(p.reason)}</li>`).join("")}</ul>`:""}<div data-report-scope="links"><h3 class="s">Links confirmed in this month</h3>${hidden.has("links")?"":liveLinks.length?datedLinkTable(liveLinks):empty("No new live-link evidence was dated in this month.")}${!hidden.has("links")&&(r.links?.afterMonth??[]).length?`<h3 class="s">Later link evidence</h3>${datedLinkTable(r.links!.afterMonth!.slice(0,8))}<p class="small">These dated later updates are outside this month's totals.</p>`:""}${!hidden.has("links")&&(r.links?.undated??[]).length?`<p class="small">${r.links!.undated!.length} saved live-link record${r.links!.undated!.length===1?" has":"s have"} no usable live or verification date. They are excluded from monthly new-link totals.</p>`:""}</div>${source(`Saved release approval, submission and dated publication evidence; live or verified Link Plan items. ${r.monthLabel}. Verification timestamps use ${r.pr?.sourceTimeZone??r.links?.sourceTimeZone??"the saved source time zone"}. A verification date does not establish the publication date.`)}`);

  const b=r.gbp;
  if(b)add("gbp",12,"Google Business Profile","Your Google listing",table(["Shop","Customer reviews","Google posts"],b.businesses.filter(p=>p.isYou||competingShop(p.name)).map(p=>row([E(p.isYou?r.client.name:p.name),E(p.totalReviews===null?EARLY_WORDS:p.totalReviews>0?"Customers have left reviews for this shop.":"This shop has no customer reviews yet."),E(p.posts===null?EARLY_WORDS:p.posts.month>0?"This shop is sharing updates on Google.":"No new Google posts were found this month.")])).join(""))+`<p>We will review your listing and its service details in ${E(r.next.monthLabel)}.</p>`);
  else add("gbp",12,"Google Business Profile","Your Google listing",empty(EARLY_WORDS));
  const aiPart=r.ai;
  const rivals=new Set([...(aiPart?.competitors??[]),...(aiPart?.alsoNamed??[])].filter(c=>c.named.hits>0).map(c=>competingShop(c.name)).filter((name):name is string=>!!name));
  if(aiPart)add("ai",13,"AI search","Do AI tools name your shop?",table(["Tool","What this means"],[...aiPart.platforms].sort((a,b)=>Number(b.named.of>=10&&b.named.hits>0)-Number(a.named.of>=10&&a.named.hits>0)).map(p=>row([E(p.label),E(aiWords(p.named,undefined,undefined,p.label))])).join(""))+(rivals.size?`<h3 class="s">Other shops AI tools mention</h3><ul>${[...rivals].map(name=>`<li data-competitor-cell="true">${E(name)}</li>`).join("")}</ul>`:"")+`<p>We check how your shop shows up each month.</p>`);
  else add("ai",13,"AI search","Do AI tools name your shop?",empty(EARLY_WORDS));
  if(r.aiKeywords)add("aiKeywords",13,"AI by service","AI answers for your main searches",renderAiKeywordsHtml(r.aiKeywords,15,query=>topicLabel(query,reportAreas(r),(r.setup?.services??[]).map(s=>s.name))).replace(/^<section[^>]*>|<\/section>$/g,"").replace(/^<h2>[^<]*<\/h2>/,""));
  else add("aiKeywords",13,"AI by service","AI answers for your main searches",empty(EARLY_WORDS));
  const nest = (parent:string,id:string,html:string) => {
    if (!html || hidden.has(id)) return;
    const slot=sections.find(s=>s.id===parent);
    if(slot)slot.html=slot.html.replace(/<\/section>$/,`<div data-report-scope="${id}">${html.replace(/^<section[^>]*>|<\/section>$/g,"")}${r.custom?.notes[id]?`<p class="panel">${E(r.custom.notes[id])}</p>`:""}</div></section>`);
  };
  if(r.goals)nest("next","goals",`<p>We will review progress on your goals in ${E(r.next.monthLabel)}.</p>`);
  if(settingsOf(r.custom).fakeListings && r.gbp?.spam?.listings.length) nest("gbp","gbpFake",`<h3>Fake listings in your results</h3><p>These are signs to review. They do not prove a listing is fake.</p><ul>${r.gbp.spam.listings.map(l=>`<li>${E(l.name)}${l.signs.length?`: ${E(l.signs.join(" "))}`:""}</li>`).join("")}</ul>`);
  return sections;
}

export const V2_EXTRA_CSS = `
#baselineSetup td,#marketShare td,#rank-sec td,#aiKeywords td,#ai td,#map-sec td,#gbp td{text-align:left;vertical-align:top}
.hope{font-weight:600}
@media screen and (max-width:600px){
#baselineSetup thead,#marketShare thead,#rank-sec thead,#aiKeywords thead,#ai thead,#map-sec thead,#gbp thead{display:none}
#baselineSetup table,#marketShare table,#rank-sec table,#aiKeywords table,#ai table,#map-sec table,#gbp table,
#baselineSetup tbody,#marketShare tbody,#rank-sec tbody,#aiKeywords tbody,#ai tbody,#map-sec tbody,#gbp tbody,
#baselineSetup tr,#marketShare tr,#rank-sec tr,#aiKeywords tr,#ai tr,#map-sec tr,#gbp tr{display:block;width:100%}
#baselineSetup tr,#marketShare tr,#rank-sec tr,#aiKeywords tr,#ai tr,#map-sec tr,#gbp tr{border-bottom:1px solid #ddd;padding:12px 0}
#baselineSetup td,#marketShare td,#rank-sec td,#aiKeywords td,#ai td,#map-sec td,#gbp td{display:block;width:auto;border:0;padding:5px 0;font-size:14px;line-height:1.5;overflow-wrap:break-word}
#baselineSetup td:first-child,#marketShare td:first-child,#rank-sec td:first-child,#aiKeywords td:first-child,#ai td:first-child,#map-sec td:first-child,#gbp td:first-child{font-weight:700}
#marketShare td:not(:first-child):before,#rank-sec td:not(:first-child):before,#gbp td:not(:first-child):before{content:attr(data-label) ": ";font-weight:700}
}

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
  if(input.clientPackage?.effective?.reportType==="none")return "";
  const r=phoneReport(applySelection(packageReport(input))),editorial=r.editorial??resolveEditorial();
  const gone=[...new Set([...(r.hidden??[]),...(r.custom?.hidden??[])])];
  const kpiBlocks=(r.custom?.kpis??[]).flatMap(k=>{
    const result=r.kpis?.find(x=>x.id===k.id);if(!result)return [];
    const metric=METRICS[k.metric],title=k.title??metric?.label??"Your results";
    const words=result.value===null?EARLY_WORDS:result.was===null?"This is your starting point. We will check this every month.":result.value===result.was?"This held steady this month. We will keep watching it.":((result.value>result.was)!==!!metric?.lowerIsBetter)?"This improved this month. We will keep building on it.":`This fell this month. We will review it in ${r.next.monthLabel}.`;
    return [{id:k.id,title,text:"",after:k.after,html:`<section><h2>${E(title)}</h2><p>${E(words)}</p></section>`}];
  });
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
  custom.blocks=custom.blocks.map(b=>({...b,html:authoredResultBlock(b,r)??(Object.entries(copyEdits).some(([id,edit])=>(id===b.id||id.startsWith(`${b.id}/`))&&!edit.auto)?b.html:serviceQueryTable(b)??b.html)}));
  const authoredIds=new Set(custom.blocks.map(b=>b.id));
  const laid=(layOut(v2Sections(r),custom).sections as IdSection[]).map(s=>authoredIds.has(s.id)?{...s,html:s.html.replace(/<section\b/,'<section data-report-authored="true"')}:s);
  let part="";
  const sections=laid.map(s=>{const group=s.group==="part1"||s.group==="custom"?"part1":"part2";const band=group!==part?`<div class="part${group==="part2"?" two":""}" data-report-scope="${group}">${group==="part1"?'Part 1 · The one-minute read<small>The main results, our work, the honest part and what comes next.</small>':'Part 2 · The details<small>Where drivers can find you and what comes next.</small>'}</div>`:"";part=group;return band+s.html}).join("");
  const note=noteHtml(editorial.note);
  const closing=`<footer class="end" data-report-scope="closing"><h2>${E(r.monthLabel)} in review</h2><p>Ask us about any part of this report.</p><!--sp:brand--><div class="f">&copy; ${brand.kind==="sp"?"Shop Positioner LLC":esc(brand.name)} ${E((r.builtOn??r.month).slice(0,4))}${r.preparedBy?` · prepared by ${esc(r.preparedBy)}`:""}${brand.website?` · ${esc(brand.website)}`:""}</div><!--/sp:brand--></footer>`;
  const coverBits=[r.client.domain,r.startedOn?`SEO work began ${day(r.startedOn)}`:null].filter(Boolean).map(E).join(" · ");
  let html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><!--sp:brand--><meta name="report-brand" content="${esc(brandKey(brand))}"><meta name="report-brand-name" content="${esc(brand.name)}"><!--/sp:brand--><title>${E(r.client.name)} · ${E(r.monthLabel)} SEO report</title><style id="sp-assets">@font-face{font-family:Orbitron;font-style:normal;font-weight:400 900;src:url(data:font/ttf;base64,${ORBITRON_TTF}) format('truetype')}${LAYOUT_V2_FONTS}</style><style>${LAYOUT_V2_CSS}${V2_EXTRA_CSS}</style></head><body><main class="page" data-report-layout="v2"><header class="cover" data-report-scope="cover"><div class="k">SEO progress report</div><h1>${E(r.client.name)}<br>${E(r.monthLabel)}<span>SEO Report</span></h1><div class="m">${coverBits}</div><div class="toc"><div><b>Part 1 · The one-minute read</b><br>At a glance · What we did · Wins · What went down · Next priorities</div><div><b>Part 2 · The details</b><br>Google results · Map · Visits · Press and links · Google listing · AI · Words used</div></div></header>${note}${sections}<!--report:glossary-->${closing}</main></body></html>`;
  // Generic edits apply before matching glossary terms. Fixed note/glossary have dedicated controls.
  const stablePriorities=!r.custom?.priorities&&!!(r.next.groups&&priorityGroupCards(r.next.groups,r.next.month));
  html=automaticCopy?html:reportCopy(html,stablePriorities?priorityDescriptionEdits(r.custom?.clientContent??r.custom?.content):r.custom?.clientContent??r.custom?.content,stablePriorities?priorityDescriptionEdits(r.custom?.draftContent):r.custom?.draftContent).html;
  html=clientResultText(html);
  const terms=glossaryEntries(html.replace(closing,""),editorial);
  const glossary=`<section id="glossary"><div class="ey" data-report-scope="glossaryLabel">Words used</div><h2 data-report-scope="glossaryTitle">Words used in this report</h2><div class="gloss">${terms.map(t=>`<p data-report-scope="glossaryEntry.${encodeURIComponent(t.term.toLowerCase())}"><strong>${esc(t.term)}:</strong> ${esc(t.definition)}</p>`).join("")}</div></section>`;
  const glossaryEdits = (edits:Record<string,unknown> | undefined) => Object.fromEntries(Object.entries(edits??{}).filter(([key])=>/^glossary(?:Label|Title|Entry\.)/.test(key)&&!key.startsWith("glossaryEntry.cloud%20links")));
  const finalGlossary=automaticCopy?glossary:reportCopy(glossary,glossaryEdits(r.custom?.clientContent??r.custom?.content) as never,glossaryEdits(r.custom?.draftContent) as never).html;
  return clientResultText(html.replace("<!--report:glossary-->",finalGlossary)).replace(/—|&mdash;|&#8212;/g,",");
}
