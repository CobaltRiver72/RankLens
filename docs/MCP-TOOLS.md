# RankLens MCP tools

Generated from the server's registry by `node mcp/list-tools.mjs`. 328 tools: 309 new (read/write, 2026-09-25) and 19 that already existed.

Every **write** tool takes `dryRun` (returns the exact before/after, writes nothing), stamps `createdBy`/`updatedBy: "claude"`, accepts `evidence`, and — for creates — a `dedupeKey` that makes a repeat call return the existing record. Writes go through `POST /__vault/patch` with the vault version they read (`X-Vault-Base-Mtime`); a stale base is refused (412) and the change is recomputed from a fresh read, up to 3 retries. Nothing is ever hard-deleted. See `mcp/vaultWrite.mjs` and `docs/ROADMAP-2026-09-25-seo-suite.md` §2.

Every `project` accepts a name, a domain in any spelling (`https://www.acme.com/`, `acme.com`, `sc-domain:acme.com`) or an id; an unknown or ambiguous one is refused.

## Write tools (new)

### `create_work_item`

Add one item to a client's Work Plan (or, with status done, to the Work Log). Idempotent with dedupeKey. Returns the exact row written. TRACKING FIRST: work on the website, the Business Profile or links (every kind except the technical fixes, force-index, disavow clean-up, monthly-report, client-call and audit) is refused with "Tracking isn't ready for <client>: missing X, Y" until the client's tracking is set up (onboarding_status) or Kalraj unlocks it in the app.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `kind` | `entity` \| `internal-links` \| `schema` \| `headings` \| `title-meta` \| `copy` \| `images` \| `nap` \| `socials` \| `schema-sameas` \| `homepage-fixes` \| `new-page` \| `service-page` \| `location-page` \| `blog` \| `faq` \| `indexing` \| `redirect` \| `speed` \| `sitemap` \| `canonical` \| `outreach` \| `citation` \| `guest-post` \| `link-purchase` \| `force-index` \| `pr` \| `citations-campaign` \| `gmb-categories` \| `gmb-services` \| `gmb-post` \| `gmb-photos` \| `gmb-reviews` \| `gmb-hours` \| `monthly-report` \| `client-call` \| `audit` | yes | Work kind. One of: entity (Homepage entity / about), internal-links (Internal links), schema (Schema markup), headings (Headings (H1/H2)), title-meta (Title & meta description), copy (On-page copy), images (Images & alt text), nap (NAP / contact consistency), socials (Collect social profiles), schema-sameas (Advanced schema (sameAs / socials)), homepage-fixes (Homepage on-page fixes), new-page (New page), service-page (Service page), location-page (Location page), blog (Blog post), faq (FAQ content), indexing (Indexing / crawl fix), redirect (Redirect), speed (Page speed), sitemap (Sitemap / robots), canonical (Canonical / duplicates), outreach (Link outreach), citation (Citation / directory), guest-post (Guest post), link-purchase (Paid placement), force-index (Force-index a link), pr (PR / press release), citations-campaign (Citations campaign), gmb-categories (GBP categories), gmb-services (GBP services), gmb-post (GBP post), gmb-photos (GBP photos), gmb-reviews (Review request / reply), gmb-hours (GBP hours / info), monthly-report (Monthly SEO report), client-call (Client call / check-in), audit (Audit / review) |
| `title` | string |  | Defaults to the kind's label. |
| `subjectKind` | `site` \| `page` \| `keyword` \| `domain` |  | Defaults to the kind's usual subject. |
| `subjectValue` | string |  | The page URL, keyword or domain it is about. Empty for sitewide work. |
| `priority` | `low` \| `medium` \| `high` |  |  |
| `plannedFor` | string |  | yyyy-mm. Default: this month (or the month of dueOn, when that is given). |
| `dueOn` | string |  | yyyy-mm-dd: the day it is due, inside the planned month. Once set, the item counts as overdue from the day after it; without one, from the month turning. |
| `status` | `planned` \| `doing` \| `done` \| `dropped` |  | Default planned. |
| `doneOn` | string |  | With status done: when it was done. Default today. |
| `doneMonth` | string |  | yyyy-mm: the month it was finished when the exact day is unknown. Not with doneOn (a day wins). |
| `startedOn` | string |  | yyyy-mm-dd: the day the work started. |
| `startedMonth` | string |  | yyyy-mm: the month the work started, when the day is unknown. With a later finish month the client report says, for example, "October to November 2026". |
| `reportMonth` | string |  | yyyy-mm: which month's client report shows this work. Default: the month it was finished (doneOn's month, or doneMonth). |
| `reportEligible` | boolean |  | The show-in-report switch: false keeps the item out of every client report; true (or never set) shows it. |
| `deliveredCount` | integer |  | How many were delivered. Kept on the item; the client report does not print counts for links or listings. |
| `observed` | string |  | What changed afterwards (self-reported). |
| `notes` | string |  |  |
| `clientLine` | string |  | The plain sentence the client reads about this in their report (one sentence a shop owner understands; never the agency's name or the word disavow). Optional: a standard line is used when the item is done by evidence. |
| `redirect` | { from: string, to: string } |  | For kind 'redirect': the old and the new address. RankLens tests it by itself and marks the item done on the day the old one answers 301 to a page that answers 200. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dedupeKey` | string |  | Idempotency key. Calling again with the same key returns the existing record instead of creating a duplicate. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `bulk_create_work_items`

Add up to 500 work items in one write (one read and one precondition round trip). Each item takes the same fields as create_work_item, including doneMonth, startedOn / startedMonth, reportMonth, reportEligible and deliveredCount. Each item may name its own project; otherwise the top-level project is used. Idempotent per dedupeKey. TRACKING FIRST: if any item is website, Business Profile or link work for a client whose tracking is not ready (and not unlocked by Kalraj), the WHOLE call is refused naming the client and what is missing; nothing is written.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | Default project for items that do not name one. |
| `items` | { project?: string, kind: `entity` \| `internal-links` \| `schema` \| `headings` \| `title-meta` \| `copy` \| `images` \| `nap` \| `socials` \| `schema-sameas` \| `homepage-fixes` \| `new-page` \| `service-page` \| `location-page` \| `blog` \| `faq` \| `indexing` \| `redirect` \| `speed` \| `sitemap` \| `canonical` \| `outreach` \| `citation` \| `guest-post` \| `link-purchase` \| `force-index` \| `pr` \| `citations-campaign` \| `gmb-categories` \| `gmb-services` \| `gmb-post` \| `gmb-photos` \| `gmb-reviews` \| `gmb-hours` \| `monthly-report` \| `client-call` \| `audit`, title?: string, subjectKind?: `site` \| `page` \| `keyword` \| `domain`, subjectValue?: string, priority?: `low` \| `medium` \| `high`, plannedFor?: string, dueOn?: string, status?: `planned` \| `doing` \| `done` \| `dropped`, doneOn?: string, observed?: string, notes?: string, clientLine?: string, redirect?: { from: string, to: string }, evidence?: string, dedupeKey?: string }[] | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_work_item`

Change a work item's status, priority, month, due day, subject, notes, and what a client report reads: doneOn / doneMonth (a day wins over a month; doneOn null clears the day so doneMonth can be used), startedOn / startedMonth, reportMonth (which month's report shows it; default the month it finished), reportEligible (false keeps it out of every client report), deliveredCount and clientLine. dryRun previews. Moving to done stamps doneOn; moving off done clears it. status dropped retires it. status doing is "In progress" in the app. dueOn sets the day it is due inside the month (null clears it); moving the item to another month drops the old day.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | Work item id. |
| `title` | string |  |  |
| `status` | `planned` \| `doing` \| `done` \| `dropped` |  | "dropped" retires the item (it is never deleted). |
| `priority` | `low` \| `medium` \| `high` |  |  |
| `plannedFor` | string |  | Moving to another month drops the old due day unless a new dueOn inside the new month is given. |
| `dueOn` | string \| null |  | yyyy-mm-dd, inside the planned month. null clears the due day. |
| `subjectKind` | `site` \| `page` \| `keyword` \| `domain` |  |  |
| `subjectValue` | string |  |  |
| `notes` | string |  |  |
| `doneOn` | string \| null |  | yyyy-mm-dd. null clears the day (use with doneMonth when the day is unknown). |
| `doneMonth` | string |  | yyyy-mm: the finish month when the day is unknown. Refused while the item has a doneOn unless doneOn is null in the same call. |
| `startedOn` | string |  | yyyy-mm-dd: the day the work started. |
| `startedMonth` | string |  | yyyy-mm: the month the work started. |
| `reportMonth` | string |  | yyyy-mm: which month's client report shows this work (default: the month it finished). |
| `reportEligible` | boolean |  | false keeps the item out of every client report; true shows it. |
| `deliveredCount` | integer |  | How many were delivered (not printed in the report). |
| `observed` | string |  |  |
| `clientLine` | string |  | The plain sentence the client reads about this in their report. Never the agency's name or the word disavow. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `complete_work_item`

Mark a work item done, with the date it was done (default today) and what was observed afterwards.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes |  |
| `doneOn` | string |  | yyyy-mm-dd |
| `observed` | string |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `create_game_plan_item`

Add a keyword or page to a client's Game Plan. One item per keyword/page: adding one that is already there returns it.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `kind` | `keyword` \| `page` | yes |  |
| `value` | string | yes | The keyword or page URL. |
| `targetPage` | string |  |  |
| `targetPosition` | number |  | Default 3. |
| `priority` | `low` \| `medium` \| `high` |  |  |
| `notes` | string |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dedupeKey` | string |  | Idempotency key. Calling again with the same key returns the existing record instead of creating a duplicate. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_game_plan_item`

Change a Game Plan item's status, priority, target page, target position or notes. archive: true takes it off the Game Plan (the same as Remove in the app; kept, never deleted); archive: false brings it back.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes |  |
| `status` | `todo` \| `doing` \| `done` |  |  |
| `priority` | `low` \| `medium` \| `high` |  |  |
| `targetPage` | string |  |  |
| `targetPosition` | number |  |  |
| `notes` | string |  |  |
| `archive` | boolean |  | true: take it off the Game Plan (kept, never deleted). false: bring an archived item back. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `create_playbook`

Define a campaign playbook: steps of work kinds with priorities. A playbook with the same name (or dedupeKey) is returned instead of duplicated.

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | string | yes |  |
| `description` | string |  |  |
| `steps` | { kind: `entity` \| `internal-links` \| `schema` \| `headings` \| `title-meta` \| `copy` \| `images` \| `nap` \| `socials` \| `schema-sameas` \| `homepage-fixes` \| `new-page` \| `service-page` \| `location-page` \| `blog` \| `faq` \| `indexing` \| `redirect` \| `speed` \| `sitemap` \| `canonical` \| `outreach` \| `citation` \| `guest-post` \| `link-purchase` \| `force-index` \| `pr` \| `citations-campaign` \| `gmb-categories` \| `gmb-services` \| `gmb-post` \| `gmb-photos` \| `gmb-reviews` \| `gmb-hours` \| `monthly-report` \| `client-call` \| `audit`, priority?: `low` \| `medium` \| `high`, title?: string }[] | yes |  |
| `dedupeKey` | string |  | Idempotency key. Calling again with the same key returns the existing record instead of creating a duplicate. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_playbook`

Rename, re-describe, add steps or retire steps. Adding a kind that was retired revives the old step (same key, same grid column). archive: true retires the whole playbook (never deleted).

| Field | Type | Required | Description |
|---|---|---|---|
| `playbook` | string | yes | Playbook id or exact name. |
| `name` | string |  |  |
| `description` | string |  |  |
| `addSteps` | { kind: `entity` \| `internal-links` \| `schema` \| `headings` \| `title-meta` \| `copy` \| `images` \| `nap` \| `socials` \| `schema-sameas` \| `homepage-fixes` \| `new-page` \| `service-page` \| `location-page` \| `blog` \| `faq` \| `indexing` \| `redirect` \| `speed` \| `sitemap` \| `canonical` \| `outreach` \| `citation` \| `guest-post` \| `link-purchase` \| `force-index` \| `pr` \| `citations-campaign` \| `gmb-categories` \| `gmb-services` \| `gmb-post` \| `gmb-photos` \| `gmb-reviews` \| `gmb-hours` \| `monthly-report` \| `client-call` \| `audit`, priority?: `low` \| `medium` \| `high`, title?: string }[] |  |  |
| `retireSteps` | string[] |  | Step keys, or kinds, to retire. |
| `archive` | boolean |  |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `apply_playbook`

Create the playbook's work items for a month across projects (a list, or "all"). Idempotent per project + step + month: re-applying only fills what is missing and never resets a step already done.

| Field | Type | Required | Description |
|---|---|---|---|
| `playbook` | string | yes | Playbook id or exact name. |
| `month` | string | yes | yyyy-mm |
| `projects` | `all` \| string[] | yes |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `create_issue`

Add a problem found on a client's site to its issue register (separate from the plan, permanent, re-verifiable). Idempotent with dedupeKey.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `title` | string | yes |  |
| `category` | `technical` \| `on-page` \| `content` \| `duplication` \| `internal-links` \| `schema` \| `links` \| `gbp` \| `speed` \| `entity` | yes |  |
| `severity` | `critical` \| `high` \| `medium` \| `low` | yes |  |
| `url` | string |  | The page it is on. |
| `subject` | string |  | What else it is about, when not one page (a keyword, a domain, "sitewide"). |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `evidencePath` | string |  | Vault file path or URL where the evidence lives. |
| `sourceTool` | `linkmap` \| `ahrefs` \| `semrush` \| `gsc` \| `infranodus` \| `live-check` \| `manual` |  | Default manual. |
| `status` | `open` \| `verified` \| `in-progress` \| `fixed` \| `wontfix` |  | Default open. |
| `firstSeen` | string |  | yyyy-mm-dd. Default today. |
| `notes` | string |  |  |
| `clientLine` | string |  | The plain line a client reads about this issue: what was wrong and why it mattered, no tool names (never the title). Without one the report uses a standard line for the category. |
| `dedupeKey` | string |  | Idempotency key, e.g. "missing-h1:/services/tint". Recording the same finding again returns the existing issue. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `bulk_create_issues`

Record up to 500 issues for one client in one write — an audit's findings. Idempotent per dedupeKey.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `issues` | { title: string, category: `technical` \| `on-page` \| `content` \| `duplication` \| `internal-links` \| `schema` \| `links` \| `gbp` \| `speed` \| `entity`, severity: `critical` \| `high` \| `medium` \| `low`, url?: string, subject?: string, evidence?: string, evidencePath?: string, sourceTool?: `linkmap` \| `ahrefs` \| `semrush` \| `gsc` \| `infranodus` \| `live-check` \| `manual`, status?: `open` \| `verified` \| `in-progress` \| `fixed` \| `wontfix`, firstSeen?: string, notes?: string, clientLine?: string, dedupeKey?: string }[] | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_issue`

Change an issue's status, severity, category, title, url, evidence or notes. Issues are never deleted: use status wontfix or fixed.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes |  |
| `title` | string |  |  |
| `category` | `technical` \| `on-page` \| `content` \| `duplication` \| `internal-links` \| `schema` \| `links` \| `gbp` \| `speed` \| `entity` |  |  |
| `severity` | `critical` \| `high` \| `medium` \| `low` |  |  |
| `status` | `open` \| `verified` \| `in-progress` \| `fixed` \| `wontfix` |  |  |
| `url` | string |  |  |
| `subject` | string |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `evidencePath` | string |  |  |
| `notes` | string |  |  |
| `clientLine` | string |  | The plain line a client reads: what was wrong and why it mattered. No tool names. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `verify_issue`

Record that an issue was checked against the live site: when, how (e.g. "live curl 200", "rendered browser"), and the resulting status (default verified; use fixed when the fix is confirmed live, open when it could not be reproduced).

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes |  |
| `verifiedHow` | string | yes |  |
| `status` | `open` \| `verified` \| `in-progress` \| `fixed` \| `wontfix` |  | Default verified. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `link_issue_to_work_item`

Record that a work item fixes an issue. The issue lists its work items; both must belong to the same client.

| Field | Type | Required | Description |
|---|---|---|---|
| `issueId` | string | yes |  |
| `workItemId` | string | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `add_annotation`

Log a dated event on a client's timeline: a launch, redirect, title/meta/content/schema/internal-links/technical change, link work, GBP change or a Google algorithm update. For a change to a page, give its url and the keywords it was meant to move (the "Log a change" button in the app does the same). gsc_history and rank_history return the annotations inside their range. project "all" adds it to every client (for algorithm updates). An identical date + kind + label is not added twice.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string \| `all` | yes |  |
| `date` | string | yes | yyyy-mm-dd |
| `label` | string | yes |  |
| `kind` | `launch` \| `redirect` \| `title` \| `content` \| `schema` \| `links` \| `gbp` \| `algorithm-update` \| `note` \| `meta` \| `internal-links` \| `technical` \| `other` | yes |  |
| `url` | string |  | The page it concerns, if one. |
| `keywords` | string[] |  | The keywords the change was meant to move (a change to a page, title, content, schema, internal links). |
| `note` | string |  | The owner's own note on it. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dedupeKey` | string |  | Idempotency key. Calling again with the same key returns the existing record instead of creating a duplicate. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `add_tracked_keyword`

Add a keyword to a client's SERP Tracker roster (idempotent: an active one is returned as is; a retired one is reactivated). For more than a few keywords use add_tracked_keywords: one dry run, one total cost. It also takes the keyword's own cadence, device and depth, filed or not. A device, cadence or depth choice that makes a tracked keyword cost more (device "both": a check on each, twice the cost) answers the cost before → after and is saved only with confirm: true; one device, or a keyword filed with track: false, saves at once. Without a location it is given the client's keyword location (Client → Location; the business address's city until one is saved), as the app does, so it is checked locally rather than skipped. track: false puts it on the roster WITHOUT tracking it (its tier, target page, priority, location, tags saved; status stays not tracked): use it when filing keywords on services or marking money keywords. Tracking is the owner's switch (Client → Services → Track), unless he asks you to track; a keyword he already tracks stays tracked.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes |  |
| `targetPage` | string |  | The page this keyword should rank with. |
| `location` | string |  | City, zip, or "lat,long". |
| `device` | `desktop` \| `mobile` \| `both` |  | "desktop" (a computer), "mobile" (a phone) or "both": checked on each, twice the checks and the cost (Maps and More businesses follow). Omit to follow the client's device. |
| `cadence` | `off` \| `daily` \| `weekly` \| `biweekly` \| `monthly` \| `custom` \| `inherit` |  | How often THIS keyword is checked once tracked, over the client's: daily / weekly / biweekly (every 2 weeks) / monthly / custom (with everyDays) / "off" (paused) / "inherit" (the client's again). Saved on a filed keyword too: it waits there, nothing is checked or spent until tracking is switched on. |
| `everyDays` | integer |  | For cadence "custom". |
| `depth` | integer \| null |  | How many Google results this keyword's checks read (10–100 in tens), over the client's; null = the client's. Saved on a filed keyword too. |
| `priority` | `low` \| `medium` \| `high` |  |  |
| `tags` | string[] |  |  |
| `tier` | `money` \| `supporting` |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `track` | boolean |  | Default true. false: on the roster, not tracked (the owner switches tracking on). |
| `confirm` | boolean |  | Must be true to save a device choice that makes a tracked keyword cost more (device "both"). Without it you get the cost before → after. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_tracked_keyword`

Change a keyword's target page, location, device (desktop, mobile or both: both is a check on each, so the keyword costs twice), cadence (its own, over the client's), depth, priority, tags or tier: on a FILED keyword too (the settings wait there, nothing is checked or spent until tracking is switched on). status retired stops tracking it (history is kept; it then reads "retired"). A device, cadence or depth that makes a tracked keyword cost more answers the cost before → after and is saved only with confirm: true; any change that does not raise the cost saves at once. For many keywords use update_tracked_keywords (one dry run, one total cost).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes |  |
| `status` | `active` \| `retired` |  |  |
| `targetPage` | string |  | The page this keyword should rank with. |
| `location` | string |  | City, zip, or "lat,long". |
| `device` | `desktop` \| `mobile` \| `both` |  | "desktop" (a computer), "mobile" (a phone) or "both": checked on each, twice the checks and the cost (Maps and More businesses follow). Omit to follow the client's device. |
| `cadence` | `off` \| `daily` \| `weekly` \| `biweekly` \| `monthly` \| `custom` \| `inherit` |  | How often THIS keyword is checked once tracked, over the client's: daily / weekly / biweekly (every 2 weeks) / monthly / custom (with everyDays) / "off" (paused) / "inherit" (the client's again). Saved on a filed keyword too: it waits there, nothing is checked or spent until tracking is switched on. |
| `everyDays` | integer |  | For cadence "custom". |
| `depth` | integer \| null |  | How many Google results this keyword's checks read (10–100 in tens), over the client's; null = the client's. Saved on a filed keyword too. |
| `priority` | `low` \| `medium` \| `high` |  |  |
| `tags` | string[] |  |  |
| `tier` | `money` \| `supporting` |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `confirm` | boolean |  | Must be true to save a device choice that costs more. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_target_page`

Set the page a tracked keyword should rank with, then check which URL actually ranks for it in Search Console (last 28 days) and flag cannibalization when it is a different page.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes |  |
| `targetPage` | string | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `run_serp_check`

