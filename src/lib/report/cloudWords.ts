// Kalraj's verbatim shared copy, November 9, 2026. Quantities remain in work records.
export const CLOUD_DONE = 'Stronger trust signals for your shop. This month we built well-made cloud links that point to your shop. They went live a little at a time, which looks natural to Google.';
export const CLOUD_NEXT = 'Stronger trust signals for your shop. We are building more cloud links and listing your shop on well-known business directories. They help Google understand exactly who you are and what you do, so it trusts your business more.';
export const CLOUD_DEFINITION = 'pages on big, trusted platforms (like Google, Amazon and Microsoft cloud) that point to your website and confirm your business details.';
export function cloudDone(line:string,kind?:string):string {
  return kind==='cloud-links'||/\b\d+\s+(?:new\s+)?cloud[- ]links?\b/i.test(line)?CLOUD_DONE:line;
}
export function cloudPriority(line:string,pkg?:import('../packages/model.ts').ClientPackage):string {
  if(pkg?.state==='set'&&pkg.effective&&/\bcloud[- ]links?\b/i.test(line)&&!(pkg.effective.allowances.citations!>0))return 'Stronger trust signals for your shop. We are building more cloud links that point to your shop.';
  return /\bcloud[- ]links?\b/i.test(line)?CLOUD_NEXT:line;
}
