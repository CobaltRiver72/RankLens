// Publication evidence is separate from release approval and from link checks.
import { dedupeKey, normalizeSyndicationUrl } from './syndication.ts';
import { looksLikeDomain, outletDisplayName } from './outletNames.ts';
import type { PrRelease } from '../placement/types.ts';
import { publicationObservationDay, publicationStateOfRow, type SyndicationRecord } from './syndicationRows.ts';

export type IndexChannel = 'google' | 'google-news' | 'bing' | 'yahoo';
export type EvidenceType = 'owner-confirmed' | 'automated-check';
export interface IndexObservation { channel: IndexChannel; status: 'indexed' | 'not-indexed' | 'unknown'; evidenceType: EvidenceType; observedOn?: string; note?: string }
export interface PublicationEvidence { status: 'published'; evidenceType: EvidenceType; recordedOn: string; campaignMonth?: string; publishedOn?: string; publicHeadline?: string; note?: string; indexing?: IndexObservation[] }
/** Owner-supplied estimate, distinct from URL rows and search indexing. */
export interface DistributionSummary { scope: 'distribution-network-size' | 'published-placement-count' | 'unspecified'; count: number; precision: 'approximate' | 'exact'; evidenceType: 'owner-confirmed'; recordedOn: string; note: string }
export interface PublicDistributionSummary { scope: 'distribution-network-size' | 'published-placement-count'; count: number; precision: 'approximate' | 'exact'; basis: 'owner-reported' }
export interface PublicIndexObservation { channel: IndexChannel; status: 'reported-indexed' | 'reported-not-indexed' | 'indexed' | 'not-indexed' | 'unknown' }
export interface PublisherLogoAsset {host:string;dataUri:string;sourceType:'official-url'|'owner-file';sourceUrl?:string;provenance?:string;background:'light'|'dark';sha256:string;verifiedAt:number}
export interface PublicationPlacement { outlet: string; url: string; logoKey?: string; logoAsset?:PublisherLogoAsset; verifiedLogo?:{host:string;dataUri:string;background:'light'|'dark';key:string}; publishedOn?: string; indexing: PublicIndexObservation[] }
export interface PublicationCampaign { releaseId: string; campaignMonth: string; headline: string; publishedOn?: string; placements: PublicationPlacement[]; indexing: PublicIndexObservation[]; hasMoreHighlights?: boolean; distributionSummary?: PublicDistributionSummary }
const day = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s+'T00:00:00Z')) && new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
export const validPublicationDay = day;
const publicIndex = (obs: IndexObservation[] | undefined, today: string) => {
  const latest = new Map<IndexChannel, IndexObservation>();
  for (const x of obs ?? []) if ((!x.observedOn || day(x.observedOn) && x.observedOn<=today) && ['google','google-news','bing','yahoo'].includes(x.channel) && ['indexed','not-indexed','unknown'].includes(x.status)) { const previous = latest.get(x.channel); if (!previous || (x.observedOn ?? '') >= (previous.observedOn ?? '')) latest.set(x.channel,x); }
  return [...latest.values()].map(({channel,status,evidenceType}): PublicIndexObservation=>({channel,status: evidenceType==='owner-confirmed' && status!=='unknown' ? (status==='indexed'?'reported-indexed':'reported-not-indexed') : status}));
};
/** Host-bound assets stored beside a checked publication form the shared logo library. */
export function publisherLogoAssets(rows:readonly SyndicationRecord[],asOf?:string):Map<string,PublisherLogoAsset> {
 const assets=new Map<string,PublisherLogoAsset>();
 for(const row of rows){const a=(row as SyndicationRecord & {publisherLogo?:PublisherLogoAsset}).publisherLogo,url=normalizeSyndicationUrl(row.url);if(!a||!url)continue;
  let host:string;try{host=new URL(url).hostname.toLowerCase().replace(/^www\./,'');}catch{continue;}
  let originOK=false;if(a.sourceType==='owner-file')originOK=!!a.provenance?.trim();else if(a.sourceType==='official-url' && a.sourceUrl){try{originOK=/^https:\/\//i.test(a.sourceUrl)&&new URL(a.sourceUrl).hostname.toLowerCase().replace(/^www\./,'')===host;}catch{}}
  if(a.host!==host||!originOK||!['light','dark'].includes(a.background)||!/^data:image\/(?:png|jpeg|webp);base64,(?:iVBORw0KGgo|\/9j\/|UklGR)[A-Za-z0-9+/=]+$/.test(a.dataUri)||a.dataUri.length>700000||!/^[a-f0-9]{64}$/.test(a.sha256)||!Number.isFinite(a.verifiedAt))continue;
  if(asOf && new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(a.verifiedAt))>asOf)continue;
  const prior=assets.get(host);if(!prior||prior.sha256===a.sha256)assets.set(host,a);
 }
 return assets;
}
/** Sanitized contract: no vendor, cost, evidence notes, or internal provenance. */
export function publicationCampaigns(clientId: string, month: string | null, today: string, releases: readonly PrRelease[], rows: readonly SyndicationRecord[]): PublicationCampaign[] {
  const logos=publisherLogoAssets(rows,today);
  const allSeen = new Set<string>();
  return [...releases].filter(r => r.projectId===clientId && r.status!=='superseded').sort((a,b)=>(b.version??0)-(a.version??0)).flatMap(r => {
    const ev = r.publicationEvidence, campaignMonth=ev?.campaignMonth ?? r.campaignMonth ?? r.month;
    const sentOn=typeof r.distribution?.sentAt==='string'?r.distribution.sentAt.slice(0,10):undefined;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(campaignMonth) || (month !== null && campaignMonth !== month) || campaignMonth > today.slice(0,7) || sentOn && (!day(sentOn)||sentOn>today)) return [];
    if (ev && (ev.status !== 'published' || !day(ev.recordedOn) || ev.recordedOn > today || !!ev.publishedOn && (!day(ev.publishedOn) || ev.publishedOn > today))) return [];
    const needsPlacementEvidence=false;
    const seen = new Set<string>();
    const placements: PublicationPlacement[] = [];
    for (const row of rows) {
      const proof=publicationStateOfRow(row,today);
      if (needsPlacementEvidence && !(row.publicationEvidence?.status==='published' && ['automated-check','owner-confirmed'].includes(row.publicationEvidence.evidenceType) && day(row.publicationEvidence.recordedOn) && row.publicationEvidence.recordedOn<=today)) continue;
      if (row.projectId!==clientId || row.prReleaseId!==r.id || row.publicationStatus==='scheduled' || proof.state!=='live' || proof.checkerState==='gone' || ['suspect-soft-404','live-unverified','link-missing'].includes(proof.checkerState) || proof.liveReason==='no-clickable-link' || !publicationObservationDay(row,today)) continue;
      if (row.publicationDate && (!day(row.publicationDate) || row.publicationDate>today)) continue;
      const url=normalizeSyndicationUrl(row.url); if(!url) continue;
      const key=dedupeKey(url); if(seen.has(key) || allSeen.has(key)) continue; seen.add(key); allSeen.add(key);
      // The legacy importer cloned campaign-level evidence into each outlet row.
      // Retain those source records, but do not turn their shared campaign date into six individual dates.
      const copiedCampaignDate=!!ev && row.publicationEvidence?.campaignMonth===ev.campaignMonth && !!ev.campaignMonth && row.publicationEvidence?.publishedOn===ev.publishedOn && row.publicationDate===ev.publishedOn && row.publicationEvidence?.note===ev.note;
      const individualDate=copiedCampaignDate?undefined:row.publicationDate;
      const host=new URL(url).hostname.replace(/^www\./i,'');
      const service=(r.distribution?.service ?? '').toLowerCase().replace(/[^a-z0-9]/g,'');
      const hostKey=host.toLowerCase().replace(/[^a-z0-9]/g,'');
      const outlet=row.outletName&&!looksLikeDomain(row.outletName) ? row.outletName : service && hostKey.includes(service) ? 'Published article' : outletDisplayName(row.outletName,url);
      placements.push({outlet,url,...(logos.has(host)?{logoAsset:logos.get(host),verifiedLogo:{host,dataUri:logos.get(host)!.dataUri,background:logos.get(host)!.background,key:`stored:${host}`}}:{}),...(individualDate?{publishedOn:individualDate}:{}),indexing:publicIndex(row.indexObservations,today)});
    }
    if(!ev && !placements.length)return [];
    const ds=r.distributionSummary;
    const distributionSummary: PublicDistributionSummary | undefined = ds && ds.scope !== 'unspecified' && ['distribution-network-size','published-placement-count'].includes(ds.scope) && Number.isSafeInteger(ds.count) && ds.count > 0 && ['approximate','exact'].includes(ds.precision) && ds.evidenceType === 'owner-confirmed' && day(ds.recordedOn) && ds.recordedOn <= today ? {scope:ds.scope,count:ds.count,precision:ds.precision,basis:'owner-reported'} : undefined;
    return [{releaseId:r.id,campaignMonth,headline:ev?.publicHeadline || (ev ? 'Press release' : r.headline || 'Press release'),...((ev?.publishedOn || placements.map(p=>p.publishedOn).filter(Boolean).sort()[0] || sentOn)?{publishedOn:ev?.publishedOn || placements.map(p=>p.publishedOn).filter(Boolean).sort()[0] || sentOn}:{}),placements,indexing:publicIndex(ev?.indexing,today),...(distributionSummary?{distributionSummary}:{})}];
  });
}

