// ---------------------------------------------------------------------------
// Round 7: every link and PR placement on record (docs/ROUND-7-PLAN.md).
//
// The record types, all defined here at once (Session A) so the sessions that
// build on them (B kit + checks, C PR, D verification, E costs + results)
// never have to change the schema in parallel.
//
// Files are never in these rows: a FileRef points at the file store
// (server/filesStore.mjs, R2 bucket ranklens-files).
//
// Pure: types and constants only. Shared by the app, the MCP and the server.
// ---------------------------------------------------------------------------

import type { Provenance } from "../provenance.ts";

/** A file in the file store. `sha256` is its id: GET /api/files/<sha256>. */
export interface FileRef {
  key: string;
  sha256: string;
  contentType: string;
  size: number;
  createdAt: number;
  /** "gzip" for an HTML snapshot. */
  contentEncoding?: "gzip";
  /** The uploaded file's name, for display. */
  name?: string;
}

/** A check's result, stored with the kit or release it was run on. */
export interface CheckFinding {
  check: "anchor-mix" | "target-page" | "business-facts" | "fact-statement" | "footprint" | "agency-name" | "author" | "disavow";
  /** warning: shown, never stops an order. block: hard rule, nothing can override it. */
  level: "warning" | "block";
  message: string;
  detail?: Record<string, unknown>;
}

/**
 * The real person a client's placements are written as (the Person entity).
 * Never invented: every social profile carries the evidence it is theirs.
 */
