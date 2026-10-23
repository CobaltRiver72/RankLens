// ---------------------------------------------------------------------------
// Backlinks — which fields are filterable, and what each one means.
//
// Every field here earned its place against a measured fill rate on real data
// (1,777 links / 1,067 referring domains for NVS Customs). The rule applied
// throughout: a filter that cannot change the row set, or that answers a
// question nobody asks, is clutter in the one menu the user has to scan.
//
// Deliberately NOT filterable, so this doesn't get re-litigated as an oversight:
//
//   confidence   Deterministic from bucket + gsc + verification, and its middle
//                value pools the 195 confirmed links with the 268 whose page is
//                verified NOT indexed — best with worst. Classification already
//                says it, in words.
//   platform     20% filled and only three stored values, one of them the
//                compound string "ecommerce, wordpress". Its real use (spotting
//                editable listings) is already consumed by classifyLinkKind and
//                surfaced as Type + "Editable listing".
//   matchTier    Internal provenance of how a row was matched, not a question.
//   verifiedAt   Indexation answers it; "verified between two dates" has no user.
//   Domains' four per-tool link counts. NOT because they're redundant — linkCount
//                is a max() across tools, so the per-tool detail is genuinely
//                lost — but because the question is a COMPARISON ("Ahrefs says
//                40, GSC says 1"), which a range control cannot express. The
//                Overlap card (on the Overview tab) owns tool disagreement.
//   Everything Ahrefs offers that we hold no data for: IP address, Language,
//                Author, Keywords in top 100, Page category, Content type,
//                No. of redirects, Backlink type, Homepage links, External
//                links, Linked domains, Dofollow ref. domains, and Ahrefs' own
//                "Best links" score. No column, no mapping, no ingest path.
//                (`sponsored` is NOT in this class — it has a full ingest path
//                and all 1,777 links were assessed, so it ships as an option
//                that honestly reads "Sponsored · 0".)
// ---------------------------------------------------------------------------

import type { DomainEntity, LinkEntity } from "@/lib/backlinks/types";
import type { EnumOption, FieldRegistry, FilterState } from "@/lib/filters/model";
import { BUCKET_LABEL } from "@/lib/backlinks/copy";
import {
  classifyLinkKind,
  isEditableLink,
  LINK_KIND_LABEL,
  relTokens,
  toolTokens,
  type LinkKind,
} from "@/lib/backlinks/linkType";

const BUCKET_OPTIONS: EnumOption[] = (Object.keys(BUCKET_LABEL) as (keyof typeof BUCKET_LABEL)[]).map((k) => ({
  value: k,
  label: BUCKET_LABEL[k],
}));

const TOOL_OPTIONS: EnumOption[] = [
  { value: "gsc", label: "Google Search Console" },
  { value: "ahrefs", label: "Ahrefs" },
  { value: "semrush", label: "Semrush" },
  { value: "mangools", label: "Mangools" },
  { value: "dataforseo", label: "DataForSEO" },
];

/** The four token modes, offered only where a row can hold SEVERAL tokens. */
const TOKEN_MODES = ["any", "all", "only", "none"] as const;

const DR_BUCKETS = [
  // Ends are inclusive, so they must not overlap: 0-10 / 10-30 would make two
  // labels true for DR 10 and double-count it.
  { label: "0–9", min: 0, max: 9 },
  { label: "10–29", min: 10, max: 29 },
  { label: "30–69", min: 30, max: 69 },
  { label: "70+", min: 70 },
];

const TRAFFIC_BUCKETS = [
  { label: "0", min: 0, max: 0 },
  { label: "1–99", min: 1, max: 99 },
  { label: "100–999", min: 100, max: 999 },
  { label: "1k+", min: 1000 },
];

/** Old field id → current one, so a stored state doesn't silently widen on a rename. */
export const FIELD_ALIASES: Record<string, string> = {};