export function selectablePublicationPlacement(p:PublicationPlacement):boolean {
 const h=new URL(p.url).hostname.toLowerCase();return !/(^|\.)abnewswire\.com$/.test(h)&&!/\bab\s*newswire\b/i.test(p.outlet);
}
/** All saved eligible campaigns are automatic. An explicit include list switches to a manual selection. */
export function arrangePublicationHighlights(all:readonly PublicationCampaign[],_month:string,selection?:{include?:string[];exclude?:string[];pin?:string[];limit?:number;logos?:Record<string,string|null>} | null):{campaigns:PublicationCampaign[];order:string[]} {
 const include=new Set(selection?.include??[]),exclude=new Set(selection?.exclude??[]),pin=selection?.pin??[],manual=include.size>0;
 const chosen=all.flatMap((c,ci)=>{
  if(exclude.has(c.releaseId))return [];
  const whole=!manual||include.has(c.releaseId);
  const placements=c.placements.filter(p=>!exclude.has(p.url)&&(whole||include.has(p.url))).filter(selectablePublicationPlacement);
  return whole||placements.length ? [{c,ci,placements}] : [];
 });
 const items=chosen.flatMap(({c,ci,placements})=>placements.map((p,pi)=>({c,ci,p,pi})));
 const priority=(p:PublicationPlacement)=>{const h=new URL(p.url).hostname.toLowerCase().replace(/^www\./,'');if(h==='apnews.com'||h.endsWith('.apnews.com'))return 0;if(h==='usatoday.com'||h.endsWith('.usatoday.com'))return 1;if(h==='streetinsider.com'||h.endsWith('.streetinsider.com'))return 2;return /\b(?:abc|cbs|nbc|fox|news|tv|television)\b/i.test(p.outlet)?3:4;};
 const order=[...(selection?.include??[])];
 const rank=(list:readonly string[],x:typeof items[number])=>{const i=list.indexOf(x.p.url),j=list.indexOf(x.c.releaseId);return Math.min(i<0?Infinity:i,j<0?Infinity:j);};
 items.sort((a,b)=>Math.min(priority(a.p),3)-Math.min(priority(b.p),3)||rank(pin,a)-rank(pin,b)||(manual?rank(order,a)-rank(order,b):priority(a.p)-priority(b.p))||a.ci-b.ci||a.pi-b.pi);
 const kept=selection?.limit ? items.slice(0,selection.limit) : items;
 const out=chosen.map(({c,ci,placements})=>({c,ci,placements,selected:kept.filter(x=>x.c===c).map(x=>({...x.p,...(selection?.logos?.[x.p.url]?{logoKey:selection.logos[x.p.url]!}:{})}))})).filter(x=>x.selected.length || !x.placements.length);
 out.sort((a,b)=>{const first=(c:PublicationCampaign)=>{const n=kept.findIndex(x=>x.c===c);return n<0?Infinity:n;};return first(a.c)-first(b.c)||a.ci-b.ci;});
 return {campaigns:out.map(x=>({...x.c,placements:x.selected})),order:kept.map(x=>x.p.url)};
}
export function selectPublicationHighlights(all:readonly PublicationCampaign[],month:string,selection?:{include?:string[];exclude?:string[];pin?:string[];limit?:number;logos?:Record<string,string|null>} | null):PublicationCampaign[] {
 return arrangePublicationHighlights(all,month,selection).campaigns;
}
