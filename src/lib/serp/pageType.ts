// ---------------------------------------------------------------------------
// What kind of page is each top-10 result? (handoff item D: "the consensus")
//
// Matching the SERP's consensus is the first thing to get right: if the top 10
// were directories and we built a directory-style page, and a month later
// Google ranks blogs or news instead, that page will not rank, and the layout
// has to change. So every organic result is read as one of:
//
//   directory    review/listing sites (Yelp, Angi, Thumbtack, "best of" list sites)
//   forum        forums, social networks, Q&A
//   article      a blog post, news story or guide
//   service      a local business's own page (home, service or location page)
//   national     a national brand or franchise
//   marketplace  a store or marketplace (Amazon, eBay, Etsy ...)
//
// The classifier is a set of plain rules over the domain, the address and the
// title; it says what it saw, never guesses beyond that, and "service" is the
// answer when nothing else fits (a small business site). The dominant type of a
// top 10 is the one with at least 4 results and more than any other; otherwise
// the SERP is "mixed".
//
// Pure: the server, the app and the MCP load it.
// ---------------------------------------------------------------------------

import { isDirectory, domainOf, type RankedItem } from "../rank/competitors.ts";

export type PageType = "directory" | "forum" | "article" | "service" | "national" | "marketplace";
export type Dominant = PageType | "mixed";

export const PAGE_TYPES: readonly PageType[] = ["directory", "forum", "article", "service", "national", "marketplace"];

export const PAGE_TYPE_LABEL: Record<Dominant, string> = {
  directory: "Directories",
  forum: "Forums / social",
  article: "Blog / news articles",
  service: "Local business pages",
  national: "National brands",
  marketplace: "Marketplaces / stores",
  mixed: "Mixed (no clear majority)",
};

/** For a sentence: "the target page is built as ...". */
export const PAGE_TYPE_BUILT_AS: Record<PageType, string> = {
  directory: "a directory-style page",
  forum: "a forum-style page",
  article: "a blog or news article",
  service: "a local business service page",
  national: "a national-brand page",
  marketplace: "a store page",
};

const SOCIAL = ["facebook.com", "instagram.com", "youtube.com", "tiktok.com", "reddit.com", "quora.com", "pinterest.com", "twitter.com", "x.com", "linkedin.com", "flickr.com", "nextdoor.com", "yelp.com/biz_photos"];
const MARKETPLACE = ["amazon.com", "ebay.com", "etsy.com", "walmart.com", "target.com", "bestbuy.com", "aliexpress.com", "alibaba.com", "wayfair.com", "autozone.com", "oreillyauto.com", "advanceautoparts.com", "homedepot.com", "lowes.com", "carid.com", "summitracing.com"];
/** National brands and franchises in the detailing, tint and PPF world (and the big auto chains). */
const NATIONAL = [
  "ceramicpro.com", "xpel.com", "llumar.com", "3m.com", "suntekfilms.com", "madico.com", "huperoptik.com", "solargard.com", "meguiars.com", "armorall.com", "turtlewax.com",
  "chemicalguys.com", "adamspolishes.com", "griotsgarage.com", "gtechniq.com", "ziebart.com", "maaco.com", "caliberauto.com", "jiffylube.com", "autobell.com", "mrcarwash.com",
  "detailgarage.com", "dentwizard.com", "tintworld.com", "windowtintingnation.com", "carwashusa.com", "mister-car-wash.com", "driveandshine.com", "gerbercollision.com",
  "pepboys.com", "midas.com", "meineke.com", "firestonecompleteautocare.com", "tires-easy.com", "discounttire.com", "sunbrite.com",
];
/** News-site names: a strong word anywhere in the first label of the domain ("naplesdailynews"), or "times" at its end. */
const NEWS_PART = /^[^.]*(news|herald|tribune|gazette|chronicle|dailypress)[^.]*\.|^[^.]*times\./;
const NEWS_DOMAINS = ["forbes.com", "nytimes.com", "cnn.com", "usatoday.com", "yahoo.com", "msn.com", "motortrend.com", "caranddriver.com", "roadandtrack.com", "autoblog.com", "carbuzz.com", "hotcars.com", "thedrive.com", "jalopnik.com", "wikipedia.org", "wikihow.com", "medium.com", "substack.com"];