export const LINK_FILTERS: FieldRegistry<LinkEntity> = {
  table: "backlinksLinks",
  aliases: FIELD_ALIASES,
  fields: [
    // --- Authority -------------------------------------------------------
    {
      id: "dr",
      label: "DR",
      group: "Authority",
      kind: "number",
      unit: "score",
      buckets: DR_BUCKETS,
      hint: "Ahrefs Domain Rating of the referring domain.",
      num: (l) => l.domainRating,
    },
    {
      id: "domainTraffic",
      label: "Domain traffic",
      short: "Traffic",
      group: "Authority",
      kind: "number",
      unit: "int",
      buckets: TRAFFIC_BUCKETS,
      num: (l) => l.domainTraffic,
    },
    {
      id: "ur",
      label: "UR",
      group: "Authority",
      kind: "number",
      unit: "score",
      hint: "URL Rating of the referring PAGE. Never filled by a live domain check, so its coverage stays lower than DR's.",
      num: (l) => l.urlRating,
    },
    {
      id: "as",
      label: "AS",
      group: "Authority",
      kind: "number",
      unit: "score",
      hint: "Semrush Authority Score of the referring page.",
      num: (l) => l.pageAscore,
    },
    { id: "pageTraffic", label: "Page traffic", group: "Authority", kind: "number", unit: "int", num: (l) => l.pageTraffic },

    // --- Mangools (sparse) ----------------------------------------------
    // Offered only when the loaded set actually holds a value, so a client with
    // no Mangools export never sees a control that can only return nothing.
    { id: "trustFlow", label: "Trust Flow", group: "Mangools", kind: "number", unit: "score", sparse: true, num: (l) => l.trustFlow },
    { id: "citationFlow", label: "Citation Flow", group: "Mangools", kind: "number", unit: "score", sparse: true, num: (l) => l.citationFlow },

    // --- Link ------------------------------------------------------------
    {
      id: "rel",
      label: "Rel",
      group: "Link",
      kind: "enum",
      modes: ["any", "all", "only", "none"],
      // OR-ed tokens, not one label per row: a link that is both nofollow and
      // UGC shows the "UGC" badge but must still be found by Rel: nofollow.
      // That is what the old "Nofollow/UGC" preset meant.
      tokens: (l) => relTokens(l),
      options: [
        { value: "dofollow", label: "Dofollow" },
        { value: "nofollow", label: "Nofollow" },
        { value: "ugc", label: "UGC" },
        { value: "sponsored", label: "Sponsored" },
        { value: "mixed", label: "Mixed", hint: "Tools disagreed about this link's rel." },
      ],
    },
    {
      id: "linkKind",
      label: "Type",
      group: "Link",
      kind: "enum",
      tokens: (l) => [classifyLinkKind(l).kind],
      options: (Object.keys(LINK_KIND_LABEL) as LinkKind[]).map((k) => ({ value: k, label: LINK_KIND_LABEL[k] })),
    },
    {
      id: "editable",
      label: "Editable listing",
      group: "Link",
      kind: "bool",
      hint: "Profiles, citations, directories and socials — listings you control and can fix NAP on. Best-effort; still verify each.",
      bool: (l) => isEditableLink(l),
    },
    {
      id: "anchorEmpty",
      label: "Anchor is empty",
      group: "Link",
      kind: "bool",
      hint: "Image links and bare-URL links have no anchor text.",
      bool: (l) => !(l.anchor ?? "").trim(),
    },
    { id: "anchor", label: "Anchor", group: "Link", kind: "text", text: (l) => l.anchor ?? "" },

    // --- Presence --------------------------------------------------------
    { id: "bucket", label: "Classification", group: "Presence", kind: "enum", tokens: (l) => [l.bucket], options: BUCKET_OPTIONS },
    {
      id: "tools",
      label: "Found by",
      group: "Presence",
      kind: "enum",
      modes: [...TOKEN_MODES],
      hint: "ANY = at least one of these. ALL = every one of these. ONLY = these and no others.",
      tokens: (l) => toolTokens(l),
      options: TOOL_OPTIONS,
    },
    {
      id: "indexation",
      label: "Indexation",
      group: "Presence",
      kind: "enum",
      hint: "Whether the REFERRING page is in Google's index — the only signal here that cost money to get.",
      tokens: (l) => [
        l.pageNoindex === true
          ? "noindex"
          : l.pageIndexed === true
            ? "indexed"
            : l.pageIndexed === false
              ? "not-indexed"
              : l.verifiedAt != null
                ? "checked-no-verdict"
                : "not-checked",
      ],
      options: [
        { value: "indexed", label: "Verified indexed" },
        { value: "not-indexed", label: "Verified not indexed" },
        { value: "noindex", label: "Page says noindex" },
        { value: "checked-no-verdict", label: "Checked, no verdict" },
        // "Not checked", never "Never checked": a row whose check errored was
        // checked. And never any wording containing "not indexed" — absence of
        // a check is not evidence about Google.
        { value: "not-checked", label: "Not checked" },
      ],
    },
    {
      id: "verdict",
      label: "Your verdict",
      group: "Reviewed",
      kind: "enum",
      // "Not reviewed yet" is the load-bearing option, not the six verdicts:
      // triaging a thousand domains only works if you can see what is LEFT.
      hint: "What you found when you checked it yourself. Separate from the crawler tools' opinion.",
      tokens: (r) => [r.verdict ?? "not-reviewed"],
      options: [
        { value: "not-reviewed", label: "Not reviewed yet" },
        { value: "alive", label: "Alive", hint: "Checked it — link is there and fine." },
        { value: "unclaimed", label: "Unclaimed listing", hint: "A directory entry that still needs claiming." },
        { value: "link-removed", label: "Link removed", hint: "Page loads, but our link is gone." },
        { value: "page-gone", label: "Page 404", hint: "That specific URL is gone." },
        { value: "site-dead", label: "Site dead", hint: "The whole website is gone." },
        { value: "toxic", label: "Toxic", hint: "Live, but we do not want this link." },
      ],
    },
    {
      id: "linkLive",
      label: "Link status",
      group: "Presence",
      kind: "enum",
      tokens: (l) => [l.linkLive],
      options: [
        { value: "live", label: "Live" },
        { value: "lost", label: "Lost", hint: "Every tool that covers this link now reports it gone." },
        { value: "unknown", label: "Unknown (no crawler has this link)" },
      ],
    },
    {
      id: "lostBy",
      label: "Reported lost by",
      group: "Presence",
      kind: "enum",
      modes: [...TOKEN_MODES],
      // Kept separate from "Link status" on purpose: linkLive is "lost" only when
      // EVERY covering tool agrees (199 rows), while at least one tool reports a
      // loss on 274. The old "Lost" chip meant the second, wider set.
      hint: "At least one tool reports the link gone — a wider set than Link status: Lost, which needs every tool to agree.",
      tokens: (l) => {
        const out: string[] = [];
        if (l.ahrefsLost) out.push("ahrefs");
        if (l.semrushLost) out.push("semrush");
        if (l.mangoolsLost) out.push("mangools");
        if (l.dataforseoLost) out.push("dataforseo");
        return out;
      },
      options: TOOL_OPTIONS.filter((o) => o.value !== "gsc"),
    },
    {
      id: "spam",
      label: "Spam",
      group: "Presence",
      kind: "enum",
      // Three states, not a yes/no: `isSpam` is stored as an explicit false for
      // 368 links and left undefined for 833. "Spam: no" over the undefined ones
      // would claim Ahrefs cleared links it never looked at.
      hint: "The spam flag the API gave (Ahrefs' \"Is spam\", DataForSEO's spam score). 833 links were never assessed — those are not the same as 'not spam'.",
      tokens: (l) => [l.isSpam === true ? "flagged" : l.isSpam === false ? "not-flagged" : "not-assessed"],
      options: [
        { value: "flagged", label: "Flagged as spam" },
        { value: "not-flagged", label: "Assessed, not flagged" },
        { value: "not-assessed", label: "Not assessed" },
      ],
    },
    {
      id: "looksLikeSpam",
      label: "Looks like spam",
      group: "Presence",
      kind: "enum",
      hint: "The stricter spam rules (a template network, an SEO-sales anchor, a throwaway or site-checker name) suggest this site is spam. Only a suggestion: the link stays in the list until you confirm or say Not spam.",
      tokens: (l) => [l.suggestedSpam ? "looks-like-spam" : "no"],
      options: [
        { value: "looks-like-spam", label: "Looks like spam" },
        { value: "no", label: "Not suggested" },
      ],
    },

    // --- Pages -----------------------------------------------------------
    { id: "referringPage", label: "Referring page (URL)", group: "Pages", kind: "text", text: (l) => l.displayUrl },
    { id: "referringDomain", label: "Referring domain", group: "Pages", kind: "text", text: (l) => l.sourceDomainKey },
    { id: "referringTitle", label: "Referring page title", group: "Pages", kind: "text", text: (l) => l.referringTitle ?? "" },
    { id: "targetPage", label: "Target page (yours)", group: "Pages", kind: "text", text: (l) => l.targetUrlKey ?? "" },

    // --- Dates -----------------------------------------------------------
    { id: "firstSeen", label: "First seen", group: "Dates", kind: "date", date: (l) => l.firstSeen },
    { id: "lastSeen", label: "Last seen", group: "Dates", kind: "date", date: (l) => l.lastSeen },
  ],
};

