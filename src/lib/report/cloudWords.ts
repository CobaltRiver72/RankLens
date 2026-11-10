// Kalraj's verbatim shared copy, November 9, 2026. Quantities remain in work records.
export const CLOUD_DONE = 'Stronger trust signals for your shop. This month we built well-made cloud links that point to your shop. They went live a little at a time, which looks natural to Google.';
export const CLOUD_NEXT = 'Stronger trust signals for your shop. We are building more cloud links and listing your shop on well-known business directories. They help Google understand exactly who you are and what you do, so it trusts your business more.';
export const CLOUD_DEFINITION = 'pages on big, trusted platforms (like Google, Amazon and Microsoft cloud) that point to your website and confirm your business details.';
export function cloudDone(line:string,kind?:string):string {
  if(kind!=='cloud-links'&&!/\b\d+\s+(?:new\s+)?cloud[- ]links?\b/i.test(line))return line;
  const count=/(\d+)\s+(?:new\s+)?cloud[- ]links?\b/i.exec(line)?.[1];return (count?`${count} cloud links. `:'')+CLOUD_DONE;
}
export function cloudPriority(line:string,pkg?:import('../packages/model.ts').ClientPackage):string {
  if(!/\bcloud[- ]links?\b/i.test(line))return line;
  if(pkg?.state==='set'&&pkg.effective&&!(pkg.effective.allowances.citations!>0)){const n=pkg.effective.allowances.cloudLinks;return `${n} cloud links. Stronger trust signals for your shop. We are building more cloud links that point to your shop.`;}
  const cloud=/(\d+)\s+(?:new\s+)?cloud[- ]links?\b/i.exec(line)?.[1],citations=/(\d+)\s+(?:new\s+)?(?:combined\s+)?(?:business\s+)?(?:listings|citations)\b/i.exec(line)?.[1];return [cloud?`${cloud} cloud links`:'',citations?`${citations} business listings`:''].filter(Boolean).join('; ')+(cloud||citations?'. ':'')+CLOUD_NEXT;
}
