// Local Services Ads watch (phase R): the "Google guaranteed" box shows in an ordinary organic answer, so knowing who
// runs ads for a keyword costs nothing. Pure: it reads the items of one stored check and says it in words.

// (No imports from the app: the MCP and the server read this too.)

export interface LsaItem {
  type: string;
  rankGroup?: number;
  domain?: string;
  url?: string;
  title?: string;
  phone?: string;
  ratingValue?: number;
  ratingVotes?: number;
  /** A box was shown but the answer didn't say who: not an advertiser. */
  placeholder?: boolean;
}
/** How the client's own listing is recognised besides its website: its phone, or its exact Business Profile name. */
export interface LsaIdentity {
  phone?: string;
  name?: string;
}

const hostOf = (raw: string | undefined) => (raw ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
const phoneKey = (raw: string | undefined) => {
  const d = (raw ?? "").replace(/\D+/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};
const nameKey = (raw: string | undefined) => (raw ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function isMine(it: LsaItem, projectDomain: string | undefined, identity: LsaIdentity | undefined): boolean {
  const want = hostOf(projectDomain);
  if (want) {
    const h = hostOf(it.domain || it.url);
    if (h && h === want) return true;
  }
  const phone = phoneKey(identity?.phone);
  if (phone && phoneKey(it.phone) === phone) return true;
  const name = nameKey(identity?.name);
  return !!name && nameKey(it.title) === name;
}

export interface LsaAdvertiser {
  name: string;
  domain?: string;
  rating?: number;
  votes?: number;
  /** The client's own listing (by website, phone or exact Business Profile name). */
  mine: boolean;
}

export interface LsaFlag {
  /** A Local Services Ads box was in the answer. */
  shown: boolean;
  advertisers: LsaAdvertiser[];
  /** Advertisers that are not the client. */
  competitors: number;
  mineRuns: boolean;
  /** One plain sentence, or "" when no box was shown. */
  text: string;
}

const NONE: LsaFlag = { shown: false, advertisers: [], competitors: 0, mineRuns: false, text: "" };

/** What a check says about Local Services Ads. `types` is the check's item types: a box with no readable advertisers still counts. */
export function lsaOf(items: readonly LsaItem[] | undefined, projectDomain?: string, identity?: LsaIdentity, types?: readonly string[]): LsaFlag {
  const boxes = (items ?? []).filter((i) => i.type === "local_services");
  // A placeholder says "a Local Services box was shown", never "an advertiser"; real advertisers (if any came with it) count as usual.
  const ads = boxes.filter((i) => !i.placeholder).sort((a, b) => (a.rankGroup ?? 0) - (b.rankGroup ?? 0));
  if (!ads.length) return boxes.length || types?.includes("local_services") ? { ...NONE, shown: true, text: "Local Services Ads are shown for this keyword (the advertisers were not listed)." } : NONE;
  const advertisers: LsaAdvertiser[] = ads.map((a) => ({
    name: a.title || a.domain || "An advertiser",
    ...(a.domain ? { domain: a.domain } : {}),
    ...(a.ratingValue != null ? { rating: a.ratingValue } : {}),
    ...(a.ratingVotes != null ? { votes: a.ratingVotes } : {}),
    mine: isMine(a, projectDomain, identity),
  }));
  const competitors = advertisers.filter((a) => !a.mine).length;
  const mineRuns = advertisers.some((a) => a.mine);
  const s = (n: number) => (n === 1 ? "" : "s");
  const text = mineRuns
    ? competitors
      ? `You run Local Services Ads here, and ${competitors} other business${competitors === 1 ? "" : "es"} do too.`
      : "You are the only business running Local Services Ads here."
    : `${competitors} competitor${s(competitors)} run${competitors === 1 ? "s" : ""} Local Services Ads for this keyword.`;
  return { shown: true, advertisers, competitors, mineRuns, text };
}