export const DOMAIN_FILTERS: FieldRegistry<DomainEntity> = {
  table: "backlinksDomains",
  aliases: FIELD_ALIASES,
  fields: [
    {
      id: "spamFlag",
      label: "Flagged by the API",
      group: "Reviewed",
      kind: "enum",
      hint: "The spam flag the API gave on any link from this source (Ahrefs' \"Is spam\", DataForSEO's spam score). Their judgement, not yours — pair it with your verdict.",
      tokens: (r) => [(r as { spamLinks?: number }).spamLinks ? "spam" : "clean"],
      options: [
        { value: "spam", label: "Flagged as spam" },
        { value: "clean", label: "Not flagged" },
      ],
    },
    {
      id: "looksLikeSpam",
      label: "Looks like spam",
      group: "Reviewed",
      kind: "enum",
      hint: "The stricter spam rules (a template network, an SEO-sales anchor, a throwaway or site-checker name) suggest this site is spam. Only a suggestion: the site stays in the list until you confirm or say Not spam.",
      tokens: (r) => [r.suggestedSpam ? "looks-like-spam" : "no"],
      options: [
        { value: "looks-like-spam", label: "Looks like spam" },
        { value: "no", label: "Not suggested" },
      ],
    },
    {
      id: "verdict",
      label: "Your verdict",
      group: "Reviewed",
      kind: "enum",
      // "Not reviewed yet" is the load-bearing option, not the six verdicts:
      // triaging a thousand domains only works if you can see what is LEFT.
      hint: "What you found when you checked it yourself. Separate from the crawler tools' opinion.",
      tokens: (r) => [r.verdict ?? "not-reviewed"],
      options: [
        { value: "not-reviewed", label: "Not reviewed yet" },
        { value: "alive", label: "Alive", hint: "Checked it — link is there and fine." },
        { value: "unclaimed", label: "Unclaimed listing", hint: "A directory entry that still needs claiming." },
        { value: "link-removed", label: "Link removed", hint: "Page loads, but our link is gone." },
        { value: "page-gone", label: "Page 404", hint: "That specific URL is gone." },
        { value: "site-dead", label: "Site dead", hint: "The whole website is gone." },
        { value: "toxic", label: "Toxic", hint: "Live, but we do not want this link." },
      ],
    },
    { id: "linkCount", label: "Links", group: "Volume", kind: "number", unit: "int", num: (d) => d.linkCount },
    { id: "followedLinkCount", label: "Followed links", group: "Volume", kind: "number", unit: "int", num: (d) => d.followedLinkCount },
    { id: "nofollowLinkCount", label: "Nofollow links", group: "Volume", kind: "number", unit: "int", num: (d) => d.nofollowLinkCount },

    { id: "dr", label: "DR", group: "Authority", kind: "number", unit: "score", buckets: DR_BUCKETS, num: (d) => d.bestDomainRating },
    { id: "domainTraffic", label: "Traffic", group: "Authority", kind: "number", unit: "int", buckets: TRAFFIC_BUCKETS, num: (d) => d.domainTraffic },
    { id: "as", label: "AS", group: "Authority", kind: "number", unit: "score", num: (d) => d.bestAscore },
    {
      id: "drSource",
      label: "DR source",
      group: "Authority",
      kind: "enum",
      // The "what have I not paid Ahrefs for yet" filter. Ahrefs has no
      // analogue because in Ahrefs every number is already theirs.
      hint: "Whether this domain's DR came from a live Ahrefs check or from an imported report.",
      tokens: (d) => [d.drLive != null ? "live" : d.bestDomainRating != null ? "imported" : "none"],
      options: [
        { value: "live", label: "Live check" },
        { value: "imported", label: "Imported report" },
        { value: "none", label: "No DR yet" },
      ],
    },
    { id: "trustFlow", label: "Trust Flow", group: "Mangools", kind: "number", unit: "score", sparse: true, num: (d) => d.bestTrustFlow },

    { id: "bucket", label: "Classification", group: "Presence", kind: "enum", tokens: (d) => [d.bucket], options: BUCKET_OPTIONS },
    {
      id: "tools",
      label: "Found by",
      group: "Presence",
      kind: "enum",
      modes: [...TOKEN_MODES],
      tokens: (d) => {
        const out: string[] = [];
        if (d.inGsc) out.push("gsc");
        if (d.inAhrefs) out.push("ahrefs");
        if (d.inSemrush) out.push("semrush");
        if (d.inMangools) out.push("mangools");
        if (d.inDataforseo) out.push("dataforseo");
        return out;
      },
      options: TOOL_OPTIONS,
    },

    { id: "domain", label: "Referring domain", group: "Identity", kind: "text", text: (d) => d.displayHost ?? d.domainKey },

    { id: "firstSeen", label: "First seen", group: "Dates", kind: "date", date: (d) => d.firstSeen },
    { id: "lastSeen", label: "Last seen", group: "Dates", kind: "date", date: (d) => d.lastSeen },
  ],
};

