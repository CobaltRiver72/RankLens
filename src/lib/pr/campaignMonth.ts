import type {PrRelease} from '../placement/types.ts';
/** Campaign ownership follows the saved monthly work, independently of copy approval. */
export function campaignMonthOf(release:Pick<PrRelease,'id'|'month'|'campaignMonth'|'publicationEvidence'>,work:readonly {kind:string;plannedFor?:string;prReleaseId?:string;status:string}[]=[]):string {
 if(release.publicationEvidence?.campaignMonth)return release.publicationEvidence.campaignMonth;
 if(release.campaignMonth)return release.campaignMonth;
 const linked=work.find(w=>w.kind==='pr'&&w.prReleaseId===release.id&&w.plannedFor);
 if(linked?.plannedFor)return linked.plannedFor;
 const plans=work.filter(w=>w.kind==='pr'&&['planned','doing'].includes(w.status)&&!w.prReleaseId&&w.plannedFor&&w.plannedFor<=release.month).sort((a,b)=>b.plannedFor!.localeCompare(a.plannedFor!));
 return plans[0]?.plannedFor??release.month;
}
