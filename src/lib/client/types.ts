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
// be read as one block by whatever consumes it.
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
 * Stored in the operator's own words. No mapping to any external vocabulary is
 * attempted here — RankLens records what the business does; anything that needs
 * a formal type maps it at the point of use.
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
  /** The name on the Google Business Profile — what Google actually displays. */
  gmbName?: string;
  alternateNames?: string[];
  businessKind?: BusinessKind;
  /** The Google Business Profile's primary category, exactly as Google words it ("Car detailing service"). */
  gbpPrimaryCategory?: string;
  /** Its additional categories, as Google words them. */
  gbpAdditionalCategories?: string[];
  description?: string;
  /** The official Google Business Profile description, exactly as it shows on Google (Google allows up to 750 characters). Not the one-line
   *  description below: that is one sentence for schema; this is the profile's own text (2026-10-28). */
  gbpDescription?: string;
  /**
   * The sentence that separates this business from every other one with a
   * similar name, written subject-first: "X Ltd offers A, B and C in Town,
   * State, owned by N." schema.org has a property for exactly this and it is
   * the field a disambiguating engine reads.
   */
  disambiguatingDescription?: string;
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

  /**
   * When the business was founded, ISO 8601 — "1996-03-01" or "1996".
   *
   * schema.org foundingDate, on Organization and therefore on every
   * LocalBusiness subtype. Worth holding because it is the one fact about a
   * business that nothing can derive and that says the business is old: a
   * crawler cannot find it, an API does not sell it, and it arrives exactly
   * once, when somebody asks the owner.
   */
  foundingDate?: string;
  /**
   * How many people work there, as the range the owner actually gives.
   *
   * Two numbers rather than one because "2 to 5" is how the answer comes, and
   * schema.org's numberOfEmployees takes a QuantitativeValue, which has
   * minValue and maxValue for exactly this. A single number would mean
   * choosing an end and publishing it as fact.
   */
  employeesMin?: number;
  employeesMax?: number;

  /**
   * Whether this site's CMS will substitute template variables in the markup.
   *
   * Per-post facts — a headline, an excerpt, an author, a publish date — belong
   * to the post and are the one thing a sitemap crawl cannot see. Where the site
   * runs Rank Math, the page itself knows all four and will fill them in, which
   * is better than this app either inventing them or omitting them.
   *
   * OPT-IN, and it must stay that way. A variable pasted anywhere Rank Math does
   * not process is published verbatim, so a page would ship the literal string
   * "%date(c)%" as its publication date — worse than having no date at all.
   */
  schemaVars?: "rankmath";
  /**
   * How far out they will travel, in metres.
   *
   * Emitted as a GeoCircle beside the named cities rather than instead of them:
   * the cities are where they are KNOWN to work and the radius is how far they
   * are WILLING to, which are two different claims and both true.
   */
  serviceRadiusM?: number;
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
  /** "The N who owns X on Y Street in Town" — which N this is, among all of them. */
  disambiguatingDescription?: string;
  /** What they actually do, for Person.hasOccupation: "Window tint installer". */
  occupation?: string;
  /**
   * Recorded because it was asked for, and used nowhere else. It is personal
   * data about a named third party in a database that syncs to the vault, so it
   * stays a private note rather than anything this app publishes or exports to
   * a third party.
   */
  gender?: string;
  /**
   * Date of birth, as the intake form collected it. RECORDED, NEVER PUBLISHED,
   * for the same reason as gender and more so: a named person's date of birth
   * in public JSON-LD is an identity-theft ingredient, and no search result is
   * improved by it. It lives here so the answer has somewhere to be rather
   * than being the one thing an import cannot file.
   */
  birthDate?: string;
  /**
   * "Associates in Business" — what the intake form asked for.
   * Recorded, and published by nothing: schema.org's credential types want an
   * awarding institution, and the answer names a qualification rather than a
   * school. Useful when writing an about page, which is what it is for.
   */
  education?: string;
}