/**
 * Shown as always-visible dropdowns rather than hidden behind "+ Filter".
 * Chosen on coverage, not taste: these are the fields at ~100% fill once the
 * live metrics merge runs, and they are what the old preset chips encoded.
 */
export const LINK_PINNED = ["dr", "domainTraffic", "rel", "bucket"];
export const DOMAIN_PINNED = ["dr", "domainTraffic", "linkCount", "bucket"];

/** Groups in menu order. Anything not listed sorts after these. */
export const GROUP_ORDER = ["Reviewed", "Authority", "Volume", "Link", "Presence", "Pages", "Identity", "Dates", "Mangools"];

export interface BacklinkView {
  key: string;
  label: string;
  hint: string;
  state: FilterState;
}

/**
 * The 11 old preset chips, re-expressed as filter states.
 *
 * They are Views now rather than chips because a chip filtered the table
 * INVISIBLY — a "0 rows" screen could be caused by a chip you'd forgotten was
 * on. Loading a View writes its clauses into the bar, where they are visible,
 * editable and removable one at a time.
 *
 * "All" is gone: it meant "no filters", which the empty bar already says.
 *
 * Each translation is asserted row-for-row against the original predicate in
 * presets.tsx by assertViewParity() — see src/lib/filters/parity.ts.
 */
