import {esc} from './brand/parts.ts';
export const CHATGPT_UPDATE_TITLE='Coming from ChatGPT';
export const CHATGPT_UPDATE_TEXT='ChatGPT is building a new tool. It would show a business how often ChatGPT mentions it and how many people click through. It is not out yet. We are watching for it every week. As soon as it opens, even as a test, we will set it up for your shop and add it to your report. Today we already track visits that come from ChatGPT to your website.';
const excluded=new Set(['lvdetailer','monochrome','monochrometattoo','colbern','colberncomm','evo','evosolution','wearecarcare','nvs','nvscustoms','curbside','curbsidedetail','davincidetail']);
export function seoReport(client:{name:string;seo?:boolean}):boolean{return client.seo!==false&&!/sample/i.test(client.name)&&!excluded.has(client.name.toLowerCase().replace(/[^a-z0-9]/g,''));}
export const chatgptUpdateHtml=()=>`<section id="coming-from-chatgpt" data-shared-update="chatgpt"><h2>${CHATGPT_UPDATE_TITLE}</h2><p>${esc(CHATGPT_UPDATE_TEXT)}</p></section>`;
