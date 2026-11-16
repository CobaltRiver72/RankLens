// Every piece of report copy is addressable. Operates only on our generated HTML;
// replacements are escaped text with a tiny bold/list format, never arbitrary HTML.
import { esc } from "./brand/parts.ts";
import { cloudPriority } from "./cloudWords.ts";
export interface ContentEdit { text?: string; hidden?: boolean; auto?: boolean }
export type ContentEdits = Record<string, ContentEdit>;
export type ContentPatch = Record<string, ContentEdit | null>;
/** Legacy priority descriptions used text-derived IDs; each card now has a stable description ID. */
export function priorityDescriptionTarget(id:string):string {
  const m=/^(next\/div\.steps\/priority\.([012])\/)paragraph\.([^/]+)(\/.*)?$/.exec(id);
  if(!m)return id;
  const names=[['google-listing-and-posts'],['website-technical-work'],['cloud-links-and-citations','cloud-links-and-business-listings']][Number(m[2])];
  return names.some(name=>m[3]===name||m[3].startsWith(name+'-'))?`${m[1]}description${m[4]??''}`:id;
}
export function priorityDescriptionEdits(edits:ContentEdits={}):ContentEdits {
  const out={...edits},aliases=new Map<string,string[]>();
  for(const id of Object.keys(edits)){const target=priorityDescriptionTarget(id);if(target!==id)aliases.set(target,[...(aliases.get(target)??[]),id]);}
  for(const [target,ids]of aliases){
    if(Object.prototype.hasOwnProperty.call(edits,target)){for(const id of ids)delete out[id];continue;}
    const active=ids.filter(id=>!edits[id]?.auto),values=new Set(active.map(id=>JSON.stringify([edits[id]?.text,edits[id]?.hidden])));
    // Conflicting historical edits remain unresolved and visible to the existing review system.
    if(active.length&&values.size===1){out[target]=edits[active[0]];for(const id of ids)delete out[id];}
  }
  return out;
}
export interface CopyItem { id: string; kind: string; auto: string; text: string; hidden: boolean; source: "auto" | "client" | "draft"; editable: boolean }
export const copyText = (s: string): string => s.replace(/<[^>]*>/g, " ").replace(/&#(x[\da-f]+|\d+);/gi, (_, n: string) => String.fromCodePoint(n[0].toLowerCase() === "x" ? parseInt(n.slice(1), 16) : Number(n))).replace(/&(amp|lt|gt|quot|apos|#39|nbsp|middot|copy|ndash|mdash|rarr);/g, (_, n: string) => ({amp:"&",lt:"<",gt:">",quot:'"',apos:"'","#39":"'",nbsp:" ",middot:"·",copy:"©",ndash:"–",mdash:"—",rarr:"→"}[n] ?? n)).replace(/\s+/g, " ").trim();
export function richText(text: string): string {
  const formatted = (s: string) => esc(s).replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  const inline = (s: string) => {
    let out = "", at = 0;
    for (const m of s.matchAll(/\[([^\]\n]+)\]\(([^)\s]+)\)/g)) {
      out += formatted(s.slice(at, m.index));
      const raw = m[2];
      let safe = false;
      try {
        const u = new URL(raw);
        safe = /^https?:\/\//i.test(raw) && !/[\x00-\x20\x7f\\"'<>]/.test(raw) && !u.username && !u.password && (u.protocol === "http:" || u.protocol === "https:");
      } catch { /* Keep malformed links as escaped text. */ }
      out += safe ? `<a href="${esc(raw)}" rel="noopener noreferrer">${formatted(m[1])}</a>` : formatted(m[0]);
      at = m.index! + m[0].length;
    }
    return out + formatted(s.slice(at));
  };
  const lines = /^\s*1\.\s/.test(text) ? text.split(/\n|\s+(?=\d+\.\s)/) : text.split(/\n/);
  if (!lines.some(l => /^\s*\d+\.\s/.test(l))) return inline(text).replace(/\n/g, "<br>");
  let out = "", list = false;
  for (const l of lines) {
    const m = /^\s*\d+\.\s+(.*)/.exec(l);
    if (m) { if (!list) out += "<ol>"; list = true; out += `<li>${inline(m[1])}</li>`; }
    else { if (list) out += "</ol>"; list = false; if (l.trim()) out += `<p>${inline(l)}</p>`; }
  }
  return out + (list ? "</ol>" : "");
}
export function patchContent(base: ContentEdits = {}, raw: unknown, check: (text: unknown, opts: {label: string; max: number}) => string | null): ContentEdits {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("content is { editableId: { text?, hidden? } | null }.");
  const out = { ...base };
  for (const [id, value] of Object.entries(raw)) {
    if (!id || id.length > 800) throw new Error("Use an editable id from report_layout.");
    if (value === null) { delete out[id];for(const previous of Object.keys(out))if(priorityDescriptionTarget(previous)===id)delete out[previous];continue; }
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid content edit for ${id}.`);
    const v = value as ContentEdit;
    for (const k of Object.keys(v)) if (!["text", "hidden", "auto"].includes(k)) throw new Error(`Unknown content field ${k}.`);
    if (v.hidden !== undefined && typeof v.hidden !== "boolean" || v.auto !== undefined && typeof v.auto !== "boolean") throw new Error("hidden and auto must be true or false.");
    if (v.text !== undefined) {
      if (typeof v.text !== "string") throw new Error("Replacement copy must be text.");
      const why = check(v.text, {label: `Copy for ${id}`, max: 6000});
      if (why) throw new Error(why);
      if (/<[^>]*>/.test(v.text)) throw new Error("Use plain words, **bold** or numbered lines; HTML is not accepted.");
      if (/\b(guarantee[ds]?|promise[ds]?|will (?:definitely |always )?(?:rank|reach|double|triple|bring|increase|boost))\b/i.test(v.text)) throw new Error("Report copy cannot promise a result.");
    }
    out[id] = v.auto ? {auto:true} : {...out[id], ...v, auto:false};
  }
  return out;
}
interface Node { tag: string; open: string; close: string; children: Node[]; raw?: string; id?: string; columnHeader?: Node; copyId?: string }
const VOID = new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr","path","rect","line","circle","polygon","polyline","stop","use"]);
function parse(html: string): Node {
  const root: Node = {tag:"root",open:"",close:"",children:[]};
  const stack = [root];
  const tokens = html.match(/<!--[\s\S]*?-->|<![^>]*>|<\/?[a-zA-Z][^>]*(?:>|$)|[^<]+|</g) ?? [];
  for (const token of tokens) {
    const parent = stack[stack.length-1];
    const m = /^<(\/)?([a-zA-Z][\w:-]*)\b/.exec(token);
    if (!m) { parent.children.push({tag:"raw",open:"",close:"",children:[],raw:token}); continue; }
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const at = stack.map(n=>n.tag).lastIndexOf(tag);
      if (at > 0) { stack[at].close = token; stack.length = at; }
      continue;
    }
    const n: Node = {tag,open:token,close:"",children:[]}; parent.children.push(n);
    if (!VOID.has(tag) && !/\/>$/.test(token)) stack.push(n);
  }
  return root;
}
const attr = (n: Node, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(n.open)?.[1];
const textOf = (n: Node): string => n.raw !== undefined ? (/^</.test(n.raw) ? "" : copyText(n.raw)) : n.children.map(textOf).join(" ").replace(/\s+/g," ").trim();
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,90) || "item";
const hash = (s: string) => { let n = 2166136261; for (let i=0;i<s.length;i++) n = Math.imul(n ^ s.charCodeAt(i),16777619); return (n>>>0).toString(36); };
const keyed = (s: string) => `${slug(s)}-${hash(s)}`;
const excluded = new Set(["head","style","script","defs"]);
/** Catalog and draw in one traversal, so an id always names the same thing in both. */
export function reportCopy(html: string, client: ContentEdits = {}, draft: ContentEdits = {}): {html: string; items: CopyItem[]; warnings: string[]} {
  const root = parse(html), items: CopyItem[] = [], warnings: string[] = [], seen = new Set<string>();
  const edits = {...client, ...draft};
  const effective = (id: string) => edits[id]?.auto ? undefined : edits[id];
  function add(id: string, kind: string, auto: string, editable = true): ContentEdit | undefined {
    const e = effective(id); seen.add(id);
    const source = e ? (draft[id] && !draft[id].auto ? "draft" : "client") : "auto";
    items.push({id,kind,auto,text:e?.text ?? auto,hidden:!!e?.hidden,source,editable});
    // A rebuild must never silently reuse edited numbers after their evidence changes.
    if (e?.text && !numbersAllowed(e.text, auto)) warnings.push(`${id}: edited numbers no longer match the automatic copy. Re-sync this item or revise it.`);
    if(e?.text && /pieces of work (?:finished|done)/i.test(auto) && /(?:searches|keywords).*(?:checked|tracked)/i.test(e.text))warnings.push(`${id}: edited label changes a completed-work count into a search count. Revert this label or use the actual checked-search source.`);
    if(e?.text && /map scans in this month/i.test(auto) && /pictures (?:shown|displayed)/i.test(e.text))warnings.push(`${id}: edited label changes a map-scan count into a picture count. Revert this label or use the actual selected-picture source.`);
    return e;
  }
  // Group h3 sub-parts: the switch controls their heading, description and table together.
  function parts(n: Node) {
    let part: Node | null = null; const cs: Node[] = [];
    for (const c of n.children) {
      if (c.tag === "h3") { part = {tag:"part",open:"",close:"",children:[],id:`part.${slug(textOf(c).replace(/: about .*/,""))}`}; cs.push(part); }
      if (part) part.children.push(c); else cs.push(c);
    }
    n.children = cs;
  }
  function walk(n: Node, path: string, active: boolean): string {
    if (n.raw !== undefined) {
      if (!active || !textOf(n)) return n.raw;
      const id = `${path}/text`; const e = add(id,"text",textOf(n));
      if (e?.hidden) return "";
      if (e?.text !== undefined) return (n.raw.match(/^\s*/)?.[0] ?? "") + richText(e.text) + (n.raw.match(/\s*$/)?.[0] ?? "");
      return n.raw;
    }
    if (excluded.has(n.tag)) return n.open + n.children.map(c=>walk(c,path,false)).join("") + n.close;
    const scope = attr(n,"data-report-scope");
    if (scope) { path = copyText(scope); active = true; parts(n); }
    if (n.tag === "table" && active) {
      const rows: Node[] = [];
      const find = (x: Node) => { if (x !== n && x.tag === "table") return; if (x.tag === "tr") rows.push(x); else x.children.forEach(find); };
      find(n);
      const headers = rows.find(r=>r.children.some(c=>c.tag==="th"))?.children.filter(c=>c.tag==="th");
      if (headers) for (const r of rows) r.children.filter(c=>c.tag==="td"||c.tag==="th").forEach((c,i)=>{if(c.tag==='td'&&Number(attr(c,'colspan')||1)===1)c.columnHeader=headers[i];});
    }
    n.copyId = path;
    const auto = active ? textOf(n) : "";
    const kind = n.tag === "part" ? "subpart" : n.tag === "th" ? "column" : n.tag === "tr" ? "row" : n.tag === "li" ? "line" : attr(n,"data-copy-kind") ?? "block";
    const e = active && auto ? add(path,kind,auto,!["svg","table","tr","thead","tbody","tfoot","ul","ol"].includes(n.tag)) : undefined;
    let open = n.open.replace(/\sdata-report-(?:scope|key)="[^"]*"/g, "").replace(/\sdata-copy-kind="[^"]*"/g, "");
    // Text alternatives are copy too. Preserve all other attributes, particularly links and style.
    if (active) for (const name of ["alt","aria-label","title"]) {
      const a = attr(n,name); if (!a) continue;
      const id = `${path}/@${name}`, aedit = add(id,"label",copyText(a));
      if (aedit) open = open.replace(new RegExp(`\\s${name}="[^"]*"`),aedit.hidden ? "" : ` ${name}="${esc(aedit.text ?? copyText(a))}"`);
    }
    const counts = new Map<string,number>();
    const children = n.children.map(c => {
      let key = c.id || attr(c,"data-report-key") || c.tag;
      if (!c.id && !attr(c,"data-report-key")) {
        if (c.tag === "th") key = `column.${keyed(textOf(c))}`;
        else if (c.tag === "td" && c.columnHeader) key = `cell.${keyed(textOf(c.columnHeader))}`;
        else if (c.tag === "p") {
          const heading = c.children.find(x=>x.tag === "b" || x.tag === "strong");
          key = `paragraph.${keyed(textOf(heading ?? c).replace(/\d[\d,.]*%?/g,"#"))}`;
        }
        else if ((attr(c,"class") ?? "").split(/\s+/).includes("gcard")) key = `grid.${keyed(textOf(c.children.find(x=>x.tag==="h3") ?? c))}`;
        else if (c.tag === "li") key = `line.${keyed(textOf(c).replace(/\d[\d,.]*%?/g,"#"))}`;
        else if (c.tag === "tr" && c.children.some(x=>x.tag==="td")) key = `row.${keyed(textOf(c.children.find(x=>x.tag==="td")!))}`;
        else { const cls = (attr(c,"class") ?? "").split(/\s+/)[0]; if (cls) key += `.${cls}`; }
      }
      const count = (counts.get(key) ?? 0)+1; counts.set(key,count);
      return walk(c,`${path}/${key}${count>1?`.${count}`:""}`,active);
    }).join("");
    if (e?.hidden || n.columnHeader?.copyId && effective(n.columnHeader.copyId)?.hidden) return "";
    if (e?.text !== undefined && !["svg","table","tr","thead","tbody","tfoot","ul","ol"].includes(n.tag)) {
      if (n.tag === "part") return `<div>${richText(e.text)}</div>`;
      return open + richText(e.text) + n.close;
    }
    return open + children + n.close;
  }
  const result = walk(root,"report",false);
  for (const id of Object.keys(edits)) if (!seen.has(id) && !/^search\/part\.your-services-in-google-s-own-search-data/.test(id)) warnings.push(`${id}: this item is not present in the current automatic report; its edit is kept.`);
  return {html:result,items,warnings};
}
export function numbersAllowed(text: string, original: string): boolean {
  const tokens = (s: string) => s.replace(/^\s*\d+\.\s/gm,"").match(/\d[\d,]*(?:\.\d+)?%?/g) ?? [];
  const allowed = new Set(tokens(original)); return tokens(text).every(n=>allowed.has(n));
}

