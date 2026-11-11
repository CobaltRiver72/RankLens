// Compare pre/post read-only captures. Records must remain; changed records are review candidates.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
if(!process.argv[2]||!process.argv[3])throw Error('Supply baseline and post-deployment capture directories.');
const [a,b]=await Promise.all(process.argv.slice(2,4).map(async d=>JSON.parse(await fs.readFile(path.join(d,'tables.json'),'utf8')).tables));
const names=['LVDetailer','Colbern Comm','Monochrome Tattoo','407 Sunset Customs','NVS Customs','EVO Solution','Portland Window Tinting ENM','Acme Plumbing (Sample)','WeAreCarCare'];
const hash=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');const rows=names.map(name=>{const before=a.project.find(p=>p.name===name),after=before&&b.project.find(p=>p.id===before.id);const oldWork=(a.workItem||[]).filter(w=>w.projectId===before?.id);const newWork=new Map((b.workItem||[]).filter(w=>w.projectId===before?.id).map(w=>[w.id,w]));return {name,id:before?.id??null,projectRetained:!!after,workBefore:oldWork.length,workMissing:oldWork.filter(w=>!newWork.has(w.id)).map(w=>w.id),workChanged:oldWork.filter(w=>newWork.has(w.id)&&hash(w)!==hash(newWork.get(w.id))).map(w=>w.id)};});
console.log(JSON.stringify({rows,missing:rows.reduce((n,r)=>n+(!r.projectRetained?1:0)+r.workMissing.length,0)},null,2));if(rows.some(r=>!r.projectRetained||r.workMissing.length))process.exitCode=1;
