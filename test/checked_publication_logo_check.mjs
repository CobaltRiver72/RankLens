import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {verifyCheckedStory,verifyLogoReference,validatedLogo,checkedPublicationOps,logoFromUrl} from '../mcp/tools/checkedPublicationLogo.mjs';
import {buildReport,renderReportHtml} from '../src/lib/report/monthly.ts';
import {publicationCampaigns,publisherLogoAssets} from '../src/lib/pr/publicationEvidence.ts';
import {controlUrl,judgeSyndication} from '../src/lib/pr/syndication.ts';
import {checkerStateOfRow,publicationStateOfRow} from '../src/lib/pr/syndicationRows.ts';
const now=Date.parse('2026-11-11T18:00:00Z'),url='https://newoutlet.example/story',logoUrl='https://newoutlet.example/logo.png';
const project={id:'c',name:'Client Shop',domain:'client.example'},release={id:'r',projectId:'c',month:'2026-10',status:'draft',headline:'Client Shop Opens New Service in Miami',body:'Original owner draft'};
const check={url,host:'newoutlet.example',statusCode:200,state:'link-missing',statusTrusted:true,checkedAt:now,linkPresent:false,control:{url:'https://newoutlet.example/fake',statusCode:404,verdict:'honest-404',checkedAt:now}};
const args={check,html:'<h1>Client Shop Opens New Service in Miami</h1><p>Client Shop story</p>',headline:release.headline,clientDomain:'client.example',clientName:'Client Shop'};
const proof=verifyCheckedStory(args);assert.equal(proof.kind,'automated-check');
assert.throws(()=>verifyCheckedStory({...args,html:'<h1>Different Client Shop Story</h1>'}),/did not match/);
assert.throws(()=>verifyCheckedStory({...args,html:`<h1>Unrelated story</h1><a>${release.headline}</a><p>Client Shop</p>`}),/did not match/,'navigation links do not prove story identity');
assert.throws(()=>verifyCheckedStory({...args,check:{...check,statusCode:404,state:'gone'}}),/gone/);
assert.throws(()=>verifyCheckedStory({...args,check:{...check,state:'suspect-soft-404',statusTrusted:false}}),/could not be verified/);
assert.throws(()=>verifyCheckedStory({...args,check:{...check,state:'suspect-soft-404',statusTrusted:false,control:{verdict:'soft-200',statusCode:200,note:'The control returned 200.'}},html:'<title>Example public page</title>'}),/page status 200; state suspect-soft-404; status trusted false; control soft-200 \(200\).*page title Example public page/);
assert.throws(()=>verifyCheckedStory({...args,check:{...check,statusCode:429,state:'blocked'}}),/existing dated owner confirmation/);
assert.equal(verifyCheckedStory({...args,check:{...check,statusCode:429,state:'blocked'},priorOwnerEvidence:{recordedOn:'2026-11-10',note:'Owner confirmed the exact page.'}}).kind,'owner-confirmed');
assert.equal(verifyCheckedStory({...args,check:{...check,state:'live',statusTrusted:false,linkPresent:true,control:{verdict:'blocked',statusCode:429}}}).kind,'automated-check');

