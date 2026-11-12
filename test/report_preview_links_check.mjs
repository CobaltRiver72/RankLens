import assert from 'node:assert/strict';
import fs from 'node:fs';
import { transform } from 'esbuild';
import puppeteer from 'puppeteer-core';
const source=fs.readFileSync(new URL('../src/views/reports/previewLinks.ts',import.meta.url),'utf8');
const code=(await transform(source,{loader:'ts',format:'iife',globalName:'previewLinks'})).code;
const parts=fs.readFileSync(new URL('../src/views/reports/parts.tsx',import.meta.url),'utf8');
assert.equal((parts.match(/sandbox="allow-same-origin allow-modals"/g)||[]).length,2);
assert.equal((parts.match(/attachPreviewLinks\(doc\)/g)||[]).length,2);
assert.doesNotMatch(parts,/allow-popups|allow-scripts/);
const browser=await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-sandbox']});
try {
 const page=await browser.newPage();
 await page.setContent('<iframe sandbox="allow-same-origin allow-modals"></iframe>');
 await page.addScriptTag({content:code});
 await page.evaluate(()=>{window.opened=[];window.open=(...args)=>{window.opened.push(args);return null;};window.detach=null;});
 const iframe=await page.$('iframe');
 const html='<a id="safe" href="https://example.com/story?a=1&amp;b=2" target="_blank"><span>Story</span></a><a id="unsafe" href="javascript:alert(1)">unsafe</a><a id="data" href="data:text/html,boom">data</a><a id="internal" href="#section">section</a><div id="section">Section</div>';
 const load=async()=>{await page.evaluate(html=>{document.querySelector('iframe').srcdoc=html;},html);await page.waitForFunction(()=>document.querySelector('iframe').contentDocument?.getElementById('safe'));await page.evaluate(()=>{window.detach?.();window.detach=previewLinks.attachPreviewLinks(document.querySelector('iframe').contentDocument);});};
 await load();let frame=await iframe.contentFrame();
 await frame.click('#safe span');assert.deepEqual(await page.evaluate(()=>window.opened),[['https://example.com/story?a=1&b=2','_blank','noopener,noreferrer']]);
 await frame.click('#unsafe');await frame.click('#data');assert.equal(await page.evaluate(()=>window.opened.length),1);
 await frame.evaluate(()=>document.querySelector('#safe').click());assert.equal(await page.evaluate(()=>window.opened.length),1,'synthetic click cannot open');
 await frame.click('#internal');assert.equal(await frame.evaluate(()=>location.hash),'#section');
 await load();frame=await iframe.contentFrame();await frame.click('#safe');assert.equal(await page.evaluate(()=>window.opened.length),2,'one listener after reload');
 await page.evaluate(()=>window.detach());await frame.click('#safe');assert.equal(await page.evaluate(()=>window.opened.length),2,'listener removed');
 console.log('Report preview links: trusted browser clicks, unsafe links, fragments, no opener, reload and both sandbox variants PASS');
} finally {await browser.close();}
