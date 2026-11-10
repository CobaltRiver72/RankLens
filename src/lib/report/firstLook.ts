import {searchSubject} from './numericResults.ts';
import {esc} from './brand/parts.ts';
import {formatNumber} from './formatNumber.ts';
export interface FirstReading {rank:number|null;depth:number;at:number}
export interface FirstLookPart {firstAt:number;searches:number;ranks:{keyword:string;location?:string;google?:FirstReading;map?:FirstReading}[];ai:{label:string;hits:number;of:number;at:number}[]}
export const firstLookDate=(at:number)=>new Date(at).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'America/Los_Angeles'});
export const lateTrackingLine=(r:FirstLookPart,nextMonth:string)=>`Tracking started ${firstLookDate(r.firstAt)}. Your first results are below, and your ${nextMonth} report will show the change.`;
export function renderFirstLook(r:FirstLookPart,monthLabel:string,showSetup=true):string{
 const reading=(v:FirstReading|undefined)=>v?`${v.rank==null?`Not in top ${formatNumber(v.depth)}`:`#${formatNumber(v.rank)}`} · ${esc(firstLookDate(v.at))}`:'No result yet';
 return `<section id="first-look" data-first-look="true"><h2>First look (checked ${esc(firstLookDate(r.firstAt))})</h2><p>These first results were checked after ${esc(monthLabel)}. They are separate from that month’s results.</p>${showSetup?`<p>Set up tracking for ${formatNumber(r.searches)} searches on Google, the Google map and AI tools.</p>`:''}${r.ranks.length?`<table><thead><tr><th>Search</th><th>Google</th><th>Google map</th></tr></thead><tbody>${r.ranks.map(k=>`<tr><td>${esc(searchSubject(k.keyword,k.location))}</td><td>${reading(k.google)}</td><td>${reading(k.map)}</td></tr>`).join('')}</tbody></table>`:''}<h3>AI answers that named your shop</h3>${r.ai.length?`<ul>${r.ai.map(a=>`<li>${esc(a.label)}: ${formatNumber(a.hits)} of ${formatNumber(a.of)} answers · ${esc(firstLookDate(a.at))}</li>`).join('')}</ul>`:'<p>No readable AI answers are saved yet.</p>'}</section>`;
}
