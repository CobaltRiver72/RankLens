// Render existing, isolated local HTML previews through RankLens's PDF engine. No source or account reads.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {reportPdf} from '../server/reportPdf.mjs';
const dir=path.resolve(process.argv[2]||'client-data/reporting-v3-preview');
const outputs=[];
for(const month of ['2026-10','2026-11'])for(const mode of ['automatic','retained']){
 const stem=`407-Sunset-Customs-${month}-${mode}`;
 const inputHtml=month==='2026-10'&&mode==='retained'&&process.env.RANKLENS_CURRENT_RETAINED_HTML?path.resolve(process.env.RANKLENS_CURRENT_RETAINED_HTML):path.join(dir,stem+'.html');
 const html=await fs.readFile(inputHtml,'utf8');
 const pdf=await reportPdf(html);
 const output=inputHtml.replace(/\.html$/,'.pdf');
 await fs.writeFile(output,pdf);outputs.push({month,mode,inputHtml,path:output,bytes:pdf.length,htmlSha256:crypto.createHash('sha256').update(html).digest('hex'),pdfSha256:crypto.createHash('sha256').update(pdf).digest('hex')});
 console.log(JSON.stringify(outputs.at(-1)));
}
await fs.writeFile(path.join(dir,'pdf-preview-manifest.json'),JSON.stringify({localOnly:true,source:'existing local HTML previews',outputs},null,2));