/** Presentation-only guard, applied after owner edits and custom blocks. The stored
 * copy and evidence are never changed. Match across inline tags as well as text. */
export function clientWorkVolumeHtml(html:string):string {
  const root=parse(html);
  const units='(?:cloud[- ]links?|backlinks?|links?(?:\\s+or\\s+articles?)?|business\\s+listings?|listings?|citations?|articles?|blog(?:\\s+posts?)?|posts?|press\\s+releases?|content\\s+pieces?|(?:location|service|website)\\s+pages?|(?:photos?|images?)\\s+(?:added|created|posted)|hours?|pieces?\\s+of\\s+work|work\\s+items?|tasks?|(?:published\\s+)?placements?|(?:press|publication|distribution|syndication)\\s+(?:copies|placements?|publications?|outlets?)|distribution\\s+network(?:\\s+size)?)';
  const small='(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)';
  const quantity=`(?:\\d[\\d,]*(?:\\.\\d+)?|${small}(?:[\\s-]+(?:and[\\s-]+)?${small})*)`;
  const approx='(?:(?:around|about|approximately|roughly|nearly|over|more than|up to)\\s+|~\\s*)?';
  const qualifiers='(?:(?:new|completed|finished|planned|live|confirmed|combined|google|seo|published|distribution|news|business|different|dated|verified)\\s+)*';
  const expression=new RegExp(`\\b${approx}${quantity}\\s+${qualifiers}${units}\\b`, 'gi');
  const publicationUnits='(?:copies|publications?|outlets?|places|sites|websites|(?:news|business|different|independent|news and business)\\s+(?:sites|websites|outlets))';
  const blocks=new Set(['p','li','td','th','caption','h1','h2','h3','h4','h5','figcaption']);
  const skip=new Set(['head','style','script','svg']);
  function textNodes(n:Node):Node[]{return n.raw!==undefined ? (/^</.test(n.raw)?[]:[n]) : n.children.flatMap(textNodes);}
  function clean(n:Node, inPublication=false) {
    const nodes=textNodes(n), raw=nodes.map(x=>x.raw).join('');
    // Map decoded spaces back to raw offsets so entities spanning inline tags stay valid.
    let joined='', offsets:number[]=[];
    for(let i=0;i<raw.length;){const entity=/^(?:&nbsp;|&#0*160;|&#x0*a0;)/i.exec(raw.slice(i));const len=entity?.[0].length??1;joined+=entity?' ':raw[i];offsets.push(i);i+=len;}
    offsets.push(raw.length);
    const removals:{start:number;end:number}[]=[];
    const contextual=inPublication||/\b(?:press release|publication|distribution|syndication)\b/i.test(joined);
    const forward=[...joined.matchAll(expression),...(contextual?[...joined.matchAll(new RegExp(`\\b${approx}${quantity}\\s+${qualifiers}${publicationUnits}\\b`,'gi'))]:[])];
    if(contextual)forward.push(...joined.matchAll(new RegExp(`\\b${approx}${quantity}\\s+confirmed\\s+live\\b`, 'gi')));
    if (/\bpieces? of work (?:finished|done)\b/i.test(joined)) forward.push(...joined.matchAll(new RegExp(`\\b${quantity}\\s+other\\b`, 'gi')));
    for(const m of forward) {const q=new RegExp(`^${approx}${quantity}\\s+`,'i').exec(m[0]);if(q)removals.push({start:offsets[m.index!],end:offsets[m.index!+q[0].length]});}
    const reverseUnits=contextual?`(?:${units}|${publicationUnits})`:units;
    const reverse=new RegExp(`\\b${reverseUnits}\\s+(?:(?:built|created|published|finished|completed|planned|live|confirmed)\\s*)?:\\s*(${quantity})\\b`,'gi');
    for(const m of joined.matchAll(reverse)){const start=m.index!+m[0].lastIndexOf(m[1]);removals.push({start:offsets[start],end:offsets[start+m[1].length]});}
    removals.sort((a,b)=>b.start-a.start);
    for(const {start,end} of removals) {let pos=0;
      for(const x of nodes){const value=x.raw!, a=Math.max(0,start-pos),b=Math.min(value.length,end-pos);if(a<b)x.raw=value.slice(0,a)+value.slice(b);pos+=value.length;}
    }
  }
  function walk(n:Node, inNext=false, inPriority=false, inPublication=false) {
    if(skip.has(n.tag))return;
    inNext=inNext||(n.tag==='section'&&attr(n,'id')==='next');
    inPublication=inPublication||(n.tag==='section' && (attr(n,'id')==='pr'||n.children.some(c=>/^h[1-6]$/.test(c.tag)&&/\b(?:press release|publication|distribution|syndication)\b/i.test(textOf(c)))));
    inPriority=inPriority||(inNext && (attr(n,'class')??'').split(/\s+/).includes('step'));
    if(inPriority && n.tag==='p') {const nodes=textNodes(n), original=nodes.map(x=>x.raw).join(''), updated=cloudPriority(original);if(updated!==original && nodes.length){nodes[0].raw=updated;for(const node of nodes.slice(1))node.raw='';}}
    if(n.tag==='section' && (attr(n,'id')==='coming-from-chatgpt' || n.children.some(c=>/^h[1-6]$/.test(c.tag) && /^coming from chatgpt$/i.test(textOf(c))))) { n.open='';n.close='';n.children=[];return; }
    // An edited KPI heading can turn a result block into a work-count block.
    if(n.tag==='section' && n.children.some(c=>/^h[1-6]$/.test(c.tag) && /\b(?:links?|backlinks?|listings?|citations?|articles?|posts?|placements?|distribution network|publication copies|work|tasks?)\b/i.test(textOf(c))) && n.children.some(c=>/class="[^"]*\bkpis\b/.test(c.open))) { n.open='';n.close='';n.children=[];return; }
    if(n.tag==='table') {
      const rows:Node[]=[]; const collect=(x:Node)=>{if(x!==n&&x.tag==='table')return;if(x.tag==='tr')rows.push(x);else x.children.forEach(collect);}; collect(n);
      const headers=rows.find(r=>r.children.some(c=>c.tag==='th'))?.children.filter(c=>c.tag==='th')??[];
      for(const row of rows) row.children.filter(c=>c.tag==='td'||c.tag==='th').forEach((cell,i)=>{
        if(cell.tag!=='td')return;
        const h=textOf(headers[i]??{tag:'',open:'',close:'',children:[]});
        const rowLabel=textOf(row.children.find(c=>c.tag==='th')??{tag:'',open:'',close:'',children:[]});
        const tableUnits=inPublication?`(?:${units}|${publicationUnits}|places|live|different websites)`:units;
        const volumeHeader=new RegExp(`\\b${tableUnits}\\b`,'i').test(h) || (!h || /^(?:count|total|number|quantity)$/i.test(h)) && new RegExp(`\\b${tableUnits}\\b`,'i').test(rowLabel);
        if(volumeHeader&&/^\s*\d[\d,.]*\s*$/.test(textOf(cell))) cell.children=[];
      });
    }
    if(blocks.has(n.tag)){clean(n,inPublication);return;}
    if(n.tag!=='root' && !n.children.some(c=>c.raw===undefined) && n.children.some(c=>c.raw!==undefined)) {clean(n,inPublication);return;}
    n.children.forEach(child=>walk(child,inNext,inPriority,inPublication));
  }
  walk(root);
  const draw=(n:Node):string=>n.raw!==undefined?n.raw:n.open+n.children.map(draw).join('')+n.close;
  return draw(root);
}

/** Keep source-derived editor IDs and automatic evidence intact, but show the
 * same effective words a client will read. This is for internal layout output. */
export function clientCopyItems(items:CopyItem[]):CopyItem[] {
  return items.map(item=>{
    const priority=/^next\/div\.steps\/priority\./.test(item.id);
    const wrapped=priority?`<section id="next"><div class="step"><p>${esc(item.text)}</p></div></section>`:`<p>${esc(item.text)}</p>`;
    return {...item,text:copyText(clientWorkVolumeHtml(wrapped))};
  });
}

/** Final client presentation: retain source text and dates in the report model. */
export function clientPresentationHtml(html:string,startedOn?:string,month?:string,searchPeriod?:{start:string;end:string},leadAction?:string,hasVisibility=false,hasAi=false,connectedLeadDetail?:string,page1?:{value:string;detail:string},publishedPress=false,aiOff=false,trackingLater=false):string {
  const root=parse(html), skip=new Set(['head','style','script','svg']);
  const nodes=(n:Node):Node[]=>n.raw!==undefined?(/^</.test(n.raw)?[]:[n]):n.children.flatMap(nodes);
  const erase=(n:Node)=>{n.open='';n.close='';n.children=[];};
  const internal=/\b(?:filed .*?(?:saved|search|keyword).*?roster|updated saved tracking settings|added .*?(?:selected )?searches to (?:the )?tracking roster|stored completed monitoring results from .*?tracking sources)\b/i;
  const startInMonth=!!startedOn&&/^\d{4}-\d{2}-\d{2}$/.test(startedOn)&&startedOn.slice(0,7)===month;
  const preWorkCorrection=!startInMonth||searchPeriod&&searchPeriod.end<startedOn! ? null : !searchPeriod ? 'the timing of individual results varies' : searchPeriod.start>=startedOn! ? 'the monthly Google search totals were measured after our work began' : 'the monthly Google search totals include time before and after our work began';
  function structural(n:Node,inWork=false,inSearch=false,inStep=false,inHonest=false,inPress=false) {
    if(skip.has(n.tag))return;
    const id=attr(n,'id')??'',cls=(attr(n,'class')??'').split(/\s+/);
    inWork ||= id==='onpageWork'||attr(n,'data-report-scope')==='onpageWork';
    inSearch ||= id==='search'||attr(n,'data-report-scope')==='search';
    inStep ||= cls.includes('step');
    inPress ||= id==='pr';
    inHonest ||= id==='honest'||attr(n,'data-report-scope')==='honest';
    if(inHonest && preWorkCorrection && ['p','span'].includes(n.tag)) {const parts=nodes(n),raw=parts.map(x=>x.raw).join('');for(const match of [...raw.matchAll(/\bthese results (?:come|are|were) before our work(?: began| started)?\b/gi)].reverse()){const start=match.index!,end=start+match[0].length;let pos=0,inserted=false;for(const p of parts){const value=p.raw!,a=Math.max(0,start-pos),b=Math.min(value.length,end-pos);if(a<b){p.raw=value.slice(0,a)+(inserted?'':preWorkCorrection)+value.slice(b);inserted=true;}pos+=value.length;}}}
    if(page1 && attr(n,'data-page1-tile')==='true'){for(const [className,value] of [['num',page1.value],['small',page1.detail]]){const part=n.children.find(c=>(attr(c,'class')??'').split(/\s+/).includes(className));if(part)part.children=[{tag:'raw',open:'',close:'',children:[],raw:esc(value)}];}}
    if(connectedLeadDetail && attr(n,'data-lead-rate-tile')==='true'){for(const part of nodes(n))part.raw=part.raw!.replace(/Lead tracking is not connected\.?/gi,esc(connectedLeadDetail));}
    if(hasVisibility && attr(n,'data-visibility-tile')==='true'){const small=n.children.find(c=>(attr(c,'class')??'').split(/\s+/).includes('small'));if(small&&!/trend-icon|The average of/.test(JSON.stringify(small.children)))small.children=[{tag:'raw',open:'',close:'',children:[],raw:aiOff?'Starting point. Blends your Google and map results.':'Starting point. Blends your Google, map and AI results.'}];}
    if(inWork && ['li','p'].includes(n.tag) && internal.test(textOf(n))){erase(n);return;}
    if(inSearch && n.tag==='span'&&cls.includes('mk')){erase(n);return;}
    if(n.tag==='tr'&&/\b(?:Property total|Remaining query clicks unavailable)\b/i.test(textOf(n))){erase(n);return;}
    const containsTable=(x:Node):boolean=>x.tag==='table'||x.children.some(containsTable);
    const paras=(x:Node):Node[]=>x.tag==='p'?[x]:x.children.flatMap(paras);
    if(n.tag==='section' && (id==='aiKeywords'||/AI answers for your main searches/i.test(textOf(n.children.find(c=>/^h[1-6]$/.test(c.tag))??{tag:'',open:'',close:'',children:[]}))) && /Too few AI answers yet for:/i.test(textOf(n))&&!containsTable(n) && paras(n).every(p=>!textOf(p)||/^Too few AI answers yet for:/i.test(textOf(p)))) {erase(n);return;}
    // Headings and the following table form one optional client-facing subsection.
    const children:Node[]=[];
    for(let i=0;i<n.children.length;i++){
      const c=n.children[i];
      if(/^h[1-6]$/.test(c.tag)&&/^(?:Carried-forward work|Which searches we can identify)$/i.test(textOf(c))){
        for(i++;i<n.children.length;i++){const x=n.children[i];if(/^h[1-6]$/.test(x.tag)){i--;break;}if(x.tag==='table'||x.tag==='p'||x.tag==='div'||x.raw!==undefined)continue;i--;break;}
        continue;
      }
      children.push(c);
    }
    n.children=children;
    if(inPress && n.tag==='p' && /press release is drafted|Publication is planned|planned for November|Planned outlets|Indexing will be checked|scheduled for November/i.test(textOf(n))){n.children=[{tag:'raw',open:'',close:'',children:[],raw:publishedPress?'Your press release is published. It is indexed in Google, Google News, Bing and Yahoo.':'Your press release is being prepared.'}];}
    if(publishedPress && attr(n,'data-report-key')==='publication-status')n.children=[{tag:'raw',open:'',close:'',children:[],raw:'Your press release is published. It is indexed in Google, Google News, Bing and Yahoo.'}];
    if(n.raw!==undefined)n.raw=n.raw.replace(/every page on your site/gi,'all your website pages').replace(/Google Analytics is not connected for profile-link attribution\./gi,'Website visits from your Google listing are unavailable for this period.');
    if(publishedPress && n.raw!==undefined)n.raw=n.raw.replace(/Your [^.!?]*press release is drafted\.[^.!?]*planned for November\.?/gi,'Your press release is published.');
    if(inStep && n.raw!==undefined)n.raw=n.raw
      .replace(/\b(?:To confirm|Proposed(?: timing)?|Confirmation pending)\s*:\s*/gi,'')
      .replace(/\([^)]*(?:planned;|Agency team|unassigned)[^)]*\)/gi,'')
      .replace(/\bDate to be agreed\.?/gi,'')
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'')
      .replace(/(?:^|(?<=\.))\s*Cloud links and business listings\.\s*$/gi,'');
    n.children.forEach(c=>structural(c,inWork,inSearch,inStep,inHonest,inPress));
  }
  structural(root);
  const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
  function monthOf(name:string):string {const i=months.findIndex(m=>m.toLowerCase().startsWith(name.slice(0,3).toLowerCase()));return i<0?name:months[i];}
  function formatDates(text:string):string {
    return text.replace(/\bSEO work began\s+(\d{4})-(0[1-9]|1[0-2])(?:-\d{2})?\b/gi,(_,y:string,m:string)=>`${months[Number(m)-1]} ${y} is your starting month`).replace(/\bSEO work began\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+(\d{4})\b/gi,(_,m:string,y:string)=>`${monthOf(m)} ${y} is your starting month`).replace(/\bSEO work began\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+\d{1,2}(?:st|nd|rd|th)?[,]?\s+\d{4}/gi,m=>{const d=/\b(Jan\w*|Feb\w*|Mar\w*|Apr\w*|May|Jun\w*|Jul\w*|Aug\w*|Sep\w*|Oct\w*|Nov\w*|Dec\w*)[,.]?\s+\d{1,2}(?:st|nd|rd|th)?[,]?\s+(\d{4})/i.exec(m)!;return `${monthOf(d[1])} ${d[2]} is your starting month`;})
      .replace(/\bSEO work began\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\b(?![,\s]*\d{4})/gi,(_,m:string)=>`${monthOf(m)}${startedOn&&Number(startedOn.slice(5,7))===months.indexOf(monthOf(m))+1?` ${startedOn.slice(0,4)}`:''} is your starting month`)
      .replace(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+\d{1,2}\s*[-–—]\s*\d{1,2},?\s+(\d{4})\b/gi,(_,m:string,y:string)=>`${monthOf(m)} ${y}`)
      .replace(/\b(\d{4})-(0[1-9]|1[0-2])-\d{2}\b/g,(_,y:string,m:string)=>`${months[Number(m)-1]} ${y}`)
      .replace(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+\d{1,2}(?:st|nd|rd|th)?[,]?\s+(\d{4})\b/gi,(_,m:string,y:string)=>`${monthOf(m)} ${y}`)
      .replace(/\b(0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])\/(\d{4})\b/g,(_,m:string,y:string)=>`${months[Number(m)-1]} ${y}`)
      .replace(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\b(?![,\s]*\d{4})/gi,(_,m:string)=>monthOf(m));
  }
  function attributes(n:Node){if(skip.has(n.tag)&&n.tag!=='head')return;n.open=n.open.replace(/\s(?:alt|aria-label|title)="[^"]*"/g,a=>formatDates(a));n.children.forEach(attributes);}
  attributes(root);
  function rewrite(n:Node) {
    if(skip.has(n.tag)&&n.tag!=='head')return;
    n.open=n.open.replace(/\s(?:alt|aria-label|title)="[^"]*"/g,a=>formatDates(a));
    const block=['p','li','td','th','caption','h1','h2','h3','h4','h5','figcaption','span'].includes(n.tag);
    if(block){
      const parts=nodes(n), raw=parts.map(x=>x.raw).join('');let visible='',offsets:number[]=[];
      for(let i=0;i<raw.length;){const entity=/^(?:&nbsp;|&#0*160;|&#x0*a0;)/i.exec(raw.slice(i));const len=entity?.[0].length??1;visible+=entity?' ':raw[i];offsets.push(i);i+=len;}offsets.push(raw.length);
      const pattern=/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+\d{1,2}\s*[-–—]\s*\d{1,2},?\s+\d{4}\b|\bSEO work began\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\b(?![,\s]*\d{4})|\bSEO work began\s+\d{4}-(?:0[1-9]|1[0-2])(?:-\d{2})?\b|\bSEO work began\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+\d{4}\b|\bSEO work began\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+\d{1,2}(?:st|nd|rd|th)?[,]?\s+\d{4}|\b\d{4}-(?:0[1-9]|1[0-2])-\d{2}\b|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+\d{1,2}(?:st|nd|rd|th)?[,]?\s+\d{4}\b|\b(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])\/\d{4}\b|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[,.]?\s+(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\b(?![,\s]*\d{4})/gi;
      for(const match of [...visible.matchAll(pattern)].reverse()){
        const start=offsets[match.index!],end=offsets[match.index!+match[0].length],replacement=formatDates(match[0]);let pos=0,inserted=false;
        for(const part of parts){const value=part.raw!,a=Math.max(0,start-pos),b=Math.min(value.length,end-pos);if(a<b){part.raw=value.slice(0,a)+(inserted?'':replacement)+value.slice(b);inserted=true;}pos+=value.length;}
      }
      return;
    }
    if(n.raw!==undefined){n.raw=formatDates(n.raw);return;}
    n.children.forEach(rewrite);
  }
  rewrite(root);
  // Saved copy can hide an entire section after layout. Number only the final visible sections.
  let sectionNumber=0;
  function renumber(n:Node){if((attr(n,'class')??'').split(/\s+/).includes('ey') && /^\d+\s*·/.test(textOf(n))){const parts=nodes(n);if(parts[0])parts[0].raw=parts[0].raw!.replace(/^\d+(?=\s*·)/,String(++sectionNumber));}n.children.forEach(renumber);}
  renumber(root);
  const find=(n:Node,id:string):Node|undefined=>attr(n,'id')===id?n:n.children.map(c=>find(c,id)).find(Boolean);
  const honest=find(root,'honest');
  const ai=find(root,'ai'), aiNote='We ask AI tools the same sample questions each month. Answers change from one ask to the next, so this is a sample, not a full count.';
  if(hasAi&&ai&&!textOf(ai).includes(aiNote))ai.children.push({tag:'p',open:'<p class="ai-sample-note">',close:'</p>',children:[{tag:'raw',open:'',close:'',children:[],raw:aiNote}]});
  if(leadAction&&honest&&!textOf(honest).includes(leadAction))honest.children.push({tag:'p',open:'<p class="lead-next-action">',close:'</p>',children:[{tag:'raw',open:'',close:'',children:[],raw:esc(leadAction)}]});
  // FIX 19 item 3: a client whose first tracked results came after this month (a first look) has no "starting month" note: the cover says "Tracking since …" and the note would name the report month as its start.
  if(!trackingLater && startedOn && /^\d{4}-\d{2}-\d{2}$/.test(startedOn) && startedOn.slice(0,7)===month){
    const name=`${months[Number(month!.slice(5,7))-1]} ${month!.slice(0,4)}`;
    const note=!searchPeriod?`${name} is your starting month. Some results may be from before work began; others may have been checked afterward.`:searchPeriod.end<startedOn?`${name} is your starting month. The Google search results shown are from before work began.`:searchPeriod.start>=startedOn?`${name} is your starting month. The Google search results shown were measured after work began.`:`${name} is your starting month. The Google search results shown include time before and after work began.`;
    if(honest)honest.children.push({tag:'p',open:'<p class="starting-month-note">',close:'</p>',children:[{tag:'raw',open:'',close:'',children:[],raw:esc(note)}]});
  }
  const draw=(n:Node):string=>n.raw!==undefined?n.raw:n.open+n.children.map(draw).join('')+n.close;
  return draw(root);
}

/**
 * The last guard against a repeated sentence on the finished page: inside one card (a win, a priority, the honest-part card, a map card...) or, outside cards, one
 * section, a sentence that says exactly what an earlier one said (compared without capitals, extra spaces or the closing full stop) is left out. Only exact repeats go:
 * nothing is reworded, so owner-written text is never changed; the first copy stays. Tables, headings and short labels are never touched (a table may say "Not checked"
 * in many rows). A label left with nothing after it ("Why" with no words) goes with it.
 */
export function dropRepeatedSentences(html:string):string {
  const root=parse(html),skip=new Set(['head','style','script','svg','table']);
  const erase=(n:Node)=>{n.open='';n.close='';n.children=[];};
  const cls=(n:Node)=>(attr(n,'class')??'').split(/\s+/);
  const CARDS=['down','win','step','gcard','todo','prcard'];
  const MIN=20;
  const key=(t:string)=>copyText(t).toLowerCase().replace(/\s+/g,' ').trim().replace(/[.!?]+$/,'').trim();
  const split=(t:string)=>t.split(/(?<!\b(?:Mr|Mrs|Ms|Dr|St|Inc|Co|Ltd|vs|No|Jr|Sr|[A-Z])\.)(?<=[.!?])\s+(?=[A-Z0-9"'(])/);
  const plain=(n:Node)=>n.children.length>0&&n.children.every(c=>c.raw!==undefined&&!/^\s*</.test(c.raw));
  // Which sentences are already seen in the nearest card or section; what is new is recorded in every enclosing one.
  const check=(sentences:string[],scopes:Set<string>[]):boolean[]=>{const here=new Set<string>();return sentences.map(x=>{const k=key(x);if(k.length<MIN)return false;if(scopes[scopes.length-1].has(k)||here.has(k))return true;here.add(k);return false;});};
  const record=(sentences:string[],scopes:Set<string>[])=>{for(const x of sentences){const k=key(x);if(k.length>=MIN)for(const set of scopes)set.add(k);}};
  function walk(n:Node,scopes:Set<string>[]){
    if(skip.has(n.tag))return;
    if(n.tag==='section'||CARDS.some(c=>cls(n).includes(c))){scopes=[...scopes,new Set<string>()];}
    if(!scopes.length)scopes=[new Set<string>()];
    if(n.tag==='p'||n.tag==='li'){
      if(plain(n)){
        const raw=n.children.map(c=>c.raw).join(''),parts=split(raw.trim()),dup=check(parts,scopes);
        if(dup.some(Boolean)){
          const kept=parts.filter((_,i)=>!dup[i]);
          if(!kept.length||!kept.join(' ').trim()){erase(n);return;}
          const lead=/^\s*/.exec(raw)![0];
          n.children=[{tag:'raw',open:'',close:'',children:[],raw:lead+kept.join(' ')}];
          record(kept,scopes);
        }else record(parts,scopes);
        return;
      }
      const parts=split(textOf(n)),long=parts.filter(x=>key(x).length>=MIN);
      if(long.length&&long.length===parts.length&&check(parts,scopes).every(Boolean)){erase(n);return;}
      record(parts,scopes);
      return;
    }
    // A card's Why / What we do: a span inside a "row" that is a plain run of text.
    if(n.children.length)for(let i=0;i<n.children.length;i++){
      const c=n.children[i];
      if(n.tag==='div'&&cls(n).includes('row')&&c.tag==='span'&&plain(c)){
        const raw=c.children.map(x=>x.raw).join(''),parts=split(raw.trim()),dup=check(parts,scopes);
        if(dup.some(Boolean)){
          const kept=parts.filter((_,j)=>!dup[j]);
          if(!kept.join(' ').trim()){
            erase(c);
            for(let j=i-1;j>=0;j--){if(n.children[j].tag==='b'){erase(n.children[j]);break;}if(n.children[j].raw===undefined||n.children[j].raw!.trim())break;}
          }else{c.children=[{tag:'raw',open:'',close:'',children:[],raw:kept.join(' ')}];record(kept,scopes);}
        }else record(parts,scopes);
        continue;
      }
      walk(c,scopes);
    }
  }
  walk(root,[]);
  const draw=(n:Node):string=>n.raw!==undefined?n.raw:n.open+n.children.map(draw).join('')+n.close;
  return draw(root);
}

/**
 * The last guard for a client whose package shows no AI data: whatever AI wording is still on the finished page (a saved edit, a custom block, an old note) goes,
 * one small unit at a time: a list line, a paragraph, a table row or column, a card or a tile, or a whole section whose title is about AI. Everything else the owner
 * wrote stays. The opening note is never touched (it may say people ask ChatGPT: general news, no client data).
 */
export function stripAiHtml(html:string,trace:(s:string)=>boolean):string {
  const root=parse(html),skip=new Set(['head','style','script','svg']);
  const erase=(n:Node)=>{n.open='';n.close='';n.children=[];};
  const cls=(n:Node)=>(attr(n,'class')??'').split(/\s+/);
  const unit=(n:Node)=>['li','p','tr','figcaption'].includes(n.tag)||n.tag==='div'&&['win','step','tile'].some(c=>cls(n).includes(c));
  const rowsOf=(t:Node)=>{const rows:Node[]=[];const collect=(x:Node)=>{if(x!==t&&x.tag==='table')return;if(x.tag==='tr')rows.push(x);else x.children.forEach(collect);};collect(t);return rows;};
  const cells=(row:Node)=>row.children.filter(c=>c.tag==='td'||c.tag==='th');
  function walk(n:Node){
    if(skip.has(n.tag))return;
    const id=attr(n,'id');
    if(id==='note'||cls(n).includes('report-note'))return;
    if(n.tag==='section'&&(id==='ai'||id==='aiKeywords')){erase(n);return;}
    if(n.tag==='section'&&n.children.some(c=>/^h[1-3]$/.test(c.tag)&&trace(textOf(c)))){erase(n);return;}
    if(n.tag==='table'){
      const rows=rowsOf(n),head=rows.find(r=>cells(r).some(c=>c.tag==='th'));
      const bad=head?cells(head).flatMap((c,i)=>trace(textOf(c))?[i]:[]):[];
      if(bad.length)for(const row of rows){const cs=cells(row);for(const i of bad)if(cs[i])erase(cs[i]);}
    }
    // A plain paragraph or list line keeps its other sentences: only the sentences about AI go.
    if((n.tag==='p'||n.tag==='li'||n.tag==='div')&&n.children.length>0&&n.children.every(c=>c.raw!==undefined&&!/^</.test(c.raw))){
      const raw=n.children.map(c=>c.raw).join('');
      if(trace(raw)){
        const kept=raw.split(/(?<=[.!?])\s+/).filter(x=>!trace(x)).join(' ');
        if(!kept.trim())erase(n);else n.children=[{tag:'raw',open:'',close:'',children:[],raw:kept}];
      }
      return;
    }
    if(unit(n)&&trace(textOf(n))){erase(n);return;}
    // Text sitting beside tags inside a bigger block (a work line with a bold label, a card body): drop just its AI sentences.
    for(const c of n.children)if(c.raw!==undefined&&!/^\s*</.test(c.raw)&&trace(c.raw)){const lead=/^\s*/.exec(c.raw)![0];c.raw=lead+c.raw.trim().split(/(?<=[.!?])\s+/).filter(x=>!trace(x)).join(' ');}
    n.children.forEach(walk);
  }
  walk(root);
  const draw=(n:Node):string=>n.raw!==undefined?n.raw:n.open+n.children.map(draw).join('')+n.close;
  return draw(root);
}
