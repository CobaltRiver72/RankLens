# RankLens round 7: every link and PR placement, on record (plan, 2026-09-30)

Round 7 turns the Link Plan into a full record of every link and PR
placement:
- what exactly went out;
- where it landed;
- what it cost;
- what it did.

The goal is to prove ROI per client and learn which links actually move
rankings.

It builds on the existing stores (`linkPlanItem`, `linkBudget`, `linkVendor`,
`annotation`, `issue`, `workItem`) and the MCP write rules: dryRun,
createdBy, evidence, dedupeKey, 412 retry, no hard deletes.

This is the user's plan, reviewed. The **decisions** below were taken with
the user on 2026-09-30 and replace the matching lines of the original.

## Decisions (binding)

| Topic | Decision |
|---|---|
| Files | Stored in a **new R2 bucket, `ranklens-files`**, content-addressed by sha256, so the same image uploaded twice is stored once. **Cap: 4 GB.** Backups (`ranklens-backups`) drop to a **5 GB** cap. The total, 9 GB, stays under R2's free 10 GB (it is account-wide), so the bill stays at $5/mo. The vault keeps only a reference: key, content type, size, sha256, createdAt. |
| Screenshots | **None.** LinkMap/VisualFly takes them. At verification RankLens saves a gzipped **HTML snapshot** of the page to R2, plus the **link context** (the anchor, the sentence around it, rel, href and resolved URL) in the record. A snapshot is saved at verification and again only when the check result changes, never on every weekly check. |
| Pre-order checks | **Warnings only.** They are shown and stored with the kit, and never stop an order. **Hard blocks, with no override:** (a) the agency name or domain (`shoppositioner`, any case, with or without spaces or dots) anywhere in the copy, byline, image alt text or captions, or link URLs; (b) an author who isn't in the client's saved author list; (c) disavow, anywhere. |
| Anchor rule | Warn when exact-match would pass **20% of the target page's referring domains**. That rule applies once the page has **5+ referring domains**; below that, warn on **more than 1 exact-match per page per month**. |
| Where checks run | In **one shared, pure module** (`src/lib/placement/checks.ts`), used by both the app and the MCP (loaded by Node type stripping, like `cannibalisation.ts`). The hard blocks are **also enforced on the server** (vault patch guard), so no path skips them. |
| PR lock | An approved release's copy is locked **on the server**. The vault patch guard refuses edits to an approved version's copy fields; a change is a new version with its own approval. |
| Weekly re-check | Runs **on the Hostinger server** on a timer, not in the MCP. `checkPlacement` moves from `mcp/tools/marketplace.mjs` to a shared module that the server and the MCP both import. |
| Indexed status | DataForSEO SERP query for the exact URL, which costs money, so it runs at verification and then **monthly**, not weekly, inside the companion's spend ceilings. If it can't be checked, it shows "unknown", never "indexed". |
| Google updates | A **fleet-wide list** of Google update dates, a new table, kept up to date by the user or by Claude (an MCP tool) with a source URL for each. Never guessed. The before/after "what else happened" section reads it. |
| Similar text | "80%+ similar" means Jaccard similarity of 5-word shingles ≥ 0.8, compared against every other kit and release in the vault. |
| Live copy | The live article text is extracted approximately (the main-content block). The **links and anchors diff is exact**, and it is what the flags are based on. |

## The original plan, with those decisions applied

§0–§7 as written by the user, with these changes:
- **§1.** The byline check and the author-profile rule are **hard blocks**.
  Pre-order checks 1–5 are **warnings**, and check 6 (disavow) is a hard
  block.
- **§4.4.** The screenshot is replaced by the HTML snapshot and the link
  context.
- **§7.1 and §7.9** stay blocks. **§7.2** becomes "warned, with the numbers
  shown".
- **§7.6** needs the SFSC August 2026 syndication URLs from the user, or
  from SFSC's backlink data if they're already there.

## Sessions

