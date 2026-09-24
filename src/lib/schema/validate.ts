// ---------------------------------------------------------------------------
// Checking JSON-LD before anybody publishes it.
//
// Built BEFORE the generator, on purpose. The tool being replaced ships a linter
// of roughly forty rules and its operator still kept finding broken output by
// hand, because the linter was a separate pass over finished markup and could
// only ever see what its rules happened to look for. Everything else shipped:
// duplicate array members, dangling references, @id collisions, values that were
// the literal string "undefined". A validator written after the fact inherits
// the generator's blind spots. Written first, it defines them.
//
// It reads ANY JSON-LD, not only ours. That is the point of the shape: pointed
// at the old system's output it says which of the live client sites are broken
// today, which is useful on day one and long before a replacement generator
// exists.
//
// FOUR LAYERS, deliberately separate, because they fail for different reasons
// and a caller may reasonably want only some:
//
//   structure  — graph-level truths: one @id defines one thing, references
//                resolve, no list repeats itself, no sentinel strings.
//   identity   — URLs and hosts: parseable, absolute, same origin, and for a
//                closed world, actually a page the site has.
//   shape      — per @type required and recommended properties.
//   honesty    — claims that are structurally fine and still misleading: an
//                Offer with no price, a fabricated date, a default presented
//                as a fact.
//
// SEVERITY IS A DECISION, NOT A MOOD. `error` blocks publication; `warning` is
// shown and allows it. Nothing lands in between, because "shown and ignored" is
// how forty rules produce broken output.
// ---------------------------------------------------------------------------

export type Layer = "structure" | "identity" | "shape" | "honesty";
export type Severity = "error" | "warning";

export interface Finding {
  code: string;
  severity: Severity;
  layer: Layer;
  message: string;
  /** Where in the document, as a readable path: `@graph[2].areaServed[1]`. */
  path?: string;
  /** Which page's block this came from, when validating a whole site. */
  page?: string;
}

export interface ValidateContext {
  /** Canonical url keys of every page the sitemap lists. When present, internal
   *  URLs are checked against it — the closed-world rule the old generator could
   *  not apply, which is how it emitted 264 crumbs to nowhere. Note the limit of
   *  what it proves: a sitemap is what a site ADVERTISES, not everything it
   *  serves, so a miss is a question and not a verdict. */
  inventory?: ReadonlySet<string>;
  /** The site's confirmed origin, e.g. "https://example.com". Host differences
   *  are reported rather than normalised away. */
  origin?: string;
  /** Turns a URL into the same canonical key the inventory is keyed by. */
  urlKey?: (url: string) => string | undefined;
  /**
   * The output carries CMS template variables the page will substitute.
   *
   * "%post_thumbnail%" is not a URL and never will be in this document — it is a
   * promise that the page knows one. Checking it as a URL reports an error about
   * markup that is correct, so values containing a variable are exempted from
   * the URL and sentinel rules and from nothing else.
   */
  templateVars?: boolean;
}

/** A CMS placeholder such as %title% or %date(c)%, anywhere inside a value. */
const TEMPLATE_VAR = /%[a-z_]+(\([^)]*\))?%/i;

/** Values that are a program's failure rendered as text. */
// "NA" is Namibia's country code and "None" is an ordinary word. A sentinel list
// that eats valid data is worse than no list at all.
const SENTINELS = new Set(["undefined", "null", "nan", "[object object]", "nil"]);

const URL_PROPS = new Set([
  "url", "@id", "sameAs", "logo", "image", "contentUrl", "thumbnailUrl",
  "mainEntityOfPage", "isPartOf", "item", "serviceUrl", "significantLink",
  "primaryImageOfPage", "hasMap", "target",
]);

const IMAGE_PROPS = new Set(["logo", "image", "contentUrl", "thumbnailUrl", "primaryImageOfPage"]);

/** Nodes whose own `url` is a file rather than a page. An ImageObject's url is
 *  supposed to be a .jpg, and flagging that as a missing page is how a
 *  validator teaches its reader to ignore it. */
const MEDIA_TYPES = /^(ImageObject|MediaObject|VideoObject|AudioObject|DataDownload)$/;

