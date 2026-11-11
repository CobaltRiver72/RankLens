// Owner-selected publication outlets. Full distribution URLs remain in Backlinks.
// Match the actual publishing host, including its subdomains; a brand in a path
// or an unrelated syndication host does not establish that outlet.
export const PREFERRED_PR_OUTLETS = [
  "cbs19news.com", "abc12.com", "apnews.com", "kake.com", "usatoday.com",
  "streetinsider.com", "openpr.com", "dailygazette.com", "local3news.com",
  "wvnews.com", "galvnews.com", "khq.com", "wkow.com", "telegraphherald.com",
  "wboc.com", "kitv.com", "nbcrightnow.com", "riponpress.com", "kwwl.com",
  "ktvo.com", "azdailysun.com", "chroniclejournal.com", "wxow.com", "ktbs.com",
  "businessinsurance.com", "financialcontent.com",
] as const;

export function isPreferredPrPublicationUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    return PREFERRED_PR_OUTLETS.some(domain => host === domain || host.endsWith("." + domain));
  } catch {
    return false;
  }
}
