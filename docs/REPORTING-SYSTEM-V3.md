# Reporting system v3 repair

Release ID: `reporting-v3-2026-11-06-r4`. Calculation/policy version: `2026-11-06-reporting-v3`.

This extends the existing monthly builder, Work Plan, evidence ledger, report store, scheduler, UI and MCP. It does not introduce a second application or a second work ledger. Approved report HTML stays frozen, including legacy approved exports without branding metadata.

## Implemented behavior

| Requirement | Shared implementation |
|---|---|
| Period-safe ranks and Maps | `measurement.ts`, `rankings.ts`, `cards.ts`, `phoneView.ts`: future/reversed/incompatible readings cannot create changes; Google and Maps use their own matched cohorts. Failed/unread readings stay separate from checked absence and unchecked searches. |
| Source dates and totals | Monthly totals lead GSC/GA4 changes; daily rates remain separately available. GSC uses Pacific calendar days, GA4 retains property days and actual lead event definitions. Connected but incomplete history has its exact coverage reason. |
| AI | Original question text, prompt/tool/sample cohorts, previous-check dates, unique readable answer IDs, tracked plus other rivals, normalized citations, dated search/tool evidence and failed/unread/no-answer/waiting counts outside denominators. All-unread months remain visible without a fabricated 0-of-0 claim. |
| Brand identity | Versioned approved names and aliases, safe punctuation normalization, explicit competitor exclusions and a review queue. Generic numeric fragments remain unclassified. The same classifier is used in reporting, live/stored GSC classification and AI client identity. |
| Visibility | Every core service remains in the generated setup inventory. Best measured variants have supporting searches and dates. Calculation/source/keyword/weight definitions prevent an expanded cohort from becoming a false change. The caption explains saved demand weighting. |
| Completed work | Existing evidence ingestion records durable saved configuration/research, first stored results and concise monitoring summaries with original IDs, dates, proof and ownership. Historical backfill is idempotent. Public profile changes alone are not agency execution. Review-data suppression remains. |
| Priorities | Versioned recurring internal scope produces listing/posting/service tasks, reuses equivalent saved tasks and preserves original status, due date and history. The report uses those records; proposals and unassigned roles are explicit. Existing tracking-first locks still apply. |
| Goals | Only explicit goal saves create targets. Measurement version and cohort accompany new approved targets. Changed or unrecorded bases show comparison not verified; numerical targets and owner notes are preserved. Overall visibility uses score points out of 100. |
| GMB | Native Performance API adapter, authorized mapping, durable periods/history, refresh/error/stale states and dated-export import remain internal. The owner's later universal presentation instruction removes the native profile-actions subsection from current drafts and future reports. Listing comparisons and GA4 profile-link sessions/events remain available. Canonical tagging instructions never edit Google. |
| PR/links | Approval, recorded submission, verified publication evidence, actual-month totals, dated later updates and undated gaps remain distinct. A draft with a submission date is a review conflict. A later verification never creates an earlier monthly result. |
| Fleet operation | One dynamic Monthly standard v3, dynamic active-client discovery, exact migration preview/history, future-client inheritance, owner-zone monthly scheduling, stored-data reconciliation, late-data refresh, readiness and matching UI/MCP/HTML/PDF evidence. |

## Migration

The read-only inventory contains 47 project records: 45 active eligible clients, one sample and one trashed project. Policy membership is versioned per client. Seven old AI-section hides match the exact November 4 Claude batch-default signature. Only `preferences.hidden.aiKeywords` is removed for that known signature, retaining the original preferences in history. Different owner exceptions are preserved and surfaced for review. No 407 prose or numbers are stored in the shared template.

Original client notes, section ordering, selected data sources/devices, valid custom copy, goals, map preview selections and deliberate exceptions remain. The known incorrect built-in average-position definition is corrected; an exactly matching saved legacy definition is versioned through shared editorial history. Approved reports are neither rebuilt nor redrawn.

## Validation and evidence

Reproducible read-only tools:

- `scripts/reporting-repair-preview.mjs`: capture/replay stored reads; isolated automatic and retained builds; HTML and optional native PDF exports.
- `scripts/reporting-repair-verify.mjs`: actual source and rendered-content assertions, not fabricated PASS flags.
- `scripts/reporting-fleet-preferences.mjs` and `reporting-fleet-migration-proof.mjs`: dynamic inventory, exact field changes, history and restart proof.

Private source reads and exported client reports are intentionally ignored by Git under `client-data/reporting-v3-preview/` and a private temporary capture directory. The historical 407 fixture stays frozen. A separate current-build-24 fixture proves preservation of the later SEO-Main handoff: all original work rows, the three saved November plans, owner dates, glossary and temporary block states remain unchanged.

Focused regressions cover calculation dates/cohorts, all source states, actual AI attempt SQL reads, citation/identity normalization, actual-month PR/link dates, source-health gaps, goal measurement basis, scope/evidence ownership and dedupe, 20,001-row first-result history, source precision, both devices, owner-zone scheduling, late data, restart behavior and immutable approved exports. Existing report suites were retained; fixtures now explicitly state device/location/roster scope, monthly versus daily changes and immutable legacy-approved behavior.