/** A path that names a file. Not proof, but enough to stay quiet about it. */
const FILE_EXT = /\.(jpe?g|png|gif|webp|avif|svg|ico|pdf|mp4|webm|mp3|zip|kml|xml|json|css|js)$/i;

/**
 * Text that ends, or corrupts, the <script> element the block is pasted into.
 *
 * The markup goes into `<script type="application/ld+json">` on the client's
 * live site, and the HTML parser does not know it is JSON: a literal
 * `</script` anywhere in it closes the element there, and whatever follows
 * runs as the page's own HTML. `<!--` is the quieter half — followed later by
 * `<script` it puts the parser in a state where the real closing tag no longer
 * closes anything. The export escapes both (blockJson in generate.ts), so this
 * is the second lock: a business description containing either is never a
 * legitimate description, and it should be looked at rather than shipped.
 */
const SCRIPT_BREAKOUT = /<\/script|<!--/i;

/** URL schemes that run something when a reader follows them. */
const UNSAFE_SCHEMES = new Set(["javascript:", "data:", "vbscript:"]);

/**
 * How deep a real document ever nests, with room to spare.
 *
 * Real JSON-LD is a dozen levels at most. The limit exists because every walk
 * below recurses, and a scanned page is written by whoever wrote the page: a
 * 430 KB block nested twenty thousand deep — well inside the scan's size cap —
 * overflows the stack, and the thrown error takes the whole audit down.
 */
const MAX_DEPTH = 64;

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Present, as opposed to absent. Zero is a price; `!o.price` said it was not. */
function has(v: unknown): boolean {
  return v !== undefined && v !== null && v !== "";
}

/**
 * Does this document nest deeper than `max`?
 *
 * Measured with an explicit stack rather than recursion, because recursion is
 * exactly what a document this deep defeats.
 */
function deeperThan(doc: unknown, max: number): boolean {
  const stack: [unknown, number][] = [[doc, 0]];
  while (stack.length > 0) {
    const [v, d] = stack.pop()!;
    if (d > max) return true;
    if (Array.isArray(v)) for (const c of v) stack.push([c, d + 1]);
    else if (isObj(v)) for (const c of Object.values(v)) stack.push([c, d + 1]);
  }
  return false;
}

/**
 * Is this object a REFERENCE to an entity, or a DEFINITION of one?
 *
 * Decided by what it carries, not by how many keys it has. `{"@id": x}` and
 * `{"@id": x, "@type": "City"}` are both references — neither describes the
 * thing — while anything with a real property is a definition. The old linter
 * counted keys, so the two-key form slipped past its dangling-reference check
 * entirely.
 */
function isReference(v: Record<string, unknown>, path?: string): boolean {
  if (!v["@id"]) return false;
  // A top-level member of @graph is a DEFINITION however thin it is. Only an
  // object sitting in a property slot can be a pointer at something else.
  if (path && /^(\$|@graph)\[\d+\]$/.test(path)) return false;
  return Object.keys(v).every((k) => k === "@id" || k === "@type");
}

/** A stable key for comparing list members: refs by @id, nodes by name, text by text. */
function memberKey(v: unknown): string {
  if (isObj(v)) {
    if (typeof v["@id"] === "string") return "id:" + v["@id"].toLowerCase();
    // What the member POINTS AT comes before what it is called. A ListItem has
    // no @id of its own, and keying it by name alone reported two breadcrumb
    // steps as duplicates because a city page and a service inside that city
    // share a label while pointing at different pages.
    // Both halves, because either alone merges members that genuinely differ.
    // Keyed only by target, two distinct entities linking to one page compare
    // equal; keyed only by name, two breadcrumb steps sharing a label do.
    const target = v.item ?? v.url;
    const t =
      typeof target === "string"
        ? target.toLowerCase()
        : isObj(target) && typeof target["@id"] === "string"
          ? (target["@id"] as string).toLowerCase()
          : "";
    const n = typeof v.name === "string" ? v.name.trim().toLowerCase() : "";
    if (t || n) return `m:${t}|${n}`;
    return "json:" + JSON.stringify(v);
  }
  return "lit:" + String(v).trim().toLowerCase();
}

