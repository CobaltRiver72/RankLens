// Fake and spam listing detectors (src/lib/gbp/spam.ts) on fixtures: keyword-stuffed names, duplicates, addresses that look virtual, the
// "Not spam" rule is in gbp_extras_check.mjs (the store). Pure: no I/O.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/gbp_spam_check.ts
import assert from "node:assert/strict";
import { addressParts, detectSpam, listingUrl, needsSiteTitle, phoneKey, positionsText, registrable, reportLinks, REDRESSAL_URL, type Listing } from "../src/lib/gbp/spam.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const L = (o: Partial<Listing> & { name: string }): Listing => ({ key: o.cid ? `cid:${o.cid}` : o.name, cid: null, seenIn: ["maps"], positions: [{ keyword: "ceramic coating naples", rank: 5 }], ...o });
const ctx = { ownCid: "1", ownDomain: "sofresh.example", services: ["Ceramic Coating", "Window Tinting", "PPF"], cities: ["Naples", "Estero"] };
const own = L({ name: "So Fresh So Clean Detailers", cid: "1", domain: "sofresh.example", address: "100 Main St, Naples, FL 34102", phone: "(239) 555-0100" });
const kinds = (r: ReturnType<typeof detectSpam>, name: string) => r.findings.find((f) => f.listing.name === name)?.flags.map((f) => f.kind) ?? [];
const flagOf = (r: ReturnType<typeof detectSpam>, name: string, kind: string) => r.findings.find((f) => f.listing.name === name)?.flags.find((f) => f.kind === kind);

// --- the helpers ------------------------------------------------------------------------------------------------------------------
{
  assert.equal(phoneKey("+1 (239) 555-0142"), "2395550142");
  assert.equal(phoneKey("555-0142"), null);
  assert.equal(registrable("https://www.shop.acme.com/x"), "acme.com");
  assert.equal(registrable("blog.acme.co.uk"), "acme.co.uk");
  assert.deepEqual(addressParts("123 Main Street Suite 4, Naples, FL 34102"), { street: "123 main st", suite: "4", city: "naples" });
  assert.deepEqual(addressParts("123 Main St, Ste 4, Naples, FL 34102"), { street: "123 main st", suite: "4", city: "naples" });
  assert.equal(addressParts("123 Main St., Naples, FL")?.suite, "");
  assert.equal(addressParts("")?.street, undefined);
  assert.equal(listingUrl("123"), "https://www.google.com/maps?cid=123");
  assert.equal(listingUrl(null), null);
  assert.ok(reportLinks({ cid: "9", name: "x" }).form === REDRESSAL_URL && /never send/.test(reportLinks({ cid: "9", name: "x" }).how));
  assert.equal(positionsText({ positions: [{ keyword: "a", rank: 3 }, { keyword: "b", rank: 1 }] }), "#1 on b, #3 on a");
  assert.equal(positionsText({ positions: [] }), "not in the newest Maps checks");
  ok("phone, domain, address and link helpers");
}

