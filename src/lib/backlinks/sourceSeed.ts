// ---------------------------------------------------------------------------
// Curated starter Source Library — the foundational referring domains every
// local business should have in its link/citation profile.
//
// Quality-filtered by design: only legitimate citation, data-aggregator,
// social, directory, review, and (example) industry sources — NOT a spam-blast
// list. Users edit/extend this; loadStarterLibrary() turns each seed into a
// full SourceLibraryEntry. domainKey/aliases are REGISTRABLE domains so they
// match the reconciled referring domains (yp.com ↔ yellowpages.com, etc.).
//
// `industryTags: ["universal"]` = applies to every client. Niche entries carry
// a vertical tag (e.g. "window-tint") and only surface for clients tagged with it.
// ---------------------------------------------------------------------------

import type { SourceSeed } from "./types";

export const UNIVERSAL = "universal";

export const STARTER_SOURCES: SourceSeed[] = [
  // --- Maps / primary local platforms (core) ---
  { domainKey: "apple.com", name: "Apple Maps (Business Connect)", category: "maps", appliesTo: "gmb", industryTags: [UNIVERSAL], priority: "core", submitUrl: "https://businessconnect.apple.com/", notes: "Claim your place on Apple Maps / Siri / Spotlight." },
  { domainKey: "bing.com", name: "Bing Places", category: "maps", appliesTo: "gmb", industryTags: [UNIVERSAL], priority: "core", submitUrl: "https://www.bingplaces.com/" },

  // --- Data aggregators (feed the whole citation ecosystem) ---
  { domainKey: "dataaxle.com", aliases: ["expressupdate.com"], name: "Data Axle (Express Update)", category: "data-aggregator", appliesTo: "gmb", industryTags: [UNIVERSAL], priority: "core", submitUrl: "https://www.expressupdate.com/", notes: "Primary US data aggregator — feeds many downstream directories." },
  { domainKey: "neustarlocaleze.biz", name: "Neustar Localeze", category: "data-aggregator", appliesTo: "gmb", industryTags: [UNIVERSAL], priority: "core", submitUrl: "https://www.neustarlocaleze.biz/" },
  { domainKey: "foursquare.com", name: "Foursquare", category: "data-aggregator", appliesTo: "gmb", industryTags: [UNIVERSAL], priority: "core", submitUrl: "https://business.foursquare.com/", notes: "Aggregator + consumer app; powers many maps/apps." },

  // --- Core citations ---
  { domainKey: "yelp.com", name: "Yelp", category: "citation", appliesTo: "both", industryTags: [UNIVERSAL], priority: "core", submitUrl: "https://biz.yelp.com/" },
  { domainKey: "yellowpages.com", aliases: ["yp.com"], name: "Yellow Pages", category: "citation", appliesTo: "both", industryTags: [UNIVERSAL], priority: "core", submitUrl: "https://www.yellowpages.com/" },
  { domainKey: "bbb.org", name: "Better Business Bureau", category: "citation", appliesTo: "both", industryTags: [UNIVERSAL], priority: "core", submitUrl: "https://www.bbb.org/get-listed" },
  { domainKey: "facebook.com", name: "Facebook Page", category: "social", appliesTo: "both", industryTags: [UNIVERSAL], priority: "core", submitUrl: "https://www.facebook.com/pages/create" },
  { domainKey: "mapquest.com", name: "MapQuest", category: "maps", appliesTo: "gmb", industryTags: [UNIVERSAL], priority: "recommended" },
  { domainKey: "nextdoor.com", name: "Nextdoor", category: "citation", appliesTo: "gmb", industryTags: [UNIVERSAL], priority: "recommended", submitUrl: "https://business.nextdoor.com/" },
  { domainKey: "superpages.com", name: "Superpages", category: "citation", appliesTo: "both", industryTags: [UNIVERSAL], priority: "recommended" },
  { domainKey: "whitepages.com", name: "Whitepages", category: "citation", appliesTo: "both", industryTags: [UNIVERSAL], priority: "recommended" },
  { domainKey: "dexknows.com", name: "DexKnows", category: "citation", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "citysearch.com", name: "Citysearch", category: "citation", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional" },

  // --- General business directories ---
  { domainKey: "manta.com", name: "Manta", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "recommended" },
  { domainKey: "chamberofcommerce.com", name: "ChamberofCommerce.com", category: "directory", appliesTo: "both", industryTags: [UNIVERSAL], priority: "recommended" },
  { domainKey: "hotfrog.com", name: "Hotfrog", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "merchantcircle.com", name: "MerchantCircle", category: "directory", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "elocal.com", name: "eLocal", category: "directory", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "ezlocal.com", name: "EZlocal", category: "directory", appliesTo: "gmb", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "brownbook.net", name: "Brownbook", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "cylex-usa.com", name: "Cylex", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "showmelocal.com", name: "ShowMeLocal", category: "directory", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "local.com", name: "Local.com", category: "directory", appliesTo: "both", industryTags: [UNIVERSAL], priority: "recommended" },
  { domainKey: "n49.com", name: "N49", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "tupalo.com", name: "Tupalo", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "2findlocal.com", name: "2FindLocal", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "ibegin.com", name: "iBegin", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "yellowbot.com", name: "YellowBot", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "citysquares.com", name: "CitySquares", category: "directory", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "insiderpages.com", name: "Insider Pages", category: "directory", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "kudzu.com", name: "Kudzu", category: "directory", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "judysbook.com", name: "Judy's Book", category: "directory", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "golocal247.com", name: "GoLocal247", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "yalwa.com", name: "Yalwa", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "fyple.com", name: "Fyple", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "opendi.us", name: "Opendi", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "iglobal.co", name: "iGlobal", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "storeboard.com", name: "Storeboard", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "callupcontact.com", name: "CallUpContact", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "bizhwy.com", name: "BizHwy", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "freelistingusa.com", name: "FreeListingUSA", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "find-us-here.com", name: "Find-Us-Here", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "zipleaf.us", name: "Zipleaf", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },

  // --- Social / foundational profiles ---
  { domainKey: "linkedin.com", name: "LinkedIn Company Page", category: "social", appliesTo: "both", industryTags: [UNIVERSAL], priority: "recommended", submitUrl: "https://www.linkedin.com/company/setup/new/" },
  { domainKey: "instagram.com", name: "Instagram", category: "social", appliesTo: "both", industryTags: [UNIVERSAL], priority: "recommended" },
  { domainKey: "x.com", aliases: ["twitter.com"], name: "X (Twitter)", category: "social", appliesTo: "both", industryTags: [UNIVERSAL], priority: "recommended" },
  { domainKey: "youtube.com", name: "YouTube Channel", category: "social", appliesTo: "both", industryTags: [UNIVERSAL], priority: "recommended" },
  { domainKey: "pinterest.com", name: "Pinterest", category: "social", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "tumblr.com", name: "Tumblr", category: "social", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "about.me", name: "About.me", category: "social", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "gravatar.com", name: "Gravatar", category: "social", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "crunchbase.com", name: "Crunchbase", category: "directory", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional", notes: "Especially useful for B2B / brand entity." },
  { domainKey: "medium.com", name: "Medium", category: "social", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "reddit.com", name: "Reddit", category: "social", appliesTo: "website", industryTags: [UNIVERSAL], priority: "optional" },

  // --- Review platforms ---
  { domainKey: "trustpilot.com", name: "Trustpilot", category: "review", appliesTo: "both", industryTags: [UNIVERSAL], priority: "recommended", submitUrl: "https://business.trustpilot.com/" },
  { domainKey: "angi.com", aliases: ["angieslist.com"], name: "Angi (Angie's List)", category: "review", appliesTo: "both", industryTags: [UNIVERSAL], priority: "recommended", notes: "Strong for home-services verticals." },
  { domainKey: "thumbtack.com", name: "Thumbtack", category: "review", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional" },
  { domainKey: "houzz.com", name: "Houzz", category: "review", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional", notes: "Home / remodeling / design." },
  { domainKey: "birdeye.com", name: "BirdEye", category: "review", appliesTo: "both", industryTags: [UNIVERSAL], priority: "optional" },

  // --- Industry examples (tagged; only surface for matching clients) ---
  { domainKey: "xpel.com", name: "XPEL Installer Locator", category: "industry", appliesTo: "both", industryTags: ["window-tint", "ppf", "automotive"], priority: "recommended", notes: "Manufacturer dealer/installer locator — high-relevance niche citation." },
  { domainKey: "windowtintlocator.com", name: "Window Tint Locator", category: "industry", appliesTo: "gmb", industryTags: ["window-tint", "automotive"], priority: "optional" },
];
