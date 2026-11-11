// Publication evidence is separate from release approval and from link checks.
import { dedupeKey, normalizeSyndicationUrl } from './syndication.ts';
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
export interface PublicationPlacement { outlet: string; url: string; publishedOn?: string; indexing: PublicIndexObservation[] }
export interface PublicationCampaign { releaseId: string; campaignMonth: string; headline: string; publishedOn?: string; placements: PublicationPlacement[]; indexing: PublicIndexObservation[]; distributionSummary?: PublicDistributionSummary }
const day = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s+'T00:00:00Z')) && new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
export const validPublicationDay = day;
const publicIndex = (obs: IndexObservation[] | undefined, today: string) => {
  const latest = new Map<IndexChannel, IndexObservation>();
  for (const x of obs ?? []) if ((!x.observedOn || day(x.observedOn) && x.observedOn<=today) && ['google','google-news','bing','yahoo'].includes(x.channel) && ['indexed','not-indexed','unknown'].includes(x.status)) { const previous = latest.get(x.channel); if (!previous || (x.observedOn ?? '') >= (previous.observedOn ?? '')) latest.set(x.channel,x); }
  return [...latest.values()].map(({channel,status,evidenceType}): PublicIndexObservation=>({channel,status: evidenceType==='owner-confirmed' && status!=='unknown' ? (status==='indexed'?'reported-indexed':'reported-not-indexed') : status}));
};
/** Sanitized contract: no vendor, cost, evidence notes, or internal provenance. */
export function publicationCampaigns(clientId: string, month: string, today: string, releases: readonly PrRelease[], rows: readonly SyndicationRecord[]): PublicationCampaign[] {
  return releases.filter(r => r.projectId===clientId).flatMap(r => {
    const ev = r.publicationEvidence;
    if (!ev || (ev.campaignMonth ?? r.month) !== month || (ev.campaignMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(ev.campaignMonth)) || ev.status !== 'published' || !day(ev.recordedOn) || ev.recordedOn > today || (ev.publishedOn && (!day(ev.publishedOn) || ev.publishedOn > today))) return [];
    const seen = new Set<string>();
    const placements: PublicationPlacement[] = [];
    for (const row of rows) {
      if (row.projectId!==clientId || row.prReleaseId!==r.id || row.publicationStatus==='scheduled' || publicationStateOfRow(row,today).state!=='live' || !publicationObservationDay(row,today)) continue;
      if (row.publicationDate && (!day(row.publicationDate) || row.publicationDate>today)) continue;
      const url=normalizeSyndicationUrl(row.url); if(!url) continue;
      const key=dedupeKey(url); if(seen.has(key)) continue; seen.add(key);
      // The legacy importer cloned campaign-level evidence into each outlet row.
      // Retain those source records, but do not turn their shared campaign date into six individual dates.
      const copiedCampaignDate=row.publicationEvidence?.campaignMonth===ev.campaignMonth && !!ev.campaignMonth && row.publicationEvidence?.publishedOn===ev.publishedOn && row.publicationDate===ev.publishedOn && row.publicationEvidence?.note===ev.note;
      const individualDate=copiedCampaignDate?undefined:row.publicationDate;
      const host=new URL(url).hostname.replace(/^www\./i,'');
      const service=(r.distribution?.service ?? '').toLowerCase().replace(/[^a-z0-9]/g,'');
      const hostKey=host.toLowerCase().replace(/[^a-z0-9]/g,'');
      const outlet=row.outletName || (service && hostKey.includes(service) ? 'Published article' : host);
      placements.push({outlet,url,...(individualDate?{publishedOn:individualDate}:{}),indexing:publicIndex(row.indexObservations,today)});
    }
    const ds=r.distributionSummary;
    const distributionSummary: PublicDistributionSummary | undefined = ds && ds.scope !== 'unspecified' && ['distribution-network-size','published-placement-count'].includes(ds.scope) && Number.isSafeInteger(ds.count) && ds.count > 0 && ['approximate','exact'].includes(ds.precision) && ds.evidenceType === 'owner-confirmed' && day(ds.recordedOn) && ds.recordedOn <= today ? {scope:ds.scope,count:ds.count,precision:ds.precision,basis:'owner-reported'} : undefined;
    return [{releaseId:r.id,campaignMonth:ev.campaignMonth ?? r.month,headline:ev.publicHeadline || "Press release",...(ev.publishedOn?{publishedOn:ev.publishedOn}:{}),placements,indexing:publicIndex(ev.indexing,today),...(distributionSummary?{distributionSummary}:{})}];
  });
}
