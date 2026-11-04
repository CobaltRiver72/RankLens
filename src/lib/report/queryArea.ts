// Restrict the displayed query table, not Search Console's account totals.
import { parseLocation } from "../engine/enrich.ts";
const normal = (s:string) => s.toLowerCase().replace(/[^a-z0-9 ]/g," ").replace(/\s+/g," ").trim();
const cityOf = (s:string) => normal(s.split(",")[0]);
export function queryInArea(query:string, areas:readonly string[], knownAreas:readonly string[] = []): boolean {
  const local=areas.map(cityOf).filter(Boolean);
  if (!local.length) return true; // No saved area means we cannot judge distance.
  const q=normal(query);
  if (/\b(near me|nearby|in my area)\b/.test(q)) return true;
  // Longest names first avoids matching "Portland" inside "South Portland".
  const known=[...new Set([...areas,...knownAreas].map(cityOf))].filter(Boolean).sort((a,b)=>b.length-a.length);
  let place=parseLocation(query,known)?.city;
  // A place ending in beach/shores/etc may omit its state. The suffix is
  // only a location hint; the added code is never stored or shown as evidence.
  if (!place && /\b(beach|shores|springs|heights|harbor|harbour|valley|island|falls)\s*$/i.test(query)) place=parseLocation(query+" fl",known)?.city;
  return !place || local.includes(cityOf(place));
}

/** Prefer saved client areas, then the actual markets, checks and grid searches. */
export function reportAreas(r:import('./monthly.ts').ClientReport):string[] {
  if(r.client.cities?.length)return r.client.cities;
  return [...new Set([
    ...(r.rankings?.keywords??[]).map(k=>k.location?.split(',')[0]),
    ...(r.marketShare?.markets??[]).map(m=>m.id.split('|')[1]),
    ...(r.local?.grid?.rows??[]).map(p=>parseLocation(p.keyword)?.city),
  ].filter((area):area is string=>!!area))];
}