/** Canonical comparison of two definitions of the same @id. */
function bodyKey(v: Record<string, unknown>): string {
  const ordered: Record<string, unknown> = {};
  for (const k of Object.keys(v).sort()) ordered[k] = v[k];
  return JSON.stringify(ordered);
}

function typeOf(v: Record<string, unknown>): string {
  const t = v["@type"];
  return Array.isArray(t) ? t.map(String).sort().join("+") : String(t ?? "");
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return undefined;
  }
}

/** Walk every object in a document, depth-first, with a readable path. */
function walk(node: unknown, visit: (o: Record<string, unknown>, path: string) => void, path = ""): void {
  if (Array.isArray(node)) {
    node.forEach((c, i) => walk(c, visit, `${path}[${i}]`));
    return;
  }
  if (!isObj(node)) return;
  visit(node, path || "$");
  for (const [k, v] of Object.entries(node)) {
    walk(v, visit, path ? `${path}.${k}` : k);
  }
}

/**
 * Validate one page's JSON-LD.
 *
 * `doc` is whatever would be pasted into a script tag: a node, a @graph
 * wrapper, or an array of either.
 */
export function validateDocument(doc: unknown, ctx: ValidateContext = {}, page?: string): Finding[] {
  const out: Finding[] = [];
  const add = (code: string, layer: Layer, severity: Severity, message: string, p?: string) =>
    out.push({ code, layer, severity, message, path: p, page });

  // Every document-level finding carries the path "$". A finding with no path
  // is how the live audit recognises a SITE-level one, so without it an empty
  // block was filed against the site and its page still read as clean.
  if (doc == null || (Array.isArray(doc) && doc.length === 0)) {
    add("EMPTY_DOCUMENT", "structure", "error", "This page produced no JSON-LD at all.", "$");
    return out;
  }
  if (deeperThan(doc, MAX_DEPTH)) {
    add("NESTED_TOO_DEEP", "structure", "error", `Nested more than ${MAX_DEPTH} levels deep. No real JSON-LD is, and it was not read any further.`, "$");
    return out;
  }

  // --- layer: structure ----------------------------------------------------
  const definitions = new Map<string, { body: string; type: string; path: string }[]>();
  const references: { id: string; path: string }[] = [];
  let typedCount = 0;

  walk(doc, (o, path) => {
    if (o["@type"] !== undefined) typedCount++;
    const id = typeof o["@id"] === "string" ? o["@id"] : undefined;

    if (id) {
      if (isReference(o, path)) references.push({ id, path });
      else {
        if (!definitions.has(id)) definitions.set(id, []);
        definitions.get(id)!.push({ body: bodyKey(o), type: typeOf(o), path });
      }
    }

    for (const [k, v] of Object.entries(o)) {
      // Array members too, and the key itself: all of it is text in the
      // <script> element, and a list of strings is the commonest place for
      // pasted-in junk to sit.
      if (SCRIPT_BREAKOUT.test(k) || (Array.isArray(v) ? v : [v]).some((s) => typeof s === "string" && SCRIPT_BREAKOUT.test(s))) {
        add("SCRIPT_BREAKOUT", "structure", "error", `${k} contains "</script" or "<!--", which ends or corrupts the <script> block on the client's page. Remove it from the record.`, `${path}.${k}`);
      }

      // Sentinels, at every depth and on every property.
      if (typeof v === "string") {
        const t = v.trim().toLowerCase();
        if (ctx.templateVars && TEMPLATE_VAR.test(v)) {
          // A placeholder the page will fill in. Not a value to judge.
        } else if (SENTINELS.has(t)) {
          add("SENTINEL_VALUE", "structure", "error", `${k} is the literal string "${v}" — a failure rendered as text.`, `${path}.${k}`);
        } else if (v.length > 0 && t.length === 0) {
          add("BLANK_VALUE", "structure", "warning", `${k} is whitespace only.`, `${path}.${k}`);
        }
      }

      // Duplicates in ANY array-valued property, by normalised key.
      if (Array.isArray(v) && v.length > 1) {
        const seen = new Map<string, number>();
        for (const m of v) {
          const key = memberKey(m);
          seen.set(key, (seen.get(key) ?? 0) + 1);
        }
        const dupes = [...seen.entries()].filter(([, n]) => n > 1);
        for (const [key, n] of dupes) {
          add("DUPLICATE_IN_ARRAY", "structure", "error", `${k} repeats the same member ${n} times (${key.replace(/^(id|name|lit|json):/, "")}).`, `${path}.${k}`);
        }
      }
    }
  });

  // Counted by @type rather than by objects: `{}` and `{"@graph": [1, "x"]}`
  // are objects, and both said nothing while passing as clean.
  if (typedCount === 0) add("EMPTY_DOCUMENT", "structure", "error", "No node in this document says what it is (@type), so a reader learns nothing from it.", "$");

  for (const [id, defs] of definitions) {
    if (defs.length < 2) continue;
    const bodies = new Set(defs.map((d) => d.body));
    const types = new Set(defs.map((d) => d.type));
    if (types.size > 1) {
      add("ID_TWO_TYPES", "structure", "error", `@id ${id} is defined as ${[...types].join(" and ")} — one identifier, two things.`, defs[1].path);
    } else if (bodies.size > 1) {
      add("ID_COLLISION", "structure", "error", `@id ${id} is defined ${defs.length} times with different content.`, defs[1].path);
    }
  }

  for (const r of references) {
    // Only a BARE fragment is checkable here. An @id like
    // "https://site.com/#business" is a reference to an entity this site defines
    // on some OTHER page, which is exactly the design — one definition, every
    // other page holding its @id — so a per-page check cannot say whether it
    // resolves. validateSite does that across the whole site, where the answer
    // actually exists.
    //
    // This previously compared against origin + "#" while every real id is
    // origin + "/#", so it had never once fired on an internal reference.
    if (definitions.has(r.id)) continue;
    if (r.id.startsWith("#")) {
      add("DANGLING_REF", "structure", "error", `Reference to ${r.id}, which nothing in this document defines.`, r.path);
    }
  }

  // --- layer: identity -----------------------------------------------------
  walk(doc, (o, path) => {
    for (const [k, v] of Object.entries(o)) {
      if (!URL_PROPS.has(k)) continue;
      const vals = Array.isArray(v) ? v : [v];
      vals.forEach((raw, i) => {
        const url = typeof raw === "string" ? raw : isObj(raw) && typeof raw["@id"] === "string" ? (raw["@id"] as string) : undefined;
        if (!url) return;
        if (ctx.templateVars && TEMPLATE_VAR.test(url)) return;
        const at = Array.isArray(v) ? `${path}.${k}[${i}]` : `${path}.${k}`;

        if (url.startsWith("#")) {
          if (IMAGE_PROPS.has(k)) add("URL_BARE_FRAGMENT", "identity", "error", `${k} is "${url}" — a fragment, not an image.`, at);
          return;
        }
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          add("URL_UNPARSEABLE", "identity", "error", `${k} is not a URL: ${JSON.stringify(url)}`, at);
          return;
        }
        // A scheme that RUNS something is not a link to anywhere. JSON-LD itself
        // never executes it, but themes and plugins render sameAs and url as
        // anchors, and a javascript: one then runs on the client's own site.
        if (UNSAFE_SCHEMES.has(parsed.protocol)) {
          add("URL_UNSAFE_SCHEME", "identity", "error", `${k} is a ${parsed.protocol} URL — it points at nothing and can run script where it is rendered as a link.`, at);
          return;
        }
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return; // mailto:, tel: are fine
        if (parsed.protocol === "http:" && ctx.origin?.startsWith("https:")) {
          add("URL_INSECURE", "identity", "warning", `${k} uses http:// on an https site.`, at);
        }
        if (ctx.origin) {
          const want = hostOf(ctx.origin);
          const got = parsed.host.toLowerCase();
          // Compared EXACTLY. Stripping www to compare is how the old linter
          // made a whole defect class unreportable: a graph split across
          // www and apex could never trip its own off-domain rule.
          if (want && got !== want) {
            const sameSite = got.replace(/^www\./, "") === want.replace(/^www\./, "");
            if (sameSite) add("HOST_WWW_MISMATCH", "identity", "error", `${k} uses ${got} where the site is ${want}.`, at);
          }
        }
        // Closed world: an internal URL must be a page the site actually has.
        //
        // Two exemptions, both learned by running this against a real site and
        // watching it flag every page over one owner photograph. An ImageObject's
        // `url` is MEANT to be a .jpg, and any URL naming a file is not claiming
        // to be a page. A validator that is wrong on every page is one nobody
        // reads, which costs more than the check is worth.
        if (ctx.inventory && ctx.urlKey && (!ctx.origin || parsed.host.toLowerCase() === hostOf(ctx.origin))) {
          const onMedia = MEDIA_TYPES.test(typeOf(o));
          const looksLikeFile = FILE_EXT.test(parsed.pathname);
          if (
            (k === "url" || k === "item" || k === "isPartOf" || k === "mainEntityOfPage" || k === "serviceUrl") &&
            !onMedia &&
            !looksLikeFile
          ) {
            const key = ctx.urlKey(url);
            if (key && !ctx.inventory.has(key)) {
              // A WARNING, and worded for what the inventory actually knows.
              // That inventory comes from the sitemap, and plenty of real pages
              // are deliberately left out of one — a WordPress author archive
              // is the case that taught this. "Not in the sitemap" is true and
              // worth seeing; "does not exist" needs a fetch, and claiming it
              // without one would make this validator guilty of the very habit
              // it was written to catch.
              add("URL_NOT_IN_SITEMAP", "identity", "warning", `${k} points at ${parsed.pathname}, which is not in this site's sitemap. Worth confirming it resolves.`, at);
            }
          }
        }
      });
    }
  });

  // --- layer: shape + honesty ---------------------------------------------
  walk(doc, (o, path) => {
    const t = typeOf(o);
    if (!t || isReference(o)) return;

    // MUST cover every type businessType() in generate.ts can emit, or a whole
    // vertical is never checked at all. AutoBodyShop and AutoWash were missing,
    // so a body shop — the first case in that switch, and one of the verticals
    // this tool was built for — escaped the address, name and phone rules
    // entirely while its AutoRepair neighbour was blocked from publishing. The
    // two lists drifting apart is the same failure BUILT_KINDS is kept beside
    // its switch to prevent.
    if (/LocalBusiness|Store|AutomotiveBusiness|AutoRepair|AutoBodyShop|AutoWash|AutoDealer|AutoPartsStore|Restaurant|ProfessionalService|HealthAndBeautyBusiness|TattooParlor|Dentist/.test(t)) {
      if (!o.name) add("BUSINESS_NO_NAME", "shape", "error", `${t} has no name.`, path);
      if (!o.address) {
        add("BUSINESS_NO_ADDRESS", "shape", "error", `${t} has no address — Google's one hard requirement for a Local Business result. Use Organization if there is no storefront.`, path);
      } else if (isObj(o.address) && !o.address.streetAddress && !o.address.addressLocality) {
        add("ADDRESS_EMPTY", "shape", "error", "address has neither a street nor a locality.", `${path}.address`);
      }
      for (const [prop, code] of [["telephone", "BUSINESS_NO_PHONE"], ["image", "BUSINESS_NO_IMAGE"], ["url", "BUSINESS_NO_URL"]] as const) {
        if (!o[prop]) add(code, "shape", "warning", `${t} has no ${prop}.`, path);
      }
      if (t === "LocalBusiness") {
        add("BUSINESS_GENERIC_TYPE", "shape", "warning", "Typed as the generic LocalBusiness — a more specific subtype tells Google what this is.", path);
      }
      // The same list under two properties, from one source array.
      //
      // Cannot fire against this app's own output: the generator only ever
      // puts objects in knowsAbout (a Thing from concepts.ts or a Brand), so
      // the `typeof k === "string"` test fails on the first member. It is kept
      // because this validator's other job is grading the third-party markup
      // already on these sites, where a string list is the common shape and
      // this is one of the commonest faults in it.
      if (Array.isArray(o.knowsAbout) && o.hasOfferCatalog) {
        const offers = JSON.stringify(o.hasOfferCatalog).toLowerCase();
        const same = o.knowsAbout.every((k) => typeof k === "string" && offers.includes(k.toLowerCase()));
        if (same && o.knowsAbout.length > 0) {
          add("KNOWSABOUT_DUPLICATES_OFFERS", "honesty", "warning", "knowsAbout repeats the service catalogue — it should carry expertise that is not already a sellable service.", `${path}.knowsAbout`);
        }
      }
      // There WAS a rule here saying a city list and a radius "describe the
      // same ground twice". It was wrong, and it fired on every build for
      // every client who had set a service radius — which is how a warning
      // list stops being read, the exact failure this file opens by naming.
      //
      // They are two different claims and both can be true: the cities are
      // where the business is KNOWN to work and the radius is how far it is
      // WILLING to travel. The generator emits both deliberately and
      // types.ts:serviceRadiusM says so. Deleted rather than downgraded,
      // because a warning nobody should act on is worse than no warning.
    }

    if (t === "BreadcrumbList") {
      const items = Array.isArray(o.itemListElement) ? o.itemListElement : [];
      if (items.length < 2) {
        add("BREADCRUMB_TOO_SHORT", "shape", "warning", "A breadcrumb with fewer than two steps says nothing.", path);
      }
      // The SET of positions must be 1..n with no gaps or repeats. Their order
      // within the array is not a claim schema.org makes, so a correctly
      // numbered trail listed out of order is valid and must not be an error.
      const positions = items.map((it) => (isObj(it) ? Number(it.position) : NaN));
      const sorted = [...positions].sort((a, b) => a - b);
      if (sorted.some((n, i) => n !== i + 1)) {
        add("BREADCRUMB_POSITIONS", "shape", "error", `Positions are ${positions.join(",")} — they must be 1..${items.length} with no gaps or repeats.`, `${path}.itemListElement`);
      }
      const urls = items.map((it) => (isObj(it) ? (typeof it.item === "string" ? it.item : isObj(it.item) ? String(it.item["@id"] ?? "") : "") : "")).filter(Boolean);
      if (new Set(urls).size !== urls.length) {
        add("BREADCRUMB_REPEATS", "structure", "error", "The same URL appears at two positions in one trail.", `${path}.itemListElement`);
      }
    }

    if (t === "Offer" || t.endsWith("Offer")) {
      // itemOffered is the documented shape for a LocalBusiness service
      // catalogue: the offer names WHAT is offered and the price genuinely is
      // not fixed. Treating that as empty produced 4,035 false errors across 306
      // real pages — a validator nobody would read twice.
      // has(), not truthiness: a free inspection is price 0, and "no price"
      // is what `!o.price` read it as.
      const priced = has(o.price) || has(o.priceRange) || has(o.lowPrice) || has(o.highPrice);
      if (!priced && !o.availability && !o.itemOffered && !o.priceSpecification) {
        add("OFFER_EMPTY", "honesty", "error", "An Offer with no price, no availability and nothing offered is a commercial claim with nothing in it.", path);
      }
      if (typeof o.price === "string" && /[^\d.]/.test(o.price)) {
        add("PRICE_NOT_A_NUMBER", "shape", "error", `price is "${o.price}" — it must be a bare number, with the currency in priceCurrency.`, `${path}.price`);
      }
      if (priced && !o.priceCurrency) {
        add("PRICE_NO_CURRENCY", "shape", "error", "A price without priceCurrency does not say what the number means.", path);
      }
    }

    // A coordinate that is not a number serializes as null — which is what a
    // pasted "32.93, -97.25" becomes, emitted as the business's location with
    // nothing here to say so.
    if (t === "GeoCoordinates") {
      for (const [prop, limit] of [["latitude", 90], ["longitude", 180]] as const) {
        const v = o[prop];
        const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
        if (!Number.isFinite(n) || Math.abs(n) > limit) {
          add("GEO_INVALID", "shape", "error", `${prop} is ${JSON.stringify(v) ?? "missing"} — a coordinate is a number between -${limit} and ${limit}.`, `${path}.${prop}`);
        }
      }
    }

    if (t === "FAQPage") {
      const qs = Array.isArray(o.mainEntity) ? o.mainEntity : [];
      if (qs.length === 0) add("FAQ_EMPTY", "shape", "error", "FAQPage with no questions.", path);
      for (const q of qs) {
        if (!isObj(q)) continue;
        const a = q.acceptedAnswer;
        const text = isObj(a) ? String(a.text ?? "") : "";
        if (!text.trim()) add("FAQ_NO_ANSWER", "shape", "error", `Question "${String(q.name ?? "").slice(0, 50)}" has no answer.`, path);
        else if (/<(script|style|iframe)\b/i.test(text)) {
          add("FAQ_UNSAFE_HTML", "shape", "error", "An answer contains markup Google does not allow in acceptedAnswer.", path);
        }
      }
    }
  });

  return out;
}

