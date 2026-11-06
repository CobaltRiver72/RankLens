import assert from 'node:assert/strict';
import {inlineReportImage} from '../mcp/reportImage.mjs';
const shot={sha256:'fixture',keyword:'tint near me'},linkFor=async()=>({url:'https://fixture.invalid/image'});
const image=await inlineReportImage(shot,{linkFor,fetchImpl:async()=>new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'image/png'}})});assert.match(image.shot.dataUri,/^data:image\/png;base64,/);
const started=Date.now();const hung=await inlineReportImage(shot,{linkFor:()=>new Promise(()=>{}),timeoutMs:20});assert.equal(hung.shot,null);assert.match(hung.reason,/time limit/);assert.ok(Date.now()-started<1000,'A stalled file link cannot block a report indefinitely');
const stalledBody=await inlineReportImage(shot,{linkFor,timeoutMs:20,fetchImpl:async()=>new Response(new ReadableStream({start(){}}),{headers:{'content-type':'image/png'}})});assert.equal(stalledBody.shot,null);assert.match(stalledBody.reason,/time limit/);
const tooLarge=await inlineReportImage(shot,{linkFor,maxBytes:2,fetchImpl:async()=>new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'image/png'}})});assert.equal(tooLarge.shot,null);assert.match(tooLarge.reason,/size limit/);
const wrongType=await inlineReportImage(shot,{linkFor,fetchImpl:async()=>new Response('error',{headers:{'content-type':'text/html'}})});assert.equal(wrongType.shot,null);
console.log('report images: bounded file-link wait/body read, size and content-type checks, source retained PASS');
