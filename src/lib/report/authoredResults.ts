import type { ClientReport } from './monthly.ts';
import { esc } from './brand/parts.ts';
import { aiWords, rankWords, topicLabel, EARLY_WORDS, competingShop } from './resultWords.ts';
import { reportAreas } from './queryArea.ts';
import { CLOUD_DONE, CLOUD_NEXT } from './cloudWords.ts';

/** Old authored evidence tables keep their exact saved source, and use the same client word scale. */
export function authoredResultBlock(block:{title:string;text:string;html?:string},r:ClientReport):string|undefined {
  if(block.html!==undefined)return undefined;
  const topic=(q:string)=>topicLabel(q,reportAreas(r),(r.setup?.services??[]).map(s=>s.name));
  const wrap=(body:string)=>`<section><h2>${esc(block.title)}</h2>${body}</section>`;
  const lines=block.text.split(/\r?\n/);
  const ranks=lines.flatMap(line=>{
    const m=/^(.+?): Google (\d+|not found); Maps (\d+|not found|no .+ check)\.$/i.exec(line);
    if(!m)return [];
    const label=topic(m[1]);
    return [`<p>${esc(rankWords('organic',m[2]==='not found'?null:Number(m[2]),label))} ${esc(rankWords('mapPack',/^\d+$/.test(m[3])?Number(m[3]):null,label,!/^no /i.test(m[3])))}</p>`];
  });
  if(ranks.length)return wrap(ranks.join(''));
  const answers=lines.flatMap(line=>{
    const m=/^(.+?): (\d+) of (\d+) answers named you\.$/i.exec(line);
    return m?[`<p>${esc(aiWords({hits:Number(m[2]),of:Number(m[3])},topic(m[1])))}</p>`]:[];
  });
  if(answers.length)return wrap(answers.join(''));
  const searchRows=lines.flatMap(line=>{
    const m=/^\*\*([^*]+):\*\*\s+.+\|\s*(\d[\d,]*) shown\s*\|\s*\d[\d,]* clicks?\s*\|\s*position \d+(?:\.\d+)?\.?$/.exec(line);
    return m?[`<p>${esc(Number(m[2].replaceAll(',',''))>0?`Your website appears in Google for ${m[1]}. We will keep building this up.`:EARLY_WORDS)}</p>`]:[];
  });
  if(searchRows.length)return wrap(searchRows.join(''));
  if(/search visibility score is \d+ out of 100/i.test(block.text)&&/planning target/i.test(block.text))return wrap('<p>This is your starting point. We will review progress each month and work on the gaps.</p>');
  if(/Tracking setup read /i.test(block.text)&&/current setup totals/i.test(block.text))return wrap('<p>We are watching how drivers find your shop on Google, the map and AI tools.</p><p>We check this every month.</p>');
  if(/Google visits held steady:/i.test(block.text)&&/lead events fell/i.test(block.text))return wrap(`<p>Visits from Google held steady. Fewer visitors reached out through your website.</p><p>The cause is not clear yet. We will review this in ${esc(r.next.monthLabel)}.</p>`);
  if(/Named in \d+ answers:/i.test(block.text)) {
    const names=block.text.split(/Named in \d+ answers:/i)[1].split('.')[0].split(';').map(v=>competingShop(v.trim().replace(/\s+\d+$/,''))).filter((v):v is string=>!!v);
    const named=/named in (\d+) of (\d+) answers/i.exec(block.text);
    return wrap(`<p>${esc(named?aiWords({hits:Number(named[1]),of:Number(named[2])}):EARLY_WORDS)}</p>${names.length?`<p>Other shops AI tools mention: ${names.map(esc).join(', ')}.</p>`:''}<p>We will check this again in ${esc(r.next.monthLabel)}.</p>`);
  }
  if(/cloud[- ]links?/i.test(block.text)&&/\b(?:built|delivered|released|went live)\b/i.test(block.text)) {
    // Replace only cloud-delivery paragraphs, retaining unrelated press and owner notes.
    const paras=block.text.split(/\n\s*\n/);
    return wrap(paras.map(p=>`<p>${esc(/cloud[- ]links?/i.test(p)?CLOUD_DONE:p)}</p>`).join(''));
  }
  if(/cloud[- ]links?/i.test(block.text)&&/\b(?:Add|Build|Prepare)\b/i.test(block.text))return wrap(`<p>${esc(CLOUD_NEXT)}</p>`);
  return undefined;
}
