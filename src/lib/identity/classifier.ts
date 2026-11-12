/** Approved identity vocabulary, shared by Search Console, AI and reports. */
export const IDENTITY_VERSION = '2026-11-06-approved-identities-v1';
export const normalizeIdentity = (s: unknown): string => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim();
export type BrandClass = 'brand' | 'non-brand' | 'unclassified' | 'excluded-competitor';
export interface IdentityInput { name?: string; domain?: string | null; brandTerms?: readonly string[]; aiAliases?: { client?: readonly string[] }; identityExclusions?: readonly string[]; identityNonBrand?: readonly string[]; business?: { name?: string; legalName?: string; gmbName?:string; alternateNames?:readonly string[] } }
export function approvedNames(p: IdentityInput): string[] {
  return [...new Set([p.name,p.business?.name,p.business?.legalName,p.business?.gmbName,...(p.business?.alternateNames??[]),...(p.brandTerms??[]),...(p.aiAliases?.client??[])].map(normalizeIdentity).filter(n=>n.length>=3 && !/^\d+$/.test(n)))];
}
const has = (text: string, name: string) => (` ${text} `).includes(` ${name} `);
export function identityClassifier(p: IdentityInput): (text: string) => BrandClass {
  const names=approvedNames(p), excluded=(p.identityExclusions??[]).map(normalizeIdentity), nonBrand=(p.identityNonBrand??[]).map(normalizeIdentity);
  const generic=new Set('auto automotive detailing detailers customs custom window tint tinting service services truck parts supplier and llc inc the'.split(' '));
  const tokens=new Set(names.flatMap(n=>n.split(' ')).filter(n=>n.length>=3&&!generic.has(n)));
  const domain=String(p.domain??'').replace(/^https?:\/\//,'').replace(/^www\./,'').split('/')[0];
  return text=>{
    const q=normalizeIdentity(text);
    if(excluded.some(n=>has(q,n)))return 'excluded-competitor';
    if(nonBrand.some(n=>q===n))return 'non-brand';
    if(names.some(n=>has(q,n)) || (domain && has(q,normalizeIdentity(domain))))return 'brand';
    if(q.split(' ').some(t=>tokens.has(t)))return 'unclassified';
    return 'non-brand';
  };
}