/**
 * Validate a whole site, and check the things only visible across pages.
 *
 * One @id must mean one thing across the SITE, not merely within a page: the
 * old generator copied a full business node onto every page, and on one client
 * those copies had already drifted apart from each other while every page on
 * its own looked perfectly fine.
 */
export function validateSite(
  pages: readonly { page: string; doc: unknown }[],
  ctx: ValidateContext = {},
): Finding[] {
  const out: Finding[] = [];
  if (pages.length === 0) {
    return [{ code: "NO_PAGES", layer: "structure", severity: "error", message: "Nothing was generated for this site at all." }];
  }

  // A loop, not push(...spread): a page can produce a finding per string, and
  // spreading a few hundred thousand of them into one call's arguments is its
  // own stack overflow.
  for (const p of pages) for (const f of validateDocument(p.doc, ctx, p.page)) out.push(f);

  // Cross-page identity.
  const byId = new Map<string, { body: string; type: string; page: string }[]>();
  const siteRefs = new Map<string, string>(); // @id -> first page that references it
  for (const p of pages) {
    // Already reported as NESTED_TOO_DEEP above, and walking it is the thing
    // that limit exists to prevent.
    if (deeperThan(p.doc, MAX_DEPTH)) continue;
    walk(p.doc, (o) => {
      const id = typeof o["@id"] === "string" ? o["@id"] : undefined;
      if (!id) return;
      if (isReference(o)) {
        if (!siteRefs.has(id)) siteRefs.set(id, p.page);
        return;
      }
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id)!.push({ body: bodyKey(o), type: typeOf(o), page: p.page });
    });
  }

  // An @id referenced somewhere and defined NOWHERE on the site.
  //
  // This is the check the per-page pass cannot make, and it catches the failure
  // that prompted it: with no home page among the built set, the business entity
  // is referenced by every page and defined by none, and every one of those
  // pages looks perfectly fine on its own.
  //
  // Only ids on this site are judged. An @id pointing at Wikidata is an external
  // entity and resolving it is not this site's job.
  for (const [id, firstPage] of siteRefs) {
    if (byId.has(id)) continue;
    const internal = id.startsWith("#") || (ctx.origin ? id.startsWith(ctx.origin) : false);
    if (!internal) continue;
    out.push({
      code: "SITE_DANGLING_REF",
      layer: "structure",
      severity: "error",
      message: `@id ${id} is referenced but never defined anywhere on this site.`,
      page: firstPage,
    });
  }
  for (const [id, defs] of byId) {
    if (defs.length < 2) continue;
    const bodies = new Set(defs.map((d) => d.body));
    if (bodies.size > 1) {
      const where = defs.slice(0, 3).map((d) => d.page).join(", ");
      out.push({
        code: "ID_DRIFT_ACROSS_PAGES",
        layer: "structure",
        severity: "error",
        message: `@id ${id} is defined on ${defs.length} pages and they do not agree (${where}…). One entity, one definition, referenced by @id elsewhere.`,
      });
    }
    // Byte-identical copies across pages are deliberately NOT reported. Each
    // ld+json block is an independent document to a consumer, with no
    // cross-document @id resolution, so repeating a shared entity is how every
    // page gets to say who the business is. Drift between the copies is the
    // defect, and ID_DRIFT_ACROSS_PAGES above is what catches it.
  }

  return out;
}

/** Counts by severity, for a caller that needs a verdict rather than a list. */
export function summarize(findings: readonly Finding[]) {
  const errors = findings.filter((f) => f.severity === "error").length;
  return { errors, warnings: findings.length - errors, publishable: errors === 0 };
}
