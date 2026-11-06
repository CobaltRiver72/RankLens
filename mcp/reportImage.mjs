// Stored optional pictures must never hold a whole monthly report or fleet pass open.
export async function inlineReportImage(shot,{linkFor,fetchImpl=fetch,timeoutMs=10_000,maxBytes=2*1024*1024}={}){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
 const aborted=new Promise((_,reject)=>controller.signal.addEventListener('abort',()=>reject(Object.assign(new Error('Stored picture read timed out.'),{name:'AbortError'})),{once:true}));
 let reader;
 try{
  const link=await Promise.race([linkFor(shot.sha256),aborted]);
  const response=await Promise.race([fetchImpl(link.url,{signal:controller.signal}),aborted]);
  const type=response.headers.get('content-type')||'';
  if(!response.ok||!/^image\//i.test(type)||Number(response.headers.get('content-length')||0)>maxBytes)throw Error('Stored picture response is unavailable or too large.');
  reader=response.body?.getReader();if(!reader)throw Error('Stored picture has no body.');
  const chunks=[];let length=0;
  for(;;){const {value,done}=await Promise.race([reader.read(),aborted]);if(done)break;length+=value.byteLength;if(length>maxBytes)throw Error('Stored picture exceeds the report size limit.');chunks.push(Buffer.from(value));}
  if(!length)throw Error('Stored picture is empty.');
  return {shot:{...shot,dataUri:`data:${type};base64,${Buffer.concat(chunks).toString('base64')}`}};
 }catch(error){return {shot:null,reason:error.name==='AbortError'?'The saved picture could not be read within the report time limit.':'The saved picture could not be read as an image within the report size limit.'};}
 finally{clearTimeout(timer);controller.abort();if(reader)void reader.cancel().catch(()=>{});}
}
