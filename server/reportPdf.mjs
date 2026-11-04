// Self-contained report HTML becomes a Letter PDF. No remote resources or scripts.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
// The ESM browser package also imports its CLI's node:process facade. On
// Passenger hosts that eagerly opens an invalid stdin socket (EEXIST).
// Its supported CommonJS entry leaves CLI stdin untouched.
const puppeteer = createRequire(import.meta.url)('puppeteer-core');
let busy = false;
async function launchOptions() {
  if (process.env.RANKLENS_CHROME_PATH) return {executablePath:process.env.RANKLENS_CHROME_PATH,headless:true,args:['--disable-dev-shm-usage']};
  if (process.platform === 'darwin') return {executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--disable-gpu']};
  const {default:chromium}=await import('@sparticuz/chromium');
  return {executablePath:await chromium.executablePath(),args:chromium.args,headless:'shell'};
}
export async function reportPdf(html) {
  if (typeof html !== 'string' || html.length > 8_000_000) throw new Error('This report is too large to export.');
  if (busy) throw Object.assign(new Error('Another PDF is being prepared. Try again shortly.'),{status:429});
  busy=true;
  let browser, profile;
  try {
    profile=await fs.mkdtemp(path.join(os.tmpdir(),'ranklens-pdf-'));
    browser=await puppeteer.launch({...await launchOptions(),userDataDir:profile,timeout:30_000});
    const page=await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request',req=>/^data:|^about:/.test(req.url()) ? void req.continue() : void req.abort());
    await page.emulateMediaType('print');
    await page.setContent(html,{waitUntil:'load',timeout:30_000});
    await page.evaluate(()=>document.fonts.ready);
    return Buffer.from(await page.pdf({format:'Letter',preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false,margin:{top:0,right:0,bottom:0,left:0},timeout:45_000,waitForFonts:true}));
  } finally {
    try { await browser?.close(); } finally { try {if(profile)await fs.rm(profile,{recursive:true,force:true});} finally {busy=false;} }
  }
}