export const BACKLINK_VIEWS: BacklinkView[] = [
  {
    key: "confirmed",
    label: "Confirmed",
    hint: "In the GSC export and in a crawler tool.",
    state: [{ fieldId: "bucket", v: { kind: "enum", values: ["confirmed"], mode: "any", missing: false } }],
  },
  {
    key: "editable",
    label: "Editable (fixable)",
    hint: "Profiles, citations, directories & socials — listings you control and can fix NAP on.",
    state: [{ fieldId: "editable", v: { kind: "bool", value: true } }],
  },
  {
    key: "ahrefs-only",
    label: "Ahrefs only",
    hint: "Found by Ahrefs only (no other crawler, not in the GSC export).",
    state: [{ fieldId: "tools", v: { kind: "enum", values: ["ahrefs"], mode: "only", missing: false } }],
  },
  {
    key: "semrush-only",
    label: "Semrush only",
    hint: "Found by Semrush only (no other crawler, not in the GSC export).",
    state: [{ fieldId: "tools", v: { kind: "enum", values: ["semrush"], mode: "only", missing: false } }],
  },
  {
    key: "mangools-only",
    label: "Mangools only",
    hint: "Found by Mangools only (no other crawler, not in the GSC export).",
    state: [{ fieldId: "tools", v: { kind: "enum", values: ["mangools"], mode: "only", missing: false } }],
  },
  {
    key: "dataforseo-only",
    label: "DataForSEO only",
    hint: "Found by DataForSEO only (no other crawler, not in the GSC export).",
    state: [{ fieldId: "tools", v: { kind: "enum", values: ["dataforseo"], mode: "only", missing: false } }],
  },
  {
    key: "gsc-only",
    label: "GSC only",
    hint: "In the GSC export but no crawler tool has the link.",
    state: [{ fieldId: "bucket", v: { kind: "enum", values: ["gsc-only"], mode: "any", missing: false } }],
  },
  {
    key: "not-in-gsc-export",
    label: "Not in GSC export",
    hint: "A crawler found it but it is not in the GSC export — absence is not proof Google ignores it.",
    // One clause per field, so this cannot be "tools NONE gsc" + "tools ANY
    // crawlers". These three buckets ARE exactly gsc === "none" && a crawler has
    // it, by the classifier's own rules.
    state: [
      {
        fieldId: "bucket",
        v: {
          kind: "enum",
          values: ["crawler-unverified", "crawler-indexed", "crawler-not-indexed"],
          mode: "any",
          missing: false,
        },
      },
    ],
  },
  {
    key: "dofollow",
    label: "Dofollow",
    hint: "Links with no rel=nofollow restriction.",
    state: [{ fieldId: "rel", v: { kind: "enum", values: ["nofollow"], mode: "none", missing: false } }],
  },
  {
    key: "nofollow-ugc",
    label: "Nofollow/UGC",
    hint: "Nofollow, UGC, or sponsored links.",
    state: [
      { fieldId: "rel", v: { kind: "enum", values: ["nofollow", "ugc", "sponsored"], mode: "any", missing: false } },
    ],
  },
  {
    key: "lost",
    label: "Lost",
    hint: "Reported lost by Ahrefs, Semrush, Mangools, or DataForSEO.",
    // lostBy, NOT linkLive: the old chip ORed the tool flags (274 rows),
    // while linkLive === "lost" needs every covering tool to agree (199).
    state: [
      {
        fieldId: "lostBy",
        v: { kind: "enum", values: ["ahrefs", "semrush", "mangools", "dataforseo"], mode: "any", missing: false },
      },
    ],
  },
];