const control={controlUrl:controlUrl(url),verdict:'soft-redirect',statusCode:200,finalUrl:url,checkedAt:now};
const verdict=judgeSyndication({statusCode:200,linkPresent:true,control,finalUrl:url,url});
assert.equal(verdict.state,'live-unverified');assert.equal(verdict.statusTrusted,false);
const canonicalCheck={...check,...verdict,linkPresent:true,finalUrl:url,control};
assert.equal(verifyCheckedStory({...args,check:canonicalCheck,html:`<html><head><title>${release.headline}</title></head><body><h1>${release.headline}</h1><p>Client Shop offers the service.</p></body></html>`}).kind,'automated-check');
assert.throws(()=>verifyCheckedStory({...args,check:{...canonicalCheck,control:{...control,verdict:'soft-200',finalUrl:undefined}}}),/could not be verified/);
assert.throws(()=>verifyCheckedStory({...args,check:{...canonicalCheck,control:{...control,finalUrl:'https://newoutlet.example/'}}}),/could not be verified/);
assert.throws(()=>verifyCheckedStory({...args,check:{...canonicalCheck,finalUrl:'https://newoutlet.example/other'}}),/could not be verified/);
assert.throws(()=>verifyCheckedStory({...args,check:canonicalCheck,html:'<h1>Different Client Shop story</h1><p>Client Shop</p>'}),/did not match/);
assert.throws(()=>verifyCheckedStory({...args,check:canonicalCheck,html:`<h1>${release.headline}</h1><p>Unrelated story with no client identity.</p>`}),/article body/);
assert.throws(()=>verifyCheckedStory({...args,check:{...canonicalCheck,state:'gone',statusCode:404}}),/gone/);
assert.equal(verifyLogoReference('<header><img src="/logo.png"></header>',url,logoUrl),true);assert.equal(verifyLogoReference('<article><img src="/logo.png"></article>',url,logoUrl),false);assert.equal(verifyLogoReference('<header><img src="/other.png"></header>',url,logoUrl),false);
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/zq8AAAAASUVORK5CYII=','base64'),logo=validatedLogo(png);assert.throws(()=>validatedLogo(Buffer.from('<svg>')),/PNG/);assert.throws(()=>validatedLogo(png.subarray(0,8)),/dimensions/);
const fetched=await logoFromUrl(logoUrl,'newoutlet.example',async()=>({status:200,url:logoUrl,arrayBuffer:async()=>png}),async()=>{});assert.equal(fetched.sha256,logo.sha256);
await assert.rejects(()=>logoFromUrl('https://wrong.example/logo.png','newoutlet.example',async()=>{}),/publisher host/);
const tables={project:[project],prRelease:[release],syndication:[]};const input={releaseId:'r',releaseFingerprint:crypto.createHash('sha256').update(JSON.stringify(release)).digest('hex'),clientDomain:'client.example',clientName:'Client Shop',url,outlet:'New Outlet',logo:{host:'newoutlet.example',background:'dark',...logo},logoOrigin:{sourceType:'official-url',sourceUrl:logoUrl},check,proof};
const canonicalOps=checkedPublicationOps(tables,'c',{...input,check:canonicalCheck},now);assert.equal(checkerStateOfRow(canonicalOps[0].row),'live-unverified');assert.equal(publicationStateOfRow(canonicalOps[0].row,'2026-11-11').state,'live');assert.equal(canonicalOps[0].row.verifiable,false);assert.equal(canonicalOps[0].row.linkPresent,true);
const before=JSON.stringify(tables),ops=checkedPublicationOps(tables,'c',input,now);assert.equal(JSON.stringify(tables),before,'preview is read only');assert.equal(ops.length,1);assert.equal(ops[0].table,'syndication');
const saved={project:[project],prRelease:[release],syndication:[ops[0].row]};assert.equal(publisherLogoAssets(saved.syndication).get('newoutlet.example').sha256,logo.sha256);const campaign=publicationCampaigns('c',null,'2026-11-11',saved.prRelease,saved.syndication)[0];assert.equal(campaign.placements[0].url,url);assert.equal(campaign.placements[0].logoAsset.sha256,logo.sha256);assert.equal(campaign.placements[0].verifiedLogo.key,'stored:newoutlet.example');assert.equal(campaign.placements[0].verifiedLogo.background,'dark');assert.equal(campaign.campaignMonth,'2026-10');
const report=buildReport({client:project,month:'2026-10',today:'2026-11-11',gsc:null,work:[],links:[],prReleases:saved.prRelease,syndication:saved.syndication,issues:[]});const html=renderReportHtml(report);assert.ok(html.includes(logo.dataUri),'the checked new outlet renders its host-bound shared logo');assert.ok(html.includes(url));
const otherRelease={...saved.prRelease[0],id:'other-r',projectId:'other'},otherRow={...saved.syndication[0],id:'other-row',projectId:'other',prReleaseId:'other-r',url:'https://newoutlet.example/other',publisherLogo:undefined};const other=publicationCampaigns('other',null,'2026-11-11',[otherRelease],[...saved.syndication,otherRow]);assert.equal(other[0].placements[0].verifiedLogo.key,'stored:newoutlet.example','the saved logo is shared across clients');
assert.throws(()=>checkedPublicationOps({...tables,prRelease:[{...release,headline:'Changed'}]},'c',input,now),/changed after the preview/);
assert.throws(()=>checkedPublicationOps({...tables,syndication:[ops[0].row]},'c',input,now),/already recorded/);
assert.throws(()=>checkedPublicationOps({...tables,syndication:[{...ops[0].row,id:'other',publisherLogo:{...ops[0].row.publisherLogo,sha256:'f'.repeat(64)}}]},'c',input,now),/different logo/);
console.log('checked_publication_logo_check: text-only exact story, missing backlink, blocked/gone/soft404/wrong, image validation, atomic preview, shared asset and conflicts passed');