const ARTICLE_PATH = /\/(blog|blogs|news|articles?|guides?|resources?|learn|learning|insights?|tips|magazine|stories|story|posts?|press|knowledge|knowledge-base|how-to|advice|education)(\/|$)/;
const DATE_PATH = /\/(19|20)\d\d\/(0?[1-9]|1[0-2])(\/|$)/;
const ARTICLE_TITLE = /^(how (to|do|much|long|often)|why |what (is|are|does|’s|'s)|when to |should you |is it |can you |\d+\s+(best|ways|tips|things|reasons|mistakes|signs)|the (best|ultimate|complete) |guide to |a guide|complete guide|ultimate guide|everything you need)/i;
const DIRECTORY_TITLE = /(top\s*\d+|\d+\s+best|best\s+\d+|best\s+.{3,40}\s+(near|in)\s)/i;
const FORUM_PATH = /\/(forum|forums|threads?|topic|topics|discussion|discussions|community|questions?|r\/[^/]+\/comments)(\/|$)/;

const onList = (d: string, list: readonly string[]) => list.some((x) => d === x || d.endsWith(`.${x}`));

/** Which kind of page one organic result is. */
export function classifyResult(it: { domain?: string; url?: string; title?: string }): PageType {
  const d = domainOf(it) ?? "";
  const path = (() => {
    try {
      return new URL(it.url ?? "").pathname.toLowerCase();
    } catch {
      return String(it.url ?? "").toLowerCase().replace(/^https?:\/\/[^/]+/, "");
    }
  })();
  const title = String(it.title ?? "").trim();
  if (d && onList(d, MARKETPLACE)) return "marketplace";
  if (d && (onList(d, SOCIAL) || FORUM_PATH.test(path))) return "forum";
  if (d && onList(d, NEWS_DOMAINS)) return "article";
  if (d && isDirectory(d)) {
    // isDirectory also covers forum-named hosts; those were caught above only when on the social list.
    return /forum|motorsclub|ownersclub|bimmerpost/.test(d) ? "forum" : "directory";
  }
  if (FORUM_PATH.test(path)) return "forum";
  if (ARTICLE_PATH.test(path) || DATE_PATH.test(path) || (d && NEWS_PART.test(d))) return "article";
  if (d && onList(d, NATIONAL)) return "national";
  if (ARTICLE_TITLE.test(title)) return "article";
  if (DIRECTORY_TITLE.test(title) && path.split("/").filter(Boolean).length >= 1) return "directory";
  return "service";
}

export interface TypeMix {
  counts: Record<PageType, number>;
  /** Results counted (organic, top 10). */
  total: number;
  dominant: Dominant;
}

const zero = (): Record<PageType, number> => ({ directory: 0, forum: 0, article: 0, service: 0, national: 0, marketplace: 0 });

/** The page-type mix of a check's top 10 organic results, and its dominant type (at least 4 and more than any other; else mixed). */
export function typeMix(items: readonly RankedItem[], top = 10): TypeMix {
  const counts = zero();
  let total = 0;
  const seen = new Set<number>();
  for (const it of items) {
    if (it.type !== "organic" || it.rankGroup == null || it.rankGroup > top || seen.has(it.rankGroup)) continue;
    seen.add(it.rankGroup);
    counts[classifyResult(it)]++;
    total++;
  }
  const ranked = PAGE_TYPES.map((t) => [t, counts[t]] as const).sort((a, b) => b[1] - a[1]);
  const dominant: Dominant = total >= 5 && ranked[0][1] >= 4 && ranked[0][1] > ranked[1][1] ? ranked[0][0] : "mixed";
  return { counts, total, dominant };
}

/** "5 directories, 3 blog / news articles, 2 local business pages". */
export function describeMix(m: TypeMix): string {
  const word: Record<PageType, [string, string]> = {
    directory: ["directory", "directories"],
    forum: ["forum / social result", "forum / social results"],
    article: ["blog / news article", "blog / news articles"],
    service: ["local business page", "local business pages"],
    national: ["national brand", "national brands"],
    marketplace: ["marketplace / store", "marketplaces / stores"],
  };
  const parts = PAGE_TYPES.filter((t) => m.counts[t] > 0)
    .sort((a, b) => m.counts[b] - m.counts[a])
    .map((t) => `${m.counts[t]} ${word[t][m.counts[t] === 1 ? 0 : 1]}`);
  return parts.length ? parts.join(", ") : "no organic results";
}

/** The page type a site page of this kind (from the sitemap inventory) is built as, or null when it can't be said. */
export function pageTypeOfKind(kind: string | null | undefined): PageType | null {
  switch (String(kind ?? "").toLowerCase()) {
    case "blog":
    case "blogpost":
    case "post":
    case "article":
    case "news":
      return "article";
    case "service":
    case "location":
    case "home":
    case "homepage":
    case "product":
    case "about":
    case "contact":
      return "service";
    case "directory":
    case "listing":
      return "directory";
    default:
      return null;
  }
}
