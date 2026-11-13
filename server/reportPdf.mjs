// Self-contained report HTML becomes a Letter PDF. No remote resources or scripts.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
// The ESM browser package also imports its CLI's node:process facade. On
// Passenger hosts that eagerly opens an invalid stdin socket (EEXIST).
// Its supported CommonJS entry leaves CLI stdin untouched.
const puppeteer = createRequire(import.meta.url)('puppeteer-core');
let busy = false;
let phase='idle',startedAt=null,lastError=null;
export const PDF_CLOSING_VERSION='2026-11-11-compact-closing-r1';
export const reportPdfStatus=()=>({busy,phase,startedAt,elapsedMs:busy?Date.now()-startedAt:0,lastError,layoutVersion:PDF_CLOSING_VERSION});
// Print-only spacing for the current report family. Keep saved HTML, copy and
// measurements intact; legacy approved layouts do not opt in.
export function compactClosingHtml(html,enabled=false){
  if(!enabled)return html;
  const css='<style data-pdf-closing="'+PDF_CLOSING_VERSION+'">@media print{#glossary{padding-bottom:0!important}#glossary .gloss p{margin-bottom:4px!important}.end{padding:4px 28px!important;border-bottom-width:3px!important;margin:0!important}.end h2{font-size:11pt!important;line-height:1.1!important;margin:0!important}.end p{font-size:10.5pt!important;line-height:1.1!important;margin:1px 0 0!important}.end .f{font-size:9pt!important;line-height:1.1!important;margin:1px 0 0!important}}</style>';
  return html.replace('</head>',css+'</head>');
}
export async function launchOptions() {
  if (process.env.RANKLENS_CHROME_PATH) return {executablePath:process.env.RANKLENS_CHROME_PATH,headless:true,args:['--disable-dev-shm-usage']};
  if (process.platform === 'darwin') return {executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--disable-gpu']};
  const {default:chromium}=await import('@sparticuz/chromium');
  // Reports use text and SVG, never WebGL. Passenger has no Vulkan device.
  chromium.setGraphicsMode=false;
  const extracted=await chromium.executablePath();
  // Shared hosting mounts /tmp without execution permission. Keep the vendor
  // binary and adjacent graphics libraries in our private, versioned cache.
  const packageRoot=path.resolve(path.dirname(createRequire(import.meta.url).resolve('@sparticuz/chromium')),'../..');
  const {version}=JSON.parse(await fs.readFile(path.join(packageRoot,'package.json'),'utf8'));
  const cache=path.join(process.env.RANKLENS_STATE_DIR||path.join(os.homedir(),'ranklens-data'),'cache',`report-chromium-${version}`);
  const executablePath=await stageChromium(extracted,cache);
  const args=chromium.args.filter(arg=>!['--in-process-gpu','--ignore-gpu-blocklist'].includes(arg));
  return {executablePath,args:[...args,'--disable-gpu','--disable-software-rasterizer','--use-gl=disabled','--disable-dev-shm-usage','--disable-breakpad','--disable-crash-reporter'],headless:'shell',env:{...process.env,FONTCONFIG_PATH:path.join(os.tmpdir(),'fonts'),LD_LIBRARY_PATH:[cache,process.env.LD_LIBRARY_PATH].filter(Boolean).join(':')}};
}
export async function runChrome(executable,args,{env,stderrFile,timeoutMs=60_000}) {
  const stderr=await fs.open(stderrFile,'w',0o600);
  try {
    await new Promise((resolve,reject)=>{
      // Child output goes to a file. Inherited output pipes must not hold a
      // completed or killed command open on Passenger.
      const child=spawn(executable,args,{env,stdio:['ignore','ignore',stderr.fd]});
      const timer=setTimeout(()=>{child.kill('SIGKILL');reject(new Error('Chrome exceeded the PDF time limit.'));},timeoutMs);
      child.once('error',error=>{clearTimeout(timer);reject(error);});
      child.once('exit',(code,signal)=>{clearTimeout(timer);code===0?resolve():reject(new Error(`Chrome stopped (${signal??code}).`));});
    });
  } catch(error) {
    const detail=(await fs.readFile(stderrFile,'utf8').catch(()=>'' )).slice(-4000);
    if(detail)error.message+=`\n${detail}`;
    throw error;
  } finally {await stderr.close();}
}
export async function stageChromium(extracted,cache) {
  await fs.mkdir(cache,{recursive:true,mode:0o700});
  const executablePath=path.join(cache,'chromium');
  for(const name of ['chromium','libEGL.so','libGLESv2.so','libvk_swiftshader.so','vk_swiftshader_icd.json']) {
    const source=name==='chromium'?extracted:path.join(path.dirname(extracted),name);
    const target=path.join(cache,name);
    try {await fs.copyFile(source,target,fs.constants.COPYFILE_EXCL);} catch(error) {if(error.code!=='EEXIST' && !(name!=='chromium'&&error.code==='ENOENT'))throw error;}
  }
  await fs.chmod(executablePath,0o700);
  return executablePath;
}
export function draftReportHtml(html) {
  return html.replace(/<body\b[^>]*>/i, '$&<div data-report-draft style="position:fixed;top:0;right:0;z-index:9999;padding:6px 14px;background:#fff3cd;color:#543d00;font:bold 14px sans-serif;border:1px solid #b8860b">DRAFT</div>');
}
export async function reportPdf(html,{cli=false,compactClosing=false,draft=false}={}) {
  if (typeof html !== 'string' || html.length > 8_000_000) throw new Error('This report is too large to export.');
  html=compactClosingHtml(html,compactClosing);
  if(draft)html=draftReportHtml(html);
  if (busy) throw Object.assign(new Error('Another PDF is being prepared. Try again shortly.'),{status:429});
  busy=true;
  startedAt=Date.now();phase='preparing';
  let browser, profile;
  try {
    profile=await fs.mkdtemp(path.join(os.tmpdir(),'ranklens-pdf-'));
    const options=await launchOptions();
    if(cli) {
      phase='printing';
      // The hosted shell prints directly to a file: no debugging socket or
      // extra debugging descriptors are needed on Passenger.
      const input=path.join(profile,'report.html'),output=path.join(profile,'report.pdf');
      const csp='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; font-src data:; img-src data:; script-src \'none\'; base-uri \'none\'">';
      await fs.writeFile(input,html.replace(/<head\b[^>]*>/i,head=>head+csp),'utf8');
      await runChrome(options.executablePath,[...options.args.filter(arg=>!arg.startsWith('--headless')),'--headless','--disable-background-networking','--disable-component-update','--no-first-run','--no-pdf-header-footer','--timeout=45000',`--user-data-dir=${profile}`,`--print-to-pdf=${output}`,pathToFileURL(input).href],{env:options.env,stderrFile:path.join(profile,'chrome.log')});
      const bytes=await fs.readFile(output);
      if(bytes.subarray(0,5).toString()!=='%PDF-')throw new Error('Chrome did not return a PDF.');
      lastError=null;
      return bytes;
    }
    // Passenger does not allow the app to connect to its own loopback ports.
    phase='launching';
    browser=await puppeteer.launch({...options,pipe:true,userDataDir:profile,timeout:30_000,protocolTimeout:30_000});
    phase='loading';
    const page=await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request',req=>/^data:|^about:/.test(req.url()) ? void req.continue() : void req.abort());
    await page.emulateMediaType('print');
    await page.setContent(html,{waitUntil:'load',timeout:30_000});
    await page.evaluate(()=>document.fonts.ready);
    phase='printing';
    const bytes=Buffer.from(await page.pdf({format:'Letter',preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false,margin:{top:0,right:0,bottom:0,left:0},timeout:45_000,waitForFonts:true}));
    lastError=null;return bytes;
  } catch(error) {
    lastError=String(error?.message??error);throw error;
  } finally {
    phase='closing';
    let closeTimer;
    try {
      if(browser)await Promise.race([browser.close(),new Promise(resolve=>{closeTimer=setTimeout(()=>{browser.process()?.kill('SIGKILL');resolve();},10_000);})]);
    } finally {clearTimeout(closeTimer);try {if(profile)await fs.rm(profile,{recursive:true,force:true});} finally {busy=false;phase=lastError?'failed':'ready';} }
  }
}
