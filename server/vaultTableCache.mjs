import fs from 'node:fs/promises';
import {scanVault} from './vaultScan.mjs';

// Serialized JSON only: callers cannot mutate cached rows. Never retain large vault tables.
// The byte budget counts two bytes per character, conservatively covering V8 strings.
export function createVaultTableCache({file, allowed, maxBytes=16*1024*1024, maxTableBytes=4*1024*1024, log=console}) {
  let version=null, entries=new Map(), oversized=new Set(), bytes=0, active=null, generation=0;
  const stats={scans:0,hits:0};
  let loggedVersion=null;
  const loggedTables=new Set();
  const clear=()=>{generation++;version=null;entries.clear();oversized.clear();bytes=0;};
  const identity=s=>[s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(':');
  async function read(names) {
    if(!names.every(n=>allowed.has(n)))return null;
    if(active){await active;return read(names);}
    const fh=await fs.open(file,'r');
    try {
      const st=await fh.stat(), key=identity(st);
      // Another request may have started a scan while this open/stat was pending.
      if(active){await active;return read(names);}
      if(version!==key){clear();version=key;}
      if(names.some(n=>oversized.has(n)))return null;
      const missing=names.filter(n=>!entries.has(n));
      if(missing.length){
        const epoch=generation;
        active=(async()=>{
          stats.scans++;
          const rows=new Map(missing.map(n=>[n,{parts:[],size:4}]));
          // Keep counting after dropping row strings, so bypass logs report the full table size.
          const sizes=new Map(missing.map(n=>[n,{jsonBytes:2,estimatedBytes:4,count:0}]));
          let retained=0;
          const tooLarge=new Set();
          await scanVault('',{source:fh.createReadStream({autoClose:false,highWaterMark:1024*1024}),extract:missing,strip:[],onRow:(name,json)=>{
            const measured=sizes.get(name), comma=measured.count++?1:0;
            measured.jsonBytes+=Buffer.byteLength(json)+comma;
            measured.estimatedBytes+=(json.length+comma)*2;
            const row=rows.get(name);if(!row)return;
            const size=(json.length+1)*2;
            if(row.size+size>maxTableBytes || retained+size>maxBytes){
              retained-=row.size-4;rows.delete(name);tooLarge.add(name);return;
            }
            row.parts.push(json);row.size+=size;retained+=size;
          }});
          // External in-place edits cannot produce a cache entry spanning two versions.
          if(identity(await fs.stat(file))!==key || epoch!==generation)return;
          if(loggedVersion!==key){loggedVersion=key;loggedTables.clear();}
          for(const name of tooLarge){
            oversized.add(name);
            if(!loggedTables.has(name)){
              loggedTables.add(name);
              const {jsonBytes,estimatedBytes}=sizes.get(name);
              log.warn?.(`[vault] table cache bypass: ${name}; JSON ${jsonBytes} bytes; estimated string memory ${estimatedBytes} bytes; per-table budget ${maxTableBytes} bytes; total budget ${maxBytes} bytes; version ${key}`);
            }
          }
          for(const [name,row] of rows){
            const json=`[${row.parts.join(',')}]`, size=json.length*2;
            while(bytes+size>maxBytes && entries.size){const oldest=entries.keys().next().value;bytes-=entries.get(oldest).length*2;entries.delete(oldest);}
            if(size<=maxBytes){entries.set(name,json);bytes+=size;}
          }
        })();
        try {await active;} finally {active=null;}
      } else stats.hits++;
      if(version!==key || !names.every(n=>entries.has(n)))return null;
      const tables=names.map(n=>`${JSON.stringify(n)}:${entries.get(n)}`).join(',');
      return `{"ok":true,"mtimeMs":${st.mtimeMs},"tables":{${tables}}}`;
    } finally {await fh.close().catch(()=>{});}
  }
  return {read,clear,stats:()=>({...stats,bytes,entries:entries.size})};
}