## External activation and owner review

The live Google connection was read on November 6. It holds `webmasters.readonly` and `analytics.readonly`; `business.manage` is absent. Native profile activation therefore needs the owner's explicit permission opt-in and an owner-confirmed authorized account/location mapping. Google Cloud Business Profile API access approval must also be confirmed. No permission flow or native Google refresh was initiated during validation. A dated native export can supply evidence independently.

Unassigned agency roles and proposed timing remain grouped Work Plan exceptions. A saved submission does not establish approval, a live publication date or placements. 407's later owner edits record November 5 publication evidence and replace the FAQ with the existing citations campaign. Preserve these newer records; the PR module's draft/approval mismatch still requires owner/editorial reconciliation. Ten team-confirmed links remain separate from verified URLs/publication dates. Reports remain drafts until Kalraj approves them; this repair never approves or sends.

Implementation, deployment and verified-live status are recorded separately in the handoff folder's `STATUS.md` and the private delivery evidence. A successful local build is not a live deployment claim.

The r2 live review also verifies client priorities outside service-page work: an owner-recorded current-month citations or other high-priority task takes precedence over a generated service proposal. Dropped work is not revived, and the former proposal remains an unchanged internal proposal rather than being silently deleted.

Live-path follow-up: the default server builder reads core service/profile tables, owner-zone dates apply to default builds, and optional screenshot link/download/body reads stop after ten seconds with a retained-source gap. Dated GBP exports reject future rows in the actual location timezone. Semantic count-label conflicts and stale edited numbers block approval while retaining original edits for reconciliation. The saved service-query section renders a responsive semantic table without changing its owner text, exact values or missing-row explanation.

The r3 fleet pass uses instance-scoped, file-version-checked reporting-table snapshots after Work Plan/evidence writes. This prevents repeated full-vault scans in one read phase without a global cache; owner writes invalidate reuse immediately. Fresh build responses reuse their already validated render. Owner priorities remain ahead of generated proposals when unfinished work carries into the next month.

## Additive presentation and publication release

Presentation version `2026-11-06-presentation-v2` universally hides “Actions on your Google profile”, including its account/API access paragraph. Internal source records remain intact, deliberate saved hides remain intact, and approved HTML remains frozen. Authored report copy is preserved while long sections flow across pages. The compact print layout removes forced section starts, keeps table rows and headings readable, and adds Page X of Y to every page. Main body and table text use at least 10.5pt. The unchanged-content October test drops from 21 to 15 pages; actual live exports are checked separately.

Publication evidence records campaign month separately from the release workflow month. Owner-confirmed publication, reported indexing and approximate published-placement totals do not imply approval, sending, per-URL publication dates, automated checks or verified backlinks. Six genuine publication marks are embedded for reliable HTML/PDF output. The reported total includes highlighted outlets; it is not added to their count. Legacy 407 authored PR/cloud-link copy is preserved until its native reconciliation is complete.

When a saved unfinished plan contains listing/posts, technical work, cloud links and citations, three native priority groups retain the original child IDs, wording, status, role, month and due dates. Sparse plans retain the previous fallback. Client-specific card overrides still take precedence.

The report page now starts the existing builder in the background and polls a lightweight status endpoint. Duplicate requests join the same build. A long update keeps the previous saved draft available; failures and server restarts are distinguished from completion. Synchronous API callers remain supported.

If a connected MCP catalog has not refreshed, `node scripts/reporting-native-mcp.mjs --list` inspects a fresh local catalog for four native evidence tools. Use `--tool NAME --input arguments.json` to preview against the saved connection. The bridge forces preview unless `--apply` is explicit; applying client records belongs to the authorized client reconciliation workflow. It never uses raw vault patches, checks paid sources, approves or sends reports. Listing the local catalog alone does not verify deployed data or a connected catalog refresh.

The overall visibility comparison explicitly names its matching service/city subset. Current service and channel readings can cover more markets; they are labelled separately from that subset. Prior scores are expressed out of 100, not as percentages of sales. This changes scope wording, not the saved calculation.

The month-delivery tool also accepts an explicitly selected legacy work ID and owner confirmation that the exact day is unknown. It converts that same row in place, keeps its identity, original source, owner, deadline and prior completion history, and refuses dated proof, foreign clients, future months, duplicate candidates and count/month conflicts. Preview remains the default.

Presentation `2026-11-06-presentation-v3` makes native grouped priorities client-facing: only the target month's saved client lines appear, identical wording is shown once, and weekly cadence appears only when recorded. Proposals and unconfirmed plans remain qualified. Ownership, status, approval, source month and exact due dates stay in the underlying records. Older unfinished work stays in the backlog, including old primary choices omitted by cached reports. Complete current plans use the three groups; incomplete plans keep the existing fallback. Owner card arrays and per-item text edits still win, and approved snapshots remain frozen.

Native group descriptions now have stable editor IDs. Recognized legacy group-description edits are resolved without rewriting saved client records; unrelated task edits are not retargeted, and conflicting historical values remain for review. Existing editor IDs and explicit resets remain supported. Narrow screens show the priority cards in one column.
