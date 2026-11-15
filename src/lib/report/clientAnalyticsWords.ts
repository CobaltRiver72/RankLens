import type {AnalyticsPart} from './analytics.ts';

/** Client labels for measured visits attributed to the Google listing link. */
export const listingVisitLabels={visits:'Visits to your website from your Google listing',leads:'Leads from those visits'} as const;

/** A zero rate is measured only when there were visits; a missing comparison is not an unconnected lead event. */
export function leadRateWords(a:AnalyticsPart):{value:string;detail:string} {
 const configured=(a.leadEvents?.length??0)>0||a.leads!=null;
 if(!configured)return {value:'Not available yet',detail:'Lead events are not configured.'};
 if(a.visits.now<=0)return {value:'Not available yet',detail:'No Google visits this month.'};
 if(!a.leadRate)return {value:'Not available yet',detail:'Lead rate is not available for this period.'};
 const rate=(n:number)=>`${new Intl.NumberFormat('en-US',{maximumFractionDigits:1}).format(n*100)}%`;
 return {value:rate(a.leadRate.now),detail:a.leadRate.prev==null||a.leads?.prev==null?(a.previousPeriod&&a.visits.prev===0?'No Google visits in the earlier period.':'No earlier comparison available.'):`${rate(a.leadRate.prev)} before`};
}

/** Only comparable saved totals produce an action. The cause remains unknown. */
export function leadDropAction(a:AnalyticsPart|null|undefined):{title:string;why:string;whatWeDo:string}|null {
 const leads=a?.leads;
 if(!a?.previousPeriod||!leads||leads.prev==null||!Number.isFinite(leads.prev)||!Number.isFinite(leads.now)||leads.now>=leads.prev)return null;
 const n=(x:number)=>new Intl.NumberFormat('en-US').format(x);
 return {title:`Leads from Google visits fell from ${n(leads.prev)} to ${n(leads.now)}.`,why:'These readings do not tell us why this changed.',whatWeDo:'Next month, we will review the pages receiving Google visits and check how visitors can contact the shop.'};
}
