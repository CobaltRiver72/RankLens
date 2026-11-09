import {positionText,ownerPressStatus,uniqueRankRows,searchSubject,rankNote} from './numericResults.ts';
import {renderAiKeywordsHtml,type AiKeywordsPart} from './aiSearch.ts';
import type { ClientReport } from './monthly.ts';
import { esc } from './brand/parts.ts';

import { cloudDone, cloudPriority } from './cloudWords.ts';

/** Old authored evidence tables keep their exact saved source, and use the same numeric result policy. */
export function authoredResultBlock(block:{title:string;text:string;html?:string},r:ClientReport):string|undefined {
  if(block.html!==undefined)return undefined;
  const wrap=(body:string)=>`<section><h2>${esc(block.title)}</h2>${body}</section>`;
  const lines=block.text.split(/\r?\n/);
  const ranks=lines.flatMap(line=>{
    const m=/^(.+?): Google (\d+|not found); Maps (\d+|not found|no .+ check)\.$/i.exec(line);
    if(!m)return [];
    return [`<tr><td>${esc(m[1])}</td><td>${esc(positionText(m[2]==='not found'?null:Number(m[2])))}</td><td>${esc(positionText(/^\d+$/.test(m[3])?Number(m[3]):null,undefined,!/^no /i.test(m[3])))}</td></tr>`];
  });
  if(ranks.length){
    const rows=uniqueRankRows(r.rankings?.keywords??[]);
    return `<section><h2>Where you show up on Google</h2><table><thead><tr><th>Search</th><th>Google</th><th>Google map</th><th>Note</th></tr></thead><tbody>${rows.length?rows.map(k=>`<tr><td>${esc(searchSubject(k.keyword,k.location))}</td><td>${esc(positionText(k.google.end,k.measurements?.google,k.computerRead!==false))}</td><td>${esc(positionText(k.map.end,k.measurements?.map,k.mapRead!==false))}</td><td>${esc(rankNote(k))}</td></tr>`).join(''):ranks.join('')}</tbody></table></section>`;
  }
  const answers=lines.flatMap(line=>{const m=/^(.+?): (\d+) of (\d+) answers named you\.$/i.exec(line);return m?[{keyword:m[1],named:{hits:Number(m[2]),of:Number(m[3])},before:null,overview:null,instead:[]}]:[];});
  if(answers.length)return renderAiKeywordsHtml(r.aiKeywords??{month:r.month,tools:[],rows:answers,named:{hits:0,of:0},before:null} as AiKeywordsPart,1000);
  const searchRows=lines.flatMap(line=>{const m=/^\*\*([^*]+):\*\*\s+(.+)\|\s*(\d[\d,]*) shown\s*\|\s*(\d[\d,]*) clicks?\s*\|\s*position (\d+(?:\.\d+)?)\.?$/.exec(line);return m?[`<tr><th scope="row">${esc(m[1])}</th><td>${esc(m[2].trim())}</td><td>${esc(m[3])}</td><td>${esc(m[4])}</td><td>${esc(m[5])}</td></tr>`]:[];});
  if(searchRows.length)return wrap(`<table><thead><tr><th>Service</th><th>Search</th><th>Times shown</th><th>Clicks</th><th>Average place</th></tr></thead><tbody>${searchRows.join('')}</tbody></table>`);
  const visibility=/search visibility score is (\d+) out of 100/i.exec(block.text);
  if(visibility&&/planning target/i.test(block.text)){const target=/improve visibility by (\d+) to (\d+) points a month/i.exec(block.text);return wrap(`<p>Your October search visibility score is ${visibility[1]} out of 100.</p>${target?`<p>Our aim is to improve it by ${target[1]} to ${target[2]} points a month. This is a goal, not a promise.</p>`:''}`);}
  if(/Tracking setup read /i.test(block.text)&&/current setup totals/i.test(block.text))return wrap(`<ul>${lines.filter(line=>/^\*\*[^*]+:\*\*/.test(line)).map(line=>`<li>${esc(line.replace(/\*\*/g,''))}</li>`).join('')}</ul>`);
  if(/Google visits held steady:/i.test(block.text)&&/lead events fell/i.test(block.text))return wrap(block.text.split(/\n\s*\n/).slice(0,2).map(p=>`<p>${esc(p.replace(/These figures do not establish the cause\./,''))}</p>`).join(''));
  if(/Named in \d+ answers:/i.test(block.text)){const questions=/named in (\d+) of (\d+) answers/i.exec(block.text),searches=/separate sample: (\d+) of (\d+)/i.exec(block.text);return wrap(`${questions?`<p>Customer questions: your shop was named in ${questions[1]} of ${questions[2]} answers.</p>`:''}${searches?`<p>Search phrases: your shop was named in ${searches[1]} of ${searches[2]} answers.</p>`:''}`);}
  if(ownerPressStatus(r)&&/press release|publication/i.test(block.title))return wrap(`<p>${esc(ownerPressStatus(r)!.line)}</p>`);
  if(/cloud[- ]links?/i.test(block.text)&&/\b(?:built|delivered|released|went live)\b/i.test(block.text)) {
    // Replace only cloud-delivery paragraphs, retaining unrelated press and owner notes.
    const paras=block.text.split(/\n\s*\n/);
    return wrap(paras.map(p=>`<p>${esc(/cloud[- ]links?/i.test(p)?cloudDone(p):p)}</p>`).join(''));
  }
  if(/cloud[- ]links?/i.test(block.text)&&/\b(?:Add|Build|Prepare)\b/i.test(block.text))return wrap(`<p>${esc(cloudPriority(block.text))}</p>`);
  return undefined;
}
