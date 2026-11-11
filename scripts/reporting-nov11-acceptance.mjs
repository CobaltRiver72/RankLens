// Inspect actual browser-visible report text, never source markup or hidden JSON.
// Usage: node scripts/reporting-nov11-acceptance.mjs HTML_DIRECTORY [OUTPUT_JSON]
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import puppeteer from 'puppeteer-core';
const dir=path.resolve(process.argv[2]||'');
if(!process.argv[2])throw Error('Supply a directory of exported report HTML files.');
const output=path.resolve(process.argv[3]||path.join(dir,'acceptance.json'));
const files=(await fs.readdir(dir)).filter(x=>x.endsWith('.html')).sort();
if(!files.length)throw Error('No exported HTML reports found; a zero-report run cannot pass.');
const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--disable-background-networking','--no-first-run']});
const num='(?:\\d[\\d,]*(?:\\.\\d+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|hundred)';
const subject='(?:cloud[ -]links?|backlinks?|business\\s+listings?|listings?|citations?|links?\\s+or\\s+articles?|articles?|posts?)';
// Do not join adjacent table cells or a date to the following row.
const volume=new RegExp(`\\b${num}[ \\t]+(?:(?:new|more|additional|published|completed|live|built|planned|seo|blog)[ \\t]+){0,3}${subject}\\b|\\b${subject}[ \\t]*[:=][ \\t]*${num}\\b|\\b${num}[ \\t]+pieces? of work\\b`,'gi');
const rows=[];
try{for(const file of files){const page=await browser.newPage();await page.setRequestInterception(true);page.on('request',r=>{const url=r.url();if(url.startsWith('file:')||url.startsWith('data:')||url.startsWith('blob:'))r.continue();else r.abort();});await page.goto(pathToFileURL(path.join(dir,file)).href,{waitUntil:'load',timeout:60000});
const visible=await page.evaluate(()=>{const shown=e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return s.display!=='none'&&s.visibility!=='hidden'&&r.width>0&&r.height>0;};const text=document.body.innerText;const blocks=[...document.querySelectorAll('h1,h2,h3,h4,p,li,td,th,article,section')].filter(e=>shown(e)&&!e.querySelector('article,section,h1,h2,h3,h4,p,li,td,th')).map(e=>e.innerText.trim()).filter(Boolean);const cards=[...document.querySelectorAll('.tile,.kpi')].filter(shown).map(e=>e.innerText.trim());const tables=[...document.querySelectorAll('table')].filter(shown).map(t=>[...t.rows].filter(shown).map(r=>[...r.cells].filter(shown).map(c=>c.innerText.trim())));return {text,blocks,cards,tables};});await page.close();
const text=visible.text.replace(/\u00a0/g,' ');const matches=[...text.matchAll(volume)].map(m=>({match:m[0],context:text.slice(Math.max(0,m.index-90),Math.min(text.length,m.index+m[0].length+90)).replace(/\s+/g,' ')}));
const coming=[...text.matchAll(/coming from chatgpt/gi)].length;
const totals=visible.cards.filter(s=>/\b(?:links?|work|tasks?|listings?|citations?|articles?|posts?)\b/i.test(s)&&/\d/.test(s));
const tableCandidates=[];for(const table of visible.tables){const header=table[0]||[];for(const row of table.slice(1))for(let i=0;i<row.length;i++)if(/\b(?:links?|work|tasks?|listings?|citations?|articles?|posts?)\b/i.test(header[i]||'')&&/^\s*\d+(?:\.\d+)?\s*$/.test(row[i]))tableCandidates.push({header:header[i],value:row[i],row});}
rows.push({file,comingFromChatGPT:coming,workVolumeMatches:matches,possibleWorkKpiTotals:totals,possibleWorkTableCounts:tableCandidates,visibleText:text});}
}finally{await browser.close();}
const summary={reports:rows.length,comingFromChatGPT:rows.reduce((n,r)=>n+r.comingFromChatGPT,0),workVolume:rows.reduce((n,r)=>n+r.workVolumeMatches.length,0),possibleWorkKpiTotals:rows.reduce((n,r)=>n+r.possibleWorkKpiTotals.length,0),possibleWorkTableCounts:rows.reduce((n,r)=>n+r.possibleWorkTableCounts.length,0)};
await fs.writeFile(output,JSON.stringify({generatedAt:new Date().toISOString(),method:'Chrome rendered body.innerText; external requests blocked',summary,reports:rows},null,2));
console.log(JSON.stringify({summary,output}));
if(summary.comingFromChatGPT||summary.workVolume||summary.possibleWorkKpiTotals||summary.possibleWorkTableCounts)process.exitCode=1;
