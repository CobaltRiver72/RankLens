# Native Google Business Profile performance reporting

Implementation version: `2026-11-06-gbp-performance-v1`.

The adapter reads existing, owner-authorized account and location resources using GET requests. It never edits a profile, connects a Google account, requests new consent, or runs a paid tracking provider. Native profile actions are separate from GA4 profile-link sessions and recorded lead events.

## Activation dependency

1. The owner can explicitly choose **Grant Google listing reporting permission** in the reporting source panel. This opens the existing Google consent flow with the optional Business Profile scope; ordinary Google connects retain exactly their previous Search Console + Analytics scopes. The route refuses internal/tool callers. Requesting consent does not mark permission as granted; the actual returned token scope is checked. The owner's Google connection must hold `https://www.googleapis.com/auth/business.manage`.
2. Google's Business Profile API access approval must cover the configured Cloud project; relevant Performance, Account Management and Business Information APIs must be available. A 403 is exposed with this dependency, rather than reported as zero actions.
3. The owner must confirm a location returned by the authorized account/location lists and its source reporting time zone. A Google Maps CID is not assumed to be the Performance API location resource.

The implementation does not claim these permissions have been granted. API fixture tests verify the adapter independently. A dated native export can be imported without granting API permission.

## Stored source contract

`createGbpPerformance` extends the existing reports database with mapping, period, observation-history and refresh-state tables. Identical source observations and repeat imports are idempotent, including after restart. Mapping changes preserve history. No approved report content is rewritten.

`GET /api/reports/gbp-performance?client=<id>&month=yyyy-mm` reads stored evidence only. Missing mapping, unread source, failed refresh, partial coverage and measured zero are distinct. Each official metric contains its actual covered days, source period and location reporting time zone. Threshold discovery queries retain a threshold; they never become exact counts. No query totals are inferred from discovery coverage.

The first version covers call-button taps, direction requests, website-link clicks, and desktop/mobile profile appearances on Search/Maps. Native actions may include organic and advertising exposure. Call taps do not establish answered calls; directions do not establish visits. These measures are never summed into customers.

Account/location lists, mapping, refresh and dated-import routes are below the same `/api/reports/gbp-performance` prefix. The existing monthly pass can call `tick({month})`: it refreshes only confirmed mappings, retries failures after a day and isolates source exceptions so other reports continue. The adapter has no separate scheduler.

## Dated import

`POST /api/reports/gbp-performance/import?client=<id>&month=yyyy-mm` takes `{dryRun:true, export:{account,location,timeZone,exportedAt,sourceFile,period:{start,end},rows:[{metric,day,value}],discovery?:[{query,value?,threshold?}]}}`.

Use the actual native source/export timestamp and evidence filename or URL. The period must exactly name the requested report month. Rows outside it, negative/nonintegral counts, conflicting duplicate cells and future export timestamps are refused. A null/missing metric stays unavailable; partial daily rows remain partial. The interface accepts normalized export evidence; it does not guess column meanings or reconstruct dates. Preview first, then save the exact reviewed export with `dryRun:false`.

Existing campaign tags are preserved in generated profile-link instructions. Untagged saved website URLs receive `utm_source=GBP&utm_medium=organic` in the instruction only. No live link is changed.

## Wiring

`server/gbpPerformance.mjs` exports `createGbpPerformanceGoogle` and `createGbpPerformance`. Inject the existing Google token getter, scope checker, reports DB and active-project reader. Delegate its paths from the existing report service. Register `registerGbpPerformanceTools` from `mcp/tools/gbpPerformance.mjs`. The owner UI is `GbpPerformance({clientId,month})`.

The report's `gbp.performance` and `gbp.visitsStatus` are populated by the shared builder, including useful missing-source reasons. Photos retain the existing source's actual start/end readings. The v2 renderer should display native actions and website attribution separately.

## Validation

`node --import tsx test/gbp_oauth_scope_check.mjs` verifies explicit owner consent opt-in and ordinary consent preservation using local route fixtures only. `node --import tsx test/ga4_scope_check.mjs` remains passing.

`node --import tsx test/gbp_performance_check.mjs` checks official response shapes, date/query parameters, pagination, scope denial without a Google request, authorized mapping, measured zero versus unavailable/partial data, discovery thresholds, concurrent/restarted reads, import idempotency and source dates, campaign-tag preservation, and separate GA4 semantics. All requests use fixtures.

Primary API contracts: [daily metrics](https://developers.google.com/my-business/reference/performance/rest/v1/locations/fetchMultiDailyMetricsTimeSeries), [monthly discovery](https://developers.google.com/my-business/reference/performance/rest/v1/locations.searchkeywords.impressions.monthly/list), and [metric definitions](https://developers.google.com/my-business/reference/performance/rest/v1/DailyMetric).
