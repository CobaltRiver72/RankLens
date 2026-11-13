// How an outlet is named to a client (Kalraj, Fix 14 item 6). A report never prints a raw domain ("azdailysun.com", "ktbs.com"): it prints the outlet's own
// name ("Arizona Daily Sun", "KTBS"), the same name the logo table (src/lib/pr/outletLogos.ts) uses. This file is the light copy of that table's host-to-name
// pairs (no logo images), so the plain press line and the Reports screen can use it without loading the logos. test/report_fix14_outlets_check.ts fails when
// the two tables disagree, so a new outlet is added to the logo table AND here.
// Pure.

/** Host (no "www.") to the outlet's display name. */
export const OUTLET_NAMES: Readonly<Record<string, string>> = Object.freeze({
  "galvnews.com": "The Daily News",
  "dailygazette.com": "The Daily Gazette",
  "kitv.com": "KITV",
  "riponpress.com": "Ripon Press",
  "telegraphherald.com": "Telegraph Herald",
  "usatoday.com": "USA Today",
  "abc12.com": "ABC 12",
  "apnews.com": "AP News",
  "cbs19news.com": "CBS 19 News",
  "kake.com": "KAKE",
  "khq.com": "KHQ",
  "ktbs.com": "KTBS",
  "kten.com": "KTEN",
  "kvoa.com": "KVOA",
  "kwwl.com": "KWWL",
  "local3news.com": "Local 3 News",
  "montanarightnow.com": "Montana Right Now",
  "seacoastecho.com": "The Sea Coast Echo",
  "starlocalmedia.com": "Star Local Media",
  "streetinsider.com": "StreetInsider",
  "wboc.com": "WBOC",
  "weny.com": "WENY",
  "wfxg.com": "WFXG FOX 54",
  "wkow.com": "WKOW",
  "wtnzfox43.com": "WTNZ FOX 43",
  "wvnews.com": "WV News",
  "advantagenews.com": "Advantage News",
  "an17.com": "AN17 Local News",
  "azdailysun.com": "Arizona Daily Sun",
  "dailycourier.com": "The Daily Courier",
  "dailyrepublic.com": "Daily Republic",
  "davisenterprise.com": "The Davis Enterprise",
  "delawarebusinessnow.com": "Delaware Business Now",
  "financialcontent.com": "FinancialContent",
  "businessinsurance.com": "Business Insurance",
  "kdhnews.com": "KDH News",
  "khqa.com": "KHQA",
  "kmzu.com": "KMZU",
  "kpvi.com": "KPVI",
  "ktvo.com": "KTVO",
  "kulr8.com": "KULR 8",
  "chroniclejournal.com": "The Chronicle-Journal",
  "mydailyrecord.com": "The Daily Record",
  "nbcrightnow.com": "NBC Right Now",
  "newschannel20.com": "NewsChannel 20",
  "openpr.com": "openPR",
  "observer-reporter.com": "Observer-Reporter",
  "swxlocalsports.com": "SWX Local Sports",
  "waow.com": "WAOW",
  "wpgxfox28.com": "WPGX FOX 28",
  "wqow.com": "WQOW",
  "wvua23.com": "WVUA 23",
  "wxow.com": "WXOW",
  "wyomingnews.com": "Wyoming News",
  "wyomingnewsnow.tv": "Wyoming News Now",
});

const hostOf = (url: string | undefined | null): string => {
  try {
    return url ? new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "") : "";
  } catch {
    return "";
  }
};
/** The table's name for this host or any of its subdomains ("news.azdailysun.com"), else undefined. */
export function knownOutletName(urlOrHost: string | undefined | null): string | undefined {
  const host = hostOf(urlOrHost);
  if (!host) return undefined;
  for (const [h, name] of Object.entries(OUTLET_NAMES)) if (host === h || host.endsWith("." + h)) return name;
  return undefined;
}
/** True for a label that is just an address: "azdailysun.com", "www.ktbs.com", "https://ktbs.com/x". */
export const looksLikeDomain = (s: string | undefined | null): boolean => /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#:].*)?$/i.test(String(s ?? "").trim());
/** A readable name from a host the table does not know: "my-local-paper.com" is "My Local Paper"; a short call sign ("kxyz.com") is "KXYZ". */
export function nameFromHost(host: string): string {
  const label = host.replace(/^www\./, "").split(".")[0] ?? "";
  if (!label) return host;
  if (/^[a-z]{2,5}$/i.test(label) && /^[kw]/i.test(label)) return label.toUpperCase();
  return label.split(/[-_]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
/**
 * The name a client reads for one placement. The outlet's own saved name wins when it is a real name; a missing name or a bare address becomes the table's name
 * for the host, and a host the table does not know becomes a readable name, never the address.
 */
export function outletDisplayName(saved: string | undefined | null, url?: string | null): string {
  const name = String(saved ?? "").replace(/\s+/g, " ").trim();
  if (name && !looksLikeDomain(name)) return name;
  const host = hostOf(url) || (looksLikeDomain(name) ? hostOf(name) : "");
  return knownOutletName(host) ?? (host ? nameFromHost(host) : name);
}
