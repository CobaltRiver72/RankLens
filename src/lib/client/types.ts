// ---------------------------------------------------------------------------
// The client record — who this business is, who runs it, and what we hold.
//
// Everything single-valued about a client lives on the Project row itself
// rather than in a new table. Project is already exactly one row per client and
// already carries the soft profile (brandTerms, serviceTerms, cities,
// industry), and a Dexie stores() string declares INDEXES, not columns — so
// adding structured fields needs no version bump, no upgrade hook, and rewrites
// no existing row. It also means these fields sync to the vault, ride along in
// the project export, and reach the MCP bridge for free, because all three
// already hand over the whole project object.
//
// Nested under `business` and `owner` rather than thirty flat fields so that
// "whose phone number is this" is never a question, and so the whole block can
// be handed to the schema generator in one piece.
//
// This is RankLens's OWN copy. It is not a live view of anything else: the
// operator keeps a separate Schema Builder, and the two are deliberately
// independent records that can disagree, because a client's facts are edited in
// whichever tool is open at the time.
// ---------------------------------------------------------------------------

export type Weekday =
  | "Monday"
  | "Tuesday"
  | "Wednesday"
  | "Thursday"
  | "Friday"
  | "Saturday"
  | "Sunday";

export const WEEKDAYS: Weekday[] = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

/**
 * One opening rule. An ARRAY of these, not a seven-key record, and a day may
 * repeat: that is what lets a split shift (closed over lunch) use the same
 * shape and the same emitter as a normal day, at no extra cost.
 */
export interface DayHours {
  day: Weekday;
  /** "HH:MM", 24h. */
  opens?: string;
  closes?: string;
  /** Shut all day. When true, opens/closes are ignored. */
  closed?: boolean;
}

/**
 * The operator's vocabulary for what the client does.
 *
 * Stored in HIS words and mapped to a schema @type at emit time, because
 * schema.org has no AutoDetailing or WindowTinting type — AutomotiveBusiness
 * has a fixed set of subtypes and neither is among them. One stored field, two
 * displays; storing the @type separately would be two fields for one fact.
 */
export type BusinessKind =
  | "auto-detailing"
  | "window-tint"
  | "ppf"
  | "auto-body"
  | "car-wash"
  | "auto-repair"
  | "other";

export interface BusinessFacts {
  /** Registered entity name — "…, Ltd." Distinct from what Google displays. */
  legalName?: string;
  /** The name on the Google Business Profile. This is what schema emits as `name`. */
  gmbName?: string;
  alternateNames?: string[];
  businessKind?: BusinessKind;
  description?: string;
  /** Full https URL. Project.client holds a bare domain; this is the real one. */
  website?: string;

  streetAddress?: string;
  addressLine2?: string;
  addressLocality?: string;
  addressRegion?: string;
  postalCode?: string;
  /** ISO-2. Defaults to US on first save. */
  addressCountry?: string;

  /** Numbers, not strings, so stray formatting cannot creep in. */
  latitude?: number;
  longitude?: number;
  /** Google Maps share link, when there is one. */
  hasMap?: string;

  /** E.164 on save ("+13038565983"); the display formats it, the store does not. */
  telephone?: string;
  email?: string;
  priceRange?: string;

  hours?: DayHours[];
  logoUrl?: string;
  imageUrls?: string[];
}

export interface OwnerIdentity {
  firstName?: string;
  lastName?: string;
  /** For people who go by something other than first + last. */
  displayName?: string;
  /** Becomes Person.jobTitle AND decides whether the business emits owner or founder. */
  role?: "owner" | "founder" | "ceo" | "other";
  roleLabel?: string;
  telephone?: string;
  email?: string;
  imageUrl?: string;
  bio?: string;
  /**
   * Recorded because it was asked for. Deliberately NOT emitted in JSON-LD:
   * schema.org/gender is valid vocabulary that Google does not consume, so it
   * would add personal data about a named third party to a public page for no
   * search benefit. See buildPersonJsonLd.
   */
  gender?: string;
}
