// Preview-first story check plus shared publisher logo, in one vault patch.
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {launchOptions} from '../../server/reportPdf.mjs';
import {z} from 'zod';
import {safeFetch} from '../../companion/net.mjs';
import {createGuardedFetch} from '../../server/placementMonitor.mjs';
import {assertPublicUrl,checkSyndicationBatch} from '../../server/syndication.mjs';
import {checkPlacementDetailed} from '../../src/lib/placement/checkPlacement.ts';
import {normalizeSyndicationUrl,controlUrl} from '../../src/lib/pr/syndication.ts';
import {rowFromCheck,syndicationId} from '../../src/lib/pr/syndicationRows.ts';
import {projectDomain} from '../../src/lib/projectDomain.ts';
import {validPublicationDay} from '../../src/lib/pr/publicationEvidence.ts';
import {readTables,writeTables,CLAUDE,clock} from '../vaultWrite.mjs';
import {PROJECT,guarded,json,resolveProject,projectRef} from '../toolkit.mjs';
const day=ms=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms));
const host=url=>new URL(url).hostname.toLowerCase().replace(/^www\./,'');
const normalized=s=>String(s??'').toLowerCase().replace(/&amp;/g,' and ').replace(/[^a-z0-9]+/g,' ').trim();
export function verifyCheckedStory({check,html,headline,clientDomain,clientName,priorOwnerEvidence}) {
 if(!check || check.skipped || check.state==='gone' || check.statusCode===404 || check.statusCode===410)throw Error('The page is gone or the check did not finish.');
 if(check.finalUrl && host(check.finalUrl)!==host(check.url))throw Error('The story redirected to another publisher; review the correct URL and logo.');
 if([401,403,429].includes(check.statusCode) || check.state==='blocked') {
  if(!priorOwnerEvidence?.note || !priorOwnerEvidence?.recordedOn)throw Error('The checker was blocked. An existing dated owner confirmation of this exact story is required.');
  return {kind:'owner-confirmed',note:priorOwnerEvidence.note};
 }
 // Some publishers identify an article by its numeric parent path and redirect
 // the deliberately nonexistent sibling slug back to that very article. The
 // raw backlink judgement stays unverified; article identity is checked below.
 const sameExactPage=(a,b)=>{try{const x=new URL(a),y=new URL(b);return x.protocol===y.protocol&&x.host===y.host&&x.pathname.replace(/\/+$/,'')===y.pathname.replace(/\/+$/,'')&&x.search===y.search;}catch{return false;}};
 const canonicalControl=check.control?.verdict==='soft-redirect' && check.control?.statusCode>=200 && check.control?.statusCode<300 && ['live-unverified','suspect-soft-404'].includes(check.state) && sameExactPage(check.finalUrl??check.url,check.url) && sameExactPage(check.control.controlUrl,controlUrl(check.url)) && sameExactPage(check.control.finalUrl,check.url);
 if(check.statusCode==null || check.statusCode<200 || check.statusCode>=300 || (!canonicalControl && (!['live','link-missing'].includes(check.state) || (!check.statusTrusted && !(check.state==='live' && check.control?.verdict==='blocked' && check.control?.statusCode===429))))) {
  const title=String(html??'').match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,180);
  const facts=[`page status ${check.statusCode??'unavailable'}`,`state ${check.state??'unknown'}`,`status trusted ${!!check.statusTrusted}`,`control ${check.control?.verdict??'unavailable'} (${check.control?.statusCode??'no status'})`,...(check.error?[`page error ${String(check.error).slice(0,180)}`]:[]),...(check.control?.note?[`control note ${String(check.control.note).slice(0,180)}`]:[]),...(title?[`page title ${title}`]:[])];
  throw Error(`The URL could not be verified as a live story. ${facts.join('; ')}.`);
 }
 const text=normalized(String(html).replace(/<script\b[\s\S]*?<\/script>/gi,' ').replace(/<style\b[\s\S]*?<\/style>/gi,' ').replace(/<[^>]*>/g,' '));
 const title=normalized(headline),domain=String(clientDomain??'').toLowerCase();
 const headings=[...String(html).matchAll(/<(?:h1|title)\b[^>]*>([\s\S]*?)<\/(?:h1|title)>/gi)].map(m=>normalized(m[1].replace(/<[^>]*>/g,' ')));
 const name=normalized(clientName);
 if(title.length<20 || !headings.some(h=>h.includes(title)) || !text.includes(title) || !(String(html).toLowerCase().includes(domain)||(name.length>=5&&text.includes(name))))throw Error('The page did not match the saved release headline and client.');
 if(canonicalControl){
  const body=String(html).replace(/<(?:head|header|nav|footer|script|style)\b[^>]*>[\s\S]*?<\/(?:head|header|nav|footer|script|style)>/gi,' ');
  const h1=[...body.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(m=>normalized(m[1].replace(/<[^>]*>/g,' ')));
  const articleBody=body.replace(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi,' ');
  const bodyText=normalized(articleBody.replace(/<[^>]*>/g,' '));
  if(!h1.some(h=>h===title) || !(articleBody.toLowerCase().includes(domain)||(name.length>=5&&bodyText.includes(name))))throw Error('The canonical article body did not match the saved release headline and client.');
 }
 return {kind:'automated-check',note:'Checked the saved release headline and client on the live story.'};
}
/** The image must actually appear as the publisher’s logo/header, not any image on its host. */
export function verifyLogoReference(html,pageUrl,logoUrl) {
 let wanted;try{wanted=new URL(logoUrl).href;}catch{return false;}
 const tags=[...String(html??'').matchAll(/<img\b[^>]*>/gi)];
 return tags.some(match=>{const tag=match[0],src=/\b(?:src|data-src)=["']([^"']+)["']/i.exec(tag)?.[1];if(!src)return false;
  let actual;try{actual=new URL(src.replace(/&amp;/g,'&'),pageUrl).href;}catch{return false;}if(actual!==wanted)return false;
  const before=String(html).slice(0,match.index),open=before.toLowerCase().lastIndexOf('<header'),close=before.toLowerCase().lastIndexOf('</header>');
  const marker=[...tag.matchAll(/\b(?:class|alt|id)=["']([^"']+)["']/gi)].map(m=>m[1]).join(' ');
  return open>close||/\b(?:logo|brand|masthead)\b/i.test(marker);
 });
}
export function validatedLogo(bytes) {
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>512*1024)throw Error('Logo must be a PNG, JPEG or WebP under 512 KB.');
 const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 const jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 const webp=bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
 const mime=png?'image/png':jpeg?'image/jpeg':webp?'image/webp':null;
 if(!mime)throw Error('Logo bytes must be PNG, JPEG or WebP.');
 const dimensions=imageDimensions(bytes,mime);
 if(!dimensions || dimensions.width<1 || dimensions.height<1 || dimensions.width>4096 || dimensions.height>4096 || dimensions.width*dimensions.height>8_000_000)throw Error('Logo has invalid or excessive image dimensions.');
 return {mime,dataUri:`data:${mime};base64,${bytes.toString('base64')}`,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
}
// Read dimensions before decoding, so small compressed files cannot expand without a bound.
function imageDimensions(b,mime) {
 if(mime==='image/png')return b.length>=24 && b.readUInt32BE(8)===13 && b.toString('ascii',12,16)==='IHDR'?{width:b.readUInt32BE(16),height:b.readUInt32BE(20)}:null;
 if(mime==='image/jpeg') {
  let i=2;while(i+4<=b.length){if(b[i++]!==0xff)return null;while(b[i]===0xff)i++;const marker=b[i++];if(marker===0xd9||marker===0xda)return null;if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;if(i+2>b.length)return null;const size=b.readUInt16BE(i);if(size<2||i+size>b.length)return null;if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker))return size>=7?{height:b.readUInt16BE(i+3),width:b.readUInt16BE(i+5)}:null;i+=size;}return null;
 }
 if(b.length<30||b.readUInt32LE(4)+8!==b.length)return null;
 const kind=b.toString('ascii',12,16);
 if(kind==='VP8X')return {width:1+b.readUIntLE(24,3),height:1+b.readUIntLE(27,3)};
 if(kind==='VP8L' && b[20]===0x2f){const bits=b.readUInt32LE(21);return {width:(bits&0x3fff)+1,height:((bits>>>14)&0x3fff)+1};}
 if(kind==='VP8 ' && b[23]===0x9d&&b[24]===0x01&&b[25]===0x2a)return {width:b.readUInt16LE(26)&0x3fff,height:b.readUInt16LE(28)&0x3fff};
 return null;
}
/** Decode with the same browser family used for report PDFs; refuse on any failure. */
export async function decodeLogoImage(logo) {
 const puppeteer=createRequire(import.meta.url)('puppeteer-core');let browser;
 try {
  const options=await launchOptions();browser=await puppeteer.launch({...options,pipe:true,timeout:30_000,protocolTimeout:30_000});
  const page=await browser.newPage();await page.setRequestInterception(true);
  page.on('request',req=>/^data:|^about:/.test(req.url())?void req.continue():void req.abort());
  const ok=await page.evaluate(async data=>{try{const image=new Image();image.src=data;await image.decode();return image.naturalWidth>0&&image.naturalHeight>0;}catch{return false;}},logo.dataUri);
  if(!ok)throw Error('Logo image is corrupt or could not be decoded.');
 } catch(error) {throw new Error(`Logo image validation failed: ${error?.message??error}`);}
 finally {if(browser)await browser.close();}
}
export async function logoFromUrl(url,outletHost,fetcher=safeFetch,guard=assertPublicUrl){
 if(!/^https:\/\//i.test(url)||host(url)!==outletHost)throw Error('The official logo URL must use HTTPS on the exact publisher host.');
 if(process.env.RANKLENS_ALLOW_PRIVATE_FETCH==='1')throw Error('Public URL guarding must be enabled before checking a publisher logo.');
 await guard(url);
 const res=await fetcher(url,{redirect:'follow',timeoutMs:20000,maxBytes:512*1024});if(res.status!==200||host(res.url)!==outletHost||!/^https:\/\//i.test(res.url))throw Error('The official logo did not load from the publisher host.');
 return validatedLogo(Buffer.from(await res.arrayBuffer()));
}
/** Strictly one record per source URL; existing evidence/logo is never overwritten. */
export function checkedPublicationOps(t,projectId,input,now){
 const release=(t.prRelease??[]).find(r=>r.id===input.releaseId&&r.projectId===projectId);if(!release)throw Error('Release does not belong to this client.');
 if(input.releaseFingerprint!==crypto.createHash('sha256').update(JSON.stringify(release)).digest('hex'))throw Error('The release changed after the preview. Preview again.');
 const project=(t.project??[]).find(p=>p.id===projectId&&!p.trashedAt&&!p.deletedAt);if(!project||projectDomain(project)!==input.clientDomain||project.name!==input.clientName)throw Error('The client or its domain changed after the preview. Preview again.');
 if(release.month>day(now).slice(0,7) || release.publicationEvidence?.recordedOn>day(now) || release.publicationEvidence?.publishedOn>day(now))throw Error('Future publication evidence cannot be used.');
 const url=normalizeSyndicationUrl(input.url);if(!url||host(url)!==input.logo.host)throw Error('The publisher host does not match the checked URL.');
 const prior=(t.syndication??[]).find(r=>r.id===syndicationId(release.id,url));
 if(input.priorFingerprint!==undefined && input.priorFingerprint!==crypto.createHash('sha256').update(JSON.stringify(prior??null)).digest('hex'))throw Error('The publication evidence changed after the preview. Preview again.');
 if(prior && !(input.proof.kind==='owner-confirmed' && prior.publicationEvidence?.status==='published' && prior.publicationEvidence?.evidenceType==='owner-confirmed'))throw Error('That publication URL is already recorded; preserve its existing evidence and use the report picker.');
 if(prior?.outletName && prior.outletName!==input.outlet)throw Error('The stored outlet name differs; review the existing record.');
 for(const row of t.syndication??[]){const asset=row.publisherLogo;if(asset?.host===input.logo.host&&asset.sha256!==input.logo.sha256)throw Error('A different logo is already saved for this domain; review it before changing the library.');}
 const row=rowFromCheck(input.check,{projectId,prReleaseId:release.id,actor:CLAUDE,now,evidence:input.proof.note},prior);
 row.outletName=input.outlet;row.publicationStatus='published';row.publicationEvidence=prior?.publicationEvidence??{status:'published',evidenceType:input.proof.kind,recordedOn:day(now),note:input.proof.note};
 row.publisherLogo={...input.logo,...input.logoOrigin,verifiedAt:now};
 return [{op:'put',table:'syndication',row}];
}
export function createCheckedPublicationLogoHandler({resolveProjectFn=resolveProject,readTablesFn=readTables,writeTablesFn=writeTables,clockNow=()=>clock().now,nowMs=Date.now,fetcherFactory=()=>createGuardedFetch({assertPublic:assertPublicUrl}),checkBatch=checkSyndicationBatch,checkDetailed=checkPlacementDetailed,readLogo=logoFromUrl,decodeLogo=decodeLogoImage}={}) {
 const previews=new Map();
 return async args=>{
  const p=await resolveProjectFn(args.project),url=normalizeSyndicationUrl(args.url);if(!url||/(^|\.)abnewswire\.com$/i.test(host(url)))throw Error('Use a publisher story URL, not the distribution service.');
  if(!!args.logoUrl===!!args.logoDataUri)throw Error('Give exactly one official logo URL or owner-supplied image.');
  if(args.logoDataUri&&(!args.ownerLogoConfirmed||!args.logoProvenance?.trim()))throw Error('An owner-supplied logo needs explicit confirmation and provenance.');
  const state=await readTablesFn(['project','prRelease','syndication']);const release=(state.tables.prRelease??[]).find(r=>r.id===args.releaseId&&r.projectId===p.id);if(!release)throw Error('Release does not belong to this client.');
  const domain=projectDomain(p),headline=release.publicationEvidence?.publicHeadline??release.headline;if(!domain||!headline)throw Error('The client domain and saved release headline are required.');
  const signature=crypto.createHash('sha256').update(JSON.stringify({client:p.id,releaseId:args.releaseId,url,outlet:args.outlet,logoUrl:args.logoUrl??null,logoDataHash:args.logoDataUri?crypto.createHash('sha256').update(args.logoDataUri).digest('hex'):null,ownerLogoConfirmed:!!args.ownerLogoConfirmed,logoProvenance:args.logoProvenance??null,logoBackground:args.logoBackground})).digest('hex');
  let preview;
  if(args.dryRun){
   const fetcher=fetcherFactory();let detail;
   const [check]=await checkBatch([url],{clientDomain:domain,checkLink:async(u,d,o)=>{detail=await checkDetailed(u,d,{...o,fetchImpl:fetcher});return detail.result;},guard:assertPublicUrl});
   const prior=(state.tables.syndication??[]).find(r=>r.id===syndicationId(release.id,url));
   const ev=prior?.publicationEvidence,priorOwnerEvidence=ev?.status==='published'&&ev.evidenceType==='owner-confirmed'&&validPublicationDay(ev.recordedOn)&&ev.recordedOn<=day(clockNow())?ev:null;
   const proof=verifyCheckedStory({check,html:detail?.html,headline,clientDomain:domain,clientName:p.name,priorOwnerEvidence});
   const match=args.logoDataUri?.match(/^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
   if(args.logoDataUri&&!match)throw Error('Owner image must be a PNG, JPEG or WebP data URI.');
   if(args.logoUrl&&!verifyLogoReference(detail?.html,url,args.logoUrl)){
    const homeUrl=`https://${host(url)}/`,home=await fetcher(homeUrl,{signal:AbortSignal.timeout(20000)});
    if(home.status!==200||!/^https:\/\//i.test(home.url)||host(home.url)!==host(url)||!verifyLogoReference(await home.text(),home.url,args.logoUrl))throw Error('The image was not verified as the publisher’s header or logo.');
   }
   const logo=args.logoUrl?await readLogo(args.logoUrl,host(url)):validatedLogo(Buffer.from(match[1],'base64'));await decodeLogo(logo);const checkedAt=clockNow();
   const logoOrigin=args.logoUrl?{sourceType:'official-url',sourceUrl:args.logoUrl}:{sourceType:'owner-file',provenance:args.logoProvenance.trim()};
   const input={releaseId:args.releaseId,priorFingerprint:crypto.createHash('sha256').update(JSON.stringify(prior??null)).digest('hex'),releaseFingerprint:crypto.createHash('sha256').update(JSON.stringify(release)).digest('hex'),clientDomain:domain,clientName:p.name,url,outlet:args.outlet,logo:{host:host(url),background:args.logoBackground,...logo},logoOrigin,check,proof};
   checkedPublicationOps(state.tables,p.id,input,checkedAt);
   const token=crypto.randomUUID();previews.set(token,{signature,input,expires:nowMs()+15*60_000});
   return {project:projectRef(p),dryRun:true,previewToken:token,releaseId:args.releaseId,url,outlet:args.outlet,story:proof.kind,checkerState:check.state,logo:{host:host(url),sha256:logo.sha256,...logoOrigin},note:'No records were written.'};
  }
  preview=previews.get(args.previewToken);if(!preview||preview.signature!==signature||preview.expires<=nowMs())throw Error('Preview this exact story and logo again before saving.');
  const result=await writeTablesFn(['project','prRelease','syndication'],t=>({ops:checkedPublicationOps(t,p.id,preview.input,clockNow())}),{dryRun:false});
  if(!result.wrote||result.refused?.length)throw Error('The publication and logo were not saved; review the vault result.');previews.delete(args.previewToken);
  return {project:projectRef(p),dryRun:false,releaseId:args.releaseId,url,outlet:args.outlet,story:preview.input.proof.kind,logo:{host:preview.input.logo.host,sha256:preview.input.logo.sha256},note:'The publication and shared publisher logo were recorded together. Nothing was approved, published or sent.'};
 };
}
export function registerCheckedPublicationLogoTool(server){
 const run=createCheckedPublicationLogoHandler();
 server.registerTool('add_checked_publication_with_logo',{title:'Check a publication and add its publisher logo',description:'Preview by default. Check one actual story against the saved release and client, use an official same-host PNG/JPEG/WebP logo URL or an explicitly owner-provided image, and preview one atomic saved publication plus shared logo. Gone/wrong stories are refused. A blocked story requires existing dated owner confirmation for the exact URL; no logo is publication evidence. This performs free public URL reads, never approves, publishes or sends. Apply only with the exact fresh preview token.',inputSchema:{project:PROJECT,releaseId:z.string().min(1),url:z.string().url(),outlet:z.string().min(1).max(200),logoUrl:z.string().url().optional(),logoDataUri:z.string().max(700000).optional(),ownerLogoConfirmed:z.boolean().optional(),logoProvenance:z.string().max(1000).optional(),logoBackground:z.enum(['light','dark']).default('light'),dryRun:z.boolean().default(true),previewToken:z.string().optional()}},guarded(async args=>json(await run(args))));
}