Check real Google results (DataForSEO) for a client's keywords — by default its tracked keywords, each at its saved location and device. Without confirm: true it only returns the plan and the estimated cost (it spends DataForSEO money). Keywords checked at the same location and device in the last 12 hours are skipped unless recheck. With confirm: true the checks run as ONE background job on the server (it survives a restart; every paid answer is stored once and none is lost): this tool waits up to waitSeconds (default 60) and answers with the results if they are in, otherwise with the job id and its progress. Read a running or finished job again with jobId (free). Results are saved as SERP checks, visible in SERP Explorer, serp_snapshot and positions_table. For a list of keywords to judge against a rule ("track if in the top 50 on either device") use qualify_keywords.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keywords` | `tracked` \| string[] |  | "tracked" (default) or a list of keywords. |
| `location` | string |  | Override every keyword's location: "Naples, FL", "Florida", or DataForSEO's "Naples,Florida,United States". |
| `device` | `desktop` \| `mobile` \| `both` |  | Override every keyword's device: "desktop", "mobile", or "both" (each keyword checked on a computer AND a phone: twice the checks and the cost). Default: the keyword's saved device, else the client's (set_rank_schedule), else desktop; a keyword saved as both is checked on both. |
| `depth` | integer |  | How many Google results to read, 10–100 in steps of 10. Default 100. DataForSEO bills per 10 results: 100 costs $0.006 a keyword, 10 costs $0.0006. |
| `recheck` | boolean |  | Also re-buy keywords checked in the last 12 hours. |
| `checkLocation` | `city` \| `zip` \| `pin` |  | For THIS run only (both own-city and “near me” keywords), where they are checked from: the city name, the shop's ZIP, or the shop pin. Default: the client's Check location (set_check_location). Nothing is saved. Use it for a comparison (docs/RANK-ACCURACY.md), with recheck: true, and run the client's own setting LAST so its latest check stays the normal one. |
| `zip` | string |  | With checkLocation zip: the ZIP (default: the client's business postal code). |
| `dryRun` | boolean |  | true: return the plan and estimated cost only. Same as leaving confirm off. |
| `confirm` | boolean |  | Must be true to actually run: real checks cost money. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |
| `jobId` | string |  | Read a job started earlier (progress, and the results so far). Free; nothing is bought. |
| `waitSeconds` | integer |  | How long to wait for the answers before replying with the job's progress (default 60). The job goes on either way. |

### `add_tracked_keywords`

Put up to 500 keywords on a client's roster in ONE call, with their facts: tier (money / supporting), targetPage, priority, tags, location, checkFrom (where the Google checks run from), cadence (daily / weekly / biweekly / monthly / custom / off / inherit), device, depth, and track. Default track: false = FILED: on the client's list with its settings ready, nothing checked or spent; tracking starts only for track: true, and only when the owner asked. ONE dry run by default: it lists what would be added (new), updated (a keyword already on the list gets the facts), and skipped, with the reason (duplicate, listed twice, names ANOTHER city while its target page is a service page: a service page is also the home city's page, so that keyword belongs on its city's location page, as upsert_service flags), and the TOTAL monthly cost of the tracking it switches on, before → after over 30 days, the Tracking setup screen's own total. Say the total to the owner; pass confirm: true to apply the whole list. A keyword already tracking is skipped (use update_tracked_keywords). `defaults` are applied to every item that does not set the field itself (for example { tier: "supporting", priority: "low", tags: ["location"] }). Filing 4+ keywords: use this, not add_tracked_keyword. Nothing is deleted.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keywords` | { keyword: string, targetPage?: string, location?: string, device?: `desktop` \| `mobile` \| `both`, cadence?: `off` \| `daily` \| `weekly` \| `biweekly` \| `monthly` \| `custom` \| `inherit`, everyDays?: integer, depth?: integer \| null, priority?: `low` \| `medium` \| `high`, tags?: string[], tier?: `money` \| `supporting`, evidence?: string, checkFrom?: { from: `home` \| `point` \| `city` \| `default`, city?: string, lat?: number, lng?: number, label?: string }, track?: boolean }[] | yes |  |
| `defaults` | { targetPage?: string, location?: string, device?: string, cadence?: string, everyDays?: string, depth?: string, priority?: string, tags?: string, tier?: string, evidence?: string, checkFrom?: string, track?: string } |  | Fields every keyword gets unless it has its own. |
| `confirm` | boolean |  | true applies the list. Without it nothing is written (the dry run). |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_tracked_keywords`

Change the fields of up to 500 keywords already on a client's roster in ONE call: tier, targetPage, priority, tags, location, checkFrom, cadence, device, depth (a filed keyword keeps them until tracking starts), and track: true to start tracking. Only the fields passed change. ONE dry run by default: what would change per keyword, what is skipped (not on the list, no change), and the TOTAL monthly cost before → after over 30 days (the Tracking setup screen's own total): a keyword that starts tracking, or is checked on more devices, more often or deeper, adds to it. Say the total to the owner; pass confirm: true to apply the whole list. `defaults` apply to every item that does not set the field. To stop tracking use untrack_keywords. Nothing is deleted.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keywords` | { keyword: string, targetPage?: string, location?: string, device?: `desktop` \| `mobile` \| `both`, cadence?: `off` \| `daily` \| `weekly` \| `biweekly` \| `monthly` \| `custom` \| `inherit`, everyDays?: integer, depth?: integer \| null, priority?: `low` \| `medium` \| `high`, tags?: string[], tier?: `money` \| `supporting`, evidence?: string, checkFrom?: { from: `home` \| `point` \| `city` \| `default`, city?: string, lat?: number, lng?: number, label?: string }, track?: `true` }[] | yes |  |
| `defaults` | { targetPage?: string, location?: string, device?: string, cadence?: string, everyDays?: string, depth?: string, priority?: string, tags?: string, tier?: string, evidence?: string, checkFrom?: string, track?: string } |  | Fields every keyword gets unless it has its own. |
| `confirm` | boolean |  | true applies the list. Without it nothing is written (the dry run). |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `untrack_keywords`

Stop the scheduled checks of up to 500 keywords in ONE call. They become RETIRED: every stored check, position and note stays, nothing is deleted (RankLens has no delete for keywords or history), and tracking can be switched on again later. Keywords that are filed or already retired are skipped. ONE dry run by default: the keywords that would stop and the monthly cost they stop spending (the Tracking setup screen's own total, before → after over 30 days). Pass confirm: true to apply. Only on the owner's say-so: a stop is a decision of his, and the bulk tools are not for switching things off and on again to fix a misread.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keywords` | string[] | yes |  |
| `confirm` | boolean |  | true applies the list. Without it nothing is written (the dry run). |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_vendor_status`

Set a Link Marketplace vendor's status (available, shortlisted, contacted, purchased, rejected) with an optional note appended to its notes. Paid metrics on the row are never touched.

| Field | Type | Required | Description |
|---|---|---|---|
| `vendor` | string | yes |  |
| `status` | `available` \| `shortlisted` \| `contacted` \| `purchased` \| `rejected` | yes |  |
| `note` | string |  |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `create_link_plan_item`

Plan a link for a client and month: what it points to (pointsTo: website, listing or both), target page (a website page; a Google listing link needs none), anchor type and text, vendor, price, status. Optionally creates and links a Work Plan item. Idempotent with dedupeKey. TRACKING FIRST: refused with "Tracking isn't ready for <client>: missing X, Y" until the client's tracking is set up (onboarding_status) or Kalraj unlocks it in the app.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string | yes | yyyy-mm |
| `pointsTo` | `website` \| `listing` \| `both` | yes | What the link points to: website (a page of the client's site), listing (the client's own Google listing, filled from Client → Location) or both. Items made before this field existed are website links. |
| `targetPage` | string |  | The website page. Required for website and both; leave it out for a Google listing link (it is the client's own saved listing). |
| `anchorType` | `branded` \| `partial` \| `exact` \| `naked` \| `generic` | yes |  |
| `anchorText` | string |  |  |
| `plannedPlacement` | `article` \| `sidebar` \| `footer` \| `author-bio` \| `other` |  | Where on the page the link is planned to sit (contract §15.2): article, sidebar, footer, author-bio or other. LinkMap reads it with the article. |
| `vendor` | string |  | A Link Marketplace vendor (id or domain), or any site's domain (e.g. a link_gap site): kept as the domain, with no vendor price. |
| `price` | number |  | Default: the Marketplace vendor's price on file (its lowest, else its average, in the vendor's currency). The answer's priceFrom and notes say where the price came from. |
| `currency` | string |  | Default USD. |
| `status` | `planned` \| `ordered` \| `live` \| `verified` \| `wrong-target` \| `lost` \| `cancelled` |  | Default planned. |
| `liveUrl` | string |  |  |
| `workItemId` | string |  | Link to an existing work item. |
| `createWorkItem` | boolean |  | Also create a Paid placement work item for the month and link it. |
| `notes` | string |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dedupeKey` | string |  | Idempotency key. Calling again with the same key returns the existing record instead of creating a duplicate. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_link_plan_item`

Change a planned link's status (planned, ordered, live, verified, lost, cancelled), live URL, price, anchor, planned placement (article, sidebar, footer, author-bio, other), vendor (a Marketplace vendor or any site's domain), notes, what it points to (pointsTo: website, listing, both), its MONTH (month: yyyy-mm, to move it to another month) or its work item (workItemId; null unlinks it). Moving a link to another month: dry run first (dryRun: true), read the item back, and the answer re-checks the budget of BOTH months (packageBudget for the new month, packageBudgetFrom for the one it leaves, and monthBudgets with what each month has planned, committed and left). Never deleted: cancel instead.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes |  |
| `vendor` | string |  | A Marketplace vendor (id or domain), or any site's domain (kept as the domain, like the app). |
| `status` | `planned` \| `ordered` \| `live` \| `verified` \| `wrong-target` \| `lost` \| `cancelled` |  |  |
| `month` | string |  | Move the link to this month (yyyy-mm). Its price counts against that month's budget from then on; the month it leaves gets it back. |
| `workItemId` | string,null |  | Link the planned link to this work item (it must be the same client's). null unlinks it. |
| `pointsTo` | `website` \| `listing` \| `both` |  | Change what the link points to. Listing and both need the client's own Google listing saved (Client → Location); a listing link's target becomes that listing. |
| `liveUrl` | string |  |  |
| `price` | number |  |  |
| `anchorType` | `branded` \| `partial` \| `exact` \| `naked` \| `generic` |  |  |
| `anchorText` | string |  |  |
| `plannedPlacement` | `article` \| `sidebar` \| `footer` \| `author-bio` \| `other` \| null |  | null clears it (not decided). |
| `targetPage` | string |  |  |
| `notes` | string |  |  |
| `liveAt` | string |  | The day it went live, when known and not today (a link recorded after the fact). Otherwise set the first time the status becomes live or verified. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_link_budget`

Set a client's link budget for a month (replaces any budget already set for that month).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string | yes | yyyy-mm |
| `amount` | number | yes |  |
| `currency` | string |  | Default USD. |
| `notes` | string |  |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `verify_link_placement`

Fetch a live URL and check its link to the client: HTTP status, the link's rel (dofollow / nofollow / ugc / sponsored, including a page-level robots nofollow), where it lands after redirects, and its anchor compared with the planned one (anchorMatch). With planItemId (or a plan item whose liveUrl matches) the result is saved on it and the status set to verified (dofollow, reaches the planned target page), wrong-target (dofollow to the client, but another page) or lost (missing, or not dofollow). An unreachable page changes nothing.

| Field | Type | Required | Description |
|---|---|---|---|
| `liveUrl` | string | yes |  |
| `project` | string |  | Needed when no plan item is given. |
| `planItemId` | string |  |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `create_placement_kit`

TRACKING FIRST: refused with "Tracking isn't ready for <client>: missing X, Y" until the client's tracking is set up (onboarding_status) or Kalraj unlocks it in the app. Write the kit for one planned link: the article (HTML or text), the anchor and target (default: the plan item's), images with alt text, and the author, which must be one of the client's saved profiles (list_author_profiles / upsert_author_profile) so every placement shows the same name and bio. One kit per planned link. The pre-order checks run and are stored with it: warnings (anchor mix, target page, business facts, fact statement, reused copy) are shown and never stop an order; the agency's name, an unsaved author or disavow anywhere is refused. Idempotent: a planned link that already has a kit returns it (use update_placement_kit).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `linkPlanItemId` | string | yes | The planned link (from link_plan). |
| `title` | string | yes |  |
| `copyHtml` | string |  | The article as HTML, with the link in it: the editor's own copy (headings, paragraphs, lists, quotes, tables, links with rel, pictures, embeds), cleaned the same way the app cleans it. Give this or copyText. Add links, pictures, the Business Profile map and the business details with blocks. |
| `copyText` | string |  |  |
| `blocks` | { type: `link`, anchor: string, url: string, rel?: `nofollow` \| `sponsored` \| `ugc`, newTab?: boolean, anchorType?: `exact` \| `partial` \| `branded` \| `naked` \| `generic` \| `other`, occurrence?: integer, append?: boolean, at?: `start` \| `end` \| { afterParagraph: integer } \| { afterBlock: string } \| { beforeBlock: string } } \| { type: `image`, file?: { key: string, sha256: string, contentType: string, size: number, createdAt: number, name?: string }, fileId?: string, alt: string, caption?: string, source?: string, license?: string, size?: `full` \| `half`, align?: `left` \| `center` \| `right`, featured?: boolean, at?: string } \| { type: `gbp_map`, listing?: string, at?: string } \| { type: `youtube`, url: string, at?: string } \| { type: `directions`, at?: string } \| { type: `nap`, at?: string } \| { type: `about`, at?: string } \| { type: `contact`, at?: string } \| { type: `author_bio`, at?: string } \| { type: `cta`, label: string, url: string, rel?: string, at?: string } \| { type: `pull_quote`, quote: string, speaker?: string, title?: string, at?: string } \| { type: `table`, rows: string[][], header?: boolean, at?: string } \| { type: `html`, html: string, at?: string } \| { type: `faq`, pairs: { q: string, a: string }[], at?: string }[] |  | Editor helpers, applied in order to the article's HTML: add a link on words in the text, a picture (with alt text), the client's Business Profile map, the business details (NAP), a quote, a call to action… Same as the app's toolbar. |
| `metaTitle` | string |  | For a guest post that asks for a meta title. |
| `metaDescription` | string |  |  |
| `wordCountTarget` | integer |  | The length the vendor asked for, in words. |
| `anchorText` | string |  | Default: the planned anchor. |
| `anchorType` | `branded` \| `partial` \| `exact` \| `naked` \| `generic` |  | Default: the planned anchor type. |
| `targetUrl` | string |  | Default: the planned target page. |
| `author` | string |  | Saved author profile: id or exact name. |
| `byline` | string |  | Only when it differs from the profile's name; it must still be that person. |
| `images` | { path?: string, file?: { key: string, sha256: string, contentType: string, size: number, createdAt: number, name?: string }, alt: string, caption?: string, source?: string, license?: string }[] |  |  |
| `extraLinks` | { url: string, anchor: string, rel?: string }[] |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dedupeKey` | string |  | Idempotency key. Calling again with the same key returns the existing record instead of creating a duplicate. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_placement_kit`

Change a kit's article (copyHtml, or edits: change or take off a link, change a picture, remove or replace a block; or blocks: add a link, picture, map, business details, quote, table…), link, images, author or byline, meta title and description and word count target, re-run the checks, or move it on: status "ready" (needs no hard block) or "sent" (what goes to the vendor is frozen as the Sent version; a sent kit can't be edited). Any edit re-runs the checks and puts the kit back to draft. Warnings never stop status ready or sent; hard blocks do. With no changes it just re-checks (dryRun: true shows the result without saving).

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | The kit id (kit\|<linkPlanItemId>) or the planned link's id. |
| `title` | string |  |  |
| `copyHtml` | string |  | The article as HTML (cleaned the way the app cleans it). |
| `copyText` | string |  |  |
| `blocks` | { type: `link`, anchor: string, url: string, rel?: `nofollow` \| `sponsored` \| `ugc`, newTab?: boolean, anchorType?: `exact` \| `partial` \| `branded` \| `naked` \| `generic` \| `other`, occurrence?: integer, append?: boolean, at?: `start` \| `end` \| { afterParagraph: integer } \| { afterBlock: string } \| { beforeBlock: string } } \| { type: `image`, file?: { key: string, sha256: string, contentType: string, size: number, createdAt: number, name?: string }, fileId?: string, alt: string, caption?: string, source?: string, license?: string, size?: `full` \| `half`, align?: `left` \| `center` \| `right`, featured?: boolean, at?: string } \| { type: `gbp_map`, listing?: string, at?: string } \| { type: `youtube`, url: string, at?: string } \| { type: `directions`, at?: string } \| { type: `nap`, at?: string } \| { type: `about`, at?: string } \| { type: `contact`, at?: string } \| { type: `author_bio`, at?: string } \| { type: `cta`, label: string, url: string, rel?: string, at?: string } \| { type: `pull_quote`, quote: string, speaker?: string, title?: string, at?: string } \| { type: `table`, rows: string[][], header?: boolean, at?: string } \| { type: `html`, html: string, at?: string } \| { type: `faq`, pairs: { q: string, a: string }[], at?: string }[] |  | Editor helpers, applied in order to the article's HTML: add a link on words in the text, a picture (with alt text), the client's Business Profile map, the business details (NAP), a quote, a call to action… Same as the app's toolbar. |
| `edits` | { op: `set_link`, link: string, occurrence?: integer, url?: string, anchor?: string, rel?: `nofollow` \| `sponsored` \| `ugc` \| null, newTab?: boolean, anchorType?: `exact` \| `partial` \| `branded` \| `naked` \| `generic` \| `other` \| null } \| { op: `remove_link`, link: string, occurrence?: integer } \| { op: `set_image`, image: string, alt?: string, caption?: string \| null, source?: string \| null, license?: string \| null, size?: `full` \| `half`, align?: `left` \| `center` \| `right`, featured?: boolean } \| { op: `remove`, target: string } \| { op: `replace`, target: string, with: string }[] |  | Changes to what is already in the text, applied in order after bodyHtml and before blocks: change or take off a link, change a picture, remove or replace a block. Ids come from the outline in the last answer (get_pr_release / get_placement_kit, or any write): they are the nth thing of its kind, so re-read them after a change. |
| `metaTitle` | string \| null |  | null or "" clears it. |
| `metaDescription` | string \| null |  |  |
| `wordCountTarget` | integer \| null |  |  |
| `anchorText` | string |  |  |
| `anchorType` | `branded` \| `partial` \| `exact` \| `naked` \| `generic` |  |  |
| `targetUrl` | string |  |  |
| `author` | string,null |  | Saved author profile (id or exact name); null removes the author. |
| `byline` | string \| null |  | null clears it (the profile's name is used). |
| `images` | { path?: string, file?: { key: string, sha256: string, contentType: string, size: number, createdAt: number, name?: string }, alt: string, caption?: string, source?: string, license?: string }[] |  | Replaces the kit's images. |
| `extraLinks` | { url: string, anchor: string, rel?: string }[] |  |  |
| `status` | `draft` \| `ready` \| `sent` |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `upsert_author_profile`

Create or update one of a client's author profiles: a REAL person the client has confirmed (usually the owner or an expert), with a bio used word for word on every placement. NEVER invent a person, a bio or a social profile: only save someone the user has confirmed is real and is the client's owner or expert, and say where they confirmed it (profileEvidence, required when creating). A social profile needs evidence that it is the person's own (e.g. the client's site links to it). Match by id, or by name (same name = same profile). Profiles are archived, not deleted. Can't contain the agency's name.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `id` | string |  | Edit this profile (lets you rename). Omit to match by name. |
| `name` | string | yes |  |
| `bio` | string |  | Required for a new profile. |
| `headshot` | { path?: string, file?: { key: string, sha256: string, contentType: string, size: number, createdAt: number, name?: string } } \| null |  | A local image (path) or a stored file; null removes it. |
| `socials` | { url: string, network?: string, evidence: string }[] |  | Replaces the list. Each needs evidence. |
| `profileEvidence` | string |  | Where the user confirmed this person is real and is the client's owner or expert (the intake form, the About page, the user's word in chat). Required when creating a profile. |
| `archived` | boolean |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dedupeKey` | string |  | Idempotency key. Calling again with the same key returns the existing record instead of creating a duplicate. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `add_google_update`

Record a Google ranking update announced after RankLens's built-in list, or correct one (same name: a later end date). The source must be Google's own page (status.search.google.com or developers.google.com/search) — never a third-party report, never a guess. Use dryRun first.

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | string | yes | As Google names it, e.g. "October 2026 core update". |
| `date` | string | yes | Rollout start, as Google reported it. |
| `endDate` | string |  | Rollout complete, when Google has said so. |
| `sourceUrl` | string | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `record_cost`

Price, fees, currency, paid date and the vendor's invoice/receipt reference on a planned link, and optionally the invoice file (a local PDF or image, stored in the RankLens file store; only its reference goes on the record). Never a card number or bank account: an invoice reference that looks like one is refused. Use dryRun first.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | The link plan item. |
| `price` | number |  |  |
| `fees` | number |  |  |
| `currency` | string |  |  |
| `paidAt` | string |  |  |
| `invoiceRef` | string |  |  |
| `invoicePath` | string |  | A local file: .pdf, .png, .jpg, .webp (10 MB max). |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_report_brand`

Sets a client's report brand: "Shop Positioner" (the default) or one of the custom agencies from list_agencies (by name or id). Every report for that client (monthly, Since we started, Year in review) is then drawn with that brand: a draft is redrawn when it is next opened, an approved report stays as it was. Dry run first: without confirm: true it only says what would change. Nothing is sent to anyone.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `brand` | string | yes | "Shop Positioner", or an agency's name or id from list_agencies. |
| `confirm` | boolean |  | Must be true to write it. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_home_point`

Suggest a client's shop pin: the exact point Google rankings are checked from, instead of the middle of the city. Without arguments it shows the pin (and whether the user confirmed it) and the client's own Google listing if a stored map check already holds it (free). Give `listing` (a cid from that list) or `lat` and `lng` to write a suggestion. If no stored map check holds the listing, `find: true` looks for it with ONE map check on the live queue (about $0.002; without confirm: true it only shows the cost and a confirmToken, which confirm: true must pass back or the check is not made). A pin written here is only a suggestion: checks keep using the city until the USER confirms it in RankLens (Client → Location). Never confirm it for them.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `listing` | string |  | The cid of the client's own listing, from the candidates this tool shows. |
| `lat` | number |  |  |
| `lng` | number |  |  |
| `find` | boolean |  | Look for the listing with one paid map check (live queue). |
| `confirm` | boolean |  | Must be true to write the suggestion or to spend on `find`. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_keyword_check_from`

Set where a tracked keyword's Google checks are run from: `home` (the confirmed shop pin), `point` (lat and lng), `city` (another city's center: give `city`, e.g. "Estero, FL", looked up on OpenStreetMap, or lat and lng), or `default` (back to the client's Check location: the city name unless set_check_location chose the shop's ZIP or the pin). It spends nothing, but the next check runs from the new place, so the change log notes a new starting point and reads no moves across it. dryRun first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes |  |
| `from` | `home` \| `point` \| `city` \| `default` | yes |  |
| `city` | string |  | For from: "city": a place name to look up, e.g. "Estero, FL". |
| `lat` | number |  |  |
| `lng` | number |  |  |
| `label` | string |  | What the app shows: "Estero center". |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_check_location`

Read or set a client's Check location, per type of keyword: `mode` for its own-city keywords (default `city`) and `nearMe` for its “near me” keywords (default `pin`: a city-name check of a near-me keyword came back statewide in organic, so those stay on the pin until docs/RANK-ACCURACY.md's comparison test says otherwise). Each is `city` (Google is asked about the city by name), `zip` (the shop's ZIP code, as a DataForSEO location; give `zip` or it uses the business postal code) or `pin` (the confirmed shop pin; with none confirmed the city name is used). Every other city is asked by its name, and the Google Maps check, the Local Finder and the map grid always use the pin. A keyword's own set_keyword_check_from wins. Without `mode` or `nearMe` it only reads the setting and says where the client's keywords are checked from. It spends nothing, but the next check runs from the new place, so the change log notes a new starting point and reads no moves across it; checks already stored are never changed. Change a client only when the owner says so. dryRun first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `mode` | `city` \| `zip` \| `pin` |  | The own-city keywords: "city" (default), "zip" or "pin". Leave out to keep it. |
| `nearMe` | `city` \| `zip` \| `pin` |  | The “near me” keywords: "pin" (default), "city" or "zip". Leave out to keep it. |
| `zip` | string |  | For zip: five digits. Default: the client's business postal code. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_gbp_tracking`

The per-client "GBP tracking" switch (OFF for every client until the user turns it on). On: every day the server reads a profile snapshot of the client and the businesses it compares with (DataForSEO Business Data, about $0.0015 each), weekly their newest reviews with the owner's replies (about $0.0015) and posts (about $0.002), inside the daily spend ceiling; changes become dated events. WHO is read: `list: "chosen"` reads ONLY the client and the map competitors the owner chose for the main keywords (set_keyword_map_competitors), nothing filled in, at most `cap` businesses in all (the default whenever any are chosen); `list: "auto"` also fills up with the main competitors and the map pack's busiest few (unrelated listings can come in). Switching on SPENDS: without confirm: true it returns only who would be read, who the cap left out, and the monthly cost (about $0.40 for six businesses). `backfill` also reads the last 200 reviews of each business once (about $0.09 for six). Off needs no confirm. Agree it with the user first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `on` | boolean | yes |  |
| `reviews` | boolean |  | Read reviews weekly (default true). |
| `posts` | boolean |  | Read posts weekly (default true). |
| `backfill` | boolean |  | Also read each business's last 200 reviews once (default false). |
| `list` | `chosen` \| `auto` |  | Who is read: "chosen" = only the client and the chosen map competitors (no fill-ins); "auto" = those, then nearby businesses to fill the cap. Default: chosen when any map competitors are chosen, else auto. |
| `cap` | integer |  | The most businesses read in all, the client included (1 to 25). Default 25 for auto; for chosen, as many as are chosen up to 25. |
| `confirm` | boolean |  | Must be true to switch on. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `grid_scan`

Scan keywords over a grid of points around the shop (3×3 up to 15×15, default 7×7, 0.1 to 10 miles apart): one Google Maps check from each point, on DataForSEO's standard queue ($0.0006 each, so about $0.029 a keyword for 7×7). It needs the shop's pin CONFIRMED by the user (Client → Location). SPENDS: without confirm: true it returns only the plan and the cost. With it, the scans start at once and finish in a few minutes: read them with grid_results. Agree it with the user first. The preview carries a confirmToken (the server signs this price into it); confirm: true must pass it back, and without it nothing is started. Never loops: one scan per keyword, and a keyword already being scanned is skipped. A point where Google lists fewer than 5 businesses (a thin answer: too zoomed in for the area) is asked again a step wider, at most twice and never wider than zoom 10, $0.0006 a point each time (through the spend guard, added to the scan's cost); grid_results lists those points. The client's saved zoom (set_grid_schedule, or Map grid → Scan settings) is used unless zoom is passed.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keywords` | string[] | yes |  |
| `size` | `3` \| `5` \| `7` \| `9` \| `11` \| `13` \| `15` |  | Points per side: 3, 5, 7, 9, 11, 13 or 15. Default: the client's grid, else 7. A 15×15 is 225 checks, about $0.135 a keyword. |
| `spacing` | number |  | Miles between neighbouring points: 0.1, 0.25, 0.5, then 1 to 10. Default: the client's grid, else 1. |
| `zoom` | integer |  | Maps zoom per point. Default 12 (at 14 Google lists only the few businesses in a small window, so ranks read wrong). |
| `confirm` | boolean |  | Must be true to start the scans: they cost money. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `import_grid_scan`

Bring ONE keyword's map grid scan from another tool (source: brightlocal, from a BrightLocal Local Search Grid PDF) into RankLens, so the client's old history sits beside RankLens's own scans. FREE: it never spends and is never posted to DataForSEO. ALWAYS call it twice: first WITHOUT confirm (a dry run: it checks everything and returns what it would write, writes nothing), read the summary and the warnings, then again with confirm: true and the SAME arguments. Never confirm if the dry run refused or warned about the average: re-read the grid instead; never guess a number. Arguments: depth: 20 (default) or 100, matching the report; project (the client); source: "brightlocal"; scannedOn: the day the scan was made, yyyy-mm-dd; keyword: the search as the tool printed it; size: points per side (3, 5, 7, 9, 11, 13 or 15); spacingMiles (or spacingMeters): the distance between neighbouring points (BrightLocal: 0.1, 0.25, 0.5, then 1 to 10 miles; ask the owner if you do not know it); center: { lat, lng } only if the PDF states the grid's centre, else the client's confirmed pin is used; points: an array of `size` rows, NORTH row first, each an array of `size` numbers, WEST first: the client's rank at that point, 1 to depth (20 or 100), depth+1 when the tool shows it as not found ("20+" or a grey dot), null for a point you could not read (it is left out of every number). The row count and each row's length must equal size or it is refused. averageRank: the average map rank the tool printed for that keyword (BrightLocal counts a point shown as "-", not found, as depth+1), or null if it printed a dash; competitors: the tool's competitor table, each { name, averageRank, reviews, rating, primaryCategory, categories: [extra categories], links, authority } (every field but name may be null). Refused: a size not on the list, rows that do not match the size, a rank outside 1–(depth+1), a date that is not a real day, in the future or before 2012, no keyword or spacing, no pin and no centre. The same client + keyword + day + source is the same scan: importing it again REPLACES it (its points and competitors), nothing else is touched and nothing is ever deleted. Imported scans show on Local → Map grid labelled "BrightLocal · 9×9 · 2 mi", and in Market and the reports; they never join a RankLens average or a change since the last scan, because the grid differs. Needs the vault's confirmed pin (Client → Location) unless center is given.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `depth` | `20` \| `100` |  | Results read per point: 20 (default, not found = 21) or 100 (not found = 101). Use the report depth. |
| `source` | `brightlocal` | yes | The tool the scan came from: brightlocal. |
| `scannedOn` | string | yes | The day the tool made the scan, yyyy-mm-dd (BrightLocal: the selected timeline date, also "Generated:" on page 1). |
| `keyword` | string | yes | The search term as the tool printed it ("Results for '…'"). |
| `size` | `3` \| `5` \| `7` \| `9` \| `11` \| `13` \| `15` | yes | Points per side: 3, 5, 7, 9, 11, 13 or 15. |
| `spacingMiles` | number |  | Miles between neighbouring points. |
| `spacingMeters` | number |  | The same in meters, if the tool gave meters. Give miles or meters, not both. |
| `center` | { lat: number, lng: number } |  | The grid's centre if the PDF states it; leave out to use the client's confirmed pin. |
| `points` | integer \| null[][] | yes | size rows, north first, each size entries, west first: rank 1-depth, depth+1 = not found, null = could not be read. |
| `averageRank` | number \| null |  | The average map rank the tool printed for this keyword (not found counted as depth+1); null when it printed a dash. |
| `competitors` | { name: string, averageRank?: number \| null, reviews?: number \| null, rating?: number \| null, primaryCategory?: string,null, categories?: string[], links?: number \| null, authority?: number \| null }[] |  | The tool's top competitors for this keyword. |
| `confirm` | boolean |  | Must be true to write. Without it: a dry run that writes nothing. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_grid_scan_aside`

Set a map grid scan ASIDE, or bring it back. Claude never deletes a scan (the owner alone can delete one, in the app, by typing DELETE; there is no MCP tool for it): a set-aside scan is kept in the store with its reason, but hidden from the Map grid's default list, every comparison and trend, the reports, the share-of-market snapshots, onboarding readiness and every MCP read (grid_results and grid_competitors say how many were left out, and take includeSetAside: true to read them). Use it for a scan that should not count: a test scan, one made with the wrong grid, a bad run. FREE and reversible (aside: false brings it back). It is the owner's choice: use it ONLY when the owner asks you to, for the scan they name (scanId from grid_results history). A scan that is still running cannot be set aside. Logged in the Change Log as made by Claude. Arguments: project, scanId, aside (true sets it aside, false brings it back), reason (optional, a short plain sentence, kept with the scan).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `scanId` | string | yes | The scan's id (grid_results lists it). |
| `aside` | boolean | yes | true: set it aside. false: bring it back. |
| `reason` | string |  | Why, in a short plain sentence (kept with the scan; ignored when bringing it back). |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_grid_schedule`

Set a client's map grid (size 3 to 15, miles between points, zoom) and which keywords are scanned on their own, each weekly, biweekly (every 2 weeks) or monthly (OFF for every keyword until set). `schedule` changes the keywords it names and leaves the others (cadence "off" takes one off); `weekly` (the old way) replaces the whole schedule with those keywords, weekly ([] switches every scan off). A GRID PER KEYWORD: a keyword can scan on a grid of its own instead of the client's: `keywordGrid: { "ppf near me": { size: 9, spacingMiles: 2 } }` (a field left out is the client's now; null puts the keyword back on the client's grid), or `keyword` with `size`/`spacing`/`zoom`, which then set THAT keyword's grid and not the client's. Changing the client's own size, spacing or zoom (no `keyword`) never moves a keyword that has a grid of its own; `keepExisting: true` also gives every keyword on the schedule now its current grid as its own first, so the new size reaches only keywords added later (the way to say "new keywords start at 7×7, the ones already on keep their 9×9"). The dry run says each keyword's grid and the cost over 30 days before and after. Each scan spends (about $0.029 a keyword for 7×7: about $0.13 a month weekly, $0.06 every 2 weeks, $0.03 monthly; 9×9 is about $0.049 a scan); anything that costs more, or a keyword new to the schedule, needs confirm: true (without it, only the cost). Needs the shop's pin confirmed by the user. Less, or off, needs no confirm. A one-time scan is grid_scan. Agree it with the user first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `schedule` | { keyword: string, cadence: `weekly` \| `biweekly` \| `monthly` \| `off` }[] |  | Keywords and how often each is scanned; "off" takes a keyword off. Keywords not named keep their cadence. |
| `weekly` | string[] |  | The old way: the keywords to scan every week, replacing the whole schedule; [] switches every scan off. Omit to leave as is. |
| `size` | `3` \| `5` \| `7` \| `9` \| `11` \| `13` \| `15` |  | The client's grid size, or this `keyword`'s when `keyword` is given. |
| `spacing` | number |  | Miles between points: the client's, or this `keyword`'s when `keyword` is given. |
| `zoom` | integer |  | Maps zoom per point, as on Map grid → Scan settings: 13 neighbourhood, 12 town (default), 11 wide area, 10 rural. Free; scans at different zooms are not compared. The client's, or this `keyword`'s when `keyword` is given. |
| `keyword` | string |  | With size / spacing / zoom: give THIS keyword a grid of its own (the client's grid is not changed). Same as keywordGrid with one keyword. |
| `keywordGrid` | object |  | Grids of their own, by keyword: { "ppf near me": { size: 9, spacingMiles: 2 } }. A field left out is the client's grid now. null puts the keyword back on the client's grid. |
| `keepExisting` | boolean |  | With a new client size / spacing / zoom: first give every keyword on the schedule now its current grid as its own, so only keywords added later start at the new one. |
| `confirm` | boolean |  | Must be true to save a schedule that costs more, or puts a new keyword on it. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_area_shops`

The per-client "All shops nearby" switch (OFF for every client until the user turns it on): once a month the server searches DataForSEO's Business Listings database for the client's categories within `radiusKm` of the shop (needs the shop's pin CONFIRMED by the user) and keeps every shop it finds, flagging new ones. One live call: $0.012 plus $0.00036 a business, at most 150 businesses, so at most about $0.07 a pull. Switching on SPENDS: without confirm: true it returns only the cost. Off needs no confirm. Agree it with the user first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `on` | boolean | yes |  |
| `radiusKm` | integer |  | Search radius around the shop (default 25). |
| `confirm` | boolean |  | Must be true to switch on. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_keyword_volumes`

The per-client "Keyword volumes" switch (OFF for every client until the user turns it on): once a month the server asks Google Ads' search volume for the client's tracked keywords, one task per PLACE they are checked in ($0.06 a task of up to 1,000 keywords; a place with no number falls back to its county and state, at most two more tasks). Switching on SPENDS: without confirm: true it returns only the cost (about $0.06 a month for a client with all keywords in one city). Off needs no confirm. Agree it with the user first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `on` | boolean | yes |  |
| `once` | boolean |  | true: read ONCE (each keyword is asked a single time, never refreshed monthly): a one-time cost, not a monthly one. This is how an onboarding profile switches it on. Google Ads gives one number for computer and phone together (no device split). Default false: monthly. |
| `confirm` | boolean |  | Must be true to switch on. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `keyword_difficulty`

Keyword difficulty, 0–100 (0–29 easy, 30–59 medium, 60–100 hard): how hard it is to reach Google's top 10 for the keyword. READS what RankLens has stored per keyword: the newest number, its word, the source (DataForSEO Labs or Ahrefs) and the day it was read, and bySource with each source's own number when both have read it (they are kept side by side, never one replacing the other). A stored number is reused for 30 days. Pass `keywords` to read some; by default it reads the client's Game Plan keywords and tracked keywords. With `pull: true` it is a DRY RUN: it says how many keywords are due (none stored, older than 30 days, another source, or all with `force`), the price (DataForSEO: $0.012 a request of up to 1,000 keywords + $0.00012 a keyword; Ahrefs: about 11 API units a keyword, at least 50 a request) and what would be reused, and writes nothing. It reads and SPENDS only with `pull: true` AND `confirm: true`, through the server's daily spend ceiling and the spend ledger; say the price to the user first. The dry run carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or nothing is read. The owner picks the source (`source`, default dataforseo). Nothing runs on a schedule. The same numbers are the Difficulty column on Search Console keywords and the Game Plan.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keywords` | string[] |  | The keywords to read or price. Default: the client's Game Plan keywords and active tracked keywords. |
| `source` | `dataforseo` \| `ahrefs` |  | Where a pull reads from: dataforseo (default, DataForSEO Labs bulk_keyword_difficulty) or ahrefs (keywords-explorer/overview). |
| `pull` | boolean |  | Read new numbers. A dry run (the plan and the price) unless confirm is true. |
| `force` | boolean |  | With pull: read again even the numbers read in the last 30 days. |
| `confirm` | boolean |  | Must be true, with pull, to spend. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_local_finder`

The per-client "Local Finder rank" switch (OFF for every client until the user turns it on): where the shop stands in Google's "More places" list, per keyword. By default (cadence "same") on the same schedule as the client's Google checks, so that must be on; with a cadence of its own (daily / weekly / biweekly / monthly) it runs that often whether the Google checks are on or not. $0.0006 per 10 results on the standard queue: 20 results = $0.0012 a check. Switching on, or a change that costs more, SPENDS: without confirm: true it only returns the cost over 30 days. Off, or a change that costs less, needs no confirm. Agree it with the user first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `on` | boolean | yes |  |
| `depth` | integer |  | Businesses read per check (default 20). Omit to keep the saved one. |
| `cadence` | `same` \| `daily` \| `weekly` \| `biweekly` \| `monthly` |  | How often: "same" (the default) follows the client's Google checks (and stops when they are off); "daily", "weekly", "biweekly" (every 2 weeks) or "monthly" runs that often on its own, Google checks on or not. A keyword still needs a location. Omit to keep the saved one. |
| `confirm` | boolean |  | Must be true to switch on, or to save a change that costs more. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `save_serp_screenshot`

SPENDS $0.004. A picture of the latest stored Google check for a tracked keyword, copied to RankLens's file storage so the client report can show how the page looked. DataForSEO keeps a search for 30 days, so the check must be newer than 29 days and have a task id (checks made before 8 Oct 2026 do not). Without confirm: true it is a dry run that shows the cost, whether the picture can be taken and a confirmToken (the server signs the price into it); confirm: true must pass that token back, or no picture is taken. A check already photographed is returned and costs nothing.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes |  |
| `confirm` | boolean |  | Must be true to spend $0.004. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_report_screenshots`

The per-client "Report screenshots" switch (OFF for every client until the user turns it on): every 28 days the server takes a picture of Google's results for the client's most important tracked keywords (money keywords first, then the most valuable), up to `max` (default 6), $0.004 each, kept in file storage for the client report; plus $0.004 for the first picture of each keyword added while it is on (its "before" picture, taken after its first check). Switching on SPENDS: without confirm: true it returns only the monthly cost. Off needs no confirm. Agree it with the user first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `on` | boolean | yes |  |
| `max` | integer |  | Keywords photographed per month (default 6). |
| `confirm` | boolean |  | Must be true to switch on. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_domain_flag`

Mark one or more linking sites as SPAM (quarantined: hidden from the clean link lists, anchor mixes and counts, as on the app's Spam tab) or CLEAN (not spam: overrules Ahrefs' flag and a toxic verdict). THE MARK IS GLOBAL: it applies to every client the site links to, and to the competitor spam filters. So it is previewed first: without confirm: true nothing is written and the answer lists, per domain, every client it is in, what is marked now, and warnings (a vendor you bought from; a client's own site is refused). evidence is required. A mark the app set can be changed here too; undo_domain_flag puts the previous state back. Up to 200 domains in one call (use injected_domains for the sites that link to made-up pages). Nothing is deleted or disavowed: this only moves a site between the Domains and Spam tabs.

| Field | Type | Required | Description |
|---|---|---|---|
| `domain` | string |  | One domain, any spelling (example.com, https://www.example.com/page). |
| `domains` | string[] |  | Several domains. |
| `flag` | `spam` \| `clean` | yes |  |
| `evidence` | string | yes | Why: what you saw on the site, or the tool/URL that shows it. Required. |
| `confirm` | boolean |  | true to apply. Without it (or with dryRun) nothing is written. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `undo_domain_flag`

Put a domain back the way it was before set_domain_flag marked it: the previous mark if there was one (including one the app set), otherwise no mark (Ahrefs' flag and your verdicts decide again). Only a mark Claude set and has not been changed since can be undone here; one set in the app is changed in the app (or with set_domain_flag). Global, like the mark: previewed first, confirm: true to apply, the answer lists every client the domain is in. Nothing is deleted.

| Field | Type | Required | Description |
|---|---|---|---|
| `domain` | string |  |  |
| `domains` | string[] |  |  |
| `confirm` | boolean |  | true to apply. Without it (or with dryRun) nothing is written. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_link_verdict`

Record what you found when you opened a client's link (url) or linking site (domain): alive, unclaimed (a listing still to claim), removed (page loads, link gone), 404 (that URL is gone), dead (whole site gone) or toxic (live but unwanted). Per client, dated, kept beside the crawlers' own flags. A toxic verdict quarantines the site for THIS client only (a global spam mark is set_domain_flag). Re-marking replaces the verdict: the answer shows what it was (`was`), and setting that again restores it. The link or site must be in the client's backlink data. dryRun shows the exact before/after. (Clearing a verdict is the app's 'Clear verdict'.)

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `domain` | string |  | The linking site (a verdict on the whole site). |
| `url` | string |  | The linking page's URL (a verdict on that one link). |
| `verdict` | `alive` \| `unclaimed` \| `removed` \| `404` \| `dead` \| `toxic` \| `link-removed` \| `page-gone` \| `site-dead` | yes |  |
| `note` | string |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `upsert_vendor`

Add a site to the Link Marketplace directory, or edit one already there (found by domain or id): what a link costs (minPrice, avgPrice, medianPrice, sellersCount; null clears one), tags (replace with tags, or addTags / removeTags), contacts (replace with contacts, or addContacts / removeContacts by id or email) and notes (notes replaces them; appendNote adds a dated line), and its status. The same fields the app's pricing editor writes, so a vendor with a price leaves the Needs data queue. Domain authority and traffic are NOT writable here: they come from an import or a live Ahrefs check. Nothing is deleted (reject a vendor with status: rejected). dryRun shows the exact before/after.

| Field | Type | Required | Description |
|---|---|---|---|
| `vendor` | string | yes | The vendor's domain (any spelling) or id. An unknown domain is added. |
| `minPrice` | number \| null |  | What you'd actually pay. null clears it. |
| `avgPrice` | number \| null |  |  |
| `medianPrice` | number \| null |  |  |
| `sellersCount` | integer \| null |  |  |
| `tags` | string[] |  | Replaces the vendor's tags. |
| `addTags` | string[] |  |  |
| `removeTags` | string[] |  |  |
| `contacts` | { id?: string, label?: string, email?: string, url?: string }[] |  | Replaces the contact list. An entry with an id (or the same email) keeps that contact's other fields. |
| `addContacts` | string[] |  |  |
| `removeContacts` | string[] |  | Contact ids or emails to remove. |
| `notes` | string |  | Replaces the notes. An empty string clears them. |
| `appendNote` | string |  | Adds a dated line to the notes. |
| `status` | `available` \| `shortlisted` \| `contacted` \| `purchased` \| `rejected` |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `choose_competitor`

The Competitors tab's 'Choose': make one competitor a chosen competitor on EVERY tracked keyword it ranks for in the latest stored checks (Google's organic top 10 and, when tracked, the map pack's top 10), and add it to the client's competitor list. A keyword that already has it, or already has 10, is left alone. Or pass keywords to choose it on exactly those. set_keyword_competitors replaces ONE keyword's whole list instead. The client's own site is refused. A business that is only in the map pack and has no website can't be chosen (a competitor is a website). dryRun first: it lists the keywords and where the competitor ranks on each.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `domain` | string | yes | The competitor's domain or URL. |
| `keywords` | string[] |  | Only these tracked keywords. Default: every keyword it ranks for. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `import_competitor_backlinks`

Upload a competitor's backlinks or referring-domains export (an Ahrefs, Semrush or Mangools CSV / XLSX / ZIP, from a file on this computer) as that competitor's links: the app's Backlinks → Import → 'Whose links are these?'. The file is read by the app's own parser, so its tool, report and columns are detected the same way; the parts of one export (same tool and report) become one import. The newest import per competitor + tool + report is the current one (the older stays on record). Free: no API is called. Kept apart from the client's own backlinks. dryRun reads the file and shows what would be stored (tool, report, rows, date, and the import it would replace) without uploading. A Search Console file is the client's own and is refused here. link_gap, competitor_backlinks and what_it_takes then use it.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `competitor` | string | yes | The competitor's domain whose links these are. |
| `files` | string[] | yes | Paths of the export files on this computer (.csv, .tsv, .txt, .xlsx, .zip). |
| `asOf` | string |  | The export's date (default: the newest 'Last seen' in it, else today). |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `run_site_inventory`

Discover every page a client's site lists: reads robots.txt and the sitemaps it names (plain HTTP, free; the pages themselves are not fetched) and stores the URLs as the client's page inventory, each with a page kind guessed from the whole set (home, service, location, blog, blogpost …). The Schema screen and list_site_pages read it. Like the app's crawl, a page the sitemap no longer lists is left alone, a re-crawl never overwrites a kind a person confirmed, and the first-seen date is kept. dryRun does the (free) read and shows the pages that would be added or changed without storing anything.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `siteUrl` | string |  | The site's address when it isn't https://<domain> (an http-only site, another port). Its host must be the client's own domain. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `reguess_page_kinds`

The Schema screen's 'Re-guess': classify the client's inventory pages again from the whole set of URLs, changing only pages whose kind a person has not confirmed. A confirmed kind is never touched. Free, no fetching. dryRun shows which pages would change.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_page_kind`

The Schema screen's kind dropdown: set the kind of one or more inventory pages and mark it confirmed (a decision, not a guess). Pages are full URLs or paths on the client's site ("/ceramic-coating/"); they must already be in the inventory (run_site_inventory). Kinds: home, faq, about, serviceshub, service, location, locindex, blog, blogpost, contact, gallery, reviews, legal, forms, resource, custom, other. dryRun first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `pages` | string[] | yes |  |
| `kind` | `home` \| `faq` \| `about` \| `serviceshub` \| `service` \| `location` \| `locindex` \| `blog` \| `blogpost` \| `contact` \| `gallery` \| `reviews` \| `legal` \| `forms` \| `resource` \| `custom` \| `other` | yes |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `confirm_page_kinds`

The Schema screen's 'Confirm': accept this app's guessed kinds as they stand, so nothing downstream treats a guess as a fact only until someone agrees. Only pages that HAVE a guess and aren't confirmed yet are touched. Pass urls (full URLs or paths) for those pages, or confirm: true to accept every guess for the client, optionally narrowed with kinds. Review first (list_site_pages, or dryRun): a confirmed kind survives every later crawl. Marked as confirmed by Claude.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `urls` | string[] |  | Only these pages. |
| `kinds` | `home` \| `faq` \| `about` \| `serviceshub` \| `service` \| `location` \| `locindex` \| `blog` \| `blogpost` \| `contact` \| `gallery` \| `reviews` \| `legal` \| `forms` \| `resource` \| `custom` \| `other`[] |  | Only pages guessed as these kinds. |
| `confirm` | boolean |  | Required to confirm every guess when no urls are given. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `trace_redirects`

Follow each URL's redirects hop by hop (plain HTTP, free; at most 4 at once, polite to each host): the chain with every status, the final URL and status, loops and errors. Saved the way the app saves a trace (one result per URL, replaced by the next trace), so links_to_page and redirect_results see it. dryRun traces and shows the result without saving. Up to 100 URLs.

| Field | Type | Required | Description |
|---|---|---|---|
| `urls` | string[] | yes |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `queue_citation`

'Add to plan' for one or more Source Library sources (by domain, id or exact name): each becomes a to-do citation on the client's plan, which the Game Plan and Work Plan show. Idempotent: one already on the plan is left as it is; one taken off the plan (unqueue_citation) comes back with the status it had. A source that is already present is still queued if you ask (it may need claiming or fixing) and is marked alreadyPresent. dryRun shows what would be queued.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `source` | string |  | One source: its domain (yelp.com), id or exact name. |
| `sources` | string[] |  | Several sources. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_citation_status`

Move queued citations along: todo, submitted (stamps the day the first time) or live (the app's 'indexed': listed). The source must already be on the plan (queue_citation first). One removed from the plan is put back by queue_citation, not by this.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `source` | string |  | One source: its domain (yelp.com), id or exact name. |
| `sources` | string[] |  | Several sources. |
| `status` | `todo` \| `submitted` \| `live` \| `indexed` | yes |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `unqueue_citation`

'Remove from plan': the source leaves the client's plan, the Game Plan and Work Plan, and the Sources checklist shows it as not queued. Nothing is deleted: the item is kept as removed and queue_citation puts it back with the status it had. dryRun first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `source` | string |  | One source: its domain (yelp.com), id or exact name. |
| `sources` | string[] |  | Several sources. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `queue_link_action`

Star links into the client's Action Queue (what backlink_gaps lists as force-index candidates): each one queued once as 'to do' with kind force-index (or outreach / ignore). Give the linking page's URL as listed by list_backlinks. A link already queued is left as it is (change it with update_queue_item); one that was hidden comes back to 'to do'. The link must be in the client's imported backlinks. Up to 100 per call. dryRun first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `urls` | string[] | yes | Linking pages (sourceUrl from list_backlinks). |
| `kind` | `force-index` \| `outreach` \| `ignore` \| `reclaim` |  | Default force-index. |
| `notes` | string |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_queue_item`

Change queued links: status (todo, submitted, indexed, gave-up, or dismissed to hide an item; the first move to submitted stamps the day), kind (force-index, outreach, ignore) and/or the note (notes replaces it; an empty string clears it). One id or up to 100 ids with the same change. Items of a kind this MCP doesn't manage, and citations, are refused. Nothing is deleted. dryRun first.

| Field | Type | Required | Description |
|---|---|---|---|
| `ids` | string[] | yes | Queue item ids (from action_queue). |
| `status` | `todo` \| `submitted` \| `indexed` \| `gave-up` \| `dismissed` |  |  |
| `kind` | `force-index` \| `outreach` \| `ignore` \| `reclaim` |  |  |
| `notes` | string |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `add_cost`

Adds one cost: a vendor (DataForSEO, Ahrefs, Semrush, Hostinger, Cloudflare, Claude, a CloudPush platform…), a category, an amount and the month. A recurring cost (recurrence monthly, or yearly: shown as 1/12 a month) runs from `month` until it is stopped. Leave `project` out for a SHARED cost (Ahrefs, hosting, a platform): it is split evenly across the active clients; give a project for one client's own cost. Only record an amount from a document the owner points to (an invoice, a billing page: put it in `evidence`); never guess one. DataForSEO's daily usage, AI-visibility runs, LinkMap jobs and the Link Plan's links are MEASURED by RankLens itself: do not enter them again (enter DataForSEO only for a fixed fee). A card or bank number anywhere in the text is refused; only an invoice or receipt number goes in `invoiceRef`. `dedupeKey` makes a repeat call return the same line instead of a second one (use one, e.g. 'cloudpush|<platform>|<yyyy-mm>'). CloudPush: read its spending through the CloudPush MCP (`cp_get_generation_spending`) and record it here with vendor 'CloudPush: <platform>' and category publishing. dryRun shows the line without saving it.

| Field | Type | Required | Description |
|---|---|---|---|
| `vendor` | string | yes | Who is paid: DataForSEO, Ahrefs, Hostinger, 'CloudPush: Medium'… |
| `category` | `data-apis` \| `seo-tools` \| `hosting` \| `ai` \| `publishing` \| `links` \| `other` | yes | data-apis (DataForSEO, Serper…), seo-tools (Ahrefs, Semrush, Mangools…), hosting (Hostinger, Cloudflare…), ai (Claude / Anthropic…), publishing (CloudPush platforms…), links (bought links), other (people and the rest). |
| `amount` | number | yes | The amount for ONE period: a month for monthly, the whole year for yearly, the single payment for once. |
| `currency` | string |  | Default USD. Never converted: a currency is shown on its own. |
| `recurrence` | `once` \| `monthly` \| `yearly` |  | Default once. |
| `month` | string |  | yyyy-mm: the month of a one-off cost, or the first month of a recurring one. Default: this month. |
| `endMonth` | string |  | A recurring cost's last month, if it has already ended. |
| `project` | string |  | Leave out for a shared cost. |
| `note` | string |  |  |
| `invoiceRef` | string |  | The vendor's invoice or receipt number. Never a card or bank number. |
| `invoicePath` | string |  | A local invoice: .pdf, .png, .jpg, .webp (10 MB max); stored in the RankLens file store. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dedupeKey` | string |  | Idempotency key. Calling again with the same key returns the existing record instead of creating a duplicate. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_cost`

Changes a ledger line without ever deleting it. Give the line `id` and exactly ONE kind of change: (1) `correctMonth` + `amount`: that month's amount only (the other months keep the line's own); (2) `stopAfter`: the last month a recurring line is charged for (a price change is: stop the old line, add a new one); (3) `voidReason`: the line stops counting everywhere but stays on record with the reason; (4) the description fields (vendor, category, project, note, invoiceRef, invoicePath, evidence). Use `list_costs` with ledger: true to find a line's id. A card or bank number is refused. dryRun shows the result without saving it.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | The cost line's id (cl_…). |
| `correctMonth` | string |  | With `amount`: the month whose amount is corrected. |
| `amount` | number |  | The month's corrected amount, with correctMonth. |
| `correctionNote` | string |  |  |
| `stopAfter` | string |  | The last month a recurring line is charged for. |
| `voidReason` | string |  | Why the line is void (a duplicate, entered in error…). |
| `vendor` | string |  |  |
| `category` | `data-apis` \| `seo-tools` \| `hosting` \| `ai` \| `publishing` \| `links` \| `other` |  | data-apis (DataForSEO, Serper…), seo-tools (Ahrefs, Semrush, Mangools…), hosting (Hostinger, Cloudflare…), ai (Claude / Anthropic…), publishing (CloudPush platforms…), links (bought links), other (people and the rest). |
| `project` | string |  | Re-assign to this client; the word 'shared' makes it a shared cost. |
| `note` | string |  |  |
| `invoiceRef` | string |  |  |
| `invoicePath` | string |  | A local invoice file to attach (.pdf, .png, .jpg, .webp). |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_comparison_price`

Edits one comparison row (give its `id`: price, where it came from, the day it was checked) or adds a new one (give a `tool`; a CloudPush platform's row, for instance, with kind cloudpush). Every edit keeps the row as it was. `low` and `high` are the monthly price per unit (the same number when there is one price); `per` says what the unit is (client, location, keyword, or flat). `matches` names the costs that stand against it: 'feature:grid', 'vendor:Ahrefs', 'category:publishing'. Set `source` and `checkedOn` every time a price is checked. dryRun shows the row without saving it.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string |  | An existing row's id (cmp_…); leave out to add a row. |
| `tool` | string |  | The tool or service it stands in for (required for a new row). |
| `kind` | `ranklens` \| `cloudpush` |  |  |
| `per` | `client` \| `location` \| `keyword` \| `flat` |  |  |
| `low` | number |  |  |
| `high` | number |  |  |
| `currency` | string |  |  |
| `quantity` | number \| null |  | How many units to price; null counts them (active clients, tracked keywords, or 1 for flat). |
| `matches` | string[] |  |  |
| `replaces` | string |  | Which of our features it replaces, in plain words. |
| `note` | string |  |  |
| `source` | string |  | Where the price came from (the vendor's pricing page and its URL). |
| `checkedOn` | string |  | yyyy-mm-dd the price was checked. |
| `active` | boolean |  | false leaves the row out of the saving (it is kept). |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_platforms`

Changes the CloudPush platform list: add a platform, rename one (its amounts take the new name), retire one that is no longer used, or restore a retired one. Nothing is ever deleted: a retired platform keeps every amount it holds, and a name that is already on the list (whatever the case or spacing) is refused, never duplicated. dryRun shows what would change.

| Field | Type | Required | Description |
|---|---|---|---|
| `add` | string[] |  | Names of platforms to add. |
| `rename` | { platform: string, name: string }[] |  |  |
| `retire` | string[] |  | Platforms (id or name) no longer used. |
| `restore` | string[] |  | Retired platforms (id or name) to bring back. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_platform_costs`

Sets many cells of one month's client × platform grid from the platforms' official billing reports. Each row is {platform, client, amount, currency?}: the platform by name or id, the client by name, domain or id (or 'shared' for a bill that is not per client), and the amount that client was billed on that platform that month (0 must be sent as 0; null clears a cell). Up to 1,000 rows. Safe to repeat: a cell is found by platform, client and month, so sending the same report twice changes nothing; a different figure corrects the cell and keeps the history. A platform or client that cannot be matched is listed in `skipped`, never guessed, and two rows for one cell with different figures are listed in `conflicts` and not applied. Name the report file in `evidence`. Use dryRun first: it lists every cell, before → after. Read CloudPush's own spending through the CloudPush MCP only where the owner points to it; never invent an amount.

| Field | Type | Required | Description |
|---|---|---|---|
| `month` | string | yes | The month the report covers (yyyy-mm), not one that has not started. |
| `rows` | { platform: string, client: string, amount: number \| null, currency?: string }[] | yes |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `review_check_locations`

Free. dryRun first: audit ALL stored checks against each keyword's own location, including request proof. With dryRun:false, mark mismatches suspect and stop any running job containing a wrong-location entry. Every check and job stays in history. No checks, scans or AI calls are bought. Omit project to audit all clients.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `dryRun` | boolean |  |  |

### `set_project_domain`

Set the canonical domain a client is resolved by (any form accepted; stored as a bare host like acme.com).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `domain` | string | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `connect_gsc_property`

ONLY when the user has asked for it, and ONLY with their explicit permission. Without confirm (the default) it changes nothing: it shows the client, its current property, the proposed one, whether the connected Google login can read it and whether another client already uses it — and, with no property given, the properties in the Google account that match the client's domain. Show that to the user and ask. Only after they say yes, call again with confirm: true: it sets the property and the client then syncs in the background (its 16-month history first). Refused while Google is not connected, for a property the login cannot read, or one another client uses.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `property` | string |  | sc-domain:acme.com or https://www.acme.com/ — exactly as Search Console lists it. Omit to see the candidates. |
| `confirm` | boolean |  | true only after the user said yes to this exact client and property. Default false: preview only. |

### `backfill_project_domains`

Write the canonical domain onto every project that has none, derived from its client field, GSC property or business website. Projects where nothing yields a domain are listed. Use dryRun first.

| Field | Type | Required | Description |
|---|---|---|---|
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `create_pr_release`

TRACKING FIRST: refused with "Tracking isn't ready for <client>: missing X, Y" until the client's tracking is set up (onboarding_status) or Kalraj unlocks it in the app. Write a client's press release for a month as a DRAFT. With no release yet for the month, headline and body are required. When the month's release is already approved (or sent, or published) its copy is locked, so this starts the NEXT VERSION as a new draft: the copy carries over, pass only what changes. The new version needs its own fact check and its own approval; earlier versions are superseded when it is approved. A month that has a draft already is edited with update_pr_release. The agency's name and "disavow" are refused anywhere in the copy, links, alt text or captions.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string | yes | yyyy-mm |
| `headline` | string |  |  |
| `subheadline` | string |  |  |
| `dateline` | string |  |  |
| `body` | string |  | The release as plain text. With bodyHtml the text is made from it; give one of them. |
| `bodyHtml` | string |  | The release as HTML, the editor's own copy: headings (h2, h3), paragraphs, bold, italic, lists, quotes, tables, links with rel, pictures, embeds. Cleaned the same way the app cleans it (scripts, styles, event handlers and any iframe but a Google Maps or YouTube embed are removed). The plain text, links and pictures are read from it. Use blocks to add links, pictures, the Business Profile map and the business details. |
| `blocks` | { type: `link`, anchor: string, url: string, rel?: `nofollow` \| `sponsored` \| `ugc`, newTab?: boolean, anchorType?: `exact` \| `partial` \| `branded` \| `naked` \| `generic` \| `other`, occurrence?: integer, append?: boolean, at?: `start` \| `end` \| { afterParagraph: integer } \| { afterBlock: string } \| { beforeBlock: string } } \| { type: `image`, file?: { key: string, sha256: string, contentType: string, size: number, createdAt: number, name?: string }, fileId?: string, alt: string, caption?: string, source?: string, license?: string, size?: `full` \| `half`, align?: `left` \| `center` \| `right`, featured?: boolean, at?: string } \| { type: `gbp_map`, listing?: string, at?: string } \| { type: `youtube`, url: string, at?: string } \| { type: `directions`, at?: string } \| { type: `nap`, at?: string } \| { type: `about`, at?: string } \| { type: `contact`, at?: string } \| { type: `author_bio`, at?: string } \| { type: `cta`, label: string, url: string, rel?: string, at?: string } \| { type: `pull_quote`, quote: string, speaker?: string, title?: string, at?: string } \| { type: `table`, rows: string[][], header?: boolean, at?: string } \| { type: `html`, html: string, at?: string } \| { type: `faq`, pairs: { q: string, a: string }[], at?: string }[] |  | Editor helpers, applied in order to the article's HTML: add a link on words in the text, a picture (with alt text), the client's Business Profile map, the business details (NAP), a quote, a call to action… Same as the app's toolbar. |
| `edits` | { op: `set_link`, link: string, occurrence?: integer, url?: string, anchor?: string, rel?: `nofollow` \| `sponsored` \| `ugc` \| null, newTab?: boolean, anchorType?: `exact` \| `partial` \| `branded` \| `naked` \| `generic` \| `other` \| null } \| { op: `remove_link`, link: string, occurrence?: integer } \| { op: `set_image`, image: string, alt?: string, caption?: string \| null, source?: string \| null, license?: string \| null, size?: `full` \| `half`, align?: `left` \| `center` \| `right`, featured?: boolean } \| { op: `remove`, target: string } \| { op: `replace`, target: string, with: string }[] |  | Changes to what is already in the text, applied in order after bodyHtml and before blocks: change or take off a link, change a picture, remove or replace a block. Ids come from the outline in the last answer (get_pr_release / get_placement_kit, or any write): they are the nth thing of its kind, so re-read them after a change. |
| `targetKeyword` | string |  |  |
| `focusService` | string |  |  |
| `focusCity` | string |  |  |
| `boilerplate` | string |  |  |
| `contact` | string |  |  |
| `links` | { url: string, anchor: string }[] |  | Links that belong with the release but are not in the text (the links in bodyHtml are read from it): url + anchor. |
| `images` | { path: string, alt: string, caption?: string, source?: string, license?: string }[] |  |  |
| `distributionService` | string |  | The distribution service (e.g. EIN Presswire). Used to group its placements into one network. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dedupeKey` | string |  | Idempotency key. Calling again with the same key returns the existing record instead of creating a duplicate. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_pr_release`

Edit a DRAFT: every field (headline, subheadline, dateline, boilerplate, contact, target keyword, service and city focus), the whole copy (bodyHtml), or part of it without resending it: edits change or take off a link, change a picture, remove or replace a block; blocks add a link, picture, map, business details, quote, table and so on. Read the outline with its ids first (get_pr_release); every write answers with the updated outline and checks (copy). Any change to the copy drops its fact check, so run it again. Edit a DRAFT's copy record the FACT CHECK result (facts, each pass or fail with its evidence; result is pass only when every fact passes), record the distribution (service, cost, send date) and mark a release sent or published. Once approved, the copy is locked: make a new version with create_pr_release. Status only moves forward; there is no way back to draft. Marking it sent or published needs confirm: true and the user's yes quoted in evidence. Every passing fact needs an http(s) evidence URL. An empty string clears an optional text field (boilerplate, subheadline, dateline, contact).

| Field | Type | Required | Description |
|---|---|---|---|
| `releaseId` | string | yes |  |
| `headline` | string |  |  |
| `subheadline` | string |  |  |
| `dateline` | string |  |  |
| `body` | string |  | Plain text. On a release written with bodyHtml, text that differs from what the html says REPLACES the html with plain paragraphs: send bodyHtml (or blocks) to keep the formatting. |
| `bodyHtml` | string |  | The release as HTML, the editor's own copy: headings (h2, h3), paragraphs, bold, italic, lists, quotes, tables, links with rel, pictures, embeds. Cleaned the same way the app cleans it (scripts, styles, event handlers and any iframe but a Google Maps or YouTube embed are removed). The plain text, links and pictures are read from it. Use blocks to add links, pictures, the Business Profile map and the business details. |
| `blocks` | { type: `link`, anchor: string, url: string, rel?: `nofollow` \| `sponsored` \| `ugc`, newTab?: boolean, anchorType?: `exact` \| `partial` \| `branded` \| `naked` \| `generic` \| `other`, occurrence?: integer, append?: boolean, at?: `start` \| `end` \| { afterParagraph: integer } \| { afterBlock: string } \| { beforeBlock: string } } \| { type: `image`, file?: { key: string, sha256: string, contentType: string, size: number, createdAt: number, name?: string }, fileId?: string, alt: string, caption?: string, source?: string, license?: string, size?: `full` \| `half`, align?: `left` \| `center` \| `right`, featured?: boolean, at?: string } \| { type: `gbp_map`, listing?: string, at?: string } \| { type: `youtube`, url: string, at?: string } \| { type: `directions`, at?: string } \| { type: `nap`, at?: string } \| { type: `about`, at?: string } \| { type: `contact`, at?: string } \| { type: `author_bio`, at?: string } \| { type: `cta`, label: string, url: string, rel?: string, at?: string } \| { type: `pull_quote`, quote: string, speaker?: string, title?: string, at?: string } \| { type: `table`, rows: string[][], header?: boolean, at?: string } \| { type: `html`, html: string, at?: string } \| { type: `faq`, pairs: { q: string, a: string }[], at?: string }[] |  | Editor helpers, applied in order to the article's HTML: add a link on words in the text, a picture (with alt text), the client's Business Profile map, the business details (NAP), a quote, a call to action… Same as the app's toolbar. |
| `edits` | { op: `set_link`, link: string, occurrence?: integer, url?: string, anchor?: string, rel?: `nofollow` \| `sponsored` \| `ugc` \| null, newTab?: boolean, anchorType?: `exact` \| `partial` \| `branded` \| `naked` \| `generic` \| `other` \| null } \| { op: `remove_link`, link: string, occurrence?: integer } \| { op: `set_image`, image: string, alt?: string, caption?: string \| null, source?: string \| null, license?: string \| null, size?: `full` \| `half`, align?: `left` \| `center` \| `right`, featured?: boolean } \| { op: `remove`, target: string } \| { op: `replace`, target: string, with: string }[] |  | Changes to what is already in the text, applied in order after bodyHtml and before blocks: change or take off a link, change a picture, remove or replace a block. Ids come from the outline in the last answer (get_pr_release / get_placement_kit, or any write): they are the nth thing of its kind, so re-read them after a change. |
| `targetKeyword` | string |  | "" clears it. |
| `focusService` | string |  |  |
| `focusCity` | string |  |  |
| `boilerplate` | string |  |  |
| `contact` | string |  |  |
| `links` | { url: string, anchor: string }[] |  | Links that belong with the release but are not in the text (the links in the html are read from it). |
| `images` | { path: string, alt: string, caption?: string, source?: string, license?: string }[] |  |  |
| `facts` | { fact: string, pass: boolean, evidenceUrl?: string, note?: string }[] |  | The fact check: every fact in the release, checked, pass or fail. Stored with the release. |
| `distribution` | { service?: string, cost?: number, currency?: string, sentAt?: string } |  | Service, cost and send date. Never card or bank details. |
| `status` | `sent` \| `published` |  | Marking a release sent or published is the operator's call: it needs confirm: true and evidence (the user's yes, quoted). |
| `confirm` | boolean |  | true only after the user has said yes to the status change. |
| `evidence` | string |  | What this is based on. For a status change: the user's yes, quoted. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `approve_pr_release`

TRACKING FIRST: refused like create_pr_release for a client whose tracking is not ready. Approve a draft. THE COPY IS LOCKED from then on, on the server, and any earlier draft or approved-but-unsent version of the month is superseded. Approval is the operator's decision: call WITHOUT confirm first to see what would lock and any warnings, tell the user, and only pass confirm: true, with their yes quoted in evidence, after they say yes. approvedBy is the person who approved it (the user), never Claude. A failed fact check blocks approval; no fact check at all is allowed and is recorded on the release as a warning.

| Field | Type | Required | Description |
|---|---|---|---|
| `releaseId` | string | yes |  |
| `approvedBy` | string | yes | Who approved it: the user's name. |
| `confirm` | boolean |  | true only after the user has said yes. Without it, this is a preview and writes nothing. |
| `evidence` | string |  | Required with confirm: the user's yes, quoted. Stored on the release with approvedVia "mcp". |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `add_syndication_urls`

Record the URLs a release was published at, in bulk (up to 300): pass urls and/or text (one per line). Each URL gets a 404 CONTROL TEST (an invented page in the same folder on the same host: does it say 404?) and is fetched for a link to the client. A host that answers 200 to anything can't show a page exists: a link there is "live-unverified", never live; no link there is "suspect-soft-404"; a page that lands where the invented page landed is gone. Unless organic:true, placements are taken to come through the release's distribution service (or distributionPartner); the SAME partner is ONE network whatever the dates, and placements with no partner that aren't organic count as ONE source until you say where they came from. The report shows independent sources beside total placements. The release must be approved or later. Re-adding a URL re-checks it and records the date a link was lost. URLs are checked and saved in chunks of 25; after deadlineSeconds (default 240) no new check starts, the rest are recorded UNCHECKED and listed in remainingUrls: call again with those. check:false records URLs without fetching. dryRun still fetches (reads only) and writes nothing.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `releaseId` | string |  | Which release. Default: the release for month, else the client's latest approved, sent or published one. |
| `month` | string |  | yyyy-mm |
| `urls` | string[] |  |  |
| `text` | string |  | Pasted URLs, one per line (or separated by spaces or commas). |
| `distributionPartner` | string |  | Who distributed these. Default: the release's distribution service. |
| `organic` | boolean |  | true: these were picked up on their own, not distributed by the release's service (no partner, so they are not grouped with its wave). |
| `publishedAt` | string |  | The day they were published (used for the same-template-same-week grouping). Not the day we looked. |
| `targetPage` | string |  | Only a link to this page counts. Default: any link to the client. |
| `anchorText` | string |  |  |
| `check` | boolean |  | Default true. false: record without fetching. |
| `deadlineSeconds` | integer |  | Stop starting new checks after this long (default 240). |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `create_project`

Write (dryRun: true first, show the user, run it only on their yes). Creates a client from a name and a domain, with any of the facts update_project takes (business, owner, terms, cities, ...). Refused when the domain or the name already belongs to a client (a trashed one too: restore it in the app). It does NOT connect Search Console: only the user does that (connect_gsc_property, after their yes), so there is no gscProperty here. Nothing paid is switched on. Idempotent with dedupeKey. The app picks the new client up the next time it loads.

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | string | yes |  |
| `domain` | string | yes | Any form: https://www.acme.com/, acme.com. |
| `gscProperty` | string |  | NOT ACCEPTED. Search Console is connected only by the user (connect_gsc_property, after their yes); passing this is refused. |
| `notes` | string \| null |  | Free notes about the client. null clears. |
| `industry` | string[] |  | Industry tags, e.g. ["window-tint"]. Replaces the list. |
| `startedAt` | string \| null |  | The day the SEO project started (yyyy-mm-dd): the change log counts from here. null clears. |
| `business` | { legalName?: string \| null, gmbName?: string \| null, alternateNames?: string[] \| null, businessKind?: `auto-detailing` \| `window-tint` \| `ppf` \| `auto-body` \| `car-wash` \| `auto-repair` \| `other` \| null, description?: string \| null, disambiguatingDescription?: string \| null, website?: string \| null, streetAddress?: string \| null, addressLine2?: string \| null, addressLocality?: string \| null, addressRegion?: string \| null, postalCode?: string \| null, addressCountry?: string \| null, latitude?: number \| null, longitude?: number \| null, hasMap?: string \| null, telephone?: string \| null, email?: string \| null, priceRange?: string \| null, foundingDate?: string \| null, employeesMin?: integer \| null, employeesMax?: integer \| null, serviceRadiusM?: number \| null, hours?: { day: `Monday` \| `Tuesday` \| `Wednesday` \| `Thursday` \| `Friday` \| `Saturday` \| `Sunday`, opens?: string, closes?: string, closed?: boolean }[] \| null, logoUrl?: string \| null, imageUrls?: string[] \| null, gbpDescription?: string \| null, gbpPrimaryCategory?: string \| null, gbpAdditionalCategories?: string[] \| null } |  | Business facts; merged field by field into what is there. null clears a field. |
| `owner` | { firstName?: string \| null, lastName?: string \| null, displayName?: string \| null, role?: `owner` \| `founder` \| `ceo` \| `other` \| null, roleLabel?: string \| null, telephone?: string \| null, email?: string \| null, imageUrl?: string \| null, bio?: string \| null, disambiguatingDescription?: string \| null, occupation?: string \| null, education?: string \| null } |  | The person behind the business; merged field by field. null clears a field. Date of birth and gender are app-only. |
| `brandTerms` | string[] |  | Words that make a Search Console query 'branded'. Replaces the list. |
| `serviceTerms` | string[] |  | Service words used to classify keywords. Replaces the list. |
| `cities` | string[] |  | Cities the client serves. Replaces the list. |
| `competitorNames` | string[] |  | Competitors' business names as they appear in queries. Replaces the list. |
| `localPlaces` | { name: string, region: string }[] |  | The Local grid's place list. Replaces the list; a place already there keeps its source and date. |
| `aiAliases` | { client?: string[], competitors?: object } |  | Extra names that identify the client (and competitors, by domain) in AI answers. Each part given replaces that part. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `dedupeKey` | string |  | Idempotency key. Calling again with the same key returns the existing record instead of creating a duplicate. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |

### `update_project`

Write (dryRun: true first, show the user, run it only on their yes). Changes only the fields passed. Scalars set with a value and clear with null; business and owner merge field by field (null clears one field); the lists (industry, brandTerms, serviceTerms, cities, competitorNames, localPlaces, hours) REPLACE the whole list, so read get_project first. The dry run and the result show each field's before → after. Not here: the Search Console property (connect_gsc_property, after the user's yes), trash/restore/delete, and the owner's date of birth and gender (app only). Telephones are stored as +1XXXXXXXXXX. Text may not contain the agency's name or 'disavow'. Refused for a client in the trash.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `name` | string |  |  |
| `domain` | string |  | Changes the canonical domain the client is found by. |
| `gscProperty` | string |  | NOT ACCEPTED. Search Console is connected only by the user (connect_gsc_property, after their yes); passing this is refused. |
| `notes` | string \| null |  | Free notes about the client. null clears. |
| `industry` | string[] |  | Industry tags, e.g. ["window-tint"]. Replaces the list. |
| `startedAt` | string \| null |  | The day the SEO project started (yyyy-mm-dd): the change log counts from here. null clears. |
| `business` | { legalName?: string \| null, gmbName?: string \| null, alternateNames?: string[] \| null, businessKind?: `auto-detailing` \| `window-tint` \| `ppf` \| `auto-body` \| `car-wash` \| `auto-repair` \| `other` \| null, description?: string \| null, disambiguatingDescription?: string \| null, website?: string \| null, streetAddress?: string \| null, addressLine2?: string \| null, addressLocality?: string \| null, addressRegion?: string \| null, postalCode?: string \| null, addressCountry?: string \| null, latitude?: number \| null, longitude?: number \| null, hasMap?: string \| null, telephone?: string \| null, email?: string \| null, priceRange?: string \| null, foundingDate?: string \| null, employeesMin?: integer \| null, employeesMax?: integer \| null, serviceRadiusM?: number \| null, hours?: { day: `Monday` \| `Tuesday` \| `Wednesday` \| `Thursday` \| `Friday` \| `Saturday` \| `Sunday`, opens?: string, closes?: string, closed?: boolean }[] \| null, logoUrl?: string \| null, imageUrls?: string[] \| null, gbpDescription?: string \| null, gbpPrimaryCategory?: string \| null, gbpAdditionalCategories?: string[] \| null } |  | Business facts; merged field by field into what is there. null clears a field. |
| `owner` | { firstName?: string \| null, lastName?: string \| null, displayName?: string \| null, role?: `owner` \| `founder` \| `ceo` \| `other` \| null, roleLabel?: string \| null, telephone?: string \| null, email?: string \| null, imageUrl?: string \| null, bio?: string \| null, disambiguatingDescription?: string \| null, occupation?: string \| null, education?: string \| null } |  | The person behind the business; merged field by field. null clears a field. Date of birth and gender are app-only. |
| `brandTerms` | string[] |  | Words that make a Search Console query 'branded'. Replaces the list. |
| `serviceTerms` | string[] |  | Service words used to classify keywords. Replaces the list. |
| `cities` | string[] |  | Cities the client serves. Replaces the list. |
| `competitorNames` | string[] |  | Competitors' business names as they appear in queries. Replaces the list. |
| `localPlaces` | { name: string, region: string }[] |  | The Local grid's place list. Replaces the list; a place already there keeps its source and date. |
| `aiAliases` | { client?: string[], competitors?: object } |  | Extra names that identify the client (and competitors, by domain) in AI answers. Each part given replaces that part. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |

### `set_exclusions`

Read and write. With nothing to add or remove it returns the client's exclusion lists. Otherwise adds/removes URL patterns (a substring such as /commodity/, lower-cased; at least 3 characters) and exact page URLs, hiding them from every Search Console number the app and the MCP report; nothing is deleted, restoring is the same call with remove. The dry run (and the result) says how many of the client's stored pages the patterns would hide and their clicks over the last 28 days, so a pattern that is too broad shows before it is saved. The Search Console store applies the lists when the app next loads (it pushes them).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `addPatterns` | string[] |  |  |
| `removePatterns` | string[] |  |  |
| `addPages` | string[] |  | Exact page URLs. |
| `removePages` | string[] |  |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |

### `onboarding_set`

Write (dryRun: true first). Records, on the client's record: the phase the pipeline is at (0 to 12: 0 Read context; 1 Record and facts; 2 Services and Core; 3 Page inventory; 4 Service-page keywords; 5 Rank tracking schedule; 6 City-page keywords; 7 Competitors; 8 Map grid; 9 Business Profile tracking; 10 AI visibility; 11 Verify and report; 12 Log) with its status (not_started | waiting_for_kalraj | done) and a note; and a gate decision (1 to 10: 1 Start date, confirm the shop pin; 2 Core services; 3 Page kinds; 4 Service keyword table; 5 Tracking schedule; 6 City keywords; 7 Competitors; 8 Grid keywords and cadence; 9 Business Profile competitor reading; 10 AI prompts and switches) with who decided, what, and the monthly cost approved. A gate is Kalraj's: pass his name in by and what he decided; Claude is refused as the decider. This records where onboarding is so a new session can continue; it changes nothing else, spends nothing, and can NEVER unlock a client (only Kalraj, in the app: Client → Setup → Unlock anyway). Read it back with onboarding_status.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `phase` | integer |  | The phase now (0 to 12). |
| `status` | `not_started` \| `waiting_for_kalraj` \| `done` |  | That phase's status (needs phase). Default: what it was, else not_started. |
| `note` | string |  | A line for the phase: what was done and what is next. |
| `phases` | { phase: integer, status?: `not_started` \| `waiting_for_kalraj` \| `done`, note?: string }[] |  | Record several phases in this one call (each with its status and note); `phase` above is the same for one. Used to catch the record up with what the stored data already shows done. |
| `gate` | { n: integer, decision: string, by: string, note?: string, costUsd?: number } |  |  |
| `unlock` | any |  | NOT ACCEPTED. Only Kalraj unlocks a client, in the app (Client → Setup → Unlock anyway, with a reason). Passing this is refused. |
| `override` | string |  |  |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `qualify_keywords`

Phase 6 of the onboarding in one tool: a live Google check of a list of FILED keywords (city keywords, usually), then tracking for the ones that earn it. Rule (default: track a keyword if it is found in the top 50 on either device, then check it every 2 weeks): the keyword is found in the top N on either device (rule.devices "all" = on every device), from its own place (its saved location and where it is checked from, as the schedule would). THREE STEPS. (1) keywords + devices + depth + rule with no confirm: the PRICE (checks × the standard queue's price), what is skipped and what is reused (a check of the same keyword, place, device and depth in the last 12 hours is reused free, not bought again; recheck: true buys it again). Nothing runs. Say the price to the owner. (2) confirm: true starts ONE background job on the server (it survives a restart; every paid answer is stored once and none is lost) and waits up to waitSeconds (default 45): the answer is the compact table (keyword, device, position, ranking page, map pack, pass / fail) or, if Google's queue is still working, the jobId and its progress. A second call for the same client while a job runs returns that job: never a second purchase. Read a job any time with jobId (free). (3) jobId + apply: true: tracks the PASSES through update_tracked_keywords (cadence from the rule): ONE dry run with the total monthly cost of tracking them (the Tracking setup screen's own total), applied with confirm: true after the owner's yes. A keyword that fails stays filed (nothing is deleted); a keyword not yet on the roster is skipped (file it with add_tracked_keywords first). A failed check is never read as "not found". Results are saved as SERP checks (SERP Explorer, serp_snapshot, positions_table). Filing never starts tracking: only apply does, and only on the owner's yes.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keywords` | string \| { keyword: string, location?: string }[] |  | The keywords to check (strings, or { keyword, location }). Not needed with jobId. |
| `devices` | `desktop` \| `mobile` \| `both` |  | Which devices to check: "both" (default: a check on a computer AND on a phone), "desktop" or "mobile". |
| `depth` | integer |  | How many Google results to read (10-100 in tens). Default: the rule's topN rounded up to a billed size (50 costs $0.003 a check). Must reach the rule's topN. |
| `location` | string |  | Override every keyword's place ("Canton, GA"). Default: each keyword's own saved place. |
| `rule` | { topN?: integer, devices?: `either` \| `all`, cadence?: `daily` \| `weekly` \| `biweekly` \| `monthly`, mapPackPasses?: boolean } |  |  |
| `recheck` | boolean |  | Also re-buy keywords checked in the last 12 hours (default: reuse them). |
| `confirm` | boolean |  | Step 2: really run the checks (they cost money). Step 3 (with apply): really track the passes. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `jobId` | string |  | Read a job (the table so far), or with apply: true track its passes. |
| `apply` | boolean |  | With jobId: track the passes. Without confirm only the cost. |
| `waitSeconds` | integer |  | How long to wait for the answers before replying with progress (default 45). The job goes on either way. |

### `apply_onboarding_profile`

Write (always call WITHOUT confirm first, say the total to Kalraj, apply only on his yes). Sets, in one go, the switches of a saved onboarding profile: Google checks (cadence, depth, computer and phone), Google Maps checks (the same schedule), the city keywords' own cadence (every 2 weeks; a keyword that already has its own cadence keeps it), the map grid's starting size, spacing and zoom (sizing it from results is grid_size_plan), Business Profile reading (reviews and posts weekly; ONLY the client and the map competitors chosen for main keywords, up to the profile's cap, no nearby fill-ins, NO backfill), AI visibility Core weekly and AI per keyword, and keyword volumes (read ONCE, no monthly refresh: a one-time cost shown apart from the monthly total). The dry run lists every switch (now → set to, with what each costs a month) and the whole monthly cost, which is the sum of what the screens show for those switches; `whenFilled` adds what it comes to once the filed keywords are tracked and the 16 prompts are saved. It NEVER connects Search Console or Google Analytics (only Kalraj does, in Imports), never starts a backfill or a one-off paid read, never switches a filed keyword on, never chooses the grid's keywords (his gate 8) and never writes AI prompts (build_ai_prompts drafts them; set_ai_prompts saves them). `profile`: "standard" (default) or "light" (for small clients); the profiles are Kalraj's and are edited in the app (Client → Setup). A switch that cannot be set yet (Business Profile reading needs stored Google Maps checks) is left as it is and said so. The use is recorded on the client (onboarding_status shows which profile, when, by whom).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `profile` | string |  | The profile: "standard" (default) or "light". By id or name. |
| `confirm` | boolean |  | true: apply every switch. Omit: only the dry run (the list and the total). |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `grid_size_plan`

Read-only and free by default: for each Core service (or the one named) it says where the sizing stands and what to do next. The rule (Kalraj's): scan the service's top 3 keywords at 7×7 (its main keyword, then money keywords, city keywords left out); STRONG = the client is in the Maps top 3 on at least `strongPct` percent of the grid's points (default 80, a setting of the onboarding profile; the average of the probe keywords); strong → the next step, one at a time (9×9, then miles further apart, then zoomed out one step), each priced first; not strong → stop. The service settles on the first step where it is NOT strong (a service weak at 7×7 stays 7×7: the work is to capture more of that grid), or on the widest step when strong all the way; that size is then used for ALL its keywords on the grid schedule. A scan already stored for a step is reused, never bought twice. With `confirm: true` it STARTS the next step's scans for the services that need them (PAID: each service's price is in the dry run, say the total to Kalraj first; the dry run carries a confirmToken (one signed price per scan) that confirm: true must pass back, or nothing starts; needs the shop's pin confirmed; the scans take a few minutes: call again to read them and go on). With `apply: true` it writes the settled sizes to those services' scheduled keywords (free; no scan) and records every service's result and size on the client (project.onboarding.gridSizing: the size and why), which the Setup tab shows. The grid's KEYWORDS and their cadence stay Kalraj's gate 8: this never schedules a keyword.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `service` | string |  | Only this service (by name). Default: every Core service. |
| `keywords` | string[] |  | With `service`: the keywords to scan instead of its top 3. |
| `strongPct` | number |  | Strong = at least this percent of points in the top 3. Default: the onboarding profile's (80). |
| `confirm` | boolean |  | true: start the next step's scans (they spend; price shown in the dry run). Omit: only the plan. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |
| `apply` | boolean |  | true: write the settled sizes to the services' scheduled keywords and record the results on the client. Free. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `gsc_sync_now`

Write (dryRun: true shows what would happen). Starts a Search Console sync for one client that is ALREADY connected (the user set its property); the server fetches in the background, so ask gsc_status a minute later. Costs nothing (Google's API is free). Refused when the client has no property (only the user connects Google), and when Google is not connected on the server. If the client's sync was stopped, syncing switches it back on, so that needs confirm: true. This is different from refresh_data, which only reloads the MCP's own cache.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `confirm` | boolean |  | true: also switch sync back on for a client whose sync is stopped. |

### `gsc_track`

Write (dryRun: true first). on: true keeps a connected client synced in the background (and starts a sync); on: false stops syncing (the stored data is kept, and its numbers stop moving: they will read as a drop against live clients, so the 28-day numbers are not trusted for a stopped client). Only for a client the user has already connected: a client with no property is refused, and nothing here connects one. Turning ON is refused when Google is not connected on the server. Stopping needs confirm: true.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `on` | boolean | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `confirm` | boolean |  | true: needed to stop a client's sync (after the user's yes). |

### `run_due_checks`

SPENDS DataForSEO money, so without confirm: true it only previews: how many keywords are due (organic, map pack, Local Finder), the cost, today's spend and what is left. Then confirm: true runs them through the server's spend guard; the preview carries a confirmToken (the server signs this price into it) that confirm: true must pass back. Only what the client's schedule covers: a rank schedule, map pack or Local Finder switch that is OFF stays off (this never switches anything on; the user does that in the app, which shows the monthly cost). force: true checks every scheduled keyword now, due or not. The run may also read Google Business Profile and report screenshots if they are due and switched on (not in this estimate). For checking specific keywords outside the schedule use run_serp_check.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `force` | boolean |  | true: every scheduled keyword now, not only the due ones. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `confirm` | boolean |  | true: really run it, after the user has seen the preview and said yes. Without it nothing is sent or spent. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `gbp_read_now`

SPENDS DataForSEO money, so without confirm: true it only previews (businesses, what is due, the cost, today's spend left). Reads the client's profile and its main competitors' (reviews and posts as the client's GBP tracking is set). Refused when GBP tracking is OFF for the client: this never switches it on (the user does, in the app, which shows the monthly cost). Goes through the server's spend guard. The preview carries a confirmToken (the server signs this price into it); confirm: true must pass it back, or nothing runs.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `confirm` | boolean |  | true: really run it, after the user has seen the preview and said yes. Without it nothing is sent or spent. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `area_pull_now`

SPENDS DataForSEO money, so without confirm: true it only previews (the categories searched, the radius, the most it can cost, when it last ran, today's spend left). Searches every business in the client's categories around the shop. Refused when the 'All shops nearby' switch is OFF for the client or the shop has no confirmed pin: this never switches anything on. Goes through the server's spend guard. The preview carries a confirmToken (the server signs this price into it); confirm: true must pass it back, or nothing runs.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `confirm` | boolean |  | true: really run it, after the user has seen the preview and said yes. Without it nothing is sent or spent. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `take_screenshot_set`

SPENDS DataForSEO money, so without confirm: true it only previews (how many pictures, the cost, today's spend left). Takes the client's monthly set of Google results screenshots for the report and keeps them in file storage. Refused when 'Report screenshots' is OFF for the client: this never switches it on. One picture of one stored check is save_serp_screenshot. Goes through the server's spend guard. The preview carries a confirmToken (the server signs this price into it); confirm: true must pass it back, or nothing runs.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `confirm` | boolean |  | true: really run it, after the user has seen the preview and said yes. Without it nothing is sent or spent. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `placement_recheck`

Fetches the page each live paid link or PR placement sits on and records whether the link is still there, its anchor and target, and (for a found link not checked in the last 30 days) asks Google whether the page is indexed: about $0.002 each through the spend guard. Pass exactly one of: id (one Link Plan item or syndication), project (every placement of one client), or all: true (every client's: needs confirm). Without confirm: true it only previews: the placements it would re-check, the most it can cost, today's spend left. Index checks the day's ceiling cannot cover are skipped (the placement shows 'unknown'); the page fetches are free and always happen. A miss is raised only after a second look, as in the weekly pass.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string |  | One Link Plan item id or syndication id. |
| `project` | string |  | Every placement of this client. |
| `all` | boolean |  | Every placement of every client. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `confirm` | boolean |  | true: really run it, after the user has seen the preview and said yes. Without it nothing is sent or spent. |

### `evidence_run_now`

Free; sends nothing. Runs the same pass the app's 'Test now' button runs for one client: reads what RankLens has seen (verified links, live press copies, the Google Business Profile change log, the owner's review replies), tests the redirects the owner asked it to prove, and writes ONLY what the evidence says: a new Work Log item, or an open one marked done with the day it was seen and what was seen. dryRun explains what it would look at without running it (the pass cannot be previewed item by item). The server also runs it every few hours.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `linkmap_job`

Write (dryRun: true first). cancel: a queued or claimed job is stopped (it cannot be undone, but it can be retried). retry: a failed or cancelled job goes back in the queue (refused when a newer job for the same subject is already queued). Free. Find job ids with linkmap_results or the app's queue panel.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `jobId` | string | yes |  |
| `action` | `cancel` \| `retry` | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `linkmap_scan_now`

Write (dryRun: true first). Looks for Link Plan items and pages changed since this client's 'Send to LinkMap' switch was turned on and queues jobs for them (the server also does this on its own). Free. Refused while the switch is OFF for the client: this never turns it on. The result says how many jobs were queued and how many already existed.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `linkmap_verify_redirects`

Write (dryRun: true first). A free plain-HTTP trace of every approved, done or verified 301 on the client's site plan (up to the server's cap): does the old address answer one permanent redirect to the target, which answers 200? The verdicts are stored so each card can say 'verified'. Sends no key and costs nothing. Refused while a check for this client is already running.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `upsert_service`

Write (dryRun: true first). With serviceId it changes that service; without, it adds one by name (or finds the one that already has that name and changes it). Only the fields passed change; the lists (keywords, brands, tiers, synonyms) REPLACE the whole list, so read list_services first. KEYWORDS ON A SERVICE: the service page is also the shop's HOME-CITY page, so its keywords are the service plain ('ceramic coating'), near me, and the service + the home city or its ZIP ('ceramic coating alpharetta', 'ceramic coating 30004'). A keyword naming ANOTHER city ('ceramic coating buford', '… suwanee ga', '… atlanta') does NOT go here: it belongs on that city's location page (add_tracked_keyword with track: false and targetPage: the location page; if the site has none, say so). The answer's otherCity list flags any such keyword passed here. Filing keywords never starts tracking. name on an existing service renames it (the id stays). A name typed here counts as confirmed, as in the app; pass nameConfirmed: false to leave it unconfirmed. page must be a page of the client's own site. Tiers, prices and warranties are the client's words: never invent them. No delete here: removing a service is done in the app.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `serviceId` | string |  | The service to change (from list_services). |
| `name` | string |  | The service's name. Required to add one. |
| `nameConfirmed` | boolean |  |  |
| `page` | string \| null |  | The page that sells it (full URL). null clears. |
| `keywords` | string[] |  |  |
| `brands` | string[] |  |  |
| `tiers` | { name: string, price?: string, warranty?: string, notes?: string }[] |  |  |
| `synonyms` | string[] |  |  |
| `turnaround` | string \| null |  | How long the job takes ("1 to 2 days"). Recorded, never published. |
| `notes` | string \| null |  |  |
| `core` | boolean |  | A core service: one the client most wants to win (LinkMap and Market read it). The owner picks these: set it when they say so. |
| `mainKeyword` | string \| null |  | The service's main keyword: one of the client's tracked keywords (exactly as list_tracked_keywords has it). null clears. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |

### `seed_profiles`

Write (dryRun: true first). Adds the 24 standard platform rows (Google Business Profile, Facebook, Instagram, YouTube, ... for the business, the owner and ops) that the client does not have yet, each with status 'unknown' (nobody has looked). Create-only: a row that exists, with its URL and verified date, is never touched.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `upsert_profile`

Write (dryRun: true first). One row of the client's profile inventory (citation / sameAs): adds it when the platform + belongsTo is new, otherwise changes only the fields passed. haveIt = the CLIENT controls it (not the same as it existing); status live / not-created / unknown; profileUrl; bioLinksToSite = the profile links back to the client's site; inLiveSchemaSameAs = it is in the site's live schema sameAs; lastVerified = the day someone actually looked. Never invent: setting status 'live', or lastVerified, needs evidence (the URL you checked or a note of how you know). A new platform name that slugs like an existing one is that row, never a duplicate.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `platform` | string | yes | As the operator writes it: "Facebook Page", "Yelp". |
| `belongsTo` | `business` \| `owner` \| `ops` | yes |  |
| `haveIt` | boolean |  |  |
| `status` | `live` \| `not-created` \| `unknown` |  |  |
| `profileUrl` | string \| null |  | Full URL. null clears. |
| `bioLinksToSite` | boolean |  |  |
| `inLiveSchemaSameAs` | boolean |  |  |
| `lastVerified` | string \| null |  | yyyy-mm-dd, the day it was really checked. null clears. |
| `notes` | string \| null |  |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |

### `update_intake_answer`

Write (dryRun: true first). On one intake answer: applied (the operator's bookkeeping: has this been acted on) and/or notes (your note, beside the answer, never over it). The answer text is stored word for word and is never changed by anything. Find ids with intake_answers.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `answerId` | string | yes |  |
| `applied` | boolean |  |  |
| `notes` | string \| null |  | null clears. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `carry_intake_answer`

Write (dryRun: true first). Puts a value you worked out from an intake answer into the business record (business.<field>), the owner (owner.<field>) or a service (service:<id>.turnaround or .notes), and in the same write ticks the answer applied and stamps where it went (appliedTo), so the record shows the value came from the client's own words. The answer text is never changed. You give the value (the same checks as update_project apply: phone, email, URL, dates, hours ...); if it is only your reading of the answer, say so in evidence. The owner's gender and date of birth are app-only.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `answerId` | string | yes | From intake_answers. |
| `to` | string | yes | "business.foundingDate", "owner.bio", "service:<serviceId>.turnaround". |
| `value` | string \| number \| boolean \| any[] | yes | What to write there. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |

### `set_report_headline`

Write (dryRun: true first, show the user). Replaces the 1-5 headline lines of a client's DRAFT monthly report with yours (each line is checked against the same hard rules as every report line: no agency name, no invented numbers or promises; the app's rule decides). Refused for a report that has not been built or that the owner has approved (approved reports are locked). The built headline is kept, so revert_report_headline puts it back. Approving the report and sharing it stay the owner's click; nothing is sent.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | The report month (default: last month). |
| `lines` | string[] | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `revert_report_headline`

Write (dryRun: true first). Removes an edited headline from a DRAFT report so it shows the one RankLens built. Refused when the report is approved (locked), not built, or has no edited headline.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | Default: last month. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `build_all_reports`

Write (dryRun: true first). The same pass the server runs by itself on the 4th: builds a DRAFT of last month's report for every active client that has no report for it. A report that exists (draft or approved) is never touched. Costs nothing, sends nothing; the owner reviews and approves each draft. dryRun lists who would get one.

| Field | Type | Required | Description |
|---|---|---|---|
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `ai_tick`

SPENDS only what the client's AI tracking switch and schedule already allow (it reads finished answers, queues what is due and posts it), so without confirm: true it only previews: whether tracking is ON, what is queued, the cost as set and today's AI spend left. Refused while AI tracking is OFF for the client: this never switches it on. Goes through the server's spend guard.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `confirm` | boolean |  | true: run the pass, after the user has seen the preview and said yes. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `set_report_preferences`

Write (dryRun: true first, show the owner). Preferences for ONE client that apply to every monthly report built for it: `order` (section ids that go first, in this order; the rest follow in the usual order), `hidden` (section ids left out of every report: never the honest part), `requirements` (the client's requirements as short notes for whoever builds the report, for example "always lead with AI" or "no link numbers"; never printed), `note` sets the fixed opening note ({text}, {off:true}, null to inherit the agency). `content` sets per-item copy defaults from report_layout.editable (null reverts to auto), `numberStrip` chooses up to four measured numbers in order. `charts` ({ donut, bars }: which pictures "Your share of the market" draws). A field you leave out keeps what it was; a field you give REPLACES it (give the whole list). Nothing is deleted: the version replaced is kept. Drafts of this client are redrawn with the new preferences; an approved report is never touched. Use report_layout first for the section ids. Hiding a section leaves the headline untouched: edit it with set_report_headline if it still mentions the part. Nothing is sent; approving stays the owner's.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `content` | object |  | Per-item copy: { editableId: {text?, hidden?} \| null }. Use report_layout editable ids. Text supports **bold** and numbered lines. hidden hides a line, sub-part, stat, row or whole column. auto:true reverts to auto even over a client default; null removes this draft override and uses the client default. Labels, captions, honest lines, closing and competitor names all use this. Measured numbers cannot be invented. |
| `note` | { text: string } \| { off: `true` } \| null |  | Opening CEO note for this client; off:true hides it; null reverts to the shared agency default. Pinned before the short version. |
| `numberStrip` | `clicks` \| `page1` \| `reviews` \| `ai` \| `leads` \| `links` \| `impressions` \| `work`[] |  | The measured numbers to show in the top strip, in order. Empty hides it. Unavailable or suppressed review numbers stay out. |
| `order` | string[] |  | Section ids to lead with, in order. |
| `hidden` | string[] |  | Section ids to leave out every month. |
| `requirements` | string[] |  | The client's requirements, one short note each. |
| `settings` | object |  | Client report settings: device mobile\|desktop\|both, sources, markets core\|all\|pick, marketIds, profiles. |
| `charts` | { donut?: boolean, bars?: boolean } |  |  |
| `selection` | object |  | The client's DEFAULT choices for every report (include, exclude, pin, limit, devices, compare.vs, size, text). Dates and scans for one keyword belong to a draft, not here. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `edit_report_draft`

Write (dryRun: true first, show the owner). Changes ONE client's DRAFT monthly report (default month: last month): `order` (this draft's own section order, or null to go back to the client's), `hide` / `show` (section ids; hiding is not deleting, and the honest part can't be hidden), `blocks` (custom text blocks: a title and a short paragraph placed after a section id or after "short", the short version; give an `id` to edit one or switch it off with on: false; nothing is ever deleted), `note` ({text} or null to inherit) edits the opening note; `glossary` ({term: definition | null | false}) edits, reverts or hides final-text glossary entries. Both are pinned. `content` edits or hides generic copy ids in report_layout.editable (use the dedicated note/glossary fields for those fixed ids) (null inherits, auto:true reverts to auto); `numberStrip` picks up to four measured numbers in order; `resyncNumbers:true` refreshes headline counts. `notes` ({ sectionId: "one short note" } printed under that section; null switches it off). Every title and text is checked against the report's plain-words rules (no agency name, no "disavow", no long dash, none of the jargon a shop owner would not know) and refused with the reason if it fails: write it the way you would say it to the shop owner. REFUSED on a report that is approved or not built. It never approves and sends nothing. Use report_layout first for the section ids and to see the result.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | The report month (default: last month). |
| `content` | object |  | Per-item copy: { editableId: {text?, hidden?} \| null }. Use report_layout editable ids. Text supports **bold** and numbered lines. hidden hides a line, sub-part, stat, row or whole column. auto:true reverts to auto even over a client default; null removes this draft override and uses the client default. Labels, captions, honest lines, closing and competitor names all use this. Measured numbers cannot be invented. |
| `note` | { text: string } \| null |  | This draft opening note. null reverts to the client or agency. Plain paragraphs and a **bold title**; always before the short version. |
| `glossary` | object |  | { term: definition \| null \| false }: override a definition for this draft, revert to shared, or hide. Terms from report_layout.glossary. Final visible words choose entries automatically; glossary is always last. |
| `numberStrip` | `clicks` \| `page1` \| `reviews` \| `ai` \| `leads` \| `links` \| `impressions` \| `work`[] \| null |  | Numbers to show, in order; null uses the client default. |
| `extraWork` | { text: string, date: string }[] \| null |  | Up to 12 lines this draft adds to "Progress We Made For You" (the sentence and its date words, for example "October 2026"). A line whose words already appear in the list is shown once. null removes them. |
| `resyncNumbers` | boolean |  | Refresh recognized ranking, traffic and AI counts in edited headline lines from the current sections, preserving the rest of the wording. |
| `order` | string[] \| null |  | This draft's section order (the listed ones first), or null for the client's usual order. |
| `hide` | string[] |  |  |
| `show` | string[] |  | Show again a section the client's preferences or an earlier edit hid. |
| `blocks` | { id?: string, title?: string, text?: string, after?: string, on?: boolean }[] |  |  |
| `notes` | object |  | { sectionId: note }; null switches a note off. |
| `selection` | object |  | This draft's choices (laid over the client's defaults): which keywords, platforms or items a section shows, per-item before and after days or scan ids, the section's comparison, picture size, and your own intro text. A date must be a day a check exists for; a map grid before and after must be the same grid. Changing what is read rebuilds the draft. |
| `kpis` | { id?: string, metric?: string, after?: string, period?: string,null, compare?: any, title?: string \| null, caption?: string \| null, on?: boolean }[] |  | Chart / KPI blocks built from stored data (never bought): a metric, a month and a comparison, drawn as a KPI card and a small chart with a plain-words caption, placed after a section. on: false switches one off. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_report_defaults`

Write (dryRun true first). Agency-wide default opening note, stored once for all clients. note:{text} replaces it; note:null reverts to the verbatim CEO note. Maximum 2000 characters, plain paragraphs, optional **bold title**. Same report plain-words checks. Redraws drafts; approved reports remain locked. Does not approve or send.

| Field | Type | Required | Description |
|---|---|---|---|
| `note` | { text: string } \| null | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_report_glossary`

Write (dryRun true first). Add/edit shared agency glossary entries by term, optional forms, definition and off. Existing fields left out stay as saved. off:true switches off; off:false restores. revert:true restores a seed term's exact starter definition/forms, or switches an added term off. Previous versions remain in history. Definitions use the report plain-words check. Reports include only terms in final visible text, ordered by first occurrence; hidden sections never contribute. Redraws drafts, never approved reports. Nothing is bought, approved or sent.

| Field | Type | Required | Description |
|---|---|---|---|
| `entries` | { term: string, forms?: string[], definition?: string, off?: boolean, revert?: boolean }[] | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_report_goals`

Write (dryRun: true first, show the owner). The goals for the month AFTER the report month (default report month: last month), kept with the client's report data: an overall share of the market goal and, if wanted, a goal per place (organic = Google results, mapPack = Google map, grid = Map grid, ai = AI answers, aiOverview = Google's AI box), each a whole number 0 to 100 with an optional one-line note in plain words. The report of that month shows them as "our goal for next month"; the next month's report shows them against where the client landed (hit when reached, close within 5 points, missed). What you give REPLACES that month's goals (the replaced version is kept). Goals are only ever set when a person or you do it here: report_layout's `suggested` is a proposal, never saved. REFUSED once the report of that month (or the goals' own month) is approved. Nothing is sent.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | The REPORT month (default: last month). The goals are for the month after it. |
| `overall` | { target: number, note?: string } |  |  |
| `places` | { organic?: string, mapPack?: string, grid?: string, ai?: string, aiOverview?: string } |  |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `save_report_template`

Write (dryRun: true first, show the owner). Saves a named template: `order` (section ids to lead with), `hidden` (section ids left out), `charts` ({ donut, bars }), `selection` (the sections' default choices: include, exclude, pin, limit, devices, compare.vs, size, text; no dates of one month), `content` (per-item copy defaults), `numberStrip` (up to four measured numbers), `blocks` ([{ title, text, after }] up to 40 blocks, 6000 characters each, **bold** and numbered lines) and `kpis` (chart blocks: [{ metric, after, period?, compare?, title?, caption? }]). A field you leave out is not part of the template (applying it leaves that alone). Without `id` it creates; with `id` it updates (the version replaced is kept) or, with archived: true, archives it. Names are unique. Client text passes the plain-words check. Nothing is deleted; no client or report is changed by saving a template.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string |  | Omit to create; give it to update or archive. |
| `name` | string | yes |  |
| `about` | string |  | One line: what this template is for. |
| `order` | string[] |  |  |
| `hidden` | string[] |  |  |
| `settings` | object |  | Client report settings: device mobile\|desktop\|both, sources, markets core\|all\|pick, marketIds, profiles. |
| `content` | object |  | Reusable per-item copy edits from report_layout.editable. |
| `numberStrip` | string[] |  |  |
| `charts` | { donut?: boolean, bars?: boolean } |  |  |
| `selection` | object |  |  |
| `blocks` | { title: string, text: string, after: string }[] |  |  |
| `kpis` | { metric: string, after: string, period?: string, compare?: any, title?: string, caption?: string }[] |  |  |
| `archived` | boolean |  | true archives (hides) the template; false brings it back. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `apply_report_template`

Write (dryRun: true first, show the owner). mode "client": the template becomes the client's DEFAULT for every report (its order, hidden sections, pictures and section choices replace the fields it sets; the client's drafts are redrawn; approved reports are not touched). mode "draft": applies it to ONE DRAFT (default month: last month): the same, plus the text and chart blocks it has that the draft does not already have. REFUSED on an approved report (draft mode). Nothing is sent; approving stays the owner's.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `template` | string | yes | A template id or its name (report_templates). |
| `mode` | `client` \| `draft` \| `all-clients` | yes |  |
| `month` | string |  | Draft mode: the report month (default: last month). |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `update_annotation`

Write (dryRun: true first). Edit an annotation on a client's timeline: move its date (a launch that slipped), reword its label, change its kind, the page it concerns or the keywords it was meant to move (a note naming keywords is read for those keywords only; one with a page, for that page; one with neither, for the whole client: use this to fix a note's scope). Only the fields given change. The annotation is found by id (from list_annotations). Removing one is not possible from here: the app has no archive state for annotations.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `annotationId` | string | yes |  |
| `date` | string |  | yyyy-mm-dd |
| `label` | string |  |  |
| `kind` | `launch` \| `redirect` \| `title` \| `content` \| `schema` \| `links` \| `gbp` \| `algorithm-update` \| `note` \| `meta` \| `internal-links` \| `technical` \| `other` |  |  |
| `url` | string \| null |  | null clears. |
| `keywords` | string[] \| null |  | The keywords the change was meant to move (replaces the list); null clears. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `screenshot_of_check`

SPENDS $0.004, so without confirm: true it only previews (the cost, today's DataForSEO spend left, or why no picture can be taken). A picture of one stored check you pick by id (list_serp_checks), not only the latest: copied to file storage for the client report. DataForSEO keeps a search for 30 days, so the check must be newer than 29 days and have a task id. A check already photographed is returned and costs nothing. The preview carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or no picture is taken. For the latest check of a keyword, save_serp_screenshot does the same.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `checkId` | string | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `confirm` | boolean |  | true: spend $0.004, after the user's yes. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `upload_file`

Write (dryRun: true first). Reads one file from THIS computer (an absolute path to a PNG, JPEG, WebP, GIF or PDF up to 10 MB) and stores it in RankLens's file storage, which counts against the storage cap. Returns its reference (sha256, size, type) for a record to keep, and file_link opens it. The same bytes are stored once. Refused: any other type, a file over 10 MB, and anything in a hidden or credential folder (.ssh, .aws, node_modules, key and .env files). dryRun reads the file and says what would be stored without sending it.

| Field | Type | Required | Description |
|---|---|---|---|
| `path` | string | yes | Absolute path on this computer. |
| `name` | string |  | A display name (default: the file name). |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `recover_lost_checks`

FREE: reads answers DataForSEO already holds, no new tasks are posted and nothing is bought. Some scheduled Google checks (28-31 Oct 2026) were bought but their answers were thrown away: the check was stored as an errored 'Task Not Found' check with its task id kept. DataForSEO keeps a task's answer 30 days and reading it again by id costs nothing. Without confirm: true this is a DRY RUN: it says how many such checks there are (within the last 29 days) and for which clients, and reads nothing. With confirm: true it reads each answer and stores it as a good check in the history, stamped with the time of the original attempt. The errored row stays; the vault's latest check per keyword is not touched. An answer still not found is left for a later run; running it twice stores nothing twice. Reports { candidates, recovered, stillNotFound, alreadyRecovered, errors, byClient }.

| Field | Type | Required | Description |
|---|---|---|---|
| `confirm` | boolean |  | true: really read and store the answers (free). Without it only counts, and reads nothing. |

### `set_serp_check_aside`

Set ONE stored Google check ASIDE (organic or map), or bring it back. Claude never deletes a check: a set-aside check is kept with who set it aside and why, but left out of every read and number: list_serp_checks, rank_history, positions_table, the SERP Tracker, the Competitors tab's tiles, the page-1 % and map top-3 % and the monthly reports (each says how many were left out and takes includeSetAside: true to read them). Use it for a check that should not count: a broken one (Google reported 0 results, other states' shops), a test, one run from the wrong place. FREE and reversible (aside: false brings it back). It is the owner's choice: use it ONLY when the owner asks, for the check they name (checkId from list_serp_checks). Without confirm: true it is a DRY RUN (the check and what would change). Logged in the Change Log as made by Claude. A check that failed (an error) has no answer to count and cannot be set aside. Arguments: project, checkId, aside (true sets it aside, false brings it back), reason (a short plain sentence, kept with the check), confirm.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `checkId` | string | yes | The stored check's id (list_serp_checks lists it). |
| `aside` | boolean | yes | true: set it aside. false: bring it back. |
| `reason` | string |  | Why, in a short plain sentence (kept with the check; ignored when bringing it back). |
| `confirm` | boolean |  | true: really do it. Without it this is a DRY RUN: it lists what it would do and changes nothing. |

### `set_broken_checks_aside`

FREE. Finds the BROKEN stored Google checks of a date range and sets them aside (kept, hidden from every number, brought back one by one with set_serp_check_aside aside: false). A check is broken when Google reported 0 results for the search and most of the results it did list are shops from other states: the mobile 'near me' checks of 28-31 Oct 2026 read this way, and show 'Not in top 20' where the shop is #1 to #12. Each check is judged on its own (no earlier good check needed). Checks with 0 results reported but results that do not name another state are NOT set aside: they come back as heldBack for a person to judge (a held-back check named in checkIds IS set aside, after the owner has looked at it). A check whose location name has no state (a ZIP, a pin) is read against the state of the client's other checks. Days are UTC: a map or Google check run on the evening of 31 Oct in Florida is stamped 1 Nov, so run it through 2026-11-01. Without confirm: true this is a DRY RUN: it lists every check it would set aside (client, keyword, device, day, why) and checkIds, and changes nothing. With confirm: true it sets them aside (asideBy auto); pass checkIds from the dry run to set aside exactly those. Running it again sets nothing twice: only checks not yet set aside are found, so it can be run again after recover_lost_checks stores more checks for the same days. project: one client, or leave out for every client. The OWNER decides: run it only after his yes. Only organic Google checks.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | One client. Omit for every client. |
| `from` | string | yes | First day (UTC), e.g. 2026-10-28. |
| `to` | string | yes | Last day (UTC), included, e.g. 2026-10-31. At most 120 days after from. |
| `checkIds` | string[] |  | With confirm: only these checks (the dry run's checkIds; a check from heldBack can be named here too). |
| `file` | string |  | Dry run: where to write the list as a readable file for review (an absolute path; .md table, or .csv). Default: a file in the temp folder; the answer says the path. |
| `confirm` | boolean |  | true: really do it. Without it this is a DRY RUN: it lists what it would do and changes nothing. |

### `reread_goto_results`

FREE (no new Google or DataForSEO call: it re-reads what is stored). Some Google results are wrapped as google.com/goto?url=… and were stored as the domain google.com, so the shop looked absent from the results ('Not in top 20' where it ranked: Fick's 'window tinting auburn mi', SpeedEFX 'paint protection film centennial', Buffalo 'windshield protection film near me', 808's computer checks). This reads the site each wrapped result points to and stores it as the result's domain (the old domain is kept in a log). New checks are matched the same way already. Without confirm: true this is a DRY RUN: it lists every check it would change with the client's rank before and after (clientRankBefore / clientRankAfter; rankChanged marks where the place moves), how many results are already read and how many wrapped addresses name no site (unreadable). With confirm: true it applies. Running it twice changes nothing twice. project: one client, or leave out for every client. Reports read the same way afterwards.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | One client. Omit for every client. |
| `from` | string |  | First day (UTC). Default: 120 days ago. |
| `to` | string |  | Last day (UTC), included. Default: today. |
| `confirm` | boolean |  | true: really do it. Without it this is a DRY RUN: it lists what it would do and changes nothing. |

### `rescore_grid_scans`

FREE (nothing is asked of Google or DataForSEO: it re-reads what is stored). When a shop's Google listing links to a DIFFERENT website than the client's (DecoTinting: listing → tintamerica.com), the scan could not tell which pin was the shop's own: it was counted as a competitor and the scan read 0% where the real figures were 96% and 24%. This matches the client by its listing id first (the cid from the client's Maps link, or a place id you pass), then by its website, and rewrites the client's rank at each point from the businesses each point stored. The old ranks are kept (a log), so it can be undone. Without confirm: true this is a DRY RUN: it lists each scan with the share of the top 3, found-at %, average rank and total rank BEFORE and AFTER, how many points change, how it matched and the website the matched listing has. With confirm: true it applies. undo: true puts a scan back to the ranks it had before its last re-score. A sister branch on the same website is not 'you' when the listing id is known. BrightLocal imports are left alone (they hold no businesses per point). A scan set aside or still running is not listed. Arguments: project; scanIds or keyword (default: every scan of the client); cid / placeId (default: the client's cid from its pin or Maps link); confirm; undo.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `scanIds` | string[] |  | Only these scans (grid_results lists the ids). Default: every scan of the client (or of `keyword`). |
| `keyword` | string |  | Only this grid keyword's scans. |
| `cid` | string |  | The client's Google cid (digits), when the project has none saved. Default: the client's pin or Maps link. |
| `placeId` | string |  | The client's Google place id (ChIJ…), for scans that keyed businesses by it. |
| `confirm` | boolean |  | true: really rewrite the ranks. Without it only the before/after is shown. |
| `undo` | boolean |  | true: put the named scans back to the ranks they had before their last re-score (needs scanIds). |

## Read tools (new)

### `links_to_page`

Every known backlink that reaches one of a client's pages: links naming the exact URL, links naming another spelling of it (letter case, a query string, /index.html), and links naming a URL that a redirect check traced to it. Returns a summary (referring domains, links, dofollow, new in the last 90 days, lost, per-tool counts, and Search Console's own incoming-link count when a Top target pages export is imported), the other URLs counted as this page, one row per referring domain, the links (paged), the anchor mix, and the Link Plan items aimed at the page. Same rules as RankLens → Backlinks → Links to a page. Spam-quarantined domains are left out unless includeSpam.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |
| `page` | string | yes | A full URL, or a path on the client's site like "/ceramic-coating/". |
| `includeSpam` | boolean |  | Also count links from quarantined (spam) domains. Default false. |
| `domainLimit` | integer |  | Referring-domain rows to return. Default 50. |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |
| `limit` | integer |  | Same as pageSize (kept for older callers). |
| `excludeQuarantined` | boolean |  | Hide links from domains the app quarantines as spam (default true). |

### `list_work_items`

A client's work items with filters. overdue: still planned or in progress and past its due day (or, with no due day, planned for a month before this one). dueBefore: items whose due day (or, with none, the last day of their month) is before that date. Each item carries dueOn. Paged with cursor.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `status` | `planned` \| `doing` \| `done` \| `dropped` \| string[] |  |  |
| `month` | string |  | Only items planned for this month. |
| `area` | `onpage` \| `offpage` \| `technical` \| `content` \| `gmb` \| `reporting` |  |  |
| `kind` | string |  |  |
| `subjectContains` | string |  |  |
| `overdue` | boolean |  |  |
| `priority` | `low` \| `medium` \| `high` |  |  |
| `dueBefore` | string |  | Only items due before this day (yyyy-mm-dd). An item with no due day counts as due on the last day of its month. |
| `createdBy` | `claude` \| `operator` |  |  |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |

### `list_playbooks`

Campaign playbooks: a named list of work steps applied to many clients per month.

| Field | Type | Required | Description |
|---|---|---|---|
| `includeArchived` | boolean |  |  |

### `campaign_grid`

Every client × every step of a playbook for one month, with each cell's status — answers "who hasn't had X done this month".

| Field | Type | Required | Description |
|---|---|---|---|
| `playbook` | string | yes |  |
| `month` | string | yes | yyyy-mm |
| `onlyMissing` | boolean |  | Only clients with a step not done. |

### `list_work_kinds`

The work kinds (with area and default subject) accepted by the work and playbook tools.

_No input._

### `work_across_clients`

Read-only: every client's open work (planned and in progress) for a month, in the groups the 'Work · all clients' screen shows. overdue: past its due day, or (no due day) planned for an earlier month, whatever month you ask for. today: due today. thisWeek: due after today and up to Sunday. laterThisMonth: the rest of the month's open work (due later, or with no due day). nextUp: the top 5 by due day (an item with no due day counts as the end of its month), then priority. Reads the table itself, so work added a moment ago is in it. status 'doing' is 'In progress' in the app. Filters: project, area, status (planned | doing | overdue), priority. limit caps the rows in each group (the counts are always complete).

| Field | Type | Required | Description |
|---|---|---|---|
| `month` | string |  | yyyy-mm. Default: this month. |
| `today` | string |  | Treat this as today (yyyy-mm-dd). Default: today. |
| `project` | string |  | Only this client. |
| `area` | `onpage` \| `offpage` \| `technical` \| `content` \| `gmb` \| `reporting` |  |  |
| `status` | `planned` \| `doing` \| `overdue` |  |  |
| `priority` | `low` \| `medium` \| `high` |  |  |
| `limit` | integer |  | Most rows per group (default 100). |

### `list_issues`

A client's issue register, worst first. Filters: status (default: the open ones — open, verified, in-progress), severity, category, url contains, a text search (title, notes, evidence, url, subject). Paged. Each issue carries fixedOn (the first day it became fixed) and statusChangedOn; fixed ones on the page also carry `after`: what Google did in the 28 days after the fix against the 28 before (Search Console, the same rules as work_results: too soon under 28 days, too few clicks to tell, judged against the rest of the site; a pattern, not proof). Turn it off with after=false (each reading asks the Search Console store).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `status` | `open` \| `verified` \| `in-progress` \| `fixed` \| `wontfix` \| string[] \| `all` |  |  |
| `severity` | `critical` \| `high` \| `medium` \| `low` \| string[] |  |  |
| `category` | `technical` \| `on-page` \| `content` \| `duplication` \| `internal-links` \| `schema` \| `links` \| `gbp` \| `speed` \| `entity` \| string[] |  |  |
| `url` | string |  | Only issues whose url or subject contains this. |
| `sourceTool` | `linkmap` \| `ahrefs` \| `semrush` \| `gsc` \| `infranodus` \| `live-check` \| `manual` |  |  |
| `recordedBy` | `you` \| `claude` \| `linkmap` |  | Who recorded it: you (in the app), Claude (through this MCP) or LinkMap's crawl. |
| `after` | boolean |  | Read what Google did after each fixed issue on the page (default true; at most 20 are read). |
| `text` | string |  | Only issues whose title, notes, evidence, url or subject contains this (case-insensitive). |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |

### `issue_summary`

Counts by severity, category and status for one client — or, with no project, for every client (fleet rollup, worst first).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `issue_history`

Every change to one issue, or to all of a client's issues, newest first: the day and time, who made it (you, Claude, LinkMap, a check), what changed (recorded, status, severity, category, checked on the live site, work item linked, an edited field) with before and after. Written by the server when a save lands, from the app and from Claude alike, and kept for good. An event marked source 'backfill' or 'backup' was recovered from the register and the daily backups when history began, not seen as it happened. Read-only.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | The client. Not needed when issueId is given. |
| `issueId` | string |  | One issue. |
| `since` | string |  |  |
| `until` | string |  |  |
| `limit` | integer |  | Default 200. |

### `issues_month`

What happened to a client's issues in a month: found (by severity), fixed (each with its fixed day and how it was checked), still open at month end (high and critical listed), set aside, and what Google did after earlier fixes (about 28, 56 and 90 days on: Search Console, the same rules as work_results; a pattern, not proof). `forClient` is exactly what the monthly client report prints (plain lines, no titles, no tool names, no internal notes); the other lists are internal and carry the titles. Read-only. Needs the issue history for fixed days of issues fixed before it began (older ones fall back to their own dates).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | Default last month. |
| `after` | boolean |  | Read what Google did after (default true; each reading asks the Search Console store). |

### `list_annotations`

A client's timeline events, oldest first, optionally within a date range or of one kind.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | yyyy-mm-dd |
| `end` | string |  | yyyy-mm-dd |
| `kind` | `launch` \| `redirect` \| `title` \| `content` \| `schema` \| `links` \| `gbp` \| `algorithm-update` \| `note` \| `meta` \| `internal-links` \| `technical` \| `other` |  |  |

### `list_tracked_keywords`

A client's tracked-keyword roster in ONE call: target page, location, device, priority, tags and which position sources exist, and (positions: true, the default) each keyword's rank table as the SERP Tracker shows it: 7-day position and its change, 28-day average, clicks, the URL ranking now and over 28 days, wrong-page and URL-swap flags (targetNotRanking when the target page doesn't rank at all), the latest Google check's position and move, the client's own Google Maps position (mapsPosition, 1–100, from the latest map check) and its move, the Local Finder position when that is on, the chosen competitors' positions in that check, where it is checked from, and its schedule. Every keyword says its `state`: tracking (checked on the schedule), filed (on the client's list, never tracked: nothing checked or spent) or retired (tracking was stopped, history kept); `status` is the table's two words (filed and retired are both "retired"). A keyword's own cadence, device and depth show on filed ones too. Read-only: it never runs a check (run_serp_check does). positions: false returns only the roster. summary: true returns counts instead of rows (by state, tier, service, cadence, device, depth, and the monthly cost, as the Tracking setup screen adds it): use it first on a big client.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `status` | `active` \| `retired` \| `all` |  | Default active (the tracking ones). retired = filed AND retired; all = everything. Or use state. |
| `state` | `tracking` \| `filed` \| `retired` \| `all` |  | Pick one of the three states instead of status. |
| `positions` | boolean |  | Include the rank table fields (default true). false: the roster alone, no Search Console reads. |
| `summary` | boolean |  | Counts instead of rows: by state, tier, service, cadence, device, depth and the monthly cost (all states, whatever status or state says). |

### `rank_history`

Day-by-day position for one keyword (or one page) over a range, every point with its source (gsc / dataforseo), fetchedAt and location. For a keyword it also says which URL ranked each day and flags URL swaps and days the ranking URL was not the target page, and gives mapsPosition: the client's own Google Maps position (1–100) in the latest map check with its move, and each map check in the range. Annotations inside the range are included.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string |  |  |
| `page` | string |  | Exact page URL, instead of a keyword. |
| `start` | string |  | Default 90 days before end. |
| `end` | string |  | Default yesterday. |
| `location` | string |  | Only SERP checks for this location (substring). |
| `device` | `desktop` \| `mobile` |  | Only SERP checks for this device. |
| `summary` | boolean \| `week` \| `month` |  | Instead of every day: one row per week or month (true picks week for ranges up to 180 days, else month): best, average (impression-weighted) and last position from Search Console, best and last SERP check, clicks, impressions, the URL that ranked most, and the moves. Use it for long ranges (a whole stored range can be 180,000 characters day by day). |
| `limit` | integer |  | Day by day: only the newest N points (the answer says how many there were). |
| `includeSetAside` | boolean |  | Also read Google checks that were SET ASIDE (kept but left out of every number: a broken check). Default false. |

### `rank_movers`

Biggest position gains and losses between two periods (default: the range vs the same-length period before it), plus keywords that entered or left the top 3 / 10 / 20. Search Console data. scope tracked limits it to the roster. Also: mixAdjusted (portfolio position with both halves weighted by the earlier period's impressions, so a shift in traffic mix can't explain the change) and googleAnomaly (true when a period overlaps Google's 2025-05-13 → 2026-04-27 logging error, which skewed average position: lead with clicks then). table: true adds the full before/after table of every keyword in either period (paged), the SERP Tracker's comparison.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | Default 28 days before end. |
| `end` | string |  | Default yesterday. |
| `compareStart` | string |  | yyyy-mm-dd |
| `compareEnd` | string |  | yyyy-mm-dd |
| `scope` | `all` \| `tracked` |  | Default all. |
| `minImpressions` | integer |  | Ignore keywords with fewer impressions in either period (default 10). |
| `limit` | integer |  | Rows per list (default 25). |
| `table` | boolean |  | Add the full before/after table of every keyword in either period (status both / new / lost), paged with cursor and pageSize. |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |

### `serp_snapshot`

The results page from a SERP check (DataForSEO) for a keyword: top organic results, the local pack, where the client sits, and which competitor URLs rank. Nearest check on or before date (default: latest).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes |  |
| `date` | string |  | yyyy-mm-dd |
| `location` | string |  |  |
| `device` | `desktop` \| `mobile` |  |  |
| `top` | integer |  | Organic results to return (default 20). |

### `set_keyword_depth`

Set how deep ONE tracked keyword's scheduled SERP checks read (10–100 in tens), over the client's depth (set_rank_schedule), or null to follow the client again. For a keyword the client is not found for at the client's depth: check it once deeper first (run_serp_check with depth 30/50/100 and recheck: true), and if it shows up at #34, track it at 40 or 50; the other keywords stay as they are. DataForSEO bills per 10 results, so a deeper keyword costs more every check: anything that raises the monthly cost needs confirm: true (without it, only the cost before → after). Less, or null, saves at once. Agree it with the user first. A depth set here is MANUAL: the automatic depth (set_rank_schedule autoDepth) never changes it; null hands the keyword back to the client's depth and the automatic one.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes |  |
| `depth` | integer \| null | yes | 10–100 (rounded up to tens), or null for the client's depth. |
| `confirm` | boolean |  | Must be true to save a change that costs more. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `cannibalisation_report`

Keywords where two or more of a client's pages compete for the same search, from Search Console's keyword × page rows in the lifetime store (a standard export has no keyword ↔ page link). A page competes when it takes at least 10% of the keyword's impressions (and 5+) at an average position in the top 30; spellings of one URL are one page; branded keywords and the Business Profile's website link (?utm_source=GBP etc., the map-pack listing, not an organic page) are left out by default. Per keyword: the competing pages with their share and position, the severity and why, the page meant to win (a tracked keyword's or Game Plan target) and whether it leads. Also the page PAIRS that compete on the most keywords (merge or differentiate candidates). Pass keyword for one keyword in detail, including how often the daily top page changed. Same rules as RankLens → Cannibalisation. To record findings, use create_issue with dedupeKey "cannibal:<keyword in lower case>" (what the app's "Record as an issue" uses).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | yyyy-mm-dd |
| `end` | string |  | Default: the last 90 days to yesterday. |
| `severity` | `high` \| `medium` \| `low` |  |  |
| `keyword` | string |  | One keyword, in detail. |
| `includeBranded` | boolean |  |  |
| `includeBusinessProfile` | boolean |  | Count the Business Profile link as a competing page. Default false. |
| `limit` | integer |  | Keywords and pairs to return (default 50). |

### `local_grid`

Every place×service cell for a client: demand (impressions/clicks, current vs previous window), impression-weighted and best position, the page Google actually shows vs. the page that should win, and flags (demand-no-page, page-no-demand, wrong-page, cannibalised, close-to-page1) with a priority score and the numbers behind it. "near me"/"nearby"/"close to me"/"open now" queries appear under place "Implicit local", never merged into a named place. A real place (matched against the US Census gazetteer) that isn't on the client's own curated list yet still gets a normal cell (marked outsideServiceArea) — it's real, actionable demand, not dropped. Competitor-business-name and branded queries are excluded from demand entirely. Services are also zero-setup: every real service page the crawl found becomes a service (an operator-confirmed ServicePage always wins on a name collision), enriched with a niche synonym pack (auto detailing/tint/PPF, tattoo studio) when the client's own pages and queries fit one. If "Other" still holds more than 30% of local demand, otherOverflow lists the top individual queries that need a service added. To act on a flagged cell, use create_issue with dedupeKey "local:<place>|<service>|<flag>" (see each cell's issueDedupeKey), or create_work_item.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | yyyy-mm-dd |
| `end` | string |  | Default: the last 28 days to yesterday. |
| `minImpressions` | integer |  | Demand threshold for the demand-no-page/close-to-page1 flags. Default 15. |
| `service` | string |  | Filter to one service (by name). |
| `place` | string |  | Filter to one place (or "Implicit local"). |
| `limit` | integer |  | Cells to return (default 100), sorted by score desc. |
| `targetOnly` | boolean |  | Only the client's target cities (its place list, Client → Local places) and "Implicit local": the cells LinkMap should plan pages and links for. The others are possible new targets. |

### `list_vendors`

Search the Link Marketplace directory. Filters: tag (topical category), untagged, needsData (no price on file), DR / traffic / price ranges, status, metrics freshness, country, domain contains. Rejected vendors are hidden unless status asks for them. Each vendor carries price, DR, traffic, tags, how old its metrics are, and warnings (DNS error, domain marked spam). Paged.

| Field | Type | Required | Description |
|---|---|---|---|
| `tag` | string \| string[] |  | Matches ANY of the tags (case-insensitive). |
| `status` | `available` \| `shortlisted` \| `contacted` \| `purchased` \| `rejected` \| string[] |  |  |
| `minDr` | number |  |  |
| `maxDr` | number |  |  |
| `minTraffic` | number |  |  |
| `maxTraffic` | number |  |  |
| `minPrice` | number |  |  |
| `maxPrice` | number |  |  |
| `pricedOnly` | boolean |  | Only vendors with a price on file. |
| `needsData` | boolean |  | true: no price on file (min or avg), as the Marketplace's Needs data badge; false: has a price. |
| `untagged` | boolean |  | true: no tags; false: has at least one. |
| `maxMetricsAgeDays` | integer |  | Only vendors whose newest metric is at most this old. |
| `country` | string |  | Top traffic country, e.g. US. |
| `domainContains` | string |  |  |
| `sort` | `dr` \| `traffic` \| `price` \| `value` |  | value = DR per dollar. Default dr. |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |

### `vendor_detail`

One Link Marketplace vendor (by id or domain): metrics with dates, sellers/contacts, tags, notes, and every link plan item that used it.

| Field | Type | Required | Description |
|---|---|---|---|
| `vendor` | string | yes | Vendor id or domain. |

### `link_plan`

A client's planned and bought links for a month (or every month), with the month's budget, what each link points to (pointsTo) and the split counts, what is committed (ordered or later) and what is left. Each link carries its price, fees, paid date, invoice reference and its placement kit's status (get_placement_kit reads the kit).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | yyyy-mm |
| `includeCancelled` | boolean |  |  |
| `pointsTo` | `website` \| `listing` \| `both` |  | Only links that point to this: website, listing (the client's Google listing) or both. The month's budget and counts stay the whole month's; `byPointsTo` splits the counts and `shown` says how many rows the filter kept. |

### `anchor_plan_check`

For a target page: its current anchor mix (live, non-spam backlinks, the app's classifier) plus the links planned for it, and the mix after they land. Warns as the kit check does: exact-match over the threshold (default 20%) of the page's referring domains, or, while it has fewer than 5, more than one exact-match link planned in a month.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `targetPage` | string | yes |  |
| `maxExactPct` | number |  |  |

### `list_author_profiles`

A client's saved author profiles: the real people its placements are written as (name, bio, headshot, confirmed social profiles with their evidence), and how many kits use each. Placements pick from this list, so the same person always shows the same name and bio.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `includeArchived` | boolean |  |  |

### `record_live_version`

Fetch the page a placement is live on and record what it says: the article text (approximate: the main-content block), every link in it (exact), and the link context (the anchor, the sentence around it, rel, href, where it resolves). A gzipped HTML snapshot of the page is stored in the file store (no screenshots). The live version is compared with the Sent version and the diff says what changed: anchor changed, target changed, a link added or removed (all exact), and how much of the copy is left (approximate). Also marks the plan item verified / wrong-target / lost like verify_link_placement. An unreachable page records nothing. The server re-checks every live placement weekly and records a new live version only when the result changes.

| Field | Type | Required | Description |
|---|---|---|---|
| `planItemId` | string | yes |  |
| `liveUrl` | string |  | The page the link is on. Defaults to the plan item's liveUrl. |
| `snapshot` | boolean |  | Store the HTML snapshot (default true). |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dedupeKey` | string |  | Idempotency key. Calling again with the same key returns the existing record instead of creating a duplicate. |
| `confirm` | boolean |  | true: when the link is verified, also ask Google whether the page is indexed (one paid query, about $0.002, inside the daily ceiling). Without it nothing is spent. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `list_google_updates`

Google's ranking updates (core, spam, Discover…) with their rollout start and end, each with its Google Search Status Dashboard page. Fleet-wide. With start/end, only those whose rollout overlaps the window — what to list beside a before/after as 'what else happened'.

| Field | Type | Required | Description |
|---|---|---|---|
| `start` | string |  | yyyy-mm-dd |
| `end` | string |  | yyyy-mm-dd |

### `jobs`

Read-only. RankLens's one job list for long-running work: report PDFs, report builds (one client and month) and build-all. Returns the OPEN jobs (queued or running, with how many are ahead of a queued one, who asked, where from: a Slack thread, the app or the schedule, and how long it has been going) and the most recent ended ones (done, failed, cancelled or timed_out, with the one-line reason). Use it to answer 'is the report still being made?', 'why did that PDF not arrive?' or 'what is RankLens busy with?'. Other work (scans, syncs, LinkMap, paid provider tasks) is not in this list. It changes nothing and cannot stop a job.

| Field | Type | Required | Description |
|---|---|---|---|
| `recent` | integer |  | How many recently ended jobs to include (default 20). |
| `kind` | `pdf` \| `report_build` \| `build_all` |  | Only this kind of job. |

### `backup_status`

Read-only. How RankLens's off-server backup stands: the last set made (when, size, which stores were in it, whether it was read back and matched), the sets kept in R2 (7 daily, 5 weekly, 13 monthly, plus every January 1st and each client's start day for good, with why), the last monthly restore test (a set brought back into a scratch folder, every database opened and its row counts matched), the space used against the cap, the monthly size check, archives made before a client was deleted, and any ALERT (a failed backup, a failed restore test, a size warning). Use it before saying data is safe, and when the user asks. It changes nothing.

_No input._

### `page_changes`

Read-only. Changes the page watch found on a client's tracked pages (its target pages and top pages, each read once a week, free): a title, meta description, H1, canonical or noindex difference, schema types added or removed, content growing or shrinking by 20%, internal links moving by 10%, a page gone (404 twice) or redirecting — each with before → after and the day it was seen. A change is seen within a week of being made, not on the day. The first read of a page is its baseline: no change is claimed for it. Also lists the pages watched, with the last good read of each. Never fetches anything itself.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `since` | string |  | yyyy-mm-dd |
| `until` | string |  | yyyy-mm-dd |
| `url` | string |  | Only this page. |
| `pages` | boolean |  | Also list the watched pages with their last good read (default false). |

### `client_timeline`

Read-only. Everything dated on a client, oldest first: links that went live or were lost, page patches LinkMap handed to the web team, changes the page watch saw on its pages (before → after; seen within a week of being made), work marked done, the client's own Google Business Profile changes, Google updates, and changes logged by hand (with the page and keywords). Also the day the work started. With `metric` (rank = daily Google rank checks, gsc-position, clicks, coverage = map grid share in the top 3, ai = share of AI answers naming the client) and a scope it also returns the daily points the timeline chart draws. Correlation, not proof: an event beside a move is what to look at, not what caused it.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `since` | string |  | yyyy-mm-dd |
| `until` | string |  | yyyy-mm-dd |
| `source` | `logged` \| `page-watch` \| `work` \| `link` \| `gbp` \| `google-update` \| `issue` \| `patch` |  |  |
| `metric` | `rank` \| `gsc-position` \| `clicks` \| `coverage` \| `ai` |  |  |
| `scope` | `site` \| `page` \| `keyword` |  | What the series is for (default the whole client). |
| `value` | string |  | The page address or the keyword, for scope page or keyword. |

### `change_outcome`

Read-only. For one dated change (a page, a keyword, or the whole client) the outcome 28, 56 and 90 days before vs after on: the daily Google rank checks of the page's keywords, the map grid (share of points in the top 3) and AI Visibility (share of answers naming the client). The rank result is judged against tracked keywords nobody changed near that day, so a ranking that rose with the rest did not 'work'. Each window says 'too soon' (the days have not passed) or 'too few readings to tell' rather than a number it cannot support; the other changes around the day are listed beside it, and the label says 'indicative, not proof' when there are any. Correlation, not proof.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `day` | string | yes | yyyy-mm-dd |
| `scope` | `site` \| `page` \| `keyword` |  |  |
| `value` | string |  | The page address or the keyword. |
| `event` | string |  | The change's id from client_timeline: it is then not listed as 'also near this day' (which would make every result 'indicative, not proof'). |

### `what_works`

Read-only. What changes rankings and what doesn't, as patterns from the stored daily rank checks: (1) the playbook table — each kind of change (title rewrites, content changes, internal links, schema, Google Business Profile changes, links going live …), how many were measured, how many were followed by a gain beyond keywords nobody touched, and the typical size; (2) the link dose table — pages grouped by links gained in a month (0, 1–2, 3–5, 6+) with the median change in position 30/60/90 days later beside pages that gained none, split by kind of link and anchor type. Fewer than 5 measured (or 5 pages) is 'too few to say', never a number. Patterns, not proof. With a project it reads that client only (and, with `page`, that page's months).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | Omit for every client. |
| `part` | `playbook` \| `links` \| `both` |  |  |
| `page` | string |  | One of the client's pages, for its links month by month. |

### `change_results`

Read-only. Did it work? For one note or change (give its id: from list_annotations, client_timeline or change_log) the table of every keyword in its scope: where Google had it before → after (computer and phone apart), Maps, Search Console position, clicks and impressions, the 28 days before against the first 28, 56 and 90 days after. A page note: the keywords the page ranks for (tracked ones and Search Console's); a site note: the tracked keywords; a note naming keywords: those keywords. Google ranks are judged beyond tracked keywords nobody changed near the day; a window not over is 'so far', under 7 days is 'too soon', and a keyword with too few readings or clicks is 'too few to tell', never a number. The other changes near the day are listed beside it: indicative, not proof. Without an id, give a day and a scope (site, page, keyword or keywords). Same table as the app's 'What changed after'. After logging a note, read this when asked 'did it work'.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `id` | string |  | A note's id (list_annotations), a timeline event id (client_timeline) or a change Log entry id (change_log). |
| `day` | string |  | With no id: the day of the change. |
| `scope` | `site` \| `page` \| `keyword` \| `keywords` |  | With no id: what the change was about (default the whole client). |
| `value` | string |  | The page address, or the keyword, for scope page or keyword. |
| `keywords` | string[] |  | The keywords, for scope keywords (or extra keywords of a page change). |
| `windowDays` | `28` \| `56` \| `90` |  | One window only; default all three. |

### `search_funnel`

Read-only. The search funnel for ONE keyword or ONE page over a period: impressions and clicks from Search Console, then visits from Google and leads from Google Analytics. Same numbers as the 'After the click' card in the Search Console drawer. A keyword has no visits of its own in Analytics (it records the landing page, not the search), so a keyword's visits and leads are those of the pages it ranks on (the top 20 by clicks): say so when you quote them. Visits = Google-search sessions; leads = the client's chosen lead events (a visit that calls and sends a form is two). Quote 'approx.' when the answer says days are approximate, and say 'Analytics from <date>' when it starts later than the period. A client without Analytics is not connected: say so; only the owner connects it. Give keyword OR page; start and end default to the last 28 stored days.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string |  | The keyword. |
| `page` | string |  | The page address (as Search Console writes it, or host/path). |
| `start` | string |  | yyyy-mm-dd |
| `end` | string |  | yyyy-mm-dd |

### `pages_without_leads`

Read-only. Pages that got at least `min` visits from Google in the period and not one lead, most visits first: the 'Clicks but no leads' list on Today's Focus. A candidate for a fix (the phone number hard to find, the form broken, the wrong offer): check the page before blaming anything. Only meaningful when the client has lead events set (a client with none says so and lists nothing). Same numbers as the app. A client without Analytics is not connected: say so.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | yyyy-mm-dd |
| `end` | string |  | yyyy-mm-dd |
| `min` | integer |  | Fewest visits a page needs to be listed (default 30). |
| `limit` | integer |  | Default 50. |

### `change_leads`

Read-only. Visits from Google and leads on a changed page (or the whole site) in the 28, 56 and 90 days before the day against the first 28, 56 and 90 days after it: the Analytics half of 'Did it work' (change_results has the rankings and clicks). A window not over yet is 'so far' and compared per day, never as a raw total. Indicative, not proof: other changes, Google updates and the season move leads too. Say 'Analytics from <date>' when it starts after the 'before' window began. A client without Analytics is not connected: say so.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `day` | string | yes | The day of the change. |
| `page` | string |  | The changed page; omit for the whole site. |
| `windowDays` | `28` \| `56` \| `90` |  | One window only; default all three. |

### `change_log`

Read-only, free. Everything done and seen on ONE client, newest first: Business Profile changes, site and page changes, links, rankings and checks (SERP checks, Google Maps checks, map grid scans), imports, settings and tracking switches, spend, and notes and work. Each entry has the moment in UTC (`at`) and in the owner's time zone (`atLocal`, `atLocalIso`, `zone`: Pacific unless the owner chose another), who did it (you = the owner in the app, claude = the MCP, schedule = the server's own passes, linkmap, seen = a change RankLens only noticed), what it was, what changed (before → after where the record has it), the cost if it was paid (with the balance before and after for spend), and the result so far (the rank, clicks or map coverage since it: the two weeks before against the latest week; 'too soon' under a week; a result is beside the change, never proof it caused it). `chart` says where the app's Chart would open for it. A day-only entry (work marked done, a change logged for a date) has `dayOnly: true` and no time. Filter by kind, who and a date range; page with `cursor`. list_activity is the older Claude-only list of records changed.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `since` | string |  | YYYY-MM-DD or an ISO date-time: only entries at or after it (whole days in the owner's zone for a bare date). |
| `until` | string |  | YYYY-MM-DD or an ISO date-time: only entries up to it (the whole of that day for a bare date). |
| `kind` | `gbp` \| `site` \| `links` \| `checks` \| `imports` \| `settings` \| `spend` \| `notes` |  | gbp = Business Profile; site = Site and pages; links = Backlinks and links; checks = Rankings and checks; imports = Imports; settings = Settings and tracking; spend = Spend; notes = Notes and work |
| `who` | `you` \| `claude` \| `schedule` \| `linkmap` \| `seen` |  | you = You; claude = Claude; schedule = Schedule; linkmap = LinkMap; seen = Seen by RankLens |
| `limit` | integer |  | Entries per page (default 100). |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |

### `placement_report`

What a client's links and press releases cost and did, for a month or a range of months: spend (committed, paid, unpaid) against the budget, by vendor; links verified now; cost per verified link (all-in: every committed dollar ÷ verified links; and verified-only); PR distribution spend with total placements beside independent sources; and for each link live in the range, the target page's (and its tracked keywords') clicks, impressions and position 28/56/90 days before vs after going live, with every Google update, annotation and piece of work on the same page in that window — labelled 'indicative, not proof' when anything overlaps.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  |  |
| `from` | string |  | First month of a range. |
| `to` | string |  | Last month of a range. |
| `results` | boolean |  | Include before/after results (default true). |

### `work_results`

For a client's finished work items: the page's (or keyword's, or the whole site's) clicks, impressions and average position 28, 56 and 90 days before vs after the day the work was done, from the stored Search Console history, judged against what the WHOLE SITE did in the same days (a page that rose with the site did not 'work'). Beside each result: the Google updates, annotations and other finished work on the same subject in that window, and the label 'indicative, not proof' whenever anything overlaps. A window that isn't settled yet (3-day lag) is 'too soon', never a result; fewer than 30 clicks is 'too few to tell'. Which KINDS of work tend to move things is what_works (the app's What Worked table), not this tool. Read-only; the client must be connected to Search Console (the user does that on Imports).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `since` | string |  | Only work done on or after this day. |
| `until` | string |  | Only work done on or before this day. |
| `kind` | string |  | Only this work kind (a key from list_work_kinds). |
| `limit` | integer |  | Most items to read (default 40, newest first): each one reads the store. |

### `draft_monthly_plan`

Read-only: proposes next month's Work Plan for a client, each item with the reason and the numbers behind it. It reads the last 28 settled days of Search Console against the 28 before, the open issues, and the drop alerts, and proposes: refresh a page that lost 25%+ of its clicks (with the before/after), push striking-distance keywords (positions 4-15, brand searches left out) to page 1 on the page that ranks, rewrite the title and description where a keyword ranks well but gets under half the typical clicks, fix open high/critical issues that no work item is fixing, investigate a drop alert, and the monthly report. It skips anything already planned, being done, drafted before, or done in the last 45 days (give it time to show: see work_results), and says why. Nothing is written: show the user the draft; once they approve (all or some), pass the chosen items' `create` blocks to bulk_create_work_items (use dryRun first). Never invents a number: with no Search Console data, only issues, alerts and the report can be drafted.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | The month the plan is for (default: next month). |
| `maxItems` | integer |  | Most items in the draft (default 12). |

### `client_report`

Read-only. The monthly report RankLens built for a client and month (it builds every client's by itself on the 4th as a draft): its status (draft = waiting for the owner's review, approved = locked), the headline, the report as data (`editorial.note` includes the fixed CEO opening note and its agency/client/draft source; `editorial.glossary` is the shared dictionary and draft overrides; the printable page ends with only terms present in final visible words, then Search Console traffic, Rankings (each tracked search on a computer, a phone and the Google map, a month ago and at the start of the work, with the biggest moves), the Business Profile against the top 3 (`gbp`: reviews, replies, posts, photos, checklist, visits from the profile, fake listings, rating over time), AI answers for the main searches (`aiKeywords`) and who the AI tools name, `marketShare` ("Your share of the market": per market the five places the client's reading, the change since last month or "first month", who leads each; places not measured are left out; `hidden` lists parts the owner took out of the page; `goals`: last month's goals against where the client landed and next month's goals; `custom`: the client's preferences and this draft's edits as laid on the page, with report_layout and the edit tools to change them), work completed in plain lines, did it work at 28 / 56 / 90 days, links and press, AI visibility, changes in Google's results, next month, notes on the numbers) and, with includeHtml, the printable page. Check dates and device remain visible, but check-origin cities and pins are not printed in client reports. Long table readings wrap in full; wide tables scroll within the report on narrow screens. Nothing is composed here: if none has been built for that month it says so (build a draft with build_client_report). Drafts are the owner's to review: do not describe a draft as final, and never send a report anywhere. Approving is the owner's click, never yours.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | The report month (default: last month). |
| `includeHtml` | boolean |  | Include the printable HTML page (default true). |

### `client_reports`

Read-only (apart from writing files, if you ask). One line per active client for the month: whether its report is not built yet, a draft waiting for review, or approved, with the headline of the ones built. Monthly draft pages include the inherited CEO note first and a glossary of final visible terms last. With `outDir`, the stored pages are written as self-contained HTML files (`<client>-<yyyy-mm>[-draft].html`) to that LOCAL folder (absolute path; created if needed; existing files with the same name are replaced). Nothing is composed or sent.

| Field | Type | Required | Description |
|---|---|---|---|
| `month` | string |  | The report month (default: last month). |
| `projects` | string[] |  | Only these clients (default: every client). |
| `outDir` | string |  | An absolute local folder to write the HTML files into. |

Each row also has `starred` (true/false): the owner's star "good to send" for that client and month. Read-only: no tool sets a star (the owner does that in the Reports sidebar). It is not an approval and never sends anything.

### `build_client_report`

Builds (or rebuilds) a client's monthly report as a DRAFT, from today's numbers (it also brings the Work Log up to date with what RankLens can prove first). The server does this by itself on the 4th of each month; use this only when asked for one now. The owner's own headline edits stay on a rebuild. Refused for a report the owner has approved (approved reports are locked). Costs nothing. It does NOT approve or send anything: approving is the owner's click in the Reports screen. dryRun says what it would do.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | The report month (default: last month). |
| `preparedBy` | string |  | Printed as 'prepared by …' (the user's agency name: never added on its own). |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `client_baseline`

Read-only. The baseline RankLens wrote when the client's start date was saved (Client → Business, the owner's to set; never guess one): Search Console for the 28 days before the start, every keyword's Google and map-pack position, the map grid scan of each keyword, AI Visibility (named in X of Y, brand checks left out, the round's id, a few answers' words), the shop's rating and reviews, links and work done. Every part says its source and the day it really comes from (a start date in the past uses what was stored on or nearest after it), and `gaps` says why a part is missing. It never changes: a new start date writes a new baseline and the old one is kept, marked replaced.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `includeSnapshot` | boolean |  | Include the whole snapshot (default true). |

### `client_monthly_summaries`

Read-only. The monthly summaries RankLens wrote once for each completed month since the client's start (from the 4th of the month, when Search Console has settled): the same numbers as the baseline, for the month. They are never recomputed, so they do not move when a matching rule changes. A summary marked `backfilled` was written after its month, from what was stored then.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | One month (yyyy-mm); default: all of them. |

### `client_since_report`

Read-only. The stored "Since we started": the locked starting point against today's numbers on one page, every number with its source and day. Status draft = waiting for the owner's review, approved = locked. Nothing is composed here: if none has been built, it says so (build a draft with build_since_report). Drafts are the owner's to review: do not describe a draft as final, and never send a report anywhere. Approving is the owner's click, never yours.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `includeHtml` | boolean |  | Include the printable HTML page (default false). |

### `client_year_review`

Read-only. The stored "Year in review": the twelve monthly summaries as trends, the biggest wins and room for next year's plan; it says how many months it covers until a full year is stored. Status draft = waiting for the owner's review, approved = locked. Nothing is composed here: if none has been built, it says so (build a draft with build_year_review). Drafts are the owner's to review: do not describe a draft as final, and never send a report anywhere. Approving is the owner's click, never yours.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `includeHtml` | boolean |  | Include the printable HTML page (default false). |

### `portfolio_report`

Read-only. Every client's locked starting point against its newest frozen monthly summary, one line each, with totals (clicks gained a month, keywords on page 1, map coverage) and the playbook table across clients. INTERNAL: it is never sent to a client. A client with no start date, starting point or summary is listed with what is missing; the totals count only clients with both sides.

| Field | Type | Required | Description |
|---|---|---|---|
| `includeHtml` | boolean |  | Include the printable HTML page (default false). |

### `build_since_report`

Builds (or rebuilds) a client's "Since we started" as a DRAFT from the stored baseline and today's numbers. Costs nothing. Needs the client's baseline (its start date saved). Rebuilding replaces the open draft; if the newest one is approved it stays as it is and a new draft starts. It does NOT approve or send anything: approving is the owner's click in the Reports screen. dryRun says what it would do.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `preparedBy` | string |  | Printed as 'prepared by …' (the user's agency name: never added on its own). |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `build_year_review`

Builds (or rebuilds) a client's "Year in review" as a DRAFT from the stored baseline and monthly summaries. Costs nothing. Needs the client's baseline (its start date saved). Rebuilding replaces the open draft; if the newest one is approved it stays as it is and a new draft starts. It does NOT approve or send anything: approving is the owner's click in the Reports screen. dryRun says what it would do.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `preparedBy` | string |  | Printed as 'prepared by …' (the user's agency name: never added on its own). |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `list_agencies`

Read-only. Shop Positioner (built in, the default for every client, cannot be edited) and the custom agencies added in the app (Reports → Report brand): each with its name, website, accent colour, whether it has a logo, whether it is hidden from the picker, and how many clients use it. A report is drawn in its client's brand: the agency's own name, logo, website and accent colour on the cover, the logo row and the footer, with no Shop Positioner name, logo or font. Choose a client's with set_report_brand.

_No input._

### `suggest_competitors`

Read-only. For a client's tracked keywords (or one): who ranks in the latest stored Google check (top 10; the client's own site left out; directories and social sites marked and listed last), topOrganic5 (the first 5 real businesses, as the app's Use-the-top-5-organic button picks them), topMaps5 (the first 5 businesses of the newest map pack check, the client's own listing left out, each with its Google cid: as the app's Use-the-top-5-in-the-map-pack button picks them; choose them with set_keyword_map_competitors), which competitors are already chosen, the client's own position, and the domains already chosen for the client's other keywords. Competitors are never assumed: show these to the user and choose with set_keyword_competitors. A keyword with no check yet says so (run_serp_check, or switch its schedule on).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string |  | One tracked keyword (default: all active ones). |

### `set_keyword_competitors`

Set exactly which competitor domains are tracked for one keyword (3–4 is what the plans read; at most 10). Replaces the keyword's list; a domain already on it keeps its date and who chose it. Each new domain is also added to the client's competitor list, so it is offered for its other keywords. A domain left out comes off THIS keyword only and stays on the client's list (the Competitors screens still show it): to drop a competitor, use unchoose_competitor. The client's own domain is refused. Use suggest_competitors first and agree the choice with the user. dryRun first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes |  |
| `domains` | string[] | yes | Domains or URLs, e.g. ["rival.com", "https://other.com/"]. [] clears the list. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `unchoose_competitor`

Take one competitor OFF the client's competitor list and off EVERY tracked keyword's competitor list, in one write: what the app's Competitors → Your chosen competitors → Stop watching does. Use it whenever the user says to remove, drop or stop tracking a competitor: set_keyword_competitors only changes ONE keyword's list and never takes a domain off the client's list, so a competitor 'removed' that way still shows on every Competitors screen. Nothing is deleted: its Google checks, imported backlinks and history stay, and choose_competitor brings it back. Only on the user's word. dryRun first: it lists the keywords it comes off.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `domain` | string | yes | The competitor's domain or URL. |
| `reason` | string | yes | Why it is removed, in plain words, shown beside it in the app's "Stopped watching" list: "San Jose shop, not in the client's area", "the client's own sister business". Say who decided if it was the owner. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `note_competitor`

Leave a short note on one of the client's competitors: why it is KEPT ("same 3 services, #2 on the map for every tint keyword") or, for one already stopped, why it stays stopped. Shown beside it in the app (Competitors → Your chosen competitors), with who wrote it and when; the newest note replaces the last. To remove a competitor use unchoose_competitor (it takes the reason). Only notes the user agreed with, or your own reasons labelled as yours. dryRun first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `domain` | string | yes |  |
| `note` | string | yes |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_keyword_map_competitors`

Set exactly which map-pack businesses are compared with the client's Google Business Profile for one keyword (suggest_competitors gives topMaps5 and mapSuggestions). Replaces the keyword's list (at most 10; 5 is what the profile gap reads); a business already on it keeps its date and who chose it. Give each as {cid} (the Google listing id; its name and website are filled from the newest map check) or {cid, name, domain}. The client's own listing is refused. The OWNER picks: RankLens suggests, so agree the choice with the user first. The chosen businesses of the main (money) keywords are read first when GBP tracking is on (set_gbp_tracking shows the new monthly cost); choosing them spends nothing. dryRun first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes |  |
| `businesses` | { cid: string, name?: string, domain?: string }[] | yes | The businesses, e.g. [{cid:"11667390703357363861"}]. [] clears the list. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `competitor_positions`

Read-only, from the market store (every Google check, by hand or scheduled): for one keyword, the client's position and each chosen competitor's (or the domains you name) in every check over the last `days`, plus who holds the top 4 in the latest check. null = not in the results read (a check reads its depth, e.g. the top 20).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes |  |
| `domains` | string[] |  | Compare these instead of the chosen competitors. |
| `days` | integer |  | Default 90. |

### `rank_schedule`

Read-only: a client's schedule (off until switched on), the cost over 30 days, each keyword's effective cadence, how deep its checks read and whether that depth is the client's, set by hand (manual) or set by the app (auto: depthAuto says from → to, when and why), whether "Adjust depth automatically" is on and what it adds a month, and why any can't be checked (no location), what is due right now and its cost, and the scheduler's last runs on the server. summary: true replaces the one row per keyword with counts (how many keywords are checked how often, on which devices, how deep) and lists only the keywords that cannot be checked: use it on a big client (120 keywords is 120 rows).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `summary` | boolean |  | true: counts instead of one row per keyword. The schedule, costs, due-now and server blocks are the same. |

### `set_rank_schedule`

Switch a client's scheduled Google checks on or off and set the cadence (daily / weekly / biweekly = every 2 weeks / monthly / custom every N days) and depth (results read, 10–100; default 20). Or, with `keyword`, set one keyword's own cadence over the client's (a FILED keyword too: it waits there until tracking is switched on), or cadence: "inherit" to reset it to "same as client" (the keyword's own cadence is removed). The server then checks due keywords on its own, inside the daily DataForSEO spend ceiling. Switching on or checking more often SPENDS money: without confirm: true it returns only the plan and the cost over 30 days. Switching off needs no confirm. Keywords without a location are listed and not checked.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `cadence` | `off` \| `daily` \| `weekly` \| `biweekly` \| `monthly` \| `custom` \| `inherit` | yes | "inherit" (with keyword only): reset the keyword to the client's own cadence. |
| `everyDays` | integer |  | For "custom". |
| `depth` | integer |  | Results read per check (client schedule only). Default 20. This is the client's depth: with autoDepth on, a keyword found deeper is read deeper by itself (see set_keyword_depth). |
| `autoDepth` | boolean |  | "Adjust depth automatically" (client schedule only, on unless switched off): after each Google check a keyword found below its depth is read deeper (top 50 or 100), and steps back down when it climbs back for two scheduled checks, never below the client's depth. A depth set by hand is never changed. The extra checks cost more: rank_schedule says what it adds. Omit to keep the saved choice. |
| `device` | `desktop` \| `mobile` \| `both` |  | For keywords with no device of their own (client schedule only): a computer, a phone, or "both" (a check on each: twice the checks and twice the cost, Maps and More businesses checks follow). |
| `keyword` | string |  | Set this keyword's own cadence instead of the client's. |
| `confirm` | boolean |  | Must be true to save a schedule that spends. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_maps_schedule`

Switch a client's Google Maps checks (the map pack's top 10 businesses per keyword, read up to 100 deep: DataForSEO's Google Maps SERP, $0.0006 a check on the standard queue) on or off, and set how often. By default (cadence "same") they follow the client's Google check schedule (cadence, device), so that must be on; with a cadence of their own (daily / weekly / biweekly / monthly) they run that often whether the Google checks are on or not. Off until the user turns it on. Switching on, or a change that costs more, SPENDS: without confirm: true it only returns the cost over 30 days. Off, or a change that costs less, needs no confirm but takes effect at once: preview it with dryRun: true. Agree either with the user first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `on` | boolean | yes |  |
| `depth` | integer |  | Businesses read per check (default 100: one SERP is billed up to 100). Omit to keep the saved one. |
| `cadence` | `same` \| `daily` \| `weekly` \| `biweekly` \| `monthly` |  | How often: "same" (the default) follows the client's Google checks (and stops when they are off); "daily", "weekly", "biweekly" (every 2 weeks) or "monthly" runs that often on its own, Google checks on or not. A keyword still needs a location. Omit to keep the saved one. |
| `confirm` | boolean |  | Must be true to switch on, or to save a change that costs more. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `set_competitor_pulls`

Switch a client's monthly re-pull of competitor backlinks on or off: once a month the server pulls every competitor chosen on the client's active tracked keywords from the chosen API (dataforseo / ahrefs / semrush / mangools), up to `limit` rows each, inside the daily spend limit. Mangools has no dollars: it draws on the plan's monthly Backlink rows (500 a request) and the cost shown is those rows. Switching on SPENDS: without confirm: true it only returns the competitors and the most a month can cost. Off needs no confirm but stops the pulls at once: preview it with dryRun: true. Agree either with the user first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `cadence` | `off` \| `monthly` | yes |  |
| `source` | `dataforseo` \| `ahrefs` \| `semrush` \| `mangools` |  | Default dataforseo. mangools draws on the plan's monthly Backlink rows (no dollar cost). |
| `limit` | integer |  | Rows per competitor per pull (default 1000). |
| `perDomain` | boolean |  |  |
| `confirm` | boolean |  |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `market_competitors`

Read-only, from the latest stored check of each keyword: who is in Google's organic top 10, who is in the map pack's top 10 (needs the client's map pack checks switched on: set_maps_schedule), shown SEPARATELY, and the businesses in BOTH, which are the client's main competitors (track and beat them). Each with its positions per keyword. A map listing with no website is matched to an organic domain only when its name is a confident match; otherwise it stays map-only. The client's own organic and map positions are included.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `limit` | integer |  | Rows per list (default 15). |
| `keywordsPerRow` | integer |  |  |

### `serp_changes`

Read-only. The dated changes the stored daily checks show, newest day first: who entered or left the organic top 10 and the map pack top 10, moves of 3+ places, the client's own moves, SERP features appearing or going (AI overview, local pack, People also ask, videos), and the most important one: the DOMINANT PAGE TYPE of the top 10 changing (directories → blog/news articles ...) or no longer matching the client's target page (page-type-change / page-type-mismatch: it means change the page layout or type). A day many keywords changed on is marked probableUpdate (looks like a Google update). Each change carries the user's note, reviewed state and what was done (review_serp_change). Changes are counted from the project's start date when one is set. Suspect checks never take part.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `from` | string |  | yyyy-mm-dd |
| `to` | string |  | yyyy-mm-dd |
| `keyword` | string |  |  |
| `onlyImportant` | boolean |  | Only the important kinds (page type, the client's own moves). |
| `unreviewed` | boolean |  | Only changes nobody has marked reviewed. |

### `competitor_timeline`

Read-only: a row per competitor (the client's own row first), a column per date, the position in each cell, from the stored checks. kind 'organic' (Google's top 10) or 'maps' (the map pack's top 10), separately. With a keyword: that keyword; without: each competitor's best position across keywords. null = outside the top 10 that day.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `kind` | `organic` \| `maps` |  |  |
| `keyword` | string |  |  |
| `days` | integer |  | Default 30. |

### `review_serp_change`

Write the user's review of one change (an id from serp_changes) or a whole day (the day's id, 'day|<project id>|<yyyy-mm-dd>'): a note, reviewed true/false, and the action taken (e.g. 'changed the page to a blog layout'). Only the fields given change. Use when the user tells you what they decided or did; never invent a note or an action. It writes to the server's market store (not the vault); dryRun shows what would be saved.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `id` | string | yes |  |
| `note` | string |  |  |
| `reviewed` | boolean |  |  |
| `action` | string |  |  |
| `annotationId` | string |  | Link the change to a timeline annotation (an id from list_annotations / add_annotation), e.g. the algorithm-update you logged for it. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `gbp_compare`

Read-only. The client's Google Business Profile next to its main competitors' (the businesses in BOTH the organic and the map top 10, then the map pack's top few; at most 10): primary and extra categories, rating, reviews, photos, claimed, weekly opening hours, and where the client trails most competitors. Then "what to fix": plain items, each with its evidence ("4 of 5 competitors list 'Paint protection film service' as a category; you don't"). The numbers come from the stored map checks (free, dated). With GBP tracking on (set_gbp_tracking), daily profile snapshots, review pace and reply rate, unanswered reviews and posting pace are added; without it the paid items are simply absent, never guessed. Needs the client's map pack checks (set_maps_schedule).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `gbp_gap`

Read-only. For a main (money) keyword, the client's Google Business Profile against the 5 map competitors the owner chose for it (set_keyword_map_competitors): the main category they use (counted: "4 of 5"), each extra category with how many list it and whether the client does, the services they list (only when GBP tracking's profile reads returned them), the attributes they have that the client lacks, the topics their customers raise, reviews (count, rating, pace a month, reply rate), photos, posts in the last 30 days and weekly hours. Every line names the businesses and the day each was read. It is EVIDENCE, never a decision: the owner and Jev decide, and RankLens never changes a profile. Pass `keyword`, or leave it out for every main keyword that has map competitors chosen. Numbers come from the stored map checks (free) and, where GBP tracking has read them, the daily profile snapshots, reviews and posts; a number the data lacks is null, never guessed.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string |  | One tracked keyword (default: every main keyword with map competitors chosen). |
| `full` | boolean |  | Also return each business's numbers and every category (default: the lines and the counts). |

### `gbp_reviews`

Read-only. The stored reviews of one business (default: the client's own), newest first, each with its rating, text, date and the owner's reply if any, plus the numbers: reviews in the last 30 and 90 days, reply rate, median hours to reply, unanswered count. `unansweredOnly: true` lists the reviews to reply to. Reviews exist only once GBP tracking (set_gbp_tracking) has read them: the first read is the newest 20 (or 200 with the one-off backfill), then weekly, so older reviews are not in the numbers (the result says how far back they go).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `cid` | string |  | The business's Google cid (gbp_compare lists them). Default: the client's own listing. |
| `unansweredOnly` | boolean |  |  |
| `limit` | integer |  |  |

### `gbp_changes`

Read-only. Dated changes found by GBP tracking in the client's and its competitors' profiles: a category added or removed, a changed name or hours, a photo jump, a rating drop, a burst of reviews, a new post. The same events appear in the Competitors → What changed log (serp_changes) beside the rank moves. Empty until tracking has read the same business on two different days.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `from` | string |  | yyyy-mm-dd; default 90 days ago. |
| `to` | string |  | yyyy-mm-dd; default now. |

### `grid_results`

Read-only. A keyword's map grid scan (the newest finished one, or the nearest on or before `date`): the client's four numbers (average rank over the points where it was found; average total rank with not-found counting as the scan depth + 1; the share of points in the top 3; the share of points where it is found at all), the change since the scan before, the ranks as a text map (north at the top, "." not found), and who owns the map (the businesses with the best share of top 3). Includes scans imported from another tool (`source` brightlocal: that tool's own grid, labelled, free): they are never comparable with a RankLens scan; ask for only RankLens's own with source: "ranklens". Without a scan it says how to start one (grid_scan). Also says: `isNew` (true when the keyword's newest scan finished after the owner last opened that keyword on the Map grid screen, within the last 7 days; an imported scan is never new; reading it here never marks anything seen), `finishedAt` (when that newest scan finished) and `scanning` ({ answered, total, startedAt } while a scan of this keyword is running, else null).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes |  |
| `date` | string |  | yyyy-mm-dd: the scan on or before this day. |
| `includeSetAside` | boolean |  | Also read scans that were SET ASIDE (kept but hidden: a test scan, a wrong grid, a bad run). Default false: they are left out of every number and the answer says how many. |
| `source` | `any` \| `ranklens` \| `brightlocal` |  | Which scans to read: any (default), only RankLens's own, or only one import tool's (brightlocal). An imported scan is a different grid: never compare its numbers with a RankLens scan's. |

### `grid_competitors`

Read-only. For a keyword's newest map grid scan: every competitor's four numbers (average rank, average total rank, share of top 3, found at) and where they beat the client: how many points they rank above it, and in which direction from the shop (north, east, ...). The competitor with the best share of top 3 owns the map.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes |  |
| `limit` | integer |  |  |
| `includeSetAside` | boolean |  | Also read scans that were SET ASIDE (kept but hidden: a test scan, a wrong grid, a bad run). Default false: they are left out of every number and the answer says how many. |
| `source` | `any` \| `ranklens` \| `brightlocal` |  | any (default), only RankLens's own scans, or only one import tool's (brightlocal). |

### `area_businesses`

Read-only. The businesses in the client's categories (car detailing, window tinting, paint protection film, auto restyling) within the search radius (25 km by default) of the shop, from the newest monthly Business Listings pull: how far each is, its rating, reviews and whether it is claimed, how many keywords it is in the map pack's top 10 for ("ranks for: 3 keywords" or none), whether it is NEW (not in the first pull, first seen in the last 60 days) and whether it is already on the client's competitor list. Empty until the client's switch (set_area_shops) has run one pull. To track one, choose its domain with set_keyword_competitors.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `newOnly` | boolean |  | Only the shops that are new since the first pull. |
| `limit` | integer |  |  |

### `gbp_spam`

Read-only and free. Businesses in the client's Google Maps results (the stored Maps checks, map grid scans and the area businesses) that look fake: (1) a keyword-stuffed name: a service, city or sales word in the name that is not the brand, compared with the business's website domain and page title and with the city of its address; (2) a duplicate listing: the same phone, website or address on two listings (a chain's branches are told apart); (3) an address that looks virtual: a mailbox or PMB, a virtual-office or co-working address, one suite used by three unrelated businesses, an apartment or a residential street for a category that needs a shop. A listing with few photos only supports another sign (RankLens cannot see whether a photo shows the outside). Each finding has a level (likely / possible), the evidence in plain sentences, the places it holds on the client's keywords, its Google Maps link and Google's Business Redressal form. This is EVIDENCE for the owner: NEVER report, flag or contact Google about a listing yourself; give the owner the finding and the links and let them decide. A listing the owner marked "Not spam" stays in the list, marked (set_listing_not_spam).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `includeMarked` | boolean |  | Also list the listings the owner marked "Not spam" (default true: they are shown, marked). |
| `limit` | integer |  |  |

### `set_listing_not_spam`

The owner's decision that a listing gbp_spam showed is fine. Use only on the owner's say-so, with confirm: true (without it, or with dryRun, nothing is written). Free. The mark is kept in a log and never deleted: taking it off adds a new row. The listing stays in gbp_spam, marked, and leaves its counts.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `cid` | string | yes | The listing's Google cid (gbp_spam lists it). |
| `notSpam` | boolean | yes | true = mark "Not spam"; false = take the mark off. |
| `name` | string |  |  |
| `note` | string |  | Why (the owner's words). |
| `confirm` | boolean |  |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `gbp_review_race`

Read-only and free (it reads what is stored). The client against the 3 businesses that hold the top of its Google Maps results on its main keywords (named, with how many main keywords each is in the top 3 of): new reviews a month over 12 months, the rating trend (the last 3 full months against the 3 before), the services and cities customers name in their reviews matched against the client's services and target cities (and which ones rivals' customers name that the client's never do), the reply rate and median time to reply, and the client's reviews waiting for a reply with any draft kept. The stored reviews only reach back as far as they were read: `reachesBack12Months` false means earlier months are undercounted, not zero. Nothing stored for a business means the review race has not been read: gbp_extras_read feature "reviews" (shows its price first) or the monthly switch set_gbp_extras_switch buys it. To answer a review, write a reply in the owner's voice and keep it with save_review_reply_draft; the owner copies it. Never post or send a reply.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `cids` | string[] |  | Compare with these businesses instead of the automatic top 3 (their Google cids). |

### `save_review_reply_draft`

Keeps the text of a reply YOU drafted to one of the client's reviews (gbp_review_race lists those waiting, with the owner's "Draft a reply" requests marked draft state "wanted"), for the owner to copy onto Google. Write it in the owner's voice: short, specific to what the customer said, thank by name when given, no promises of discounts, no invented facts, no keyword stuffing. NOTHING is posted or sent anywhere: this only stores the text. dryRun shows what would be stored. Free.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `reviewId` | string | yes | The review's id (gbp_review_race → waitingForAReply). |
| `text` | string | yes | The reply, ready to paste. |
| `cid` | string |  | The client's own listing cid (default: found for you). |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `gbp_posts_photos`

Read-only and free (it reads what is stored). Posts a month over 12 months and photos added, the client against the 3 businesses that hold the top of its Maps results on its main keywords, with plain headlines ("Rival posted 12 times in October, you 0"). Photos "added" is the change between two readings of the profile's photo count (daily snapshots from GBP tracking, this feature's monthly read, the Maps checks): with one reading it is only a count, and a span shorter than 30 days is said so. A business whose posts were never read is NOT "0 posts". Nothing stored means it has not been read: gbp_extras_read feature "posts" (price first) or set_gbp_extras_switch buys it.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `gbp_profile_checklist`

Read-only and free (it reads what is stored). What the 3 businesses holding the top of the client's Maps results on its main keywords have on their Google Business Profile that the client's lacks, as a checklist: main and extra categories, services, attributes, photo count, opening hours filled in, description length, products. Each line has the evidence (who has it, read on which day), what the data says of the client (have / lacks / unknown) and the owner's tick (the owner ticks a line "done on Google"; kept per client). Products are NOT in DataForSEO's profile read: that line is always "look on Google". Services, attributes and descriptions need profiles that were read (GBP tracking, or gbp_extras_read feature "posts"); a line that can't be known is `unknown`, never "lacks". RankLens and Claude never change a profile. Use this to tell the owner what to change, in their words.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `openOnly` | boolean |  | Only the lines still open (default: all). |

### `set_profile_checklist_item`

The owner's tick: "done on Google". Use only on the owner's say-so, with confirm: true (without it, or with dryRun, nothing is written). Free. Kept in a log per client and never deleted: unticking adds a new row. The next profile read confirms it; until then the line shows "ticked, not seen yet".

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `key` | string | yes | The line's key (gbp_profile_checklist → lines[].key). |
| `done` | boolean | yes |  |
| `confirm` | boolean |  |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `gbp_other_sites`

Read-only and free (it reads what is stored). The reviews Google shows on a business's profile that were written on other sites (Yelp, Facebook, Tripadvisor, Trustpilot…), counted by site with the average rating and the newest date, for the client and the 3 businesses holding the top of its Maps results; Google's own reviews are counted apart. It comes from DataForSEO extended_reviews: one paid read, about $0.003 a business (gbp_extras_read feature "other-sites" shows the price first). Nothing stored means it has not been read.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `gbp_extras_read`

SPENDS DataForSEO money, only on the owner's yes. Without confirm: true it is only the PRICE: nothing is called, stored or reserved; say the cost to the owner first. feature "reviews": the reviews of the client and the top 3 (the 12-month history once per business, about $0.02 each, then 60 a month); "posts": each one's profile (photo count, services, attributes, description) and posts; "other-sites": the reviews Google shows from other sites. A business read in the last 25 days (by GBP tracking or anything) is skipped, so nothing is bought twice. Every read goes through the daily spend ceiling and the spend ledger; at the ceiling it stops and keeps what it has. Standard queue: it can take several minutes; a read still going is followed for a while, then say so (do not start it twice). The price comes with a confirmToken (the server signs it into the quote); confirm: true must pass it back, or nothing is bought.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `feature` | `reviews` \| `posts` \| `other-sites` | yes | "reviews" = the review race (reviews of the client and the top 3), "posts" = posts and photos, "other-sites" = the reviews Google shows from other sites. |
| `confirm` | boolean |  | Must be true, on the owner's yes, to spend. Without it this is only the price. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |
| `cids` | string[] |  | Read these businesses instead of the automatic top 3. |

### `set_gbp_extras_switch`

The per-client monthly switch (OFF for every client until the owner turns it on) of the review race ("reviews") or of the posts and photos ("posts"): once a month the server reads the client and the 3 businesses holding the top of its Maps results (reviews: the 12-month history once per business, then 60 a month, about $0.004 a business; posts and photos: the profile and 30 posts, about $0.005 a business). A business read lately by GBP tracking is skipped. SPENDS: without confirm: true (or with dryRun) it only shows the monthly price and writes nothing; say it to the owner and switch on only on their yes. Off is immediate. Each pass goes through the daily spend ceiling. The monthly price comes with a confirmToken (the server signs it into the quote); switching on needs confirm: true and that token.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `feature` | `reviews` \| `posts` | yes | "reviews" = the review race, "posts" = posts and photos. |
| `on` | boolean | yes |  |
| `confirm` | boolean |  | Must be true, on the owner's yes, to switch on. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `keyword_volumes`

Each tracked keyword's Google Ads searches a month in ITS OWN city (not the whole country), the CPC, and what ranking #1 is worth a month: searches × 28% (the typical share of clicks at #1) × CPC. That last number is an ESTIMATE for ordering keywords by value, not a revenue forecast. A small city with no number falls back to its county and then its state, and each number says which area it is for (`area`, `areaLevel`). Sorted by worth. Numbers exist only once the client's switch (set_keyword_volumes) has run a task (the answer takes 1-3 hours). With `refresh: true` AND `confirm: true` it posts a new month's tasks now ($0.06 a place, plus up to two more for a place that falls back); without confirm it only shows the cost and a confirmToken (the server signs the price into it), which confirm: true must pass back or nothing is posted.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `refresh` | boolean |  | Post a new set of tasks now (the switch must be on). |
| `confirm` | boolean |  | Must be true, with refresh, to spend. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `local_finder_ranks`

Read-only. For each tracked keyword with a stored Local Finder check, the shop's rank in Google's "More places" list (the list behind the 3-pack; its order differs from the map's and from the pack's), the change since the check before, and the top businesses. Exists only for clients whose Local Finder switch (set_local_finder) is on and has run.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string |  | One tracked keyword (default: all). |
| `top` | integer |  | Businesses to list per keyword (default 5). |

### `serp_screenshots`

Read-only. The screenshots kept for a client (newest first): the keyword, where and when it was searched, when the picture was taken, and a link that opens it (sign in to RankLens first). Taken with save_serp_screenshot, the monthly report set (set_report_screenshots) or the SERP detail in the app.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `linkmap_site_plan`

Read-only. The newest plan(s) LinkMap posted for the client, one card per page: the action (keep | improve | merge | delete_301), the target page, the reason, LinkMap's evidence (an estimate), the internal links to change (`inlinksToFix`), RankLens's OWN red check (`red`: the page has at least one non-spam referring domain, or 10+ clicks in the stored Search Console history, or RankLens can't tell), and where it stands: pending, approved, rejected, done (its Work Plan item is done) or verified (a live check found one 301 to the target answering 200). `redirectList` is one line per approved 301 (`from → to`) for whoever makes the redirects. Approve (action 'add') or reject (action 'dismiss') a page with apply_linkmap_decision, dryRun first and only on the owner's yes; a red page also needs acknowledgeRisk: true after the owner has seen why. Nothing here changes a site.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `include` | `actionable` \| `all` |  | actionable (default): not 'keep'; all: every page. |

### `request_linkmap_score`

Queue ONE job for LinkMap (it runs on the user's Mac, pulls the job from RankLens and posts the result back): `score_placement` for a Link Plan item (stage 'draft' = the planned link as its kit is written, 'live' = the published link), `score_page` for a page (the changes it needs against the top competitor pages; pass the keyword), or `compare_options` for 2–3 vendor / article options for one planned link, or `site_plan` for a set of pages (`pages`) or a path pattern (`pattern`, e.g. /area-we-serve/*/*/) that LinkMap plans to keep, improve, merge or delete with a 301 (read it with linkmap_site_plan). Only for a client whose 'Send to LinkMap' switch is ON (the user's switch, in the app; refused otherwise). Queuing spends nothing: whatever LinkMap pays for it prices and caps itself. Jobs wait while the Mac is off. Read the answer later with linkmap_results. dryRun says whether it would queue.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `kind` | `score_placement` \| `score_page` \| `compare_options` \| `site_plan` | yes |  |
| `pages` | string[] |  | site_plan: the pages to plan (addresses on the client's own site). |
| `pattern` | string |  | site_plan: or a path pattern like "/area-we-serve/*/*/" (* is one path segment). |
| `reason` | string |  | site_plan: why the owner wants these pages planned. |
| `itemId` | string |  | The Link Plan item id (score_placement, compare_options). |
| `stage` | `draft` \| `live` |  | score_placement only; default draft. |
| `pageUrl` | string |  | score_page: the page's address. |
| `keyword` | string |  | score_page: the keyword the page should win. |
| `options` | { label: string, vendorDomain?: string, articleType?: string, anchor?: string, priceUsd?: number, articleText?: string }[] |  | compare_options: the 2–3 options to compare. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `linkmap_results`

Read-only. LinkMap's stored results for a client: with itemId (score_placement, plus stage) or pageUrl (score_page, plus keyword), that record's newest result, whether a job for it is waiting or running, and a newer failure; without them, the newest result of every record of `kind` (default score_placement) and what is queued. A result is the value (0–1), the factors, ROI, verdict, reasons and suggestions, always an ESTIMATE until 'Did it work?' has calibrated the weights; `upperBound` and `jev.run: false` mean some factors were not judged (Jev not run), so the number is an upper bound and there is no verdict. `stale: true` means the record changed since it was scored (the score is of other content). Suggestions are suggestions: nothing edits a kit, a page or the Link Plan; the user applies them. Text already passed RankLens's hard rules.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `kind` | `score_placement` \| `score_page` \| `compare_options` |  |  |
| `itemId` | string |  |  |
| `stage` | `draft` \| `live` |  |  |
| `pageUrl` | string |  |  |
| `keyword` | string |  |  |

### `linkmap_workspace`

Read-only. `what: requests` (default): the Google checks LinkMap asks the owner for (a search, its place, why, the page it is for), with the total price at the depth LinkMap reads (the top 10) and the ones already run or declined. The owner runs them in SERP Explorer ("LinkMap asks for these checks"), or you run them with run_serp_check (keywords: the searches, location, depth 10) after showing the estimate and getting the owner's yes: LinkMap can't start a paid check, and neither can this tool. `what: patches`: the page patches LinkMap handed to the web team (page, summary, what changed, content and link scores before and after, the keyword, the Planning version, the layer), newest first; each is also a dated event on the client's timeline (client_timeline, source patch) that change_outcome / "Did it work?" reads; pass `page` for one page's. `what: revisions`: the edited backlink articles LinkMap wrote back, waiting for the owner to use or dismiss (pass `itemId` for one Link Plan item's, with the text); the owner's article is never overwritten. Text already passed RankLens's hard rules.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `what` | `requests` \| `patches` \| `revisions` |  | Default requests. |
| `page` | string |  | patches: one page's address. |
| `itemId` | string |  | revisions: one Link Plan item's, with the text of each. |

### `linkmap_decisions`

Read-only. The client's pending LinkMap suggestions (from score_placement) and page changes (from score_page), newest first, each with a stable `id`, why, the evidence pages, and for a suggestion that maps to a kit/Link Plan field exactly what applying it would change (`wouldChange`). `state` is pending, added (a Work Plan item exists), applied or dismissed; by default only pending ones are listed. A result that is out of date (the record changed since it was scored) is listed but can't be applied or added: ask for a fresh score. Suggestions are estimates until 'Did it work?' has calibrated them. Nothing is changed: use apply_linkmap_decision once the user decides.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `include` | `pending` \| `all` |  | pending (default) or all, with what was added, applied or dismissed. |

### `apply_linkmap_decision`

Write (dryRun: true first, show the user, then run it only on their yes). One decision from linkmap_decisions: 'add' puts it in the client's Work Plan (one work item with the reason, evidence pages, page and keyword, marked from LinkMap; adding twice adds nothing); 'apply' (suggestions that map to a field) sets the planned link's anchor text / anchor type / target page and the same on its kit, after the kit's checks; any hard block, a link already ordered or later, or a kit already sent refuses it, and nothing is written; 'dismiss' hides it for good. An out-of-date result can't be added or applied. Suggestions are estimates.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `id` | string | yes | The decision id from linkmap_decisions, or a site plan page's id from linkmap_site_plan (starts with siteplan\|): 'add' approves it (one Work Plan item), 'dismiss' rejects it. |
| `action` | `add` \| `apply` \| `dismiss` | yes |  |
| `choice` | string |  | A page-role decision only: the page the OWNER chose to rank (one of its options). Ask the user; never pick it yourself. |
| `acknowledgeRisk` | boolean |  | Site plan pages only: true, after the owner has seen why it is red (clicks or backlinks to lose), to approve a red page. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `ai_prompts`

Read-only. The prompts saved for a client (what is asked of each AI), whether AI tracking is switched ON (the user's switch, in the app: OFF means nothing is sent and nothing is spent), the tier, platforms, samples and cadence, what that costs a month as set (an estimate where the model provider prices it), what is queued and the last error. Platforms the data provider does not offer (Grok, Meta AI, DeepSeek, Copilot chat) are never faked.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `suggest_ai_prompts`

Read-only. Prompts generated from the client's tracked keywords (service + city questions, commercial searches, brand, compare, and 'near me' only where a point is saved), not already saved. Nothing is saved or sent: show them to the user, who reviews and edits; then save the chosen ones with set_ai_prompts.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `set_ai_prompts`

Write (dryRun: true first, show the user, run it only on their yes). Replaces the client's saved prompt list with the one given (at most 60; at most 5 starred = run daily; text at most 500 characters; never the agency's name or 'disavow'). It changes ONLY the list (and the aliases, when passed) and never switches AI tracking on or off. With tracking OFF it spends nothing (nothing is sent until the user switches tracking on in the app). With tracking ON more prompts mean more runs and a higher monthly cost: the dry run shows the monthly cost before and after, and the save needs confirm: true when it rises. Ids are made from the text, so the same prompt keeps its history, and a prompt kept from the old list keeps its other fields (platforms, keyword). Optional `aliases` (from build_ai_prompts) ADD names that count as the client and each competitor; nothing already saved is removed.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `prompts` | { text: string, kind: `commercial` \| `question` \| `brand` \| `compare` \| `near-me`, starred?: boolean, active?: boolean }[] | yes |  |
| `aliases` | { client?: string[], competitors?: object } |  | Names that count as the client and as each competitor (by domain) in an AI answer, from build_ai_prompts. ADDED to the saved aliases (nothing already saved is removed). Omit to leave them. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `confirm` | boolean |  | true: save even though, with tracking ON, the monthly cost rises (after the user's yes). |

### `ai_visibility`

Read-only. For the newest cycle: per platform, in how many answers the client was named ('named in 2 of 3 runs', with the date and the sample count, never a bare percentage), the share of voice against competitors, the trend over the last cycles, what was lost or gained since the cycle before, and the prompts × platforms matrix. Brand checks (prompts that name the client) are never counted: the AIs name a business when asked about it by name. They are listed under brandChecks and marked brandCheck: true in the matrix. Empty until the user switches AI tracking on and the first answers arrive. Claude and Perplexity cells (when on) are API answers that may differ from the app.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `matrix` | boolean |  | Include the prompts × platforms matrix (default true). |

### `ai_cycles`

Read-only (FIX 21). Every AI round (cycle) stored for a client in a period, per AI tool (ChatGPT, Gemini, AI Mode, Claude, Perplexity…): the cycle id, the dates (the cycle time, when its first run was queued, when its last answer arrived), how many prompts it asked and answered, how many runs and answers, how many runs are still waiting or failed, and whether the round is FULL (nothing waiting, nothing failed, and it asked as many prompts as that tool's biggest round in the period). notFullBecause says why not. kind is cycle (the scheduled round, the one a report reads), daily or manual; scope is prompts (the client's saved prompts) or keywords (its tracked keywords asked as typed). newestFull names the newest full scheduled round of each tool and scope: the one a monthly report should use; a tool with no full round has none there, and bestAvailable names its round with the most prompts answered instead (not full). Use it to check a report's AI tables against the round they came from (ai_visibility reads only the newest round). month (yyyy-mm, UTC) or from / to (yyyy-mm-dd, both included); default: the last 120 days.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | yyyy-mm (UTC), e.g. 2026-10. |
| `from` | string |  | First day, yyyy-mm-dd (with `to`). |
| `to` | string |  | Last day, yyyy-mm-dd, included. |
| `platform` | string |  | Only this tool (chatgpt, gemini, …). |

### `ai_answer`

Read-only. One prompt on one platform: every run for the newest cycles with the answer text, whether the client was named, at what rank, cited or not, which competitors were named, the sources, the model and where it was asked from, and the provider's check link. Platform ids: chatgpt, gemini, ai_overview, ai_mode, copilot (and claude, perplexity when on). It also reads a KEYWORD run (the keyword exactly as typed, asked of a platform): pass keyword: true and the keyword as `prompt` (or its id, which starts 'kw:'). Google's AI Overview on a keyword is read from the Google check, not run: see ai_keyword_visibility.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `prompt` | string | yes | The prompt's id (from ai_prompts) or its exact text; with keyword: true, the tracked keyword. |
| `platform` | string | yes |  |
| `keyword` | boolean |  | true: `prompt` is a tracked keyword (a keyword run), not a saved prompt. |

### `ai_sources`

Read-only. The domains the AI answers cite most for the client's topics (last four months), each with how many times and for how many prompts, and whether the client's own site was among the cited pages there; the client's own pages the AIs cited; and the searches the AIs ran to build their answers (fan-out: content ideas). 'Listed' on other sites (a directory, a site that links to the client) is the app's to say: a source with clientCited false that the client is not on is a citation or link target. Claude never adds to the Link Plan from here: show the user, then use the Link Plan tools.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `run_ai_check`

Costs money (DataForSEO, a few cents per client at Core): a dry run until confirm: true, so always call it first without confirm, show the user the number of runs and the cost, and run it only on their yes. The dry run carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or nothing is sent. Needs AI tracking switched ON for the client (the user's switch, in the app) and a DataForSEO key on the server. Runs every prompt on every enabled platform (a new cycle), or just the promptIds / platforms given (manual runs). Answers arrive within minutes to an hour; read them with ai_visibility. The server's daily AI spend limit still applies.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `promptIds` | string[] |  | Only these prompts (ids from ai_prompts). Default: all. |
| `platforms` | string[] |  | Only these platforms (chatgpt, gemini, ai_overview, ai_mode, copilot, claude, perplexity). Default: all enabled. |
| `confirm` | boolean |  | true: send the runs. Omit: only say what it would cost. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `run_ai_pilot`

Costs money (about $0.20): a dry run until confirm: true. Claude and Perplexity answers are priced by tokens, so their price is measured, not guessed: ten real calls (five each, on the client's own prompts); the real cost of each then replaces the estimate and the two platforms can be switched on in Settings. Always call it first without confirm, show the user the number of calls and the estimate, and run it only on their explicit yes. The dry run carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or nothing is sent. Needs at least one saved prompt (not the tracking switch). Their answers are labelled 'API answer'.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `confirm` | boolean |  |  |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `set_ai_tracking`

Switching ON spends money from then on (weekly or monthly runs), so it is a dry run until confirm: true: call it first without confirm, show the user the cost per cycle and a month, and apply only on their yes. Switching OFF or changing nothing that raises the cost needs no confirm but applies at once: preview it with dryRun: true. Fields: on, tier (core | standard | full | custom; core is the recommended start), platforms (with tier custom), cadence (weekly | monthly), starredDaily, apiPromptLimit. Claude and Perplexity can't be added until their price has been measured (run_ai_pilot). It never changes the prompts.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `on` | boolean |  |  |
| `tier` | `core` \| `standard` \| `full` \| `custom` |  |  |
| `platforms` | string[] |  |  |
| `cadence` | `weekly` \| `monthly` |  |  |
| `starredDaily` | boolean |  |  |
| `apiPromptLimit` | integer |  |  |
| `mentions` | boolean |  | Monthly LLM Mentions discovery (about $0.62 a month). Switching it ON costs money: confirm. |
| `sentiment` | boolean |  | Read the sentiment of each sentence that names the client (about $0.001 each). Switching it ON costs money: confirm. |
| `keywords` | boolean |  | Ask each tracked keyword, exactly as typed, of AI Mode and the chat assistants (its own cost per keyword per platform; independent of `on`). Switching it ON costs money: confirm. Google's AI Overview on each keyword is read from the Google check for free whether or not this is on. |
| `keywordPlatforms` | string[] |  | Which platforms the keywords go to: any of ai_mode, chatgpt, gemini, copilot, claude, perplexity (default all six; claude and perplexity wait for run_ai_pilot). |
| `samples` | object |  | Answers collected per prompt each cycle, by platform, e.g. { "chatgpt": 3 } (1-5; more samples = a steadier number and a higher cost: confirm when tracking is ON). Platforms not named keep theirs. |
| `confirm` | boolean |  |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `ai_keyword_visibility`

Read-only. Each tracked keyword exactly as typed ("ppf naples"), across the places that answer it: Google's AI Overview on that search (read with the computer rank check of a keyword that shows one, $0.0006 more per check: no run of its own), AI Mode and the chat assistants (ChatGPT, Gemini, Copilot, Claude, Perplexity: the keyword switch, off until the user turns it on). Per keyword and platform: named or not, the position among the businesses named, whether the client's site is cited, when. 'named on 3 of 5' counts the platforms read, never a bare percentage. A keyword that names the client is a brand check and is not counted. googleAiOverview says 'shown', 'none' (Google showed no AI Overview on that search) or 'unread' (shown, but it loads late and the check did not read it: the scheduled computer check of a keyword whose last check showed a box now waits for it, so this is mostly a phone-only keyword or a box that was still loading); checks made before the box was kept say nothing. Different from ai_visibility, which is about the saved prompts (questions).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `run_ai_keyword_check`

Costs money (DataForSEO, and the model providers for Claude and Perplexity): a dry run until confirm: true, so always call it first without confirm, show the user the number of runs and the cost, and run it only on their yes. The dry run carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or nothing is sent. Needs the client's keyword switch ON (set_ai_tracking with keywords: true, after the user's yes). A new cycle: every tracked keyword exactly as typed on every keyword platform. Answers arrive within minutes to an hour; read them with ai_keyword_visibility. The server's daily AI spend limit still applies. Google's AI Overview is not run here: it comes free with each Google check.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `confirm` | boolean |  | true: send the runs. Omit: only say what it would cost. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `ai_discovery`

Read-only. The newest monthly LLM Mentions pull (DataForSEO's database of Google AI Overview and ChatGPT answers, US / English, every question and not only the tracked prompts): how many answers name or cite the client's web address per platform, example questions, and the sites the AIs cite most for the client's topics. Empty unless the client's monthly discovery switch is ON (the user's switch, in the app) and a pull has run. Counts of answers in a database, not rankings.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `run_ai_discovery`

Costs money (DataForSEO, at most about $0.62): a dry run until confirm: true, so always call it first without confirm, show the user the number of requests and the ceiling, and run it only on their yes. The dry run carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or nothing is asked. Needs the client's monthly discovery switch ON (set_ai_tracking with mentions: true, after the user's yes). The server also runs it by itself once a month while the switch is on.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `confirm` | boolean |  |  |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `what_it_takes`

Read-only. For one tracked keyword: the client's target page against the chosen competitors that rank ABOVE it in the latest Google check (real links only, spam left out): referring domains to the ranking page and the whole site, strong ones (DR 40+), dofollow, new linking sites a month, anchors by referring domain. Then how many more linking sites the page needs (the median of up to 3 competitors above, minus yours), at what pace (their pace, 2–8 a month), the anchor plan within the Link Plan's exact-match rule (≤20% of the page's referring domains from 5 of them; below that one a month), keyword anchors that worked for them, the sites to ask first (linking to their ranking pages, not to the client), and a month-by-month plan. When the client has map pack checks (set_maps_schedule), map positions count too: each site shows its organic AND map pack position, competitors above you in the map pack join the comparison (one with no organic ranking page adds a note, not page numbers), and the result says where you are in the map pack and who is above. Indicative: links are one input. To act: create_link_plan_item for the plan rows the user agrees (the app's 'Add to Link Plan' does it in one click).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes |  |
| `keyword` | string | yes |  |

### `backlink_gap`

Read-only, nothing is pulled or spent. For one tracked keyword (`keyword`): the client's target page against each chosen competitor's ranking page, counted by referring domain, from the stored links, spam and lost links left out: linking domains (site and page), strong ones (DR 40+ or DataForSEO rank 400+), dofollow share, the anchor mix (one anchor per linking domain; RankLens's classes plus method 8.6's four), the page spread (pages with links by kind: home / service / city / blog / other, the 10 most-linked pages), and the weight (External Authority v0, `weightVersion: "ea-v0"`, an ESTIMATE: best link × (1 + log10 links) per domain, both sides at confirmation 0.7, with the inputs that built it). Then the median of the competitors, how far the client is behind it, and `gapSites`: the sites linking to the competitors' pages and not to the client, ranked by weight (with their share of the missing weight). `pageRank` and `placement` are shown beside the weight, not in it; null = not judged. LinkMap's internal-link summary (contract §14.2) rides along as `internal` on each side when it has been sent. Without `keyword`: the site-level gap against every competitor chosen on an active keyword, plus one line per keyword. Patterns, not proof: links are one input. To act: create_link_plan_item for sites the user picks.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes |  |
| `keyword` | string |  | A tracked keyword with competitors chosen. Omit for the whole client. |
| `maxGapSites` | integer |  | How many gap sites to list (default 25). |

### `pull_competitor_backlinks`

Fetch one competitor's backlinks into RankLens from DataForSEO, Ahrefs, Semrush or Mangools (up to 20,000 rows, paged), stored apart from the client's own links and used by competitor_backlinks, link_gap and anchor_compare. SPENDS: without confirm: true it returns only the estimate (DataForSEO about $0.024 + $0.000036 a row; Ahrefs units per row, at least 50; Semrush 40 units a line; Mangools no dollars: rows from the plan's monthly Backlink rows, 500 a request, with how many are left this month) and which APIs this server has keys for. perDomain: one link per referring domain (DataForSEO/Ahrefs/Mangools) or Semrush's referring-domains report — a wider, cheaper view. Every pull goes through the server's daily spend ceiling. Agree the pull with the user first. The estimate carries a confirmToken (the server signs the price into it); confirm: true must pass it back, or nothing is pulled. Mangools is slow by design (one request every 11 seconds, about 15 seconds for 1,000 rows) so it runs in the background on the server: this call waits up to about 50 seconds and returns the finished result, or `running: true` with a `jobId` — call again with `jobId` (no confirm needed) to read its progress and result.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes |  |
| `competitor` | string | yes | The competitor's domain, e.g. naplesautoarmour.com |
| `source` | `dataforseo` \| `ahrefs` \| `semrush` \| `mangools` | yes |  |
| `perDomain` | boolean |  |  |
| `limit` | integer |  | Rows to fetch (default 1000, up to 20,000: DataForSEO pages 1,000 a request, Ahrefs pages past its per-request plan cap by date; Semrush is 40 units a row, so fewer is cheaper; Mangools pages 500 a request and draws those rows from the plan's monthly Backlink rows). |
| `confirm` | boolean |  | Must be true to actually pull (it spends). |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |
| `jobId` | string |  | A Mangools pull's jobId from an earlier call that said `running`: reads its progress and, when finished, its result. Spends nothing. |

### `competitor_backlinks`

Read-only. Per competitor of a client (from imported Ahrefs / Semrush / Mangools exports in the market store): referring domains, links, dofollow share, which exports and when. With `competitor`, also that competitor's referring domains (most-linked, strongest first) with DR, anchors and target pages. The client's own numbers for comparison come from the reconciled backlinks (same as refdomain_summary). mode "links" lists the links themselves instead (competitor left out = all competitors combined), each link counted once across Ahrefs / Semrush / Mangools / DataForSEO with the tools that found it, its first and last seen, DR, traffic, rank, spam reason and whether the client has a link from that site; mode "sites" groups them by linking site. Both take the filters tool, followed, minDr, maxDr, target, newDays, lost, notToClient (the link gap), sort and a cursor to page; spam is hidden unless includeSpam is true (the answer says how many are hidden).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes |  |
| `competitor` | string |  | One competitor's domain. In mode "links" / "sites" it may be left out: every competitor of the client, combined. |
| `limit` | integer |  |  |
| `includeSpam` | boolean |  | Include referring domains judged spam (default false: hidden, as in the app's Compare tab). Marking spam / not spam is the app's (Spam tab, or Compare's link gap). |
| `mode` | `summary` \| `links` \| `sites` |  | "summary" (default): the totals per competitor. "links": the links themselves, each counted once across tools. "sites": the same grouped by linking site. |
| `tool` | `ahrefs` \| `semrush` \| `mangools` \| `dataforseo` |  | links / sites: only links this tool found. |
| `followed` | boolean |  | links / sites: true = dofollow only, false = nofollow only (links with no rel are left out either way). |
| `minDr` | number |  |  |
| `maxDr` | number |  |  |
| `target` | string |  | links / sites: the competitor page the link points to contains this text. |
| `newDays` | integer |  | links / sites: first seen in the last N days. |
| `lost` | boolean |  | links / sites: true = only lost links, false = no lost links. |
| `notToClient` | boolean |  | links / sites: only sites the client has no link from (the link gap). |
| `sort` | `dr` \| `firstSeen` \| `lastSeen` \| `anchor` \| `links` |  |  |
| `cursor` | string |  | links / sites: the nextCursor of the previous page. |

### `competitor_spam`

Read-only. The sites that link to a client's competitors and are judged spam, with the reason for each (the API's spam flag, a template network, an SEO-sales anchor, a throwaway or site-checker name, or the owner's own spam mark; the owner's Not spam mark keeps a site out). Per site: the reason, how many competitors it links to and how many links each, its best DR, the tools that found it. Plus how many spam sites each competitor has and a count by reason. `competitor` limits it to one; left out, every competitor of the client combined. Each link counted once across Ahrefs / Semrush / Mangools / DataForSEO. Marking a site spam or not spam is the owner's, in the app (Backlinks → Competitors → Spam).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes |  |
| `competitor` | string |  |  |
| `limit` | integer |  |  |
| `cursor` | string |  | The nextCursor of the previous page. |

### `link_gap`

Read-only. Sites that link to at least `min` (default 2) of a client's competitors and NOT to the client — the outreach and paid-PR shortlist. Most competitors first, then DR. Each with which competitors it links to, how many links, the anchors used and the pages it links to. Per site: `competitorPages` (each page of a competitor's site it links to, with its links and anchors and `clientMatch`: the client's own page that matches it by service and city, or the home page with home: true when none does), `competitorPagesUnknown` (a competitor whose links are a referring-domains report: no page is known, none is guessed) and `clientMatch` (the page a Plan a link aims at). The client's referring domains are its reconciled backlinks (spam-quarantined ones count as linking, so they are not suggested). To act on one: create_link_plan_item with the site as the vendor.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes |  |
| `min` | integer |  |  |
| `limit` | integer |  |  |
| `includeSpam` | boolean |  | Include referring domains judged spam (default false: hidden, as in the app's Compare tab). Marking spam / not spam is the app's (Spam tab, or Compare's link gap). |

### `anchor_compare`

Read-only. The client's anchor mix (share of links that are branded / naked URL / exact / partial / generic / empty / other) against each competitor's, classified the same way as anchor_report: exact and partial use the CLIENT's keywords (so they mean 'an anchor for a search the client wants'); 'branded' is each site's own name. Competitors with only a referring-domains export have no anchors. Plus each competitor's top anchors.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes |  |
| `top` | integer |  |  |
| `includeSpam` | boolean |  | Include referring domains judged spam (default false: hidden, as in the app's Compare tab). Marking spam / not spam is the app's (Spam tab, or Compare's link gap). |

### `keyword_gap`

The keywords the client's CHOSEN competitors rank for in Google (top 20) and the client does not, or ranks 10+ places below the best of them. The competitors' keywords are the newest stored read per competitor (Ahrefs organic-keywords or DataForSEO Labs ranked_keywords / domain_intersection: US-wide, never local rank truth) and say when each was read. The client's own position is read for free: Search Console's average position over everything stored, else the latest SERP check, else what Labs said. Each keyword: volume, who ranks and where (with the page and the read's source and date), the client's position and where it came from, the service it fits, `local` ('city' naming one of the client's cities, or 'near me'), and kind (missing | far-below). Local keywords come first, then the ones most competitors share, then volume: pick keywords the way the owner does (docs/memory competitor-picking: a site that ranks for one keyword and not the others is noise). Filters: competitor, service, localOnly, minVolume, all (also the keywords the client already ranks level on). Paged. Read-only. To act: the app's Plan button or create_game_plan_item adds a keyword to the Game Plan; that never tracks it (tracking is the owner's switch). `pull: { source, method?, rows?, competitors? }` reads the competitors' keywords now: it SPENDS (DataForSEO about $0.012 + $0.00012 a row per competitor; Ahrefs about 21 units a row, at least 50 a competitor) and without `confirm: true` it only returns the price and what would be read, calling and writing nothing. Say the price to the owner; Ahrefs or DataForSEO is his pick. The price comes with a confirmToken (the server signs it into the quote); confirm: true must pass it back, or nothing is bought.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `competitor` | string |  | Only this competitor's keywords (a domain). |
| `service` | string |  | Only this service, as the client names it ("Ceramic Coating"); "Other" for none. |
| `localOnly` | boolean |  | Only keywords naming a client city or 'near me'. |
| `minVolume` | integer |  | Only keywords searched at least this much a month. |
| `all` | boolean |  | Include keywords the client already ranks near the competitors on. |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |
| `pull` | { source: `dataforseo` \| `ahrefs`, method?: `ranked` \| `intersection`, rows?: integer, competitors?: string[] } |  | Read this from the API now. Without confirm: true it only returns the price, what would be read and a confirmToken (the server signs the price into it); confirm: true must pass the token back. |
| `confirm` | boolean |  | Must be true, together with pull, to spend. Without it a pull is only the price. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `competitor_top_pages`

Each chosen competitor's pages that bring it organic traffic, from the newest stored read (Ahrefs top-pages or DataForSEO Labs relevant_pages): the page, its estimated traffic a month, how many keywords it ranks for, its top keyword and that keyword's position and volume, and `keywordsInGap`: the stored keyword_gap keywords that rank on that very page (read keyword_gap with that competitor for the numbers). Read-only over what is stored: it says when each competitor was read and from which API, and that nothing is stored yet when it has not been. `pull: { source }` reads them now: it SPENDS (DataForSEO about $0.012 + $0.00012 a page; Ahrefs about 21 units a page, at least 50 a site) and without `confirm: true` it only returns the price, writing and calling nothing; say the price to the owner first. The price comes with a confirmToken (the server signs it into the quote); confirm: true must pass it back, or nothing is bought. Traffic is an estimate, US-wide, not what the competitor's analytics would show.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `competitor` | string |  | Only this competitor (a domain). |
| `limitPerCompetitor` | integer |  | Pages per competitor (default 20, most traffic first). |
| `pull` | { source: `dataforseo` \| `ahrefs`, method?: `ranked` \| `intersection`, rows?: integer, competitors?: string[] } |  | Read this from the API now. Without confirm: true it only returns the price, what would be read and a confirmToken (the server signs the price into it); confirm: true must pass the token back. |
| `confirm` | boolean |  | Must be true, together with pull, to spend. Without it a pull is only the price. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `authority_history`

The client against its chosen competitors, month by month, from what is stored: Domain Rating (Ahrefs) or DataForSEO's own rank (0-100, a different scale: the two are never mixed in one series), estimated organic traffic a month, referring domains and keywords in Google, with the change over the last 12 months for each site and the date and source of its last read. Every read is stored dated and kept, so the history grows; a site's month is read ONCE and never bought again (a second read in the same month is refused by the server and says so). Read-only over what is stored. `pull: { source }` reads this month now: it SPENDS (Ahrefs about 150 units a site: three requests of at least 50; DataForSEO about $0.15 a site for a 24-month first read, less after) and without `confirm: true` it only returns the price and which sites would be read or skipped. `switchMonthly: { on, source }` is the client's standing monthly read (OFF for every client until the owner switches it on): it reads each site once a month; turning it on SPENDS every month, so without `confirm: true` it only returns the monthly cost. Turning it off needs no confirm. Agree both with the owner first. The price comes with a confirmToken (the server signs it into the quote); confirm: true must pass it back, or nothing is bought.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `months` | integer |  | Months of history to list per site (default 24, newest last). |
| `pull` | { source: `dataforseo` \| `ahrefs` } |  | Read this month now from this API (the owner's pick). Without confirm: true: only the price. |
| `switchMonthly` | { on: boolean, source?: `dataforseo` \| `ahrefs` } |  | Switch the monthly read on or off. On needs confirm: true (it spends every month). |
| `confirm` | boolean |  | Must be true, together with pull, to spend. Without it a pull is only the price. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |

### `broken_backlinks`

Links from other sites to the client's pages that now answer 404 or 410, from the newest stored read (Ahrefs broken-backlinks or DataForSEO Backlinks, filtered to broken targets): the linking page, the dead URL, its anchor, the linking site's strength (Ahrefs DR; none on DataForSEO), when it was first seen, and `suggestion`: the live page to redirect it to, chosen from the site inventory (list_site_pages) by the words in the dead URL's slug (`weak: true` means no page shares a word and the home page is offered). Read-only over what is stored. `pull: { source }` reads now: it SPENDS (DataForSEO about $0.024 + $0.000036 a row; Ahrefs about 6 units a row, at least 50) and without `confirm: true` it only returns the price. The price comes with a confirmToken (the server signs it into the quote); confirm: true must pass it back, or nothing is bought. `queue: true` files the rows in Backlinks → Action queue as 'reclaim' items (to do), with the redirect page and a note; a link already queued is left alone; dryRun first. Nothing is redirected, changed or deleted: a person makes the redirect.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `minDr` | number |  | Only links from sites at least this strong (Ahrefs DR). |
| `limit` | integer |  | Rows to list or queue (default 100, strongest first). |
| `pull` | { source: `dataforseo` \| `ahrefs`, method?: `ranked` \| `intersection`, rows?: integer, competitors?: string[] } |  | Read this from the API now. Without confirm: true it only returns the price, what would be read and a confirmToken (the server signs the price into it); confirm: true must pass the token back. |
| `confirm` | boolean |  | Must be true, together with pull, to spend. Without it a pull is only the price. |
| `confirmToken` | string |  | The confirmToken from this tool's preview (a quote the server signed for exactly this action and price, good for 15 minutes). Required with confirm: true on a paid action: run the preview first, say the price to the owner, then pass it back after their yes. |
| `queue` | boolean |  | File the listed rows in the Action queue as reclaim items. Use dryRun: true first. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `fleet_keywords`

Read-only. What people search for across EVERY client with Search Console connected, from the lifetime store (default range: all stored history, about 16 months, to 3 days ago). Every client's keywords are added up across clients three ways — exact keyword, pattern (the city becomes {city}, a ZIP {zip}: "ceramic coating {city}"; "near me" kept) and service ("ceramic coating": places, near-me and modifiers stripped) — with impressions, clicks, CTR, impression-weighted average position, how many clients share it and which clients have the most. Also: each client's top keywords by clicks and by impressions (perClient, default 20) with its category split, and per service category (Window Tint, PPF / Clear Bra, Ceramic Coating, Paint Correction, Vinyl Wrap, Detailing, Boat & RV, Auto Glass…) the totals and top keywords across clients. Branded searches (each client's own name) are left out unless includeBranded. URL exclusions apply as in the app. With outDir, the full lists are also written as CSV files there (an absolute path in your home or a temp folder).

| Field | Type | Required | Description |
|---|---|---|---|
| `start` | string |  | Default: 16 months ago. |
| `end` | string |  | Default: 3 days ago. |
| `top` | integer |  | Rows per list returned (default 100; the CSVs have every row). |
| `includeBranded` | boolean |  |  |
| `minClients` | integer |  | Only keywords shared by at least this many clients (default 1). |
| `perClient` | integer |  | Each client's top keywords by clicks and by impressions (default 20; 0 leaves them out). |
| `perCategory` | integer |  | Top keywords per service category (default 25). |
| `outDir` | string |  |  |

### `list_domain_flags`

The global marks on referring domains (the Spam tab's overrides): which domain, spam or clean, when, who set it (claude or the operator), the note/evidence, and whether undo_domain_flag can undo it. Paged.

| Field | Type | Required | Description |
|---|---|---|---|
| `flag` | `spam` \| `clean` |  |  |
| `setBy` | `claude` \| `operator` |  |  |
| `domainContains` | string |  |  |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |

### `list_link_verdicts`

A client's recorded verdicts (alive / unclaimed / removed / 404 / dead / toxic) on whole sites and single links, newest first, with the note and who set it. For what is NOT reviewed yet, filter list_backlinks or refdomain_summary with verdict: not-reviewed. Paged.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `verdict` | `not-reviewed` \| `reviewed` \| `alive` \| `unclaimed` \| `removed` \| `404` \| `dead` \| `toxic` \| `link-removed` \| `page-gone` \| `site-dead` |  |  |
| `kind` | `domain` \| `link` |  |  |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |

### `backlink_overview`

The Backlinks overview for one client in one call: totals, classification buckets, which tools found the links and sites (and every combination), dofollow / nofollow / UGC / sponsored, link status (live / lost / unknown) and which tool reports losses, verified indexation, how many links and sites you have reviewed (your verdicts), what is quarantined as spam and why, how many sites only look like spam (looksLikeSpam: suggested by the stricter rules, not hidden, not in the quarantine counts), the imports behind it (tool, report, date, rows), and 'changes since the previous import' (the app's latestImportDiff: new links and sites, and the ones no longer in the newer export, which are NOT counted as lost). Quarantined (spam) domains are left out of the counts unless excludeQuarantined is false.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `excludeQuarantined` | boolean |  | Default true: count only links from domains that are not quarantined (spam). |

### `injected_domains`

Linking sites whose links mostly go to pages the client's site doesn't have (spam injected at the client: negative SEO, or the leftovers of an old hack), as the Backlinks → Compare tab finds them. A site is flagged when 70%+ of its links go to pages the site doesn't have (Search Console has never shown them, they are not service or crawled pages) and it sends them to 5+ different such pages, or half its anchors look random. Needs the client's Search Console pages stored. It only suggests: the answer carries the ready set_domain_flag call to mark them all spam (global, previewed first).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `limit` | integer |  | Domains to return (default 100). |

### `get_placement_kit`

One planned link's placement kit, read in full: the article (HTML and text; the HTML is what the editor shows), the anchor and target (with its rel and the paragraph it sits in), extra links, the meta title and description and the word count asked for, the author (the saved profile's name and bio) and byline, images with alt text, the pre-order checks run again now (blocks, warnings, what passed, what could not be checked), whether it is ready to send, the Sent version if one was frozen (what went to the vendor), and the planned link it belongs to. Pass the kit id or the planned link's id. A planned link with no kit returns the plan row and says so.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | string | yes | The kit id (kit\|<linkPlanItemId>) or the planned link's id (from link_plan). |
| `checkLinks` | boolean |  | Also ask each link's address (free, a few seconds). |

### `keyword_overview`

Read-only. The app's Keyword page as JSON: for ONE keyword, the one-line summary ('Google #4 on computer, #11 on phone · Maps #3 · Search Console 34.7 · … · named by 2 of 4 AI tools') and then each part: its facts (service, tier, target page, location, devices), Search Console for the period and the period before (clicks, impressions, CTR, average position, the pages that show), Google now on a computer and on a phone apart (position and move, the URL that ranks, the top 10, the 3-pack, ads), Google Maps and the Local Finder, the latest Map grid scan, AI Visibility (named in X of Y AI tools, cited, which competitors they named, Google's AI Overview), the chosen competitors' positions, and the notes for the keyword, its page and the site with 'What changed after' (28 days) for the newest ones. Use it for 'tell me everything about this keyword'. A keyword that is not tracked still answers (Search Console, AI and grid parts show what exists). Nothing is checked, scanned or bought; a part that could not be read says so in `errors` and the rest still comes back. Longer reads: rank_history, gsc_history, grid_results, ai_keyword_visibility, change_results (the note ids are in `notes`), what_it_takes, backlink_gap.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string | yes | The keyword, as tracked or as Search Console has it (case and spacing do not matter). |
| `start` | string |  | Search Console period start (default: the 28 days ending at the last stored day). Use the client's firstDay (gsc_status) for everything stored. |
| `end` | string |  | Search Console period end (default: the last stored day). |

### `check_domain_dr`

Ahrefs' free Domain Rating for up to 50 sites, one request each, using the server's Ahrefs key (counts no API units). READS ONLY: nothing is saved to the app's DR cache or the Marketplace (the app's own 'Check DR' stores and shares it). For a quick look at a vendor or a linking site. Errors per site are shown, not hidden.

| Field | Type | Required | Description |
|---|---|---|---|
| `domains` | string[] | yes |  |

### `source_gap`

The Backlinks → Sources checklist for one client: the curated Source Library (citations, data aggregators, social, directories, reviews, industry sources) against the client's referring domains. For each source: present (a tool sees a link from it; the listing URL and which tools) or missing, whether it is queued on the client's plan and its status, and where to go (the client's listing, else the submit page, else the site). Missing must-have and core sources come first. The client's industry tags (project.industry) decide which niche sources apply. PR syndication sites are not checklist items. Read-only: queue_citation adds the ones to do. Paged.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `status` | `all` \| `missing` \| `present` \| `queued` |  | Default all. queued = on the plan, whatever its state. |
| `category` | string |  | citation, data-aggregator, social, bio, guest-post, news, directory, review, industry, maps, other, or a custom one. |
| `priority` | `must-have` \| `core` \| `recommended` \| `optional` |  |  |
| `free` | boolean |  | Only sources obtainable without paying (true) or the paid ones (false). |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |

### `citation_plan`

What is queued for the client from the Source Library (what Game Plan and Work Plan show under link building): each source with its status (to do / submitted / live), whether a tool already sees a link from it, where to go, its priority, and when it was queued. Outstanding work first. Removed items are left out unless includeRemoved.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `includeRemoved` | boolean |  |  |

### `action_queue`

The Backlinks → Action Queue: links queued for force-indexing or outreach, newest first, each with its status (to do / submitted / indexed / gave up), kind, note, the link and the page it points at, what it was when queued and what it is now in the imported data, 'nowConfirmed' when a queued link has since been confirmed live, and 'suggestIndexed' when it is confirmed but not yet marked indexed (a suggestion only). Hidden (dismissed) items are left out unless status asks for them. Paged.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `status` | `todo` \| `submitted` \| `indexed` \| `gave-up` \| `dismissed` \| `open` |  | open = to do + submitted. Default: everything but dismissed. |
| `kind` | `force-index` \| `outreach` \| `ignore` \| `reclaim` |  |  |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |

### `link_spend`

What links cost and what is working now, for every client at once (the app's Link spend screen): per client and per vendor, for this month, the last 3 or 12 months, or all time (by the month a link is planned for). For each: links bought, committed (ordered or later, price plus fees), paid (a paid date is recorded), unpaid, links verified now (last check found them live, dofollow, on the planned page), lost or wrong-target, and cost per verified link two ways (all-in: every committed dollar ÷ verified links; verified-only). Money is per currency, never added across currencies. Cancelled and not-yet-ordered links are not spend. Read-only; record_cost and update_link_plan_item change the numbers.

| Field | Type | Required | Description |
|---|---|---|---|
| `range` | `month` \| `3m` \| `12m` \| `all` |  | Default 3m. |
| `by` | `client` \| `vendor` \| `both` |  | Default both. |
| `project` | string |  | Only this client (its vendors, its months). Omit for the fleet. |

### `list_costs`

What cost something in a month or a range of months, typed (entered) and counted by RankLens (measured), each with its vendor, category, client and amount; filter by category, vendor, project or source, and group by category, vendor, client or month. Money is per currency, never added across currencies. A shared cost has no client. With ledger: true it lists the ledger LINES instead (every cost that was entered, voided ones too, with their ids, for update_cost).

| Field | Type | Required | Description |
|---|---|---|---|
| `month` | string |  | One month. Default: this month. |
| `from` | string |  | yyyy-mm |
| `to` | string |  | yyyy-mm |
| `category` | `data-apis` \| `seo-tools` \| `hosting` \| `ai` \| `publishing` \| `links` \| `other` |  | data-apis (DataForSEO, Serper…), seo-tools (Ahrefs, Semrush, Mangools…), hosting (Hostinger, Cloudflare…), ai (Claude / Anthropic…), publishing (CloudPush platforms…), links (bought links), other (people and the rest). |
| `vendor` | string |  |  |
| `project` | string |  | One client's costs; 'shared' for the shared ones. |
| `source` | `entered` \| `measured` |  |  |
| `groupBy` | `category` \| `vendor` \| `client` \| `month` |  |  |
| `ledger` | boolean |  | List the ledger lines (ids, recurring runs, voided ones) instead of a month's costs. |

### `cost_report`

One month's costs: the total, measured against entered, by category, vendor and client (each client's own costs plus its share of the shared ones, split evenly across the clients active that month), DataForSEO split by feature (rank checks, map pack, grids, AI…), against last month, the 12-month trend, and money saved against the comparison tools as a RANGE (never an exact figure). The same numbers as the Costs screen and the CEO report's 'Costs and savings' section. Also `apiUsage`: each client's Ahrefs units, Mangools backlink rows and Semrush units for the month (units, never dollars; see api_usage for the uses behind them). Internal: never put it in a client's report. A month in progress says so.

| Field | Type | Required | Description |
|---|---|---|---|
| `month` | string |  | Default: this month. |
| `includeItems` | boolean |  | Include every item of the month (default false). |

### `api_usage`

How much of the Ahrefs, Mangools and Semrush plans each client used in a month: Ahrefs API units, Mangools backlink rows and Semrush API units (never converted to dollars), by client and by feature (backlinks pull, Domains traffic, keyword difficulty, keyword gap, top pages, authority history, broken backlinks, the monthly re-pulls), with what DataForSEO charged the client beside them, and this month across all clients. Ask 'how many Ahrefs units did <client> use this month' here. Give `project`, `source` or `feature` to also list the logged uses behind the numbers (newest first). A figure marked estimated is the price list's, with nothing read back. Nothing here spends anything.

| Field | Type | Required | Description |
|---|---|---|---|
| `month` | string |  | Default: this month. |
| `project` | string |  | One client; omit for all clients and the across-clients total. 'agency' is the uses that belong to no client. |
| `source` | `ahrefs` \| `mangools` \| `semrush` |  | One API: ahrefs, mangools or semrush. |
| `feature` | string |  | One feature: backlinks-pull, backlinks-monthly, domain-traffic, keyword-difficulty, keyword-gap, top-pages, authority, authority-monthly, broken-backlinks. |
| `uses` | boolean |  | List the logged uses behind the numbers (implied by any filter). Default false. |
| `limit` | integer |  | Uses to list (default 100). |

### `dataforseo_spend`

What DataForSEO CHARGED for a month (its own `cost` on every answer), next to what RankLens expected from the list price, and the account balance read before and after each run. By client (with what its switches should cost a month), by feature and by who asked (schedule, a person in the app, Claude through the MCP with the tool's name, LinkMap asking RankLens, or LinkMap's own calls it reported). Red flags: a call or run charged over expected by more than 10% (and $0.0005); a run whose balance fell more than $0.002 beyond what its calls charged; a day with more than $0.01 unexplained (money that left the account that no call accounts for: another tool or a script on the same login; shown by the hour); a client's month over its plan by more than 15%. Give `client`, `feature`, `source` or `flaggedOnly` to also list the calls behind the numbers (newest first). Nothing here spends money. Months before the ledger began have the counted expected figure only.

| Field | Type | Required | Description |
|---|---|---|---|
| `month` | string |  | Default: this month. |
| `project` | string |  | One client; omit for all (and for the account-wide numbers). |
| `feature` | string |  | One feature: google-check, map-pack, local-finder, map-grid, ai-questions, ai-keyword, ai-overview, volumes, screenshots, gbp-read, backlinks-pull, shops-nearby, index-check… |
| `source` | `schedule` \| `person` \| `claude-mcp` \| `linkmap-request` \| `linkmap-reported` |  | Who asked: schedule, person, claude-mcp, linkmap-request, linkmap-reported. |
| `flaggedOnly` | boolean |  | Only the calls charged over expected. |
| `calls` | boolean |  | List the calls behind the numbers (implied by any filter). Default false. |
| `limit` | integer |  | Calls to list (default 100). |

### `dataforseo_runs`

Each run (a scheduler pass, a Check now, a map grid scan, a keyword-volume pull, an AI pass, an MCP tool) with the DataForSEO account balance read just before its first paid call and just after it, the drop, what its calls charged, what was expected, and its red flag. A run marked shared overlapped another run's calls, so its balance drop is not judged. Newest first. Nothing here spends money.

| Field | Type | Required | Description |
|---|---|---|---|
| `month` | string |  | Default: this month. |
| `project` | string |  | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `source` | `schedule` \| `person` \| `claude-mcp` \| `linkmap-request` \| `linkmap-reported` |  |  |
| `flaggedOnly` | boolean |  | Only runs with a red flag. |
| `limit` | integer |  |  |

### `cost_comparison`

The table of tools RankLens and CloudPush stand in for (BrightLocal, Local Falcon, an AI visibility tool, a rank tracker, AgencyAnalytics, and any CloudPush rows): how each is priced, its price, where it came from and the day it was checked, and which of our costs stand against it. Also the month's saving as a range. The seeded prices are from review sites (research of 2026-10-09), not the vendors' pages: check them before relying on them.

| Field | Type | Required | Description |
|---|---|---|---|
| `month` | string |  | The month to work the saving out for. Default: this month. |

### `list_platforms`

The fixed list of cloud platforms CloudPush publishes every client on (seeded with AWS, Azure, DigitalOcean, Vultr, Wasabi, Linode, Oracle, Backblaze, Bunny, IBM, OVHcloud, UpCloud, Scaleway and Netlify), with how many amounts each holds. A retired platform stays on the list, with its history. The amounts differ per client and per month: see platform_costs and set_platform_costs.

_No input._

### `platform_costs`

The month's client × platform grid: for each active client the amount entered on each platform (a platform with nothing entered is simply absent: 'not entered' is never $0), the shared row (a bill that is not per client), the totals per client and per platform and for the month, 'N of M entered', and what is missing, by platform. Use it to see what is left to fill before set_platform_costs. Money is per currency, never added across currencies.

| Field | Type | Required | Description |
|---|---|---|---|
| `month` | string | yes | The month to read (yyyy-mm). Not a month that has not started. |
| `platform` | string |  | Only this platform (id or name). |
| `missingNames` | integer |  | How many client names to list per platform under `missing` (default 40). |

### `market_share`

Read-only, nothing is called or spent. The Market overview frozen once a month (server-side, kept for good, backed up): per market (a service in an area) the client's reading in each place (Google results, map pack, map grid, AI answers, Google's AI Overview: `value` 0..1, `label`, `leader` = who leads there, `youLead`), the market's `share` (0..100: the mean of the measured places; null when fewer than 2 are measured), an `overall` share (markets weighted by searches a month), and what was `notMeasured` (never a zero; with what switching a place on costs). `view` is the same with each change against the month before: `move` is up, down, same or first (no history). It is what the monthly client report's "Your share of the market" section sends (client_report: `report.marketShare`). `kind`: final = the month's end, frozen; sofar = the month still running; unavailable = nothing stored to rebuild it from (`note` says why); `backfilled` = rebuilt later from stored data. Default month: the one running. A past month that was never stored says so (`stored: false`): its snapshot is rebuilt from stored data only, by the owner's Run on the Market page.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | The month (yyyy-mm); default the month running (read now, "so far"). |
| `view` | boolean |  | Return `view` (each change against the month before) instead of the raw snapshot (default true; false returns the snapshot). |

### `market_overview`

Read-only, nothing is called or spent. A market is one intent in one area ("ppf in Naples"); each is read in five places: Google results (position-weighted share of #1's clicks), the map pack (top 3), the map grid (share of points in the top 3), AI answers (named in N of M answers) and Google's AI Overview. Every cell says where its check was made from, how many samples it is made of, and is `off` ("not measured") rather than 0 when nothing was read. Also: `coverage` (which places are measured, the cadence, the last reading, what switching one on costs a month and the tool that does it), `competitors` (one row per competitor across the places, `chosen` flagged, chosen ones that rank nowhere), `causes` (why the client is losing: LinkMap's findings, cannibalisation, the AI sources the client isn't on, the backlink gap, the profile gap), `moves` (ranked by gain per cost; `gain.basis` is "estimate" until what_works has 5 measured changes of that kind; never a disavow) and `timeline` (per market, the five places over time with every change marked). `sections` trims the answer (default: all but the timeline, which is long). Patterns, not proof.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `sections` | `coverage` \| `markets` \| `competitors` \| `causes` \| `moves` \| `timeline`[] |  | Which parts to return (default: coverage, markets, competitors, causes, moves). |
| `market` | string |  | One market's id ("ppf\|naples"): only its row, its timeline, and the causes and moves that touch it. |

### `competitor_map`

Read-only, nothing is called or spent. Competitors grouped by SERVICE (Ceramic coating, PPF, Window tinting...): a competitor in all three shows in all three. Each competitor is one entity (its domain, its map listing and its name in AI answers merged) with a footprint over service × place: Google results, map pack, map grid, AI answers to the questions, AI answers to the keyword typed as-is, and Google's AI Overview. A cell says whether it BEATS the client there (an organic or map position above the client's, a bigger share of grid points, a higher rate of AI answers), or says nothing (null) when the client is not measured in that place. `threat` is the number of service × place cells where it beats the client; the list is sorted by it, the biggest first. `tags` are the chips ("PPF · AI 6/16", "Window tinting · Map 35%", "Ceramic coating · Google #1"). `why` says, per service, why it wins: sites linking to it, the pages of its own that rank, its Business Profile (categories, reviews), the sites AI cites it from. `services` lists each service's markets, the client's own best cell per place, and the competitors in it in threat order. `service` narrows to one service, `competitor` to one (name or domain). Patterns, not proof.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `service` | string |  | One service ("PPF", "Ceramic coating"): only its group and the competitors that show in it. |
| `competitor` | string |  | One competitor's name or domain. |
| `limit` | integer |  | The most competitors to return (default 25, the biggest threat first). |

### `recommend_competitors`

Read-only, nothing is called, spent or chosen. For each of the client's services (and "All services"): the businesses that KEEP showing up across the service's tracked keywords, wherever a customer looks: Google's top 10, the 3-pack, Google Maps' top 10, the map grid (top 3 at 20% or more of a scan's points; imported BrightLocal scans count, labelled) and the AI answers. Not a fixed top 5 of one keyword: the count is whatever the scores break at (at least 3, at most 12), and the next few are `alsoSeen`. Each keyword counts by its weight (main ★ x3, money x2, high priority x1.5, times a damped log of its searches when known), each place by its own (Google 1.0, 3-pack 1.0, Maps 0.8, grid 0.8, AI 0.6); a place not measured for the service is left out, never counted as zero. The score also gets a smaller bonus where the business ranks ABOVE the client and a little for holding its place across the last checks. Directories and social sites are left out; national brands with a local page are marked (`national`), not dropped; the client itself is never listed. Every row has `reasons` in plain words ("In Google's top 10 for 7 of 9 Window Tinting keywords (★ 3 of 3), in the 3-pack on 5, ahead of you on 4, named by AI in 3 of 16 answers"), its place counts, its `domain` and Google listing `cid` (what set_keyword_competitors and set_keyword_map_competitors take), and whether it is already `chosen` (`seldom`: chosen but no longer recurring, `gone`: in no stored check). `chosenNotRecurring` lists the chosen ones that are not recommended now. The OWNER picks: show these to the user and agree the choice before set_keyword_competitors. `place` keeps only the businesses seen in that place, the most-seen first. suggest_competitors (one keyword's top 10) is unchanged.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `service` | string |  | One service ("Window Tinting", "PPF"; as list_services names it). Omit for every service and "All services". |
| `place` | `google` \| `pack` \| `maps` \| `grid` \| `ai` |  | Only the businesses seen in this place: google, pack (the 3-pack), maps, grid or ai. |

### `market_fleet`

Read-only. One row per client that has tracked keywords: how many markets it has, how many are won / close / lost / not measured, per service, and how many markets became won or stopped being won in the last 7 days. `coverage` counts the five places that are measured, partly measured or off. The morning check across all clients; open one with market_overview.

_No input._

### `profile_visits`

Read-only. Visits and leads that came from the client's Google Business Profile website link, this period against the one before (the change as a percentage), and the pages those visits land on. It works only when the profile's website link is tagged (?utm_source=GBP&utm_medium=organic); an untagged link makes its visits look like ordinary Google search. When no tagged visit has ever been seen, the answer says so and gives the exact link to put on the profile. Business Profile calls and direction requests are not here (a different Google API). Uses the same numbers as the Business Profile screen.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | First day, yyyy-mm-dd (the property's own days). Default: 28 days ending at the last stored day. |
| `end` | string |  | Last day, yyyy-mm-dd. |

### `ai_visits`

Read-only. Real visits and leads from each AI assistant (ChatGPT, Perplexity, Gemini, Copilot, Claude, Meta AI, DeepSeek, Grok...) as Google Analytics saw them, this period against the one before, and the pages they land on. These are people who clicked a link in an answer: the AI answer checks (ai_visibility) say whether the client is mentioned, this says whether anyone came. Small numbers are normal; say so plainly rather than inflating them.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | First day, yyyy-mm-dd (the property's own days). Default: 28 days ending at the last stored day. |
| `end` | string |  | Last day, yyyy-mm-dd. |

### `link_visitors`

Read-only. The websites that sent visitors to the client in the period (referral visits grouped by the linking site, www. and m. folded together), each with visits, leads, the first and last day a visit came. Pass `links` (a linking domain and, for a bought or placed link, the day it went live) to get, per link, whether it sent anyone since it went live and how many visits: a link that sent nobody is not proof it is worthless (most links are for ranking, not traffic), only that no one clicked it. Pass `start` at or before the earliest go-live day. The visits are Google Analytics' referral source host matched to the linking domain; a subdomain of the linking site counts, a different site never does.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | First day, yyyy-mm-dd (the property's own days). Default: 28 days ending at the last stored day. |
| `end` | string |  | Last day, yyyy-mm-dd. |
| `links` | { domain: string, since?: string }[] |  |  |
| `top` | integer |  | How many sending sites to list (default 30). |

### `tracking_health`

Read-only. Is Analytics tracking this client properly: the tag seen in the last 2 days, key events set in Google Analytics, lead events firing, hosts seen that are not the client's (booking pages, staging, spam), self-referrals, the Business Profile link tagged, and the last read. Each check says OK, or what to do in plain words (the exact link for the profile). Leave `project` out for one line per connected client with its open fixes. Changing GA4 settings is for the owner's team: these checks only tell them what to change.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `tracking_health_check`

Read-only, nothing is called or spent: it reads what RankLens has stored. The server works it out once a day and when asked (kept 5 minutes). For each client, over its TRACKED keywords only (retired and filed ones are ignored; a check switched off on purpose is not a failure): `stale` = a keyword with no good Google, Google Maps or Local Finder result newer than its cadence plus slack (a day, or twice the cadence for weekly and slower; a keyword tracked less than a day with no check yet is new, not stale; a keyword with no readable location is listed as such); `failing` = checks that keep erroring (the same list as rank_schedule's preview `failing`: a failed check is retried a day later, a week after three failures); `scheduler` = the rank scheduler or the AI scheduler has not finished a run in over an hour (not per client: every client shows it); `grid-gave-up` = scheduled map grid keywords that stopped after two failed scans in a row (scan by hand to start again); `pass-failing` = Business Profile reads, search volumes or AI posting that keep failing, or the last scheduled Google / Maps / Finder / grid pass failing whole. Each item has a `severity` (warn or bad), a plain-sentence `summary` ("9 keywords have no Google Maps result in 3 days: ppf fresno, ..."), the `keywords`, when it began (`since`) and a `detail`. A client is `level` ok, warn or bad. project: a client (name, domain or id), or "all" (the default) for every client that has a problem. Use it before trusting a rank change (a quiet keyword is not a ranking drop) and as the morning check; then fix the cause (set_rank_schedule, set_maps_schedule, a keyword's location, a hand scan) with the owner's say-so.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | A client, or "all" (default): every client, listing only those with a problem. |

### `list_site_pages`

A client's pages: the sitemap inventory (with page kind: home, service, location, blog, blogpost …, and whether the kind was confirmed) and the Services mapping (service → page URL, target keywords). Filter by kind.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `kind` | string |  | e.g. service, location, blogpost |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |

### `redirect_results`

Redirect traces RankLens has run for URLs on the client's domain: each hop, final URL and status, loops and errors.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `onlyProblems` | boolean |  | Only chains, loops, errors and non-200 finals. |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |

### `verification_results`

Checks RankLens ran on this client's backlinks: page indexed (SERP), link still on page (fetch), with method and date. Newest first.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `kind` | string |  |  |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |

### `intake_answers`

What the client wrote in their intake form, verbatim, by section.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `section` | string |  |  |

### `profile_entries`

The client's (and owner's) profiles on other platforms: status, URL, whether the bio links to the site, whether it is in the live schema sameAs, last verified.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `quarantine`

Referring domains the app quarantines as spam for this client, and why: the operator's global override, their toxic verdict, or Ahrefs' spam flag. Also lists domains the operator marked clean (overriding Ahrefs). The same rule as Backlinks → Spam.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |

### `alerts`

What needs attention, across every tracked client or one: clicks or impressions down last week against the four weeks before, top-10 keywords that slipped 5+ places or vanished, pages that lost half their clicks, clicks up 30%+ (a win to tell the client), and Search Console syncs that are failing or stale. Also what DataForSEO charged over what RankLens expected, money that left the account that no call explains, and a client over what its switches should cost (source "dataforseo-spend"). Also the paid links and PR placements that need a look (source "placement"): a link that is gone or no longer dofollow, pointing somewhere else, or with a changed anchor, from the server's weekly re-check (a missing link is confirmed by a second look before it is raised). Worst first. Search Console alerts are worked out on the server from the lifetime GSC store, cached 30 minutes unless fresh.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | One client; omit for all. |
| `severity` | `high` \| `medium` \| `low` \| `good` |  | Only this severity. good = wins. |
| `fresh` | boolean |  | Rebuild now instead of using the 30-minute cache. |

### `fleet_overview`

Every client on one page: 28-day clicks / impressions / position vs the previous 28 days (lifetime GSC store), open issues by severity, open and overdue work items, last activity date, and this month's link budget used. Sorted by what needs attention.

| Field | Type | Required | Description |
|---|---|---|---|
| `end` | string |  | Last day of the 28-day window. Default: 3 days ago, as the Portfolio page (Search Console lags). |
| `sort` | `attention` \| `clicks` \| `change` \| `name` |  |  |

### `list_activity`

Every record Claude created or changed through this MCP: when, the record, what changed (readable before → after) and the screen in RankLens that shows it. One client or all; filter by since and type. Changes made before the server's change log existed (2026-09-25) are listed from the records themselves, without field-level changes.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string \| `all` |  | A client, or "all" (default). |
| `since` | string |  | YYYY-MM-DD or an ISO date-time: only activity at or after it. |
| `type` | `workItem` \| `issue` \| `gamePlanItem` \| `trackedKeyword` \| `serpCheck` \| `linkPlanItem` \| `linkBudget` \| `playbook` \| `annotation` \| `linkVendor` \| `project` \| `competitorImport` \| `domainFlag` \| `linkVerdict` |  | Only one kind of record. |
| `limit` | integer |  | Default 100. |

### `get_pr_release`

One release, everything in one call: status, version and lock, headline, subheadline, dateline, the plain text (body), the editor's HTML (bodyHtml; a release written before the editor reads as paragraphs), boilerplate, media contact, target keyword and service / city focus, the fact check, the distribution, and the OUTLINE: every block of the text with an id (p1, h1, list1, table1, image1, gbp1, youtube1, directions1, nap1, about1, contact1, cta1, faq1, pullquote1…), every link with an id (link1…) and its anchor, target, rel, new tab and anchor type, and every picture (file id, alt text, caption, credit, licence, size, alignment, featured). Also the CHECKS the editor shows: word count, links against the usual limit of 3, alt text, picture size, a link to the client's site, phone and details block against the client record, anchor mix, similarity to earlier copy, fact check; with checkLinks: true the server also asks each link's address (free). The ids are the nth thing of its kind, in order: after a change they are renumbered, so read them from the answer of the last write. Change a draft with update_pr_release (fields, bodyHtml, edits, blocks).

| Field | Type | Required | Description |
|---|---|---|---|
| `releaseId` | string | yes |  |
| `checkLinks` | boolean |  | Also ask each link's address (free, a few seconds). |

### `list_pr_releases`

A client's press releases, version by version: status, headline, fact check, approval, distribution, the links and pictures (rel, alt text, caption, credit, size, featured), the target keyword and service / city focus, and how many placements each has. Newest month first. The copy itself (body text, bodyHtml, boilerplate, contact) is added when you pass releaseId or copy: true; bodyHtml is what the editor shows, and a release written before the editor reads as paragraphs of its text.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | yyyy-mm |
| `releaseId` | string |  | One release, with its copy. |
| `copy` | boolean |  | Include every shown release's copy (long). |

### `pr_syndication_report`

Where a client's month of press release was published: TOTAL placements beside INDEPENDENT SOURCES (placements grouped into networks: same site; the same distribution partner, whatever the dates; the same page template in the same week; placements with no partner that aren't organic count as one source). Live = the page is up and carries the link on a host whose status codes can be trusted; 'live-unverified' = the link is there but the host answers 200 to anything (the control test), so it is not counted live; 'suspect-soft-404' = no link on such a host. Lists each placement with status code, control test, target, indexed status ("unknown" unless a check said otherwise), first seen, last checked and network, and warns about placements with no recorded partner.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | Default: the client's latest month with placements. |

### `get_project`

Read-only. The client's record: name, domain, notes, industry, project start date, the business facts (legal and Google name, address, phone, email, hours, map point, price range, service radius, description, logo) and the owner (name, role, bio, photo), the brand and service terms, cities, competitor names, the Local grid's places, AI aliases, and the URL exclusions, plus 'missing': what is still empty that the site's schema and the reports need. Source: the project record in the hosted vault, with its last-changed date and who changed it. Search Console shows the property only; it is connected by the user. The owner's date of birth and gender are recorded by the app and never returned.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `onboarding_status`

Read-only, free. READ THIS FIRST when onboarding or continuing a client. Returns whether tracking is ready (all required items done) and the 14 items, each done | missing | waiting_first_data | not_needed with one plain line and what it costs a month as set: Search Console, start date and baseline, shop pin, services and Core, Google rankings, Google Maps, city keywords (not_needed when the site has no location pages), competitors, map grid, Business Profile, AI visibility, AI per keyword, demand (volumes), Google Analytics (recommended, not required). Measured from stored data, never ticked by hand: 'switched on' is not enough, a first stored result is required. `missing` is what to do next. `locked` is true while tracking is not ready and Kalraj has not unlocked the client: then Monthly PR, the Link Plan, placement kits and website, Business Profile and link work in the Work Plan are refused (create_pr_release, approve_pr_release, create_link_plan_item, create_placement_kit, create_work_item and bulk_create_work_items for those kinds, apply_playbook, apply_linkmap_decision). Setup, research, reports, imports and urgent fixes stay open. Also returns the pipeline `phase` (0 to 12) with each phase's status, the ten `gates` (Kalraj's decisions: who, when, what), the onboarding `profile` last applied (which, by whom, when; null when none), the map grid `gridSizing` per service (the size it settled on and why) and the override if Kalraj unlocked the client.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `city_keyword_candidates`

ONE call per client instead of one keywords_for_page call per location page and a hand filter. For each city the client has a location page for: the stored Search Console queries that NAME that city and a service of the client's, with 5 or more impressions over ALL the stored days (start defaults to the first stored day: read gsc_status; pass start to narrow). Dropped, and counted with a few examples so you can see what the rules removed: brand searches, competitors' names, other cities (they belong on their own page, or this client has none) and near-me queries that name no city. HOME AND OFFICE QUERIES (residential, commercial, home, house, building, office, storefront, apartment) are a real service for some clients (home and office tint): they are KEPT in `cities` (flagged homeOffice: true) when the client offers it (its services, serviceTerms or industry say home, residential, commercial, office, flat glass or architectural film; `rules.offersHomeOffice` says which) and otherwise returned in the separate `homeAndOffice` group, per city, flagged for Kalraj, never dropped and never filed or tracked by the pipeline until he says so. excludeWords overrides all of that: pass it and those words drop a query as before ([] keeps every query, no flag). Each candidate carries: service, targetPage (the city's own service page when it has one, else its city page), onRoster (null, or its state: tracking, filed or retired, and its target page), rankingPage and wrongPage (Google shows another page of the site for it than the target: the fix is on the page, not a new target), impressions, clicks, average position. Location pages whose city cannot be read are listed as unplaced. Read-only: nothing is filed or tracked. To file the ones the owner approves: add_tracked_keywords with tier supporting, priority low, tags [service, "location"], location the city, targetPage the candidate's, track false; then qualify_keywords for the live check, then apply.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | Default: the first day Search Console data is stored for this client (all stored days). |
| `end` | string |  | Default: the last stored day. |
| `minImpressions` | integer |  | Impressions over the range a query needs. Default 5. |
| `city` | string |  | Only this city. |
| `excludeWords` | string[] |  | Words that drop a query. Left out: the home and office rule (residential, commercial, home, house, building, office, storefront, apartment: kept when the client offers home or office work, else held in homeAndOffice). Pass the words to drop them whatever the client offers; [] keeps every query. |
| `includeOnRoster` | boolean |  | false: leave out the candidates already on the roster. Default true (they are flagged). |

### `positions_table`

ONE call instead of one serp_snapshot per keyword. For a list of keywords (default: every tracked keyword), each device: the position of the client in the newest STORED Google check (organic, where the check was read to), the page that ranks, and the map pack (the Businesses box on Google: #2, not in pack, or no pack shown), with the check's date and place. Read-only and free: it never runs a check (qualify_keywords and run_serp_check buy them). Rows are arrays under `columns`, so 200 rows stay small. A keyword with no stored check on a device says so: position "no check". 'not in top N' means looked for and not found in the N results read (N = the check's depth), never missing data. Google Maps rank is in list_tracked_keywords (mapsPosition); this is the Google results page. keywords may include keywords that are only filed, or not on the roster at all.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keywords` | string[] |  | Default: every tracked keyword (state tracking). Or name the keywords. |
| `devices` | `desktop` \| `mobile` \| `both` |  | "both" (default), "desktop" (a computer) or "mobile" (a phone). |
| `state` | `tracking` \| `filed` \| `retired` \| `all` |  | Which roster keywords when keywords is not given. Default tracking. |
| `includeSetAside` | boolean |  | Also read Google checks that were SET ASIDE (kept but left out of every number: a broken check). Default false: the newest check that still counts answers. |

### `tracking_cost_summary`

ONE read instead of the cost split over many calls: every paid switch of the client with its cost over 30 days, and the total. Google rankings, Google Maps rank, More businesses rank, Map grid, Keyword volumes, Report screenshots (the Tracking setup screen's total), Business Profile tracking, the review race and posts-and-photos reads, AI visibility (Core, starred daily, discovery, sentiment as set), AI for each keyword, All shops nearby, and competitor backlink pulls (DataForSEO is dollars; Ahrefs, Semrush and Mangools are units and stay units, never added to the dollars). Each line comes from the function that switch's own screen uses, for the client's settings and tracked keywords as they are now, so it matches the screens (and onboarding_status's monthly costs) to the cent; totalUsd is the sum of the lines as shown (each to the cent), totalExact the same before rounding. A switch that is off has no line. Say the total to the owner before any switch is turned on; read it back after. Read-only and free.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `onboarding_next`

Read-only, free. READ THIS FIRST when onboarding or continuing a client; after every phase and every gate answer, call it again. From onboarding_status and the stored data it returns: the phase (0 to 12) and what is done (a phase is done when its data is there or a session recorded it done); `actions`: the exact calls to make now, in order, with their arguments (kind read | write | dry-run: free; paid: the confirm call, never before Kalraj's yes to the cost shown; `fill` names the arguments you work out yourself); `gate`: when a decision is Kalraj's, the ONE question to ask him, the free `bring` calls that give it its evidence, what to show him, the price he is saying yes to, the `record` call (onboarding_set, by: Kalraj) and the `ifYes` calls to make after his answer; `needsKalraj`: what only he can do (connect Search Console, confirm the shop pin); `nextPaid`: the price of the next paid step (read from the tools' own dry runs); `recordWhenDone`: the onboarding_set call that records the phase done; `outside`: steps outside RankLens (the live site, the client's hub files). It never spends, writes or unlocks anything. A restarted session resumes exactly where the stored state says.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `build_ai_prompts`

Read-only and free: nothing is saved or sent. Drafts the hand-written pattern Kalraj uses instead of the mechanical suggestions: 16 prompts, 6 best / who to hire (3 in the home city for the Core services, 3 asking who to hire in the other cities served), 3 cost, 3 near me, 2 compare (service against service, brand against brand), 2 brand (about the client by name; not counted in share of voice), with the 5 highest-value starred (run daily). Built from the client's Core services (the first three), its home city and the cities it serves, the brands its services use and the competitors chosen for it; it also fills the aliases (the names that count as the client and as each competitor). Returns the prompts with why each is there, the mix, the aliases it would add, what it was built from and what was missing. Show the draft to Kalraj; on his yes save it with set_ai_prompts (use `saveWith`: the prompts, and `aliases`). It never switches AI tracking on.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `pinned_links`

Read-only. The links pinned at the top of the client's page (Client → Pinned links): Google Drive folders of GBP photos, docs, sheets, videos, any page the owner keeps going back to. Each: name, url, kind (folder, photos, doc, sheet, video, site, other), note, when and by whom it was added. Look here first when the owner asks for a client's photos, files or folders ("the coating photos"). includeUnpinned adds the ones taken off the row (kept, never deleted).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `includeUnpinned` | boolean |  |  |

### `pin_link`

Write (dryRun: true first, show the owner, run it only on their yes). action add: pins a link (name and url; kind is guessed from the address when left out: a Drive folder is a folder, a Google Doc a document…). action edit: changes a link's name, url, kind or note (id from pinned_links). action unpin: takes it off the row; it is kept and can be pinned again (action repin). Nothing is deleted. A url already pinned is refused, and so is a 31st pinned link.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `action` | `add` \| `edit` \| `unpin` \| `repin` | yes |  |
| `id` | string |  | The link's id (edit, unpin, repin). |
| `name` | string |  |  |
| `url` | string |  |  |
| `kind` | `folder` \| `photos` \| `doc` \| `sheet` \| `video` \| `site` \| `other` |  |  |
| `note` | string |  |  |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |

### `listing_vs_saved`

Read-only, free. The opening hours and primary category Google shows on the client's own listing (found in the newest Google Maps checks by its confirmed listing id, website or profile name) next to what the client's record saves: hours day by day ('09:00–17:00', 'Closed', '—' for nothing), which days differ, and whether the category differs. Also the additional categories saved and the categories nearby businesses use (suggestions). When something differs, show the user both and ask which is right before fill_from_listing: Google's listing can be wrong too. Empty when the client has no Google Maps checks (set_maps_schedule) or its listing is in none of them.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `category_by_search`

Read-only, free. Google Maps shows a business under the category that fits the search, chosen from its primary and additional categories (NVS Customs: 'Window tinting service' on tint searches, 'Car detailing service' on PPF ones). For each tracked keyword, from its newest good Google Maps check: the category Google showed for the client (and its rank), whether that category fits the keyword's service, the categories the top 3 and top 10 businesses showed (counted), and the gap: a category most of the top 5 rivals show on that search that the client does not list at all (not on any check's listing row, not saved on its Business Profile), with the count ('4 of the top 5') and the rivals' names. Grouped by service, with plain-words `findings`, each carrying its evidence. EVIDENCE, never a decision: the owner changes the profile and RankLens never does. A keyword with no Google Maps check says so (set_maps_schedule, the user agrees the cost); one the client is not in claims nothing. Pass `service` (the client's service name or 'PPF', 'Window tinting', any case) to narrow.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `service` | string |  | Only this service's keywords: the client's service name or Market's label ('PPF', 'Window tinting'), any case. |

### `fill_from_listing`

Write (dryRun: true first, show the user, run it only on their yes). Copies what the client's own Google listing shows (read free from the newest Google Maps checks) into its record: `hours` (the whole week) and/or `primaryCategory`. Nothing saved yet: filled. Already the same: nothing to do. Saved and DIFFERENT: refused, with the day-by-day comparison, unless replaceDifferent: true, which is only for after the user has seen that comparison and said Google's is right. The result shows before → after.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `fields` | `hours` \| `primaryCategory`[] |  | What to fill (default both): "hours", "primaryCategory". |
| `replaceDifferent` | boolean |  | Replace saved values that differ from Google's. Only after the user saw listing_vs_saved and chose Google's. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `evidence` | string |  | What this is based on: a vault file path, a URL, or a short note. |

### `gsc_status`

Read-only. For each client: is Search Console connected (a property set by the user), is it being synced, the last sync time, how far the stored data goes, how many days of history are still missing, the last error and whether a sync is running now. state is worked out here: error, behind (stored data more than 5 days old), waiting for first sync, syncing, stopped (connected but sync switched off, data kept), ok, not connected. Also says whether Google itself is connected (nothing syncs without it) and lists clients the store does not know yet. Source: the server's Search Console store and fetcher, read just now. Worst first. Pass project for one client.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | One client; omit for all. |

### `gsc_devices`

Read-only. Clicks, impressions, CTR and average position by device for one client and one date range, from the lifetime Search Console store (the client must be connected and synced). Mobile, desktop and tablet. The range and what is stored are echoed, so 'no data for these dates' reads differently from 'nothing fetched yet'.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | YYYY-MM-DD. Default: 28 days before end. |
| `end` | string |  | YYYY-MM-DD. Default: the last day with data. |

### `gsc_countries`

Read-only. Clicks, impressions, CTR and average position by country for one client and one date range, from the lifetime Search Console store (the client must be connected and synced). Country codes as Google reports them. The range and what is stored are echoed, so 'no data for these dates' reads differently from 'nothing fetched yet'.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | YYYY-MM-DD. Default: 28 days before end. |
| `end` | string |  | YYYY-MM-DD. Default: the last day with data. |

### `ga4_status`

Read-only. Whether Google is connected WITH the Analytics permission, and per client: connected to a GA4 property or not (only the owner connects one), the property and its time zone, the first and last stored day (storedFrom is the start to pass for 'read all stored days'), how many days are still to fetch, when the server last fetched, the last error in plain words, the quota left, and which events count as leads. state: not connected, waiting for first fetch, fetching, error, behind, ok. Worst first. Pass project for one client.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | One client; omit for all. |

### `ga4_properties`

Read-only. The GA4 properties the connected Google login can see, each with its website address(es) and, where the address matches a client's domain, that client; and which clients already use it. Use it before connect_ga4_property to suggest a property to the owner. A property missing here means the login has no Viewer access to it: the team adds the connected Google account as Viewer on the client's Google Analytics.

_No input._

### `connect_ga4_property`

ONLY when the owner has asked for it, and ONLY with their explicit permission. Without confirm (the default) it changes nothing: it shows the client, its current property, the proposed one (name, time zone, key events, the site on it, how far back its history goes) and any warning, and — with no property given — the properties that match the client's domain. Show that to the owner and ask. Only after they say yes, call again with confirm: true: it connects the client, and the server then fetches ALL the property's history in the background, then daily. Refused while Google is not connected or Analytics is not granted, for a property the login cannot see (it needs Viewer access), one another client uses, or one that would mix a stored history with another property.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `property` | string |  | The GA4 property number (digits), as ga4_properties lists it. Omit to see the candidates. |
| `confirm` | boolean |  | true only after the owner said yes to this exact client and property. Default false: preview only. |

### `set_lead_events`

ONLY when the owner has asked for it, and ONLY with their explicit permission. A lead is a GA4 event the owner counts as one (click_call, form_submit, generate_lead, a booking). leadEvents: a list of event names, or null for 'the property's key events' (the default). Without confirm (the default) it changes nothing: it shows the effect over the last 90 days (leads now vs after) and any warning. Only after the owner's yes, call again with confirm: true. Every past number follows the change, because leads are worked out when read. Only key events and call/form/quote/booking-like events are stored, so an event the property has not marked as a key event and that does not look like a lead counts 0 (the warning says so).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `leadEvents` | string[] \| null | yes | GA4 event names, or null for the property's key events. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |
| `confirm` | boolean |  | true only after the owner said yes. Default false: preview only. |

### `ga4_summary`

Read-only. For one client and period: visits (GA4 sessions), stayed (share that engaged), leads (the client's lead events), lead rate, and the same for the period of equal length before it (compare, default on), with the change. Optional channel (google = visits from Google search, profile = Business Profile, ai, ...). Says when Analytics starts after the period starts, and which days are approximate. A client with no Analytics says so: never a zero.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | YYYY-MM-DD, the property's own day. Default: 28 days before end. For first picks or setup pass the first stored day (ga4_status storedFrom) to read ALL stored days. |
| `end` | string |  | YYYY-MM-DD. Default: the last stored day. |
| `channel` | `google` \| `profile` \| `otherSearch` \| `ai` \| `paid` \| `social` \| `email` \| `referral` \| `direct` \| `other` \| `all` |  | google (Google search), profile (Business Profile), otherSearch, ai (AI assistants), paid, social, email, referral, direct, other, all (default). |
| `compare` | boolean |  | Also the period before (default true). |

### `ga4_pages`

Read-only. A client's landing pages for a period with visits, stayed, leads and lead rate, most visits first (order: leads for most leads). channel: google gives 'visits from Google'. page: one page's row and its events (use the page as 'host/path', e.g. precisiontintga.com/ppf). Pages join Search Console pages by the same key (host/path, no www, no trailing slash, query dropped).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | YYYY-MM-DD, the property's own day. Default: 28 days before end. For first picks or setup pass the first stored day (ga4_status storedFrom) to read ALL stored days. |
| `end` | string |  | YYYY-MM-DD. Default: the last stored day. |
| `channel` | `google` \| `profile` \| `otherSearch` \| `ai` \| `paid` \| `social` \| `email` \| `referral` \| `direct` \| `other` \| `all` |  | google (Google search), profile (Business Profile), otherSearch, ai (AI assistants), paid, social, email, referral, direct, other, all (default). |
| `order` | `sessions` \| `leads` |  |  |
| `limit` | integer |  | Default 50. |
| `search` | string |  | Only pages whose address contains this. |
| `page` | string |  | One page as host/path. |

### `ga4_channels`

Read-only. Where a client's visits come from, for a period: Google search, Business Profile (a link tagged GBP/GMB), Other search, AI assistants (ChatGPT, Perplexity, Gemini, Copilot, Claude), Ads, Social, Email, Other websites, Direct, Other. Each with visits, share, stayed, leads and lead rate, and the period before (compare). detail: true adds the raw sources behind them (source / medium). Channels are decided from GA4's source and medium by RankLens's own rules.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | YYYY-MM-DD, the property's own day. Default: 28 days before end. For first picks or setup pass the first stored day (ga4_status storedFrom) to read ALL stored days. |
| `end` | string |  | YYYY-MM-DD. Default: the last stored day. |
| `detail` | boolean |  | Add the raw source / medium rows. |
| `compare` | boolean |  | Also the period before. |

### `ga4_leads`

Read-only. For one client and period: the leads (the client's lead events) in total and vs the period before, by channel, by landing page (the 10 with most), and by event. 'Leads' are events, not people. If the property has no key events and the owner chose none, leads read 0 and the answer says why.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | YYYY-MM-DD, the property's own day. Default: 28 days before end. For first picks or setup pass the first stored day (ga4_status storedFrom) to read ALL stored days. |
| `end` | string |  | YYYY-MM-DD. Default: the last stored day. |
| `channel` | `google` \| `profile` \| `otherSearch` \| `ai` \| `paid` \| `social` \| `email` \| `referral` \| `direct` \| `other` \| `all` |  | google (Google search), profile (Business Profile), otherSearch, ai (AI assistants), paid, social, email, referral, direct, other, all (default). |

### `ga4_cities`

Read-only. A client's visits by city (and region, country) for a period: visits, stayed and GA4 key events (lead events are not stored by city, so this is key events, not the client's chosen leads). Optional channel (google for 'visits from Google by city'). '(not set)' is left out.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `start` | string |  | YYYY-MM-DD, the property's own day. Default: 28 days before end. For first picks or setup pass the first stored day (ga4_status storedFrom) to read ALL stored days. |
| `end` | string |  | YYYY-MM-DD. Default: the last stored day. |
| `channel` | `google` \| `profile` \| `otherSearch` \| `ai` \| `paid` \| `social` \| `email` \| `referral` \| `direct` \| `other` \| `all` |  | google (Google search), profile (Business Profile), otherSearch, ai (AI assistants), paid, social, email, referral, direct, other, all (default). |
| `limit` | integer |  | Default 30. |

### `ga4_sync_now`

Write (dryRun: true shows what would happen). Starts a fetch for one client that is ALREADY connected (the owner connected its property); the server fetches in the background, so ask ga4_status a minute later. Costs nothing (Google's Analytics API is free; each property has a daily limit the server watches). Refused for a client with no property (only the owner connects it) and when Google is not connected with the Analytics permission.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `dryRun` | boolean |  | true: return the exact before/after without writing anything. Default false. |

### `site_integrity`

Read-only, free. The alarm on Today's Focus: Google is sending a client's site traffic for words that have nothing to do with the business (gambling, pharma, adult, or a large unexplained cluster), which is what an injected-spam compromise looks like in Search Console. Judged exactly as the app does (same word lists and thresholds) on the last 28 days of stored Search Console data, against the client's record: name, business facts, services, brands, cities and its site pages. With no project: every client with Search Console data, and ONLY the flagged ones are listed, each with the queries that triggered it and the pages serving them (page-level when the keyword-by-page data is stored); clients that could not be checked are listed apart, because silence is not 'clean'. With a project: that client's full result, clean or not. A flag is not proof: check the pages.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  | One client (always returns its result); omit to check every client and list only the flagged. |
| `start` | string |  | YYYY-MM-DD. Default: 28 days before end. |
| `end` | string |  | YYYY-MM-DD. Default: the last day with data. |

### `spend_status`

Read-only. What the server's spend guard has counted today (a Pacific-time day, America/Los_Angeles) for DataForSEO (dollars), Ahrefs (units) and AI-visibility runs (dollars, also inside the DataForSEO total), against the daily ceilings, with what is left, and which provider keys are set (true/false only: no key is ever shown). Look here before any paid run: a request is refused once used + its cost goes over a ceiling. Resets at midnight Pacific, not UTC (the stored timestamps are unchanged).

_No input._

### `placement_status`

Read-only. The weekly re-check of live paid links and PR placements: when it last ran and what it found, when it next looks, how many misses await a second look, and whether the index check and page snapshots are available. Source: the server's placement monitor, read now.

_No input._

### `list_services`

Read-only. Every service on the client's Services screen: id, name (and whether the name is confirmed: an unconfirmed one was proposed from a page's address and is never published), the page that sells it and that page's kind, target keywords, brands, tiers with prices and warranties, the Local grid's synonyms, turnaround and notes, whether it is a core service and its main keyword. Source: the servicePage rows in the hosted vault.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `ai_portfolio`

Read-only. For every active client: is AI tracking on, and its newest-cycle line (how often the AIs named the client, 'named in N of M runs', the cycle date). Clients whose tracking is off show only that. Source: the server's AI answer store, read now.

_No input._

### `ai_competitors`

Read-only. For the newest cycle: each tracked competitor's share of the answers, per platform ('named in N of M runs'), the prompts where a competitor is named in most runs and the client is not (they are ahead there), and the other businesses the AIs named that nobody tracks. Empty until AI tracking has run.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |

### `gbp_history`

Read-only. One business's daily profile snapshots, oldest first: rating, review count, photo count, claimed, category. Default: the client's own listing; pass cid for a competitor (gbp_compare lists them). Exists only for the days GBP tracking (set_gbp_tracking) has read the profile: the result says which days.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `cid` | string |  |  |
| `limit` | integer |  | Most recent N days (default 120). |

### `opportunities`

Read-only. The app's Keywords / Pages opportunity views for one client: each row's clicks, impressions, CTR, position, the expected CTR at that position, the CTR gap, the extra clicks a month from reaching the target position (opportunityScore, 'clicks/mo'), and the change against the period just before (deltaClicks, deltaPosition; a row that was in the earlier period and is gone entirely counts as lost). level: keywords | pages. preset: quickwins | lowctr | zeroclick | branded | nearme | decaying | all (branded and nearme are keywords only). sort: score | ctrgap | clicks | impressions | decline. URL exclusions are applied. Source: the lifetime Search Console store; the client must be connected and synced.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `level` | `keywords` \| `pages` |  |  |
| `preset` | `quickwins` \| `lowctr` \| `zeroclick` \| `branded` \| `nearme` \| `decaying` \| `all` |  |  |
| `sort` | `score` \| `ctrgap` \| `clicks` \| `impressions` \| `decline` |  |  |
| `start` | string |  |  |
| `end` | string |  |  |
| `compare` | boolean |  | Include the change against the period of the same length just before (default true; decaying needs it). |
| `limit` | integer |  | Default 50. |

### `report_layout`

Read-only. Discover the approved v2 monthly section order, all editable copy IDs, hidden sections, notes, blocks, selections, settings and number-strip choices. cards lists automatic, effective and draft wins/drops/priorities. Opening note and final-text glossary have dedicated controls. Every sentence, label, table column/cell, caption, legend, source and competitor name can be edited, hidden or reverted with content. Each card field accepts null to revert to automatic. No approval, sending, paid checks or email.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `month` | string |  | The report month (default: last month). |
| `includeHtml` | boolean |  | Include the rendered page (default false). |
| `summary` | boolean |  | true: the SHAPE only, not the whole layout (one client's layout can run to 800K characters and make every edit slow): the sections and whether each is shown, the keys of each selection with their sizes, the number of editable items and the size of every top-level part. Read one part afterwards with the full call. includeHtml is ignored. |

### `report_defaults`

Read the agency-wide opening CEO note, its built-in text and the shared glossary terms/forms/definitions. Used by every monthly client report unless overridden. Nothing is bought, approved or sent.

_No input._

### `report_templates`

Read-only. The saved report templates: each with its id, name, a one-line description, what it sets (section order, hidden sections, pictures, the sections' default choices) and the text and chart blocks it adds, and when it was last changed. archived: true includes archived ones. Apply one with apply_report_template.

| Field | Type | Required | Description |
|---|---|---|---|
| `archived` | boolean |  |  |

### `list_serp_checks`

Read-only. The good Google checks stored for a client, newest last: id, keyword, location, device, depth, when it was checked and who was first, for the period (default 30 days). kind: organic (default), maps (the map pack's top 10) or finder (Local Finder). Filter by keyword. Use the id with screenshot_of_check, or to see what a past day looked like. Checks set aside as suspect are not listed (serp_snapshot / serp_changes explain them).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string | yes | Project name, domain (any form: https://www.acme.com/, acme.com) or id. |
| `keyword` | string |  |  |
| `kind` | `organic` \| `maps` \| `finder` |  |  |
| `days` | integer |  | Default 30. |
| `limit` | integer |  | Most recent N (default 100). |
| `includeSetAside` | boolean |  | Also list checks that were SET ASIDE (kept but left out of every number: a broken check). Default false; the answer says how many were left out. Each listed one carries setAside: { at, reason, by }. |

### `file_link`

Read-only. A signed link (about 5 minutes) to a file in RankLens's file storage, by its sha256 (from upload_file, a placement kit, a screenshot or a report). The bytes are not returned; open the link.

| Field | Type | Required | Description |
|---|---|---|---|
| `sha256` | string | yes |  |

### `storage_usage`

Read-only. Sizes, read now: the file store (used against its cap), the Search Console store, the market store (checks stored, first and last), and the vault with its backups. Use before storing a lot, or to see which store is growing.

_No input._

### `offsite_backup_status`

Read-only. The off-server copy of RankLens's data (the daily set in its own storage bucket): whether it is set up, the bucket and its cap, whether a run is going now, the last run and what it holds. Starting a run, verifying or restoring stay in the app.

_No input._

## Read tools (existing, some extended)

### `list_projects`

List RankLens projects available in the data folder.

_No input._

### `list_snapshots`

What Search Console data is stored for a project. With the lifetime store: the first and last day held (any range inside it can be asked for). Otherwise: the imported snapshots.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |

### `search_keywords`

Find keywords matching a query in the latest snapshot, ranked by closeness (typo-tolerant). all: true lists every keyword instead (most clicks, then impressions, first; query is ignored). offset pages through (with limit up to 5000): the answer then says total and nextOffset. countOnly: true answers only how many match.

| Field | Type | Required | Description |
|---|---|---|---|
| `query` | string | yes |  |
| `project` | string |  |  |
| `limit` | integer |  |  |
| `start` | string |  | YYYY-MM-DD. Default: 28 days before end. |
| `end` | string |  | YYYY-MM-DD. Default: the last day with data. |
| `all` | boolean |  | Every keyword (query ignored), most clicks first. |
| `offset` | integer |  | Skip this many (paging). |
| `countOnly` | boolean |  | Only the count of matching keywords. |

### `top_opportunities`

Ranked opportunities in the latest snapshot. preset: quickwins | lowctr | zeroclick | branded | local | all.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |
| `preset` | `quickwins` \| `lowctr` \| `zeroclick` \| `branded` \| `local` \| `all` |  |  |
| `limit` | integer |  |  |
| `start` | string |  | YYYY-MM-DD. Default: 28 days before end. |
| `end` | string |  | YYYY-MM-DD. Default: the last day with data. |

### `pages_for_keyword`

Pages a keyword ranks on (real query×page data from a GSC API sync).

| Field | Type | Required | Description |
|---|---|---|---|
| `query` | string | yes |  |
| `project` | string |  |  |
| `start` | string |  | YYYY-MM-DD. Default: 28 days before end. |
| `end` | string |  | YYYY-MM-DD. Default: the last day with data. |

### `keywords_for_page`

All keywords a page ranks for (real query×page data from a GSC API sync).

| Field | Type | Required | Description |
|---|---|---|---|
| `page` | string | yes |  |
| `project` | string |  |  |
| `limit` | integer |  |  |
| `start` | string |  | YYYY-MM-DD. Default: 28 days before end. |
| `end` | string |  | YYYY-MM-DD. Default: the last day with data. |

### `game_plan`

The project's game-plan items ({project, archivedHidden, items}). Archived (removed) items are left out unless includeArchived; archivedHidden says how many.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |
| `includeArchived` | boolean |  |  |

### `summary`

KPI totals (clicks, impressions, CTR, average position) for a date range — by default the last 28 days with data.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |
| `start` | string |  | YYYY-MM-DD. Default: 28 days before end. |
| `end` | string |  | YYYY-MM-DD. Default: the last day with data. |

### `list_backlinks`

Reconciled backlinks for a project (GSC × Ahrefs × Semrush × Mangools × DataForSEO), spam-quarantined domains hidden by default, paged with cursor. Optional filters (all combine): bucket (confirmed | gsc-only | crawler-unverified | crawler-indexed | crawler-not-indexed), tool (gsc | ahrefs | semrush | mangools | dataforseo = present in that tool), rel (dofollow | nofollow | ugc | sponsored), target (page URL substring); minDr/maxDr, minUr/maxUr, minTraffic/maxTraffic (the linking site's), anchorContains, referringDomain, live (live | lost | unknown), reportedLostBy (a tool), lostBefore (reported lost and last seen by this day), firstSeenFrom/To, lastSeenFrom/To, verdict (not-reviewed | reviewed | alive | unclaimed | removed | 404 | dead | toxic), indexation, spamFlag (Ahrefs' flag). A link whose site only LOOKS like spam (a template network, an SEO-sales anchor, a throwaway or site-checker name: the stricter rules, suggested only) is NOT hidden and carries looksLikeSpam, looksLikeSpamReason and looksLikeSpamWhy. sort: confidence (default) | dr | ur | traffic | first_seen | last_seen | domain, with order. Each link carries your verdict when there is one. To judge links: set_link_verdict; to move a whole site: set_domain_flag.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |
| `bucket` | `confirmed` \| `gsc-only` \| `crawler-unverified` \| `crawler-indexed` \| `crawler-not-indexed` |  |  |
| `tool` | `gsc` \| `ahrefs` \| `semrush` \| `mangools` \| `dataforseo` |  |  |
| `rel` | `dofollow` \| `nofollow` \| `ugc` \| `sponsored` |  |  |
| `target` | string |  |  |
| `minDr` | number |  |  |
| `maxDr` | number |  |  |
| `minUr` | number |  |  |
| `maxUr` | number |  |  |
| `minTraffic` | number |  |  |
| `maxTraffic` | number |  |  |
| `anchorContains` | string |  | The anchor text contains this (case-insensitive). |
| `referringDomain` | string |  | The linking site's domain contains this (case-insensitive), e.g. 'blogspot'. |
| `live` | `live` \| `lost` \| `unknown` |  | Link status: lost = every covering tool reports it gone; unknown = no crawler has it. |
| `reportedLostBy` | `gsc` \| `ahrefs` \| `semrush` \| `mangools` \| `dataforseo` |  | At least this tool reports the link gone (a wider set than live=lost). gsc never reports losses. |
| `lostBefore` | string |  | Reported lost by some tool AND last seen on or before this day (links lost by then). |
| `firstSeenFrom` | string |  |  |
| `firstSeenTo` | string |  |  |
| `lastSeenFrom` | string |  |  |
| `lastSeenTo` | string |  |  |
| `verdict` | `not-reviewed` \| `reviewed` \| `alive` \| `unclaimed` \| `removed` \| `404` \| `dead` \| `toxic` \| `link-removed` \| `page-gone` \| `site-dead` |  | Your verdict on the link (or on its site, inherited). not-reviewed = nothing yet; reviewed = any. |
| `indexation` | `indexed` \| `not-indexed` \| `noindex` \| `unverified` |  | Verified indexation of the REFERRING page. unverified = never checked (not evidence about Google). |
| `spamFlag` | `flagged` \| `not-flagged` \| `not-assessed` |  | Ahrefs' own 'Is spam' flag on the link (their opinion, not yours). |
| `sort` | `confidence` \| `dr` \| `ur` \| `traffic` \| `first_seen` \| `last_seen` \| `domain` |  | Default confidence (most-confirmed first, then DR). |
| `order` | `asc` \| `desc` |  | Default desc (asc for domain). |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |
| `limit` | integer |  | Same as pageSize (kept for older callers). |
| `excludeQuarantined` | boolean |  | Hide links from domains the app quarantines as spam (default true). |

### `backlink_gaps`

Links that crawlers found but Google likely can't see yet: bucket crawler-not-indexed (linking page verified not indexed) plus dofollow crawler-unverified (not in the GSC export, index status unknown). These are the force-index / follow-up candidates. Spam-quarantined domains hidden by default. Paged with cursor. Absence from GSC is not proof Google ignores a link — verify unverified ones before acting.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |
| `limit` | integer |  | Same as pageSize (kept for older callers). |
| `excludeQuarantined` | boolean |  | Hide links from domains the app quarantines as spam (default true). |

### `anchor_report`

What the backlinks pointing at a client say. Returns the anchor profile (share of links that are branded / naked URL / exact match / partial match / generic / empty-image / other), the top anchors with referring domains, links, dofollow share, best DR, target pages and which tools found them, and each target page's anchor mix with its exact-match share (for spotting over-optimised pages). Same classification as RankLens → Backlinks → Anchors: exact/partial use the client's non-branded Search Console keywords plus service terms. Spam-quarantined domains are excluded by default, as in the app. Optional: target (page URL substring), type (one anchor type), limit.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |
| `target` | string |  |  |
| `type` | `branded` \| `naked` \| `exact` \| `partial` \| `generic` \| `empty` \| `other` |  |  |
| `limit` | integer |  |  |
| `excludeQuarantined` | boolean |  | Default true: leave out links from quarantined (spam) domains. |

### `refdomain_summary`

Per referring-domain rollup recomputed from the export: presence per tool (GSC / Ahrefs / Semrush / Mangools / DataForSEO), link counts, best Domain Rating / Authority Score, traffic, your verdict on the site, the domain's best (most-confirmed) bucket, and looksLikeSpam / looksLikeSpamReason / looksLikeSpamWhy on a site the stricter spam rules only suggest (not hidden). Optional filters (all combine): bucket, tool, minDr/maxDr, minTraffic/maxTraffic, minLinks/maxLinks, referringDomain, verdict (not-reviewed | reviewed | alive | unclaimed | removed | 404 | dead | toxic), firstSeenFrom/To, lastSeenFrom/To; sort dr (default) | traffic | links | first_seen | last_seen | domain, with order. Spam-quarantined sites hidden by default (set_domain_flag moves a site).

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |
| `bucket` | `confirmed` \| `gsc-only` \| `crawler-unverified` \| `crawler-indexed` \| `crawler-not-indexed` |  |  |
| `minDr` | number |  |  |
| `maxDr` | number |  |  |
| `minTraffic` | number |  |  |
| `maxTraffic` | number |  |  |
| `minLinks` | number |  |  |
| `maxLinks` | number |  |  |
| `tool` | `gsc` \| `ahrefs` \| `semrush` \| `mangools` \| `dataforseo` |  | Present in that tool. |
| `referringDomain` | string |  | The domain contains this (case-insensitive). |
| `verdict` | `not-reviewed` \| `reviewed` \| `alive` \| `unclaimed` \| `removed` \| `404` \| `dead` \| `toxic` \| `link-removed` \| `page-gone` \| `site-dead` |  | Your verdict on the site. not-reviewed = nothing yet; reviewed = any. |
| `firstSeenFrom` | string |  |  |
| `firstSeenTo` | string |  |  |
| `lastSeenFrom` | string |  |  |
| `lastSeenTo` | string |  |  |
| `sort` | `dr` \| `traffic` \| `links` \| `first_seen` \| `last_seen` \| `domain` |  | Default dr. |
| `order` | `asc` \| `desc` |  | Default desc (asc for domain). |
| `cursor` | string |  | Opaque cursor from a previous page's nextCursor. |
| `pageSize` | integer |  | Rows per page (default 100, max 500). |
| `limit` | integer |  | Same as pageSize (kept for older callers). |
| `excludeQuarantined` | boolean |  | Hide links from domains the app quarantines as spam (default true). |

### `work_log`

Completed work for a project, newest first, with the date it was done and what was observed after. The dated record of interventions.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |
| `since` | string |  |  |
| `limit` | integer |  |  |

### `work_plan`

Open (planned / doing, which the app calls In progress) work for a project, grouped by the month it is planned for, each with its due day when it has one.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |

### `campaign_status`

Cross-client campaign progress: for a playbook and month, which clients have finished which steps, and how many are still outstanding per step. Answers 'who have I not sent the report to yet'.

| Field | Type | Required | Description |
|---|---|---|---|
| `month` | string |  |  |
| `playbook` | string |  |  |

### `gsc_history`

Day-by-day clicks, impressions, CTR and position for a whole site, one exact keyword, or one exact page URL, over any range in the stored history (which reaches past Google's 16 months), plus the client's annotations (launches, redirects, algorithm updates…) inside the range. Needs the lifetime store on the hosted server.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |
| `query` | string |  |  |
| `page` | string |  |  |
| `start` | string |  | YYYY-MM-DD. Default: 28 days before end. |
| `end` | string |  | YYYY-MM-DD. Default: the last day with data. |

### `top_pages`

Pages by clicks (or impressions) for a date range, with excluded URLs hidden. Needs the lifetime store on the hosted server.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |
| `limit` | integer |  |  |
| `order` | `clicks` \| `impressions` |  |  |
| `search` | string |  |  |
| `start` | string |  | YYYY-MM-DD. Default: 28 days before end. |
| `end` | string |  | YYYY-MM-DD. Default: the last day with data. |

### `refresh_data`

Drop the cached copy of the hosted vault and fetch it again now. Rarely needed: every read already checks whether anything was saved since (in the app or by a tool) and fetches what changed. If the host is rate-limiting, says so with how long to wait instead of failing on the next call. No effect on file-based setups.

_No input._

### `keywords_by_city`

Local keywords grouped by place, on local_grid's own engine (round-6 rebuild — this used to be an older, end-anchored-only matcher that missed a place named anywhere but the end of a query, e.g. "estero ceramic coating"). A place is a real US Census/curated match, never a guess — there is no more "unverified" bucket. Groups: a real place (marked "in service area"/"outside service area"), "near me", or a 5-digit ZIP code; a query with no geo signal at all is left out entirely. Competitor-business-name and branded queries are excluded from demand, same as local_grid. Pass city to see the raw keyword list for one place instead of the grouped summary.

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | string |  |  |
| `city` | string |  | Filter to one place (substring match on its name). |
| `start` | string |  | yyyy-mm-dd |
| `end` | string |  | Default: the last 28 days to yesterday. |
| `targetOnly` | boolean |  | Only the client's target cities (its place list), "near me" and ZIP codes: leave out the possible new targets. |
