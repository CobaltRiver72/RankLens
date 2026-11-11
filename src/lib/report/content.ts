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
  const inline = (s: string) => esc(s).replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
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
  for (const id of Object.keys(edits)) if (!seen.has(id)) warnings.push(`${id}: this item is not present in the current automatic report; its edit is kept.`);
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