Work is split so parallel sessions never edit the same file. **Session A
comes first, alone**: every other session builds on its tables and file
store.

The main session (the one that wrote this plan) reviews each session's work
before it merges and runs the acceptance list at the end.

### Rules for every session
- Branch from `origin/main`, and `git fetch` + merge before every push. Push
  **both** `main` and `claude/github-repo-push-84767e`: that branch is what
  Hostinger deploys, and a push auto-deploys it within about 2 minutes. Then
  fast-forward the main checkout (`/Users/kalrajvirk/Claude/RankLens`, where
  the MCP runs).
- Run **every** test suite (`test/*_check.*`) and `npx tsc -b --noEmit`
  before pushing. After a deploy, verify on the live site and say how.
- **Hard rules:**
  - No disavow anywhere.
  - No hard deletes through the MCP.
  - Never write the live vault without cause; test on throwaway data.
  - Search Console is connected only by the user
    (`memory: ranklens-gsc-connect-rules`).
  - No files in the vault.
  - Never store card or bank details.
  - Never invent an author or a social profile.
- Don't edit a file another session owns (below). If you need a change
  there, write it in your handoff for the main session.
- End with a handoff section appended to
  `docs/HANDOFF-2026-09-25-mcp-read-write.md`: what was built, the routes
  and tools, the tests, and what's left.

### Session A: foundation (≈3–4 h, the main session builds this)

Owns: `server/filesStore.mjs`, `server/filesApi.mjs`, `server/r2Client.mjs`
(presigned GET), `server/offsiteBackup.mjs` (default cap 8 → 5 GB),
`src/lib/db.ts` (the new tables), `src/lib/placement/types.ts`,
`server/vaultPatch.mjs` (the guards), `src/lib/files/*`.

1. **The file store, R2 bucket `ranklens-files`.**
   - `POST /api/files` stores an upload by sha256. Allowed types: image
     (png/jpeg/webp/gif), pdf and gzipped html, at most 10 MB each.
   - `GET /api/files/:sha256` answers with a short-lived signed URL, never
     the bytes.
   - A hard 4 GB cap, checked before every upload.
   - Signed-in only.
   - The user's token must cover the new bucket; Claude creates the bucket.
2. **All the new vault tables and types, at once,** so B–E never clash in
   `db.ts`:
   - `placementKit`: per `linkPlanItem`; copy text and HTML, the link and its
     position, images, byline/authorProfileId, the Sent version, warnings,
     block reasons;
   - `placementVersion`: Sent or Live, with its links/anchors and diff;
   - `authorProfile`: per client; name, bio, headshot ref, confirmed social
     URLs with evidence;
   - `placementCost`: or cost fields on `linkPlanItem`; price, fees,
     currency, paid date, invoice ref, invoice file ref;
   - `prRelease`: versioned; copy, status, approvedAt/By, fact-check result,
     distribution service, cost, send date;
   - `syndication`: url, status code, link present, rel, anchor, target,
     control test, network group, indexed status and method and date, first
     seen, last checked, lost at;
   - `googleUpdate`: date, name, source URL.
   - Each is added to the vault's primary-key map and tombstones, as the
     existing tables are.
3. **Server guards in the vault patch:**
   - refuse an approved `prRelease` copy edit;
   - refuse a kit or release whose copy, byline, alt text, captions or link
     URLs contain the agency name;
   - refuse a kit whose author isn't one of the client's `authorProfile`s.
   - 409 with a clear message.
4. Tests: upload, dedupe, cap, signed URL, "the vault didn't grow by the
   file size" (acceptance 5), and the guards.

### Session B: placement kit and pre-order checks (≈4–5 h, after A)

Owns: `src/lib/placement/checks.ts`, `src/lib/placement/kit.ts`,
`mcp/tools/placement.mjs`, `src/views/linkplan/Kit*.tsx`,
`src/views/linkplan/Checks*.tsx`.

