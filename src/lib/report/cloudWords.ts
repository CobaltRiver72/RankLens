// Kalraj's verbatim shared copy, November 9, 2026. Quantities remain in work records.
export const CLOUD_DONE = 'Stronger trust signals for your shop. This month we built well-made cloud links that point to your shop. They went live a little at a time, which looks natural to Google.';
/** The line in "Progress We Made For You" for cloud links: no count (the number stays on the work record). */
export const CLOUD_WORK = 'Added cloud links that tell Google who you are and what you do.';
export const CLOUD_NEXT = 'Stronger trust signals for your shop. We are building more cloud links and listing your shop on well-known business directories. They help Google understand exactly who you are and what you do, so it trusts your business more.';
export const CLOUD_DEFINITION = 'pages on big, trusted platforms (like Google, Amazon and Microsoft cloud) that point to your website and confirm your business details.';
export function cloudDone(line:string,kind?:string):string {
  if(kind !== 'cloud-links' && !/\bcloud[- ]links?\b/i.test(line)) return line;
  // Preserve longer owner-written notes; the final presentation guard removes only quantities.
  if ((line.match(/[.!?](?:\s|$)/g) ?? []).length > 1) return line;
  return CLOUD_WORK;
}
export function cloudPriority(line:string,_pkg?:import('../packages/model.ts').ClientPackage):string {
  if(!/\bcloud[- ]links?\b/i.test(line)) return line;
  // Recognize the older two-sentence saved priority without swallowing other owner notes.
  const sentences=line.split(/(?<=[.!?])\s+/), cloud=sentences.findIndex(s=>/^(?:add|build|prepare)\s+\d+\s+(?:new\s+)?cloud[- ]links?\b/i.test(s)), listing=sentences.findIndex(s=>/^(?:add|build|prepare)\s+\d+\s+(?:new\s+)?(?:business\s+)?(?:listings?|citations?)\b/i.test(s));
  const safe=(s:string)=>!(/\b(?:clicks?|impressions?|reviews?|answers?|ranks?|results?|position|visits?)\b/i.test(s)) && (s.match(/\d+/g)??[]).length===1;
  if(cloud>=0&&listing>=0&&safe(sentences[cloud])&&safe(sentences[listing])){const rest=sentences.filter((_,i)=>i!==cloud&&i!==listing);return [CLOUD_NEXT,...rest].join(' ');}
  const hasResults=/\b(?:clicks?|impressions?|reviews?|answers?|ranks?|results?|position|visits?)\b/i.test(line);
  return !hasResults && (/^(?:\s*\d+\s+|cloud links and (?:citations|business listings)\b)/i.test(line) || /\b\d+\s+(?:new\s+)?cloud[- ]links?\b/i.test(line) && (line.match(/[.!?](?:\s|$)/g)??[]).length<=1) ? CLOUD_NEXT : line;
}