export interface AuthorProfile extends Provenance {
  id: string;
  projectId: string;
  name: string;
  /** Same wording on every placement. */
  bio: string;
  headshot?: FileRef;
  socials: { url: string; network?: string; evidence: string; confirmedAt?: number }[];
  /** Where the person was confirmed as the client's owner or expert. */
  evidence?: string;
  archived?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface KitImage {
  file: FileRef;
  alt: string;
  caption?: string;
  source?: string;
  license?: string;
  /** How wide it sits in the article, and on which side (the editor's picture options). */
  size?: "full" | "half";
  align?: "left" | "center" | "right";
  /** The release's or article's featured image. At most one. */
  featured?: boolean;
}

/** Everything that goes out for one link plan item. */
export interface PlacementKit extends Provenance {
  id: string;
  projectId: string;
  linkPlanItemId: string;
  title: string;
  copyText: string;
  copyHtml: string;
  wordCount: number;
  link: {
    anchorText: string;
    anchorType?: string;
    targetUrl: string;
    /** 1-based paragraph the link sits in, and the sentence around it. */
    paragraph?: number;
    sentence?: string;
    /** rel on the main link (absent = a followed link). */
    rel?: "nofollow" | "sponsored" | "ugc";
  };
  /** Meta title and description, for a guest post that asks for them. */
  metaTitle?: string;
  metaDescription?: string;
  /** The length the vendor asked for, in words. */
  wordCountTarget?: number;
  /** Any other links in the article. */
  extraLinks?: { url: string; anchor: string; rel?: string }[];
  images: KitImage[];
  /** One of the client's AuthorProfiles. Required before the link can be ordered. */
  authorProfileId?: string;
  /** The byline as printed, when it differs from the profile name (it must still be that person). */
  byline?: string;
  status: "draft" | "ready" | "sent";
  /** The "Sent" PlacementVersion, once the kit has gone to the vendor. */
  sentVersionId?: string;
  findings?: CheckFinding[];
  checkedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface VersionLink {
  href: string;
  resolved?: string;
  anchor: string;
  rel?: "dofollow" | "nofollow" | "ugc" | "sponsored";
}

/** What was sent, or what was found live. The diff compares a live version with the sent one. */
export interface PlacementVersion extends Provenance {
  id: string;
  projectId: string;
  kitId: string;
  linkPlanItemId: string;
  kind: "sent" | "live";
  capturedAt: number;
  /** The page it was read from (live). */
  url?: string;
  title?: string;
  copyText: string;
  copyHtml?: string;
  links: VersionLink[];
  /** Gzipped HTML of the page at verification (live only). No screenshots: LinkMap/VisualFly does those. */
  snapshot?: FileRef;
  linkContext?: { anchor: string; sentence: string; rel?: string; href: string; resolvedUrl?: string };
  diff?: {
    anchorChanged?: boolean;
    targetChanged?: boolean;
    linksAdded?: VersionLink[];
    linksRemoved?: VersionLink[];
    /** 0–1: how much of the copy is the same (shingles). */
    copySimilarity?: number;
  };
  createdAt: number;
  updatedAt: number;
}

export const PR_STATUSES = ["draft", "approved", "sent", "published", "superseded"] as const;
export type PrStatus = (typeof PR_STATUSES)[number];
/** Once a release is approved these never change; an edit is a new version with its own approval. */
export const PR_LOCKED_FIELDS = ["headline", "subheadline", "dateline", "body", "bodyHtml", "boilerplate", "contact", "links", "images"] as const;
export const PR_LOCKED_STATUSES: readonly PrStatus[] = ["approved", "sent", "published", "superseded"];

/** One version of a client's monthly press release. */
export interface PrRelease extends Provenance {
  id: string;
  projectId: string;
  /** yyyy-mm */
  month: string;
  version: number;
  /** The version this one replaces. */
  previousId?: string;
  status: PrStatus;
  headline: string;
  subheadline?: string;
  dateline?: string;
  /** The text of the release, always: made from `bodyHtml` when there is one. Reports, the MCP's older answers and the checks read this. */
  body: string;
  /** The editor's copy: sanitized HTML (src/lib/html/sanitize.ts), the source of truth when present. Releases made before the editor have none and open as paragraphs of `body`. */
  bodyHtml?: string;
  boilerplate?: string;
  contact?: string;
  /** Kept in step with the links in `bodyHtml`; `manual` ones were added by hand and are not in the text. */
  links: { url: string; anchor: string; rel?: "nofollow" | "sponsored" | "ugc"; newTab?: boolean; anchorType?: string; manual?: boolean }[];
  images: KitImage[];
  /** What the release is aimed at (not part of the locked copy). */
  targetKeyword?: string;
  focusService?: string;
  focusCity?: string;
  /** SOP-Press-Release-Verification: pass or fail per checked fact, with evidence. */
  factCheck?: { checkedAt: number; result: "pass" | "fail"; facts: { fact: string; pass: boolean; evidenceUrl?: string; note?: string }[] };
  approvedAt?: number;
  approvedBy?: string;
  distribution?: { service: string; cost?: number; currency?: string; sentAt?: string; report?: FileRef };
  findings?: CheckFinding[];
  /** Owner-defined campaign month, independent of copy approval or publication status. */
  campaignMonth?: string;
  /** Independent historical publication attestation; never changes approval or copy. */
  publicationEvidence?: import('../pr/publicationEvidence.ts').PublicationEvidence;
  /** Owner-reported campaign-level estimate, separate from placement URLs. */
  distributionSummary?: import('../pr/publicationEvidence.ts').DistributionSummary;
  createdAt: number;
  updatedAt: number;
}

/** One place a release was published. */
export interface Syndication extends Provenance {
  id: string;
  projectId: string;
  prReleaseId: string;
  url: string;
  domain: string;
  statusCode?: number | null;
  linkPresent?: boolean;
  rel?: "dofollow" | "nofollow" | "ugc" | "sponsored";
  anchor?: string;
  target?: string;
  /** SOP-Citation-and-PR-Link-Audit: an invented URL on the same domain. 200 = it answers everything. */
  controlTest?: { checkedAt: number; url: string; statusCode: number | null; answersEverything: boolean };
  /** false when the control test says the domain answers everything: "live" can't be trusted. */
  verifiable?: boolean;
  /** Placements that share a network (template, partner, week) share this. */
  networkGroup?: string;
  indexed?: { status: "indexed" | "not-indexed" | "unknown"; method?: string; checkedAt?: number };
  firstSeenAt?: number;
  lastCheckedAt?: number;
  lostAt?: number;
  createdAt: number;
  updatedAt: number;
}

/** A Google update, fleet-wide — never guessed: each has its source. */
export interface GoogleUpdate extends Provenance {
  id: string;
  /** yyyy-mm-dd the rollout started */
  date: string;
  /** yyyy-mm-dd it finished, when known */
  endDate?: string;
  name: string;
  sourceUrl: string;
  createdAt: number;
  updatedAt: number;
}

/** Cost fields a link plan item carries (on LinkPlanItem itself). Never card or bank details. */
export interface PlacementCostFields {
  fees?: number;
  /** yyyy-mm-dd */
  paidAt?: string;
  /** The vendor's invoice or receipt number. */
  invoiceRef?: string;
  invoice?: FileRef;
}