- Plan §1.
- The six checks, as the pure module (warnings, plus the three hard blocks),
  with the anchor rule as decided.
- Author profiles: pick from the client's saved list, so every placement
  shows the same name and the same bio.
- A copy button on every field.
- MCP tools: `create_placement_kit`, `update_placement_kit`,
  `list_author_profiles`, `upsert_author_profile`.
- Acceptance: 1, 2 (as a warning), 3, 9.

### Session C: monthly PR (≈4 h, after A, in parallel with B)

Owns: `src/lib/pr/*`, `mcp/tools/pr.mjs`, `src/views/PrReleases.tsx`,
`server/syndication.mjs`.

- Plan §3.
- Versioned releases with an approval lock (the server guard from A).
- The fact-check result is stored with the release.
- Syndication URLs in bulk, each with a **404 control test** on its domain.
- Grouping into networks (shared template, distribution partner, same week),
  so the report shows unique independent sources next to total placements.
- MCP tools: `create_pr_release`, `approve_pr_release`,
  `add_syndication_urls`.
- Acceptance: 6.

### Session D: verification and monitoring (≈4 h, after A, in parallel)

Owns: `src/lib/placement/checkPlacement.ts` (moved from
`mcp/tools/marketplace.mjs`, with that file re-exporting it),
`server/placementMonitor.mjs`, `src/lib/placement/diff.ts`,
`mcp/tools/placementVerify.mjs`.

- Plan §4.3–4.5.
- The Live version captured at verification, with the diff against Sent
  (anchor changed, target changed, a link added or removed, copy rewritten).
- The HTML snapshot and link context saved to R2.
- The weekly server re-check of every live paid link and PR placement. It
  alerts when a link is lost, turns nofollow, points somewhere else, or its
  anchor changes, and records the date it was lost. The alert shows in Today's
  Focus and in the MCP `alerts` tool; add a kind to `server/gscAlerts.mjs`
  through the main session.
- Indexed status as decided.
- MCP tool: `record_live_version`.
- Acceptance: 4, 8.

### Session E: costs and results (≈4 h, after B and D)

Owns: `src/lib/placement/costs.ts`, `src/lib/placement/results.ts`,
`mcp/tools/placementReport.mjs`, `src/views/LinkSpend.tsx`, and the Costs
and Results tabs.

- Plan §2 and §4.1–4.2.
- Costs, and budget vs committed vs paid.
- Cost per **verified** link.
- An auto annotation (kind `links`) on the live date.
- Before/after for the target page and its tracked keywords at 28, 56 and
  90 days, from the lifetime GSC store and rank points. It lists what else
  happened in the window (the Google update list, other annotations, work
  done on the same page), and says "indicative, not proof" when something
  overlaps.
- MCP tools: `record_cost`, `placement_report`.
- The fleet "Link spend" view.
- Acceptance: 7.

## Acceptance (the main session runs all of it at the end)

1. A kit with "shoppositioner" in the byline, copy, alt text or a link is
   **blocked** from being ordered, on the server as well as in the app.
2. A kit that would push exact-match past the limit is **warned**, with the
   numbers shown (20% from 5+ referring domains, otherwise more than
   1 a month).
3. Reusing an article (≥ 0.8 shingle similarity) for a second client or
   vendor is flagged.
4. A live version with a changed anchor shows the diff.
5. An image upload lands in `ranklens-files`. The vault holds only the
   reference, and its size grows by less than 1 KB.
6. SFSC's August 2026 PR wave can be entered as syndication URLs. Each gets
   a control-test result, and the report shows independent sources apart
   from total placements.
7. A test link marked live on a date creates an annotation, and
   `placement_report` shows its 28-day before/after with any overlapping
   Google update listed.
8. A weekly re-check on a removed link raises an alert and records the date
   it was lost.
9. Two kits for the same client use the same saved author profile, with the
   same name and bio. A kit with an author outside the client's list is
   blocked.