// --- keyword-stuffed names -----------------------------------------------------------------------------------------------------
{
  const list = [
    own,
    L({ name: "Best Window Tinting Naples FL | Cheap Tint Near Me", cid: "10", domain: "joesglass.example", address: "5 Oak Rd, Naples, FL 34102" }),
    L({ name: "Naples Tint Pros", cid: "11", domain: "naplestintpros.example", address: "6 Oak Rd, Naples, FL 34102" }),
    L({ name: "Elite Auto Spa", cid: "12", domain: "eliteautospa.example", address: "7 Oak Rd, Naples, FL 34102" }),
    L({ name: "Naples Auto Detailing", cid: "13", domain: "abcdetail.example", address: "9 Pine Ave, Fort Myers, FL 33901" }),
    L({ name: "Ceramic Coating Naples", cid: "14", address: "11 Elm St, Naples, FL 34102" }),
    L({ name: "Ceramic Coating Naples", cid: "15", domain: "sunnyshine.example", address: "13 Elm St, Naples, FL 34102" }),
    L({ name: "Gulf Coast Customs", cid: "16", domain: "gulfcoastcustoms.example", address: "15 Elm St, Naples, FL 34102" }),
    L({ name: "Elite Auto Spa Ceramic Coating Window Tint Naples", cid: "17", domain: "eliteautospa2.example", address: "17 Elm St, Naples, FL 34102" }),
  ];
  const r = detectSpam(list, ctx);
  assert.equal(r.checked, 8, "the client's own listing is not judged");
  assert.ok(!r.findings.some((f) => f.listing.cid === "1"));
  const a = flagOf(r, "Best Window Tinting Naples FL | Cheap Tint Near Me", "stuffed-name");
  assert.equal(a?.level, "likely", "sales words + a separator + every word a keyword");
  assert.ok(a!.evidence.some((e) => /sales words/.test(e)) && a!.evidence.some((e) => /joesglass\.example/.test(e)), "the evidence names the website it was compared with");
  assert.deepEqual(kinds(r, "Naples Tint Pros"), [], "a name that is its website's name is a brand");
  assert.deepEqual(kinds(r, "Elite Auto Spa"), [], "a brand with a service word in it is fine");
  assert.deepEqual(kinds(r, "Gulf Coast Customs"), []);
  const c = flagOf(r, "Naples Auto Detailing", "stuffed-name");
  assert.equal(c?.level, "likely", "the name says Naples, the address is in Fort Myers");
  assert.ok(/fort myers/i.test(c!.evidence[0]));
  const d = r.findings.find((f) => f.listing.cid === "14")?.flags.find((f) => f.kind === "stuffed-name");
  assert.equal(d?.level, "possible", "all keywords and no website to compare: only a maybe");
  assert.match(d!.evidence.join(" "), /no website/);
  const e = r.findings.find((f) => f.listing.cid === "15")?.flags.find((f) => f.kind === "stuffed-name");
  assert.equal(e?.level, "likely", "all keywords and the website is called something else");
  const f = r.findings.find((f) => f.listing.cid === "17")?.flags.find((f) => f.kind === "stuffed-name");
  assert.ok(f && f.sign.includes("extra-keywords"), "extra keywords the website does not use");
  // The website's page title settles a name that the domain alone can't.
  const titled = L({ name: "Ceramic Coating Naples", cid: "20", domain: "cc-n.example", siteTitle: "Ceramic Coating Naples | Gulf Detail", address: "1 A St, Naples, FL" });
  assert.deepEqual(kinds(detectSpam([own, titled], ctx), "Ceramic Coating Naples"), [], "page title says the same: a brand");
  assert.ok(needsSiteTitle(L({ name: "Ceramic Coating Naples", cid: "21", domain: "x.example" }), ctx), "a keyword-only name with a website is worth fetching its title");
  assert.ok(!needsSiteTitle(L({ name: "Gulf Coast Customs", cid: "22", domain: "x.example" }), ctx));
  assert.ok(!needsSiteTitle(L({ name: "Ceramic Coating Naples", cid: "23" }), ctx), "no website, nothing to fetch");
  ok("keyword-stuffed names: sales words, city not at the address, extra keywords, brands left alone, the website title settles it");
}

// --- duplicates ---------------------------------------------------------------------------------------------------------------------
{
  const list = [
    own,
    L({ name: "Shine Masters", cid: "30", phone: "239-555-0142", domain: "shinemasters.example", address: "20 Bay Blvd, Naples, FL 34102" }),
    L({ name: "Shine Masters Auto Detailing", cid: "31", phone: "(239) 555-0142", address: "99 Other St, Naples, FL 34102" }),
    L({ name: "Pelican Wash", cid: "32", phone: "239.555.0200", address: "40 Gulf Dr, Naples, FL" }),
    L({ name: "Harbor Detail", cid: "33", phone: "239 555 0200", address: "41 Gulf Dr, Naples, FL" }),
    L({ name: "Palm Auto Care", cid: "34", domain: "palmcare.example", address: "50 First Ave, Naples, FL 34102" }),
    L({ name: "Palm Auto Care Estero", cid: "35", domain: "www.palmcare.example", address: "50 First Ave, Naples, FL 34102" }),
    L({ name: "Chain Wash North", cid: "36", domain: "chainwash.example", phone: "239-555-0301", address: "1 North St, Naples, FL 34102" }),
    L({ name: "Chain Wash South", cid: "37", domain: "chainwash.example", phone: "239-555-0302", address: "2 South St, Naples, FL 34102" }),
    L({ name: "Plaza Tint A", cid: "38", address: "70 Plaza Way, Naples, FL", category: "Window tinting service" }),
    L({ name: "Harbor Glass B", cid: "39", address: "70 Plaza Way, Naples, FL", category: "Auto glass shop" }),
    L({ name: "Suite Twin A", cid: "40", address: "80 Corp Dr Suite 9, Naples, FL" }),
    L({ name: "Another Brand", cid: "41", address: "80 Corp Dr Ste 9, Naples, FL" }),
    L({ name: "Rival On My Phone", cid: "42", phone: "(239) 555-0100", address: "3 Fake St, Naples, FL" }),
    L({ name: "Yelp Page Shop", cid: "43", domain: "yelp.com" }),
    L({ name: "Another Yelp Shop", cid: "44", domain: "www.yelp.com" }),
  ];
  const r = detectSpam(list, ctx);
  const sm = flagOf(r, "Shine Masters", "duplicate");
  assert.equal(sm?.level, "likely", "same phone and a similar name");
  assert.equal(sm?.sign, "same-phone");
  assert.equal(sm?.partners?.[0].cid, "31");
  assert.ok(flagOf(r, "Shine Masters Auto Detailing", "duplicate"), "both sides of a pair are shown");
  assert.equal(flagOf(r, "Pelican Wash", "duplicate")?.level, "possible", "same phone, different names: only a maybe");
  const pc = flagOf(r, "Palm Auto Care", "duplicate");
  assert.ok(pc && pc.level === "likely", "same website (www or not) at the same address");
  assert.ok(pc!.sign.includes("same-website"));
  const chain = flagOf(r, "Chain Wash North", "duplicate");
  assert.equal(chain?.level, "possible", "same website at another address: could be a branch");
  assert.match(chain!.text, /branch/);
  assert.deepEqual(kinds(r, "Plaza Tint A"), [], "a plaza address with different businesses is not a duplicate");
  assert.ok(flagOf(r, "Suite Twin A", "duplicate"), "the same suite, however it is spelt");
  const mine = flagOf(r, "Rival On My Phone", "duplicate");
  assert.ok(mine && mine.evidence.some((e) => /YOUR listing/.test(e)), "a listing on the client's own phone says so");
  assert.deepEqual(kinds(r, "Yelp Page Shop"), [], "a directory is not a shared website");
  ok("duplicates: phone, website, address; chains and plazas are not flagged as the same; the client's own phone is named");
}

