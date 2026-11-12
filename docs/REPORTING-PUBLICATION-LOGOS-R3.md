# Shared publication highlights — November 11, 2026

Release `report-publication-logos-2026-11-11-r3`; presentation
`2026-11-11-publication-logos-r3`. Calculation policy remains v3. This release
retains the month-only wording and compact PDF rules from R2.

Every eligible saved client placement across releases and campaign months is
included by default, without a fixed count, outlet list or hidden remainder.
AP News, USA Today and StreetInsider come first, followed by TV/news sites.
Individual cards link to the exact recorded story and carry the real campaign
month. No distributor card, distributor attribution or placement count is shown.
Correct supplied or verified host-bound images print offline; an outlet without
a correct image uses its plain name. A logo never establishes publication.

`report_publication_library` inventories every recorded outlet domain fleet-wide.
`report_layout` exposes eligible publications and host-specific logo choices.
`edit_report_draft` accepts `selection.pr` with include/exclude, pin order,
optional explicit maximum and logo choices. Empty include/exclude with limit 0
means Show all. The app offers the same picker, ordering, Show all and optional
numeric maximum. Order can interleave different releases without regrouping it.
Current drafts refresh saved publication evidence on read. Approved HTML stays
immutable, and owner selections remain exceptions to automatic defaults.

`add_checked_publication_with_logo` checks a new exact story against the saved
release headline and client. A preview verifies the official same-host image is
a publisher header/logo, bounds its size/dimensions and decodes it. An explicitly
owner-provided image can be used with its provenance instead. Apply uses an
input-bound preview token on the same native connection within 15 minutes and
writes one syndication row containing publication evidence and the shared logo;
it does not change the release. Gone, wrong and true soft-404 pages are refused.
A blocked URL requires prior dated owner confirmation of that exact URL. No
publication, approval, sending or paid checks occur.

Enabled owner blocks retain their own text; safe HTTP(S) Markdown links render
as links rather than generated PR stock text. Draft writes skip semantic no-ops,
report post-save redraw failures accurately and avoid automatic transport retry.
A per-draft queue preserves concurrent edits and section toggles, with an approval
recheck after awaited validation. An uncertain lost response requires reading the
draft before a deliberate retry; no historical duplicate cause is inferred.

Targeted checks cover unlimited selection, interleaved ordering, exact-host logo
binding, corrupt images, preview/replay, tombstone refusal without partial writes,
concurrent edits, approved freeze and 32-card offline PDF pagination. Live proof,
fleet migration receipts and native HTML/PDF previews are recorded separately;
passing fixtures alone do not establish deployment or live verification.

The R3.1 follow-up changes editor loading only (same R3 presentation). Native
draft edits can skip the extra full layout read, return saved block IDs, and
explicitly disclose when detailed layout warnings were not loaded. The app's
full response stays compatible. Map-grid choices use a separate metadata/aggregate
endpoint that retains the same eligibility and metrics without loading business
lists and predecessor scans. Malformed point JSON cannot hide valid scans.

R3.2 uses presentation `2026-11-11-publication-logos-r3.2` and release
`report-publication-logos-2026-11-11-r3.2`. The gallery prints each distinct
campaign headline once above its cards, retaining each card's actual campaign
month. Only distinct campaigns sharing one month repeat their titles on cards
so readers can distinguish them. Exact links, global manual order and stable
placement IDs are unchanged. This removes the repeated headline copy found in
the first native DeCo PDF review.

R3.3 is an app preview interaction repair with the same R3.2 report presentation.
A parent-owned handler opens HTTP(S) report links after a trusted user click,
using a separate tab with noopener/noreferrer. Both preview variants retain their
existing sandbox restrictions; no child scripts or popup permissions are added.
Native exported HTML and PDF content is unchanged.
