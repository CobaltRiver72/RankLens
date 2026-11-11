import fs from 'node:fs/promises';
import path from 'node:path';
if(!process.argv[2]||!process.argv[3])throw Error('Supply baseline and post-deployment approved capture directories.');
const [a,b]=await Promise.all(process.argv.slice(2,4).map(async d=>JSON.parse(await fs.readFile(path.join(d,'inventory.json'),'utf8'))));
const key=r=>`${r.client}:${r.month}`;const after=new Map(b.approved.map(r=>[key(r),r]));const differences=a.approved.flatMap(r=>{const now=after.get(key(r));return !now||now.sha256!==r.sha256?[{id:key(r),name:r.name,before:r.sha256,after:now?.sha256??null}]:[];});
console.log(JSON.stringify({baseline:a.approved.length,after:b.approved.length,unchanged:a.approved.length-differences.length,differences},null,2));if(differences.length)process.exitCode=1;