// --- addresses that look virtual -----------------------------------------------------------------------------------------------------
{
  const list = [
    own,
    L({ name: "Mail Detail", cid: "50", address: "4410 Tamiami Trl, PMB 220, Naples, FL 34103", category: "Auto detailing service", photos: 1 }),
    L({ name: "Coworking Wraps", cid: "51", address: "1 Center Dr Suite 300, Regus Business Center, Naples, FL", category: "Vehicle wrap shop", photos: 12 }),
    L({ name: "Alpha Glass", cid: "52", address: "9 Biz Pkwy Suite 100, Naples, FL", category: "Auto glass shop" }),
    L({ name: "Bravo Tint", cid: "53", address: "9 Biz Pkwy Suite 100, Naples, FL", category: "Window tinting service" }),
    L({ name: "Charlie Wash", cid: "54", address: "9 Biz Pkwy, Ste 100, Naples, FL", category: "Car wash" }),
    L({ name: "Apartment Detailing", cid: "55", address: "12 Garden Ln Apt 4, Naples, FL", category: "Car detailing service", photos: 3 }),
    L({ name: "Cul De Sac Auto Spa", cid: "56", address: "77 Magnolia Ct, Naples, FL", category: "Car detailing service", photos: 2 }),
    L({ name: "Real Shop", cid: "57", address: "300 Commerce Blvd, Naples, FL", category: "Car detailing service", photos: 40 }),
    L({ name: "Mobile Rinse", cid: "58", address: "5 Quiet Ln, Naples, FL", category: "Mobile car wash", photos: 2 }),
    L({ name: "Few Photos Only", cid: "59", address: "400 Commerce Blvd, Naples, FL", category: "Car detailing service", photos: 0 }),
  ];
  const r = detectSpam(list, ctx);
  const mail = flagOf(r, "Mail Detail", "virtual-address");
  assert.equal(mail?.level, "likely");
  assert.equal(mail?.sign, "mailbox");
  assert.ok(mail!.evidence.some((e) => /Only 1 photo/.test(e) && /can't see whether any show the outside/.test(e)), "few photos supports it and says what RankLens can't see");
  assert.equal(flagOf(r, "Coworking Wraps", "virtual-address")?.level, "possible");
  const shared = flagOf(r, "Alpha Glass", "virtual-address");
  assert.equal(shared?.sign, "shared-suite", "three different businesses in one suite");
  assert.equal(shared?.level, "likely");
  assert.equal(shared?.partners?.length, 2);
  assert.equal(flagOf(r, "Apartment Detailing", "virtual-address")?.sign, "apartment");
  assert.equal(flagOf(r, "Cul De Sac Auto Spa", "virtual-address")?.sign, "residential-street");
  assert.deepEqual(kinds(r, "Real Shop"), []);
  assert.deepEqual(kinds(r, "Mobile Rinse"), [], "a mobile business at a house is normal");
  assert.deepEqual(kinds(r, "Few Photos Only"), [], "few photos alone is never a flag");
  ok("virtual addresses: mailbox, virtual office, a suite shared by three, apartment, residential street; few photos only supports; mobile and real shops left alone");
}

// --- the order, the positions, the sources -------------------------------------------------------------------------------------------
{
  const list = [
    own,
    L({ name: "Possible One", cid: "60", phone: "239-555-0777", positions: [{ keyword: "k", rank: 2 }] }),
    L({ name: "Possible One Dup", cid: "61", phone: "239-555-0777", positions: [{ keyword: "k", rank: 9 }] }),
    L({ name: "Zeta Window Tinting Naples", cid: "62", address: "1 A St, Naples, FL", positions: [{ keyword: "k", rank: 1 }] }),
  ];
  const r = detectSpam(list, ctx);
  assert.ok(r.findings.length >= 2);
  assert.ok(r.findings.every((f, i) => i === 0 || !(f.level === "likely" && r.findings[i - 1].level === "possible")), "likely ones come first");
  assert.equal(detectSpam([own], ctx).findings.length, 0);
  assert.equal(detectSpam([], ctx).checked, 0);
  ok("ordering and empty input");
}