// Exercise the registered workflow with in-memory vault and network substitutes.
const {createCheckedPublicationLogoHandler}=await import('../mcp/tools/checkedPublicationLogo.mjs');
let memory=structuredClone(tables),writes=0;
const run=createCheckedPublicationLogoHandler({resolveProjectFn:async()=>project,readTablesFn:async()=>({tables:structuredClone(memory)}),writeTablesFn:async(_names,make)=>{const {ops}=make(structuredClone(memory));writes++;for(const op of ops){const rows=memory[op.table];const at=rows.findIndex(r=>r.id===op.row.id);if(at<0)rows.push(op.row);else rows[at]=op.row;}return {wrote:true,refused:[]};},clockNow:()=>now,nowMs:()=>now,fetcherFactory:()=>async()=>{throw Error('Unexpected network');},checkBatch:async(_urls,opts)=>{await opts.checkLink(url,'client.example',{});return [check];},checkDetailed:async()=>({result:check,html:args.html}),decodeLogo:async()=>{},readLogo:async()=>logo});
const request={project:'c',releaseId:'r',url,outlet:'New Outlet',logoDataUri:logo.dataUri,ownerLogoConfirmed:true,logoProvenance:'Provided by the owner',logoBackground:'dark'};
const preview=await run({...request,dryRun:true});assert.equal(writes,0);assert.ok(preview.previewToken);
await assert.rejects(()=>run({...request,outlet:'Different',dryRun:false,previewToken:preview.previewToken}),/Preview this exact/);assert.equal(writes,0);
const result=await run({...request,dryRun:false,previewToken:preview.previewToken});assert.equal(result.dryRun,false);assert.equal(writes,1);assert.equal(memory.syndication.length,1);assert.equal(memory.prRelease[0].body,release.body);
await assert.rejects(()=>run({...request,dryRun:false,previewToken:preview.previewToken}),/Preview this exact/);
console.log('Combined workflow: read-only preview, exact token, one atomic write and replay protection passed');

// The real vault patch rejects a deleted URL. With exactly one operation it
// cannot leave publication evidence on the release after that refusal.
const {applyPatch,validateOps}=await import('../server/vaultPatch.mjs');
const tombstoned={...tables,'~tombstones':[{t:'syndication',k:ops[0].row.id,at:now}]};
const patch=validateOps({ops:ops.map(op=>({...op,keyPath:'id'}))});
const rejected=applyPatch(Buffer.from(JSON.stringify(tombstoned)),patch);
assert.equal(rejected.buf,null);assert.equal(rejected.results.length,1);assert.equal(rejected.results[0].status,'refused-deleted');
assert.deepEqual(tombstoned.prRelease[0],release);assert.equal(publicationCampaigns('c',null,'2026-11-11',tombstoned.prRelease,tombstoned.syndication).length,0);
assert.equal(publicationCampaigns('c',null,'2026-11-11',[release],[ops[0].row])[0].placements[0].url,url,'row evidence makes the checked story selectable without release mutation');
console.log('Vault tombstone: single refused op leaves release and publication unchanged; row evidence independently displays: PASS');
// A structurally plausible but corrupt image must fail decoding before a token or write.
let attemptedDecode=false;
const rejectCorrupt=createCheckedPublicationLogoHandler({resolveProjectFn:async()=>project,readTablesFn:async()=>({tables:structuredClone(tables)}),clockNow:()=>now,nowMs:()=>now,fetcherFactory:()=>async()=>{throw Error('Unexpected network');},checkBatch:async(_u,opts)=>{await opts.checkLink(url,'client.example',{});return [check];},checkDetailed:async()=>({result:check,html:args.html}),decodeLogo:async()=>{attemptedDecode=true;throw Error('Logo image is corrupt or could not be decoded.');}});
await assert.rejects(()=>rejectCorrupt({...request,logoDataUri:'data:image/png;base64,'+png.subarray(0,24).toString('base64'),dryRun:true}),/corrupt/);assert.equal(attemptedDecode,true);
console.log('Image preview: bad dimensions and decoder rejection prevent saving: PASS');
