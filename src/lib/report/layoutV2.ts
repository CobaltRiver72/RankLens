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
import { reportCopy } from "./content.ts";
import { resolveEditorial, noteHtml, glossaryEntries } from "./editorial.ts";
import { applySelection } from "./selectionApply.ts";
import { resolvedCards } from "./cards.ts";
import { LAYOUT_V2_CSS } from "./layoutV2Css.ts";
import { LAYOUT_V2_FONTS } from "./layoutV2Fonts.ts";
import { sameLayout, type PicScan } from "./gridPicture.ts";
import { renderKpiHtml } from "./kpi.ts";
import { businessLabel } from "../market/businessLabel.ts";

export const V2_ORDER = ["overview","onpageWork","wins","honest","next","marketShare","rankings","mapGrid","analytics","search","pr","gbp","ai","sources"];
const E = (s: unknown) => {
  const names = ["Google Search Console","Google Analytics","RankLens"];
  let text=String(s??"").replace(/\bGoogle AI Overviews?\b/g,"Google AI box");
  names.forEach((name,i)=>{text=text.split(name).join(`REPORTTOOL${i}TOKEN`)});
  text=plainText(text);
  names.forEach((name,i)=>{text=text.split(`REPORTTOOL${i}TOKEN`).join(name)});
  return esc(text);
};
const num = (n: number | null | undefined, digits = 0) => n == null ? "Not available yet" : n.toLocaleString("en-US",{maximumFractionDigits:digits});
const day = (d: string | null | undefined) => d ? new Date(d.slice(0,10)+"T00:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}) : "Date not recorded";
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
const aiTotals = (r:ClientReport) => r.ai ? {hits:r.ai.platforms.reduce((s,p)=>s+p.named.hits,0),of:r.ai.platforms.reduce((s,p)=>s+p.named.of,0), before:r.ai.platforms.every(p=>p.namedBefore) ? r.ai.platforms.reduce((s,p)=>s+(p.namedBefore?.hits??0),0) : null} : null;
export const comparableGrids = sameLayout;
function grid(scan: PicScan, keyword: string) {
  return `<div class="g" role="img" aria-label="Map grid for ${E(keyword)} on ${E(scan.day)}" style="grid-template-columns:repeat(${scan.size},minmax(0,1fr))">${scan.cells.flat().map(n=>`<div class="${n==null?'r0':n<=3?'r1':n<=6?'r2':n<=10?'r3':'r4'}">${n??"·"}</div>`).join("")}</div>`;
}
export function v2Sections(input: ClientReport, _brand?: BrandSpec): IdSection[] {
  const r = phoneReport(applySelection(input)), cards = resolvedCards(r), sections: IdSection[] = [];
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
    visibility:tile("Search visibility",m?`${num(m.overall.share)}<small> /100</small>`:"Not available yet",m?m.overall.was==null?"First month":change(m.overall.share-m.overall.was,false," points"):"No visibility reading this month.","visibility"),
    ai:tile("AI answers that named you",ai?`${ai.hits}<small> of ${ai.of}</small>`:"Not available yet",ai?ai.before==null?noEarlier:change(ai.hits-ai.before,false," answers"):"No AI answers saved this month.","ai"),
    page1:tile("Searches on page 1",num(r.rankings?.summary.googlePage1Now),r.rankings?`of ${r.rankings.summary.tracked} tracked`:"No ranking checks saved.","page1"),
    impressions:tile("Times shown in Google",num(s?.totals.impressions),s?change(s.vsPrevious?.impressions):"Search data is not connected.","impressions"),
    links:tile("New links confirmed live",num(r.links?.items.filter(l=>l.status==="verified").length??0),"From saved link checks.","links"),
    work:tile("Pieces of work finished",num(r.work.total),"From this month's Work Log.","work"),
  };
  const authored = r.builtHeadline && JSON.stringify(r.headline)!==JSON.stringify(r.builtHeadline) ? `<div class="summary-lines" data-report-scope="short">${r.headline.map(line=>`<p>${E(line)}</p>`).join("")}</div>` : "";
  add("overview",1,"At a glance","This month at a glance",`<p class="sub">Four numbers. Arrows compare with the month before.</p>${tiles((r.custom?.numberStrip??["clicks","leads","visibility","ai"]).map(id=>statChoices[id]??"").join(""))}${authored}${source(`Google Search Console, Google Analytics and RankLens. ${r.monthLabel}.`)}`);
  const liveLinks = (r.links?.items??[]).filter(l=>["live","verified"].includes(l.status) && (!l.liveAt || l.liveAt.slice(0,7)===r.month));
  const releases = (r.pr?.releases??[]).filter(p=>["sent","published"].includes(p.status));
  const sentThisMonth = releases.filter(p=>p.sentAt?.slice(0,7)===r.month);
  const checks = [r.rankings ? `Weekly ranking checks covered ${r.rankings.summary.tracked} searches.` : null,picsCount(r) ? `Saved ${picsCount(r)} map grids for the searches shown below.` : null,ai ? `Read ${ai.of} AI answers this month.` : null].filter((x):x is string=>!!x);
  const work = (r.workGroups??[]).filter(g=>!hidden.has(g.side==="site"?"onpageWork":"offpageWork")).flatMap(g=>g.items).filter(w=>!r.startedOn || w.doneOn>=r.startedOn);
  add("onpageWork",2,"Our work","What we did this month",`<div class="did">${[[r.rankings?.summary.tracked??"Not available yet","searches tracked"],[r.local?.grid?.pictures?.length??"Not available yet","map grids set up"],[sentThisMonth.length,"press releases sent"],[liveLinks.length,"new links"]].map(([n,t])=>`<div class="chip"><b${typeof n==="string"?' class="missing-count"':""}>${n}</b>${E(t)}${typeof n==="string"?'<span class="chip-reason">No saved checks this month.</span>':""}</div>`).join("")}</div>${work.length||checks.length?`<ul class="check">${checks.map(line=>`<li>${E(line)}</li>`).join("")}${work.map(w=>`<li data-report-key="work.${E(w.id)}">${E(w.line)}<span class="work-date">${day(w.doneOn)}</span></li>`).join("")}</ul>`:empty("No finished work was recorded for this month.")}${source(`Work Log, ranking checks and live link records. ${r.monthLabel}.`)}`);
  add("wins",3,"Wins","What got better",(cards.wins.length?`<div class="cards">${cards.wins.map((w,i)=>`<div class="win" data-report-key="win.${i}"><div class="big">${E(w.number)}</div><b>${E(w.title)}</b><p>${E(w.sentence)}</p></div>`).join("")}</div>`:empty("There are no confirmed gains to show yet."))+source(`RankLens summary. ${r.monthLabel}. Readings come from the tables in this report.`),"keep-source");
  add("honest",4,"The honest part","What went down, and what we are doing",`${cards.drops.length?cards.drops.map((d,i)=>`<div class="down" data-report-key="drop.${i}"><h3>${E(d.title)}</h3><div class="row"><b>Why</b><span>${E(d.why)}</span><b>What we do</b><span>${E(d.whatWeDo)}</span></div></div>`).join(""):empty("No drop was found in the readings shown here.")}<p class="aside">Google makes both big changes and small ones. We do not control these changes. We track your checks, pages, listings and reviews.</p>${source(`Saved comparisons. ${r.monthLabel}. Causes are unknown unless recorded.`)}`);
  add("next",5,"Next","Our next 3 priorities",`<div class="steps">${cards.priorities.map((p,i)=>`<div class="step" data-report-key="priority.${i}"><div class="n">${i+1}</div><p>${E(p.text)}</p><span class="d">${E(p.date)}</span></div>`).join("")}</div>${source(`Saved work plan. ${r.monthLabel}. Dates remain unset unless agreed.`)}`);
  if (m) {
    const bars=m.charts?.bars??[];
    const serviceRows=m.markets.map(service=>row([E(service.title),...(["organic","mapPack","ai"] as const).map(place=>E(service.rows.find(x=>x.place===place)?.now??"Not available yet")),E(service.rows.find(x=>x.place==="organic")?.leader?.you?"You":service.rows.find(x=>x.place==="organic")?.leader?.name??"No leader recorded")])).join("");
    add("marketShare",6,"Search visibility","Your search visibility",`<p class="sub">How well you show up across the searches we track, out of 100.</p><div class="vis" data-report-key="charts">${r.custom?.charts.donut===false?"":`<div class="donut" data-chart="share-donut" style="--score:${m.overall.share}"><div><b>${m.overall.share}</b><span>out of 100</span></div></div>`}<div>${r.custom?.charts.bars===false?"":bars.map(b=>`<div class="bar" data-chart="share-bars"><span>${E(b.word)}</span><div class="track"><div class="fill${b.place.startsWith("ai")?" ai":""}" style="width:${b.value}%"></div></div><b>${b.value}</b></div>`).join("")}<p class="small">${m.charts?.strongest?`Strongest: ${E(bars.find(b=>b.place===m.charts?.strongest)?.word)}. `:""}${m.charts?.weakest?`Most room to grow: ${E(bars.find(b=>b.place===m.charts?.weakest)?.word)}. `:""}${(m.charts?.leaders??[]).filter(l=>businessLabel(l.name)).map(l=>`${E(l.name)} leads ${l.leads}.`).join(" ")}</p></div></div><h3 class="s">By service</h3><div class="svc">${m.markets.map(v=>`<div><b>${v.share}</b>${E(v.title)}</div>`).join("")}</div>${table(["Service","Google","Google map","AI answers","Who leads on Google"],serviceRows)}${source(`RankLens, ${r.monthLabel}. Score = average of measured places, then services, out of 100. Unmeasured places are left out. This is not a share of sales.`)}`);
  } else add("marketShare",6,"Search visibility","Your search visibility",empty("Not available yet. No search visibility reading is saved for this month."));
  const ranks = r.rankings;
  if (ranks) {
    const z=ranks.summary;
    const checked = [...new Set(ranks.keywords.flatMap(k=>[k.checkedOn?.phone??k.dates?.after]).filter(Boolean))].sort();
    const start = checked[0], end=checked[checked.length-1];
    add("rankings",7,"Google rankings","Where you rank on Google",`<p class="sub">One weekly tracker, checked on a phone. Results can change between checks.</p>${tiles(tile("On page 1 of Google",`${z.googlePage1Now}<small> of ${z.tracked}</small>`,z.comparable?`From ${z.googlePage1Start} at the first check`:"Starting point","page1")+tile("In Google's top 3",num(z.googleTop3Now),z.comparable&&z.googleTop3Start!=null?`From ${z.googleTop3Start}`:"Starting point","top3")+tile("Top 3 on the Google map",num(z.mapTop3Now),z.sinceStart?`From ${z.sinceStart.mapTop3.start} at the start`:z.mapTop3Start!=null&&z.comparable?change(z.mapTop3Now-z.mapTop3Start,false," searches"):"Starting point","map3")+tile("Checked",`<span class="date-num">${E(start===end?day(start):`${day(start)} to ${day(end)}`)}</span>`,"phone","dates"))}${table(["Search","Google (phone)","Google map"],ranks.keywords.map(k=>row([`${E(k.keyword)}${k.tier===1?'<span class="mk">main</span>':""}`,badge(ranks.primaryDevice==="desktop"?k.phone?.end:k.google.end),badge(k.map.end)])).join(""))}${legend}${source(`RankLens weekly ranking tracker, phone. ${period(ranks.period)}. Missing means the shop was not in the results read.`)}`,ranks.keywords.length>20?"dense":"");
  } else add("rankings",7,"Google rankings","Where you rank on Google",empty("Not available yet. No phone ranking checks are saved for this month."));
  const pics=r.local?.grid?.pictures??[];
  if (pics.length) {
    const byShare=pics.filter(p=>p.now.shareTop3!=null).sort((a,b)=>(b.now.shareTop3??0)-(a.now.shareTop3??0));
    add("mapGrid",8,"The map","Where you show on the Google map",`<p class="sub">Each square is one map check. Before and after use matching grids.</p><div class="grids">${pics.map(p=>{
      const before=p.before && comparableGrids(p.before,p.now)?p.before:null;
      const tags=[...(main(r,p.keyword)?['<span class="gtag main">Main search</span>']:[]),...(byShare[0]===p?['<span class="gtag best">Strongest</span>']:[]),...(byShare[byShare.length-1]===p && byShare.length>1?['<span class="gtag weak">Weakest</span>']:[])].join(" ");
      const one=(s:PicScan,label:string)=>`<div><div class="dt"><b>${label}</b> · ${day(s.day)}<br>${s.size} × ${s.size} · ${s.spacingMiles} miles apart · Top 3: ${s.shareTop3==null?"not available yet":`${s.shareTop3}%`}</div>${grid(s,p.keyword)}</div>`;
      return `<div class="gcard">${tags}<h3>${E(p.keyword)}</h3><div class="${before?"grid-pair":"grid-single"}">${before?one(before,"Before"):""}${one(p.now,before?"After":"Starting point")}</div></div>`;
    }).join("")}${pics.length%2?'<div class="gcard how"><h3>How to read the map</h3><p>Your shop sits in the middle. Each square is a map check.</p><p>Green means nearby customers can see you near the top.</p><p>Main searches are marked above. Use these checks to guide the next work.</p></div>':""}</div>${legend}${source(`RankLens map grid and recorded imports. ${[...new Set(pics.flatMap(p=>[p.now.day,...(p.before&&comparableGrids(p.before,p.now)?[p.before.day]:[])]))].sort().map(day).join(", ")}.`)}`);
  } else add("mapGrid",8,"The map","Where you show on the Google map",empty("Not available yet. No map grids are saved for this month."));
  if (a) add("analytics",9,"Visits and leads","Visits and leads from Google",`<p class="sub">People who came from Google search, and what they did next.</p>${tiles(tile("Visits from Google",num(a.visits.now),change(a.visits.changePct),"visits")+tile("Stayed and looked around",`${num(a.stayed.now*100)}%`,a.stayed.prev==null?noEarlier:`${num(a.stayed.prev*100)}% before`,"stayed")+tile("Leads",num(a.leads?.now),a.leads?change(a.leads.changePct):"Lead tracking is not connected.","leads")+tile("Leads per visit",a.leadRate?`${num(a.leadRate.now*100,1)}%`:"Not available yet",a.leadRate?.prev==null?"Lead tracking is not connected.":`${num(a.leadRate.prev*100,1)}% before`,"leadRate"))}<h3 class="s">Pages that brought the leads</h3>${a.topPages.length?table(["Page","Visits","Leads"],a.topPages.map(p=>row([E(pageName(p.page,{cap:true})),num(p.visits),num(p.leads)])).join("")):empty("No page visits were recorded this month.")}${source(`Google Analytics. ${period(a.period)}. Changes compare daily averages across different month lengths.${a.approx?" Some days are approximate.":""}`)}`);
  else add("analytics",9,"Visits and leads","Visits and leads from Google",empty("Not available yet. Google Analytics data is not connected for this month."));
  if (s) add("search",10,"Google search","What Google sent you",`<p class="sub">Clicks are people who tapped your site in Google's results.</p>${tiles(tile("Clicks",num(s.totals.clicks),change(s.vsPrevious?.clicks),"clicks")+tile("Times shown",num(s.totals.impressions),change(s.vsPrevious?.impressions),"impressions")+tile("Shown and clicked",s.totals.ctr==null?"Not available yet":`${num(s.totals.ctr*100,1)}%`,change(s.vsPrevious?.ctr),"ctr")+tile("Average place",num(s.totals.position,1),change(s.vsPrevious?.position,true," places"),"position"))}<p class="small">Average place is a tool's guess at where you usually show up. Results change by person and place.</p><h3 class="s">Top searches that found you</h3>${s.topQueries.length?table(["Search","Clicks","Times shown","Place"],s.topQueries.map(q=>row([`${E(q.query)}${main(r,q.query)?'<span class="mk">main</span>':""}`,num(q.clicks),num(q.impressions),num(q.position,1)])).join("")):empty("No local searches were recorded this month.")}${source(`Google Search Console. ${period(s.period)}. Far-away searches outside your area are left out of this table. Totals include all searches. Changes compare daily averages across different month lengths.`)}`);
  else add("search",10,"Google search","What Google sent you",empty("Not available yet. Google Search Console data is not connected for this month."));
  add("pr",11,"Press release and links","Your press release and new links",`<p class="sub">Other websites that point to yours. Google treats them like votes of trust.</p>${hidden.has("pr")?"":releases.length?releases.map(p=>`<div class="prcard"><div><b>Headline</b>${E(p.headline)}</div><div><b>Sent date</b>${day(p.sentAt)}${p.sentAt && p.sentAt.slice(0,7)!==r.month?`<p class="small">Sent after ${E(r.monthLabel)}.</p>`:""}<b>Service</b>${E(p.service??"Not recorded")}<b>Pickups</b>${p.live} confirmed live, of ${p.placements} recorded.</div></div>`).join(""):empty("No press release went out this month.")}<div data-report-scope="links"><h3 class="s">New links</h3>${hidden.has("links")?"":liveLinks.length?table(["Website","Points to","Link words","Live since"],liveLinks.map(l=>row([E(l.vendor),E(pageName(l.target,{cap:true})),E(l.anchor),day(l.liveAt)])).join("")):empty("No new links went live this month.")}</div>${source(`Saved press releases and live or verified Link Plan items. ${r.monthLabel}.`)}`);
  const b=r.gbp;
  if (b) add("gbp",12,"Google Business Profile","Your Google listing",`<p class="sub">Your shop next to other shops in the saved Google listing checks.</p>${b.businesses.length?table(["Business","Rating","Reviews","Replied to","Posts","Photos added"],b.businesses.filter(p=>p.isYou || businessLabel(p.name)).map(p=>row([E(p.isYou?r.client.name:p.name),num(p.rating,1),num(p.totalReviews),p.replies?`${p.replies.answered} of ${p.replies.of}`:"Not available yet",num(p.posts?.month),p.photosAdded?`${p.photosAdded.count} in ${p.photosAdded.days} days`:"Not available yet"],p.isYou?"you":"")).join("")):empty("No rival listing checks are saved yet.")}${b.checklist?`<div class="todo"><div><div class="big">${b.checklist.done}<small> /${b.checklist.total}</small></div><p>Things the top shops have that you have too.</p></div><div><b>Ideas from the top shops</b><ul>${b.checklist.open.map(x=>`<li>${E(x.line)}: ${E(x.topShops)} shops.</li>`).join("")}</ul><p class="small">Only add categories that match work your shop does.</p></div></div>`:empty("Not available yet. No profile checklist is saved.")}${source(`Saved Google Business Profile checks, read ${day(r.local?.gbp?.asOf??r.builtOn)}. Reviews are totals. No new-review count is shown.`)}`);
  else add("gbp",12,"Google Business Profile","Your Google listing",empty("Not available yet. No Google listing data is saved for this month."));
  const aiPart=r.ai;
  if (aiPart) add("ai",13,"AI search","Do AI tools name your shop?",`<p class="sub">We asked AI tools questions customers ask. These are stored answers.</p><div class="ai-bars">${aiPart.platforms.map(p=>p.named.of<10?`<p>${E(p.label)}: ${p.named.hits} of ${p.named.of}. Too few readings for a bar.</p>`:`<div class="bar"><span>${E(p.label)}</span><div class="track"><div class="fill ai" style="width:${p.named.of?p.named.hits/p.named.of*100:0}%"></div></div><b>${p.named.hits}/${p.named.of}</b></div>`).join("")}</div>${table(["Tool","Named you now","Month before","Named your site"],aiPart.platforms.map(p=>row([E(p.label),`${p.named.hits} of ${p.named.of}`,p.namedBefore?`${p.namedBefore.hits} of ${p.namedBefore.of}`:noEarlier,`${p.cited.hits} of ${p.cited.of}`])).join(""))}${aiPart.gained.length?`<h3 class="s">Questions where AI now names you</h3><div>${aiPart.gained.map(g=>`<p class="pillok">${E(g.prompt)} (${E(g.platform)})</p>`).join("")}</div>`:""}${aiPart.lost.length?`<div>${aiPart.lost.map(g=>`<p class="pillwarn">No longer named: ${E(g.prompt)} (${E(g.platform)})</p>`).join("")}</div>`:""}<h3 class="s">Who AI names instead</h3>${(aiPart.alsoNamed??[]).length?table(["Business","Named in"],(aiPart.alsoNamed??[]).filter(c=>businessLabel(c.name)).map(c=>row([E(c.name),`${c.named.hits} of ${c.named.of}`])).join("")):empty("No other shop names were recorded.")}${source(`Stored AI answers. ${r.monthLabel}. Latest saved cycle: ${day(new Date(aiPart.cycleAt).toISOString().slice(0,10))}. Each count names its sample size.`)}`);
  else add("ai",13,"AI search","Do AI tools name your shop?",empty("Not available yet. No AI answers are saved for this month."));
  add("sources",14,"About these numbers","Where the numbers come from",`<ul><li>Google clicks: Google Search Console. ${E(period(s?.period))}.</li><li>Visits and leads: Google Analytics. ${E(period(a?.period))}.</li><li>Rankings: saved weekly phone checks. ${E(period(ranks?.period))}.</li><li>Map: saved grids, each labeled with its scan date.</li><li>AI: saved answers, each shown with its sample size.</li><li>Work, links and press: saved work and publication records.</li><li>Missing data says why. Different tools count different things.</li></ul>`,"about");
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
.num small{font:700 15px Inter,sans-serif}.tile .date-num{font:700 18px/1.3 Inter,sans-serif;display:block}
.trend-icon{display:inline-block;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;vertical-align:middle;margin-right:4px}.trend-icon.rise{border-bottom:8px solid currentColor}.trend-icon.fall{border-top:8px solid currentColor}
ul.check li:after{content:"";position:absolute;left:12px;top:10px;width:6px;height:11px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}
.up{color:var(--green);font-weight:700}.dn{color:var(--amber);font-weight:700}.flat{color:var(--muted)}
.chip b.missing-count{font-size:18px}.chip-reason{display:block;font-size:11px;margin-top:4px}
.empty{color:var(--muted);margin-bottom:0}.small{font-size:14px}.win p{margin:6px 0 0}.step p{margin:6px 0}
.bar .track{background:#eee;border-radius:6px;height:16px;overflow:hidden}.bar .fill{display:block;height:100%;background:var(--red)}.bar .fill.ai{background:var(--purple)}.step .n{text-align:left}
.work-date{display:block;color:var(--muted);font-size:12px}.legend{font-size:12px;color:var(--muted);line-height:2}.legend .pos{font-size:11px;min-width:0}
.grid-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.grid-single{margin-top:8px}.g{width:100%;max-width:260px}.g div{min-width:0}
.g .r1{background:#2e7d4f;color:white}.g .r2{background:#8fbf6f;color:white}.g .r3{background:#e0a64e;color:white}.g .r4{background:#ecd067;color:#333}.g .r0{background:#d9d9d9;color:#666}.gcard .dt{margin:6px 0}.grid-pair .g div{font-size:8px}.how{background:var(--soft)}
.gcard .gtag{display:inline-block}.donut{width:180px;height:180px;border-radius:50%;background:conic-gradient(var(--red) calc(var(--score)*1%),#e6e6e6 0);display:grid;place-items:center;margin:auto}.donut>div{width:132px;height:132px;border-radius:50%;background:white;display:flex;flex-direction:column;align-items:center;justify-content:center}.donut b{font:800 40px 'Exo 2',sans-serif}.donut span{font-size:12px}.svc{grid-template-columns:repeat(auto-fit,minmax(100px,1fr));margin-bottom:16px}.svc b{display:block}.ai-bars{max-width:100%}.ai-bars .bar{grid-template-columns:150px minmax(0,1fr) 70px}.pillok,.pillwarn{display:inline-block;max-width:100%}
.report-note{background:var(--soft);border-left:6px solid var(--ink)}.report-note p{margin:0 0 10px;font-size:15.5px;line-height:1.55}.report-note h2{font-size:20px}.report-note p:last-child{margin-bottom:0}
section,table,.tiles,.cards,.steps,.grids,.prcard,.vis{min-width:0}td,th{overflow-wrap:break-word}.n{text-align:right}.panel{background:var(--soft);padding:12px;margin-top:12px}.gloss{display:grid;grid-template-columns:1fr 1fr}.gloss p{margin:0 0 10px}.end .f{font-size:12px}
@media screen and (max-width:760px){html,body{max-width:100%;overflow-x:hidden}.page{width:100%}.tiles,.did,.cards,.steps,.grids,.prcard,.svc,.toc{grid-template-columns:repeat(2,minmax(0,1fr))}.tile{padding:12px}.tile .num{font-size:26px}.cover h1{font-size:25px}.grid-pair{grid-template-columns:1fr}.gloss{grid-template-columns:1fr}.bar,.ai-bars .bar{grid-template-columns:85px minmax(0,1fr) 42px;font-size:12px}.vis{grid-template-columns:1fr}table{table-layout:fixed;font-size:11px}td,th{padding:6px 3px;overflow-wrap:anywhere}.down .row{grid-template-columns:80px minmax(0,1fr)}.donut{margin:12px auto}.step .n{font-size:24px}.win .big{font-size:23px}}
@media print{#rank-sec.dense table{font-size:14px;line-height:1.25}#rank-sec.dense td{padding:3px 6px}#rank-sec.dense .pos{font-size:13px;line-height:16px}#rank-sec.dense .mk{line-height:16px}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}.page{width:auto}thead{display:table-header-group}tfoot{display:table-footer-group}.tile,.chip,.win,.down,.step,.gcard,.todo,.prcard,.svc>div,tr,.bar,.gloss p,.about,.end{break-inside:avoid;page-break-inside:avoid}.keep-source{break-inside:avoid;page-break-inside:avoid}.src,.legend{break-before:avoid;page-break-before:avoid}.part{break-before:page;page-break-before:always;break-after:avoid}#rank-sec,#map-sec,#glossary{break-before:page;page-break-before:always}h2,h3,.ey,.sub{break-after:avoid;page-break-after:avoid}.gloss{display:block;columns:2;column-gap:32px}.gloss p{break-inside:avoid-column}.end{break-inside:avoid}}
`;
/** Same renderer serves the app, shared pages, HTML exports and headless PDF. */
export function renderV2(input:ClientReport,brand:BrandSpec=SP_BRAND,automaticCopy=false):string {
  const r=phoneReport(applySelection(input)),editorial=r.editorial??resolveEditorial();
  const gone=[...new Set([...(r.hidden??[]),...(r.custom?.hidden??[])])];
  const kpiBlocks=(r.custom?.kpis??[]).flatMap(k=>{const result=r.kpis?.find(x=>x.id===k.id);return result?[{id:k.id,title:k.title??"",text:"",after:k.after,html:renderKpiHtml(k,result,brand)}]:[]});
  const custom={order:[],notes:{},charts:{donut:true,bars:true},...r.custom,hidden:gone,blocks:[...(r.custom?.blocks??[]),...kpiBlocks]};
  const laid=layOut(v2Sections(r),custom).sections;
  let part="";
  const sections=laid.map(s=>{const group=s.group==="part1"||s.group==="custom"?"part1":"part2";const band=group!==part?`<div class="part${group==="part2"?" two":""}" data-report-scope="${group}">${group==="part1"?'Part 1 · The one-minute read<small>The main results, our work, the honest part and what comes next.</small>':'Part 2 · The details<small>Every number behind Part 1, with where it came from.</small>'}</div>`:"";part=group;return band+s.html}).join("");
  const note=noteHtml(editorial.note);
  const closing=`<footer class="end" data-report-scope="closing"><h2>${E(r.monthLabel)} in review</h2><p>Ask us about any part of this report.</p><!--sp:brand--><div class="f">&copy; ${brand.kind==="sp"?"Shop Positioner LLC":esc(brand.name)} ${E((r.builtOn??r.month).slice(0,4))}${r.preparedBy?` · prepared by ${esc(r.preparedBy)}`:""}${brand.website?` · ${esc(brand.website)}`:""}</div><!--/sp:brand--></footer>`;
  const coverBits=[day(r.builtOn),r.client.domain,r.startedOn?`SEO work began ${day(r.startedOn)}`:null].filter(Boolean).map(E).join(" · ");
  let html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><!--sp:brand--><meta name="report-brand" content="${esc(brandKey(brand))}"><meta name="report-brand-name" content="${esc(brand.name)}"><!--/sp:brand--><title>${E(r.client.name)} · ${E(r.monthLabel)} SEO report</title><style id="sp-assets">@font-face{font-family:Orbitron;font-style:normal;font-weight:400 900;src:url(data:font/ttf;base64,${ORBITRON_TTF}) format('truetype')}${LAYOUT_V2_FONTS}</style><style>${LAYOUT_V2_CSS}${V2_EXTRA_CSS}</style></head><body><main class="page" data-report-layout="v2"><header class="cover" data-report-scope="cover"><div class="k">SEO progress report</div><h1>${E(r.client.name)}<br>${E(r.monthLabel)}<span>SEO Report</span></h1><div class="m">${coverBits}</div><div class="toc"><div><b>Part 1 · The one-minute read</b><br>At a glance · What we did · Wins · What went down · Next priorities</div><div><b>Part 2 · The details</b><br>Visibility · Rankings · Map · Visits · Google · Press and links · Google listing · AI · Words used</div></div></header>${note}${sections}<!--report:glossary-->${closing}</main></body></html>`;
  // Generic edits apply before matching glossary terms. Fixed note/glossary have dedicated controls.
  html=automaticCopy?html:reportCopy(html,r.custom?.clientContent??r.custom?.content,r.custom?.draftContent).html;
  const terms=glossaryEntries(html.replace(closing,""),editorial);
  const glossary=`<section id="glossary"><div class="ey" data-report-scope="glossaryLabel">Words used</div><h2 data-report-scope="glossaryTitle">Words used in this report</h2><div class="gloss">${terms.map(t=>`<p data-report-scope="glossaryEntry.${encodeURIComponent(t.term.toLowerCase())}"><strong>${esc(t.term)}:</strong> ${esc(t.definition)}</p>`).join("")}</div></section>`;
  const glossaryEdits = (edits:Record<string,unknown> | undefined) => Object.fromEntries(Object.entries(edits??{}).filter(([key])=>/^glossary(?:Label|Title|Entry\.)/.test(key)));
  const finalGlossary=automaticCopy?glossary:reportCopy(glossary,glossaryEdits(r.custom?.clientContent??r.custom?.content) as never,glossaryEdits(r.custom?.draftContent) as never).html;
  return html.replace("<!--report:glossary-->",finalGlossary).replace(/—|&mdash;|&#8212;/g,",");
}
