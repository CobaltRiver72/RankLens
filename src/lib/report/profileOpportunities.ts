import type { GbpReportPart } from './gbpPart.ts';
import { normalizeIdentity } from '../identity/classifier.ts';
/** A different category is an opportunity to review only when it describes a saved client service. */
export function relevantProfileOpportunities(g:GbpReportPart,services:readonly {name:string;synonyms?:string[]}[],business:{gbpPrimaryCategory?:string;gbpAdditionalCategories?:string[]}={}):GbpReportPart{
 if(!g.checklist)return g;
 const existing=[business.gbpPrimaryCategory,...(business.gbpAdditionalCategories??[])].filter((v):v is string=>!!v).map(normalizeIdentity);
 const terms=services.flatMap(s=>[s.name,...(s.synonyms??[])]).map(normalizeIdentity);
 const open=g.checklist.open.filter(o=>{
  if(!/categor/i.test(o.line))return true;
  const line=normalizeIdentity(o.line);
  if(existing.some(c=>line.includes(c)))return false;
  return terms.some(t=>line.includes(t)||t.split(' ').filter(w=>w.length>3).some(w=>line.includes(w)));
 });
 return {...g,checklist:{...g.checklist,open}};
}
