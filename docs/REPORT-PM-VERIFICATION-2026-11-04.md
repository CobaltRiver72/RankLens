# Monthly report PM verification, 4 November 2026

Review branch: `codex/report-pm-20261104` in `/private/tmp/ranklens-report-pm-20261104`.
Reviewed implementation: `14fdd14`; report version on rebuilt drafts: `2026-11-04-report-fixes-v1`.

## Scope

- Combined the committed accuracy/settings work through `60fe259` with section E: compact grids, matched before/after pairs, fake-listing content off by default, and withholding unverified monthly review/reply counts.
- Integrated `rank-accuracy` with the report work. `no-data-results` was already an ancestor of the report branch. Preserved durable check jobs, request proof, Phone labels, dates, ZIP fallbacks and separate social-profile rankings.
- Left concurrent uncommitted edits in the original checkout untouched and excluded them from the reviewed branch. The accuracy chat confirmed those additional edits are not theirs.
- A#24 is outside RankLens and remains undone, per Kalraj's explicit instruction to the accuracy chat. No paid score was requested.
- The November reporting run's new-review numbers remain withheld until a verified repair sets the first trustworthy reporting month in `reviewQuality.ts`. Rating and total reviews remain. No claim is made that the underlying review data is repaired.

## Validation

Passed all 19 selected checks: the eleven `report_fixes_*_check` files, November layout/review display, grid pictures, rank accuracy, local accuracy, custom reports, report selection, report sections, and server dependency checks. Type checking and the production build pass. Checks use disposable local data and fakes; no paid provider calls.

The local-file browser preview was blocked by browser URL policy. HTML generation and structural/responsive rules were checked; visual browser verification is still pending on the live report after deployment.

## Live baseline captured before deployment

407 Sunset Customs, project `14685b31-1ece-49df-9fbc-4edc679bdba6`:

| Item | October draft | November preview |
| --- | --- | --- |
| Status | Draft, build 9 | Draft, build 2 |
| Stored phone selection | Mobile | Mobile |
| Phone ranks on page 1 | 5 of 25 | 5 of 25 |
| Main rank label | Incorrectly called Computer | Incorrectly called Computer |
| Overall market share | No section | 23%, 19 markets |
| Google AI-box bar | No section | 48%, called strongest |
| Shared-host rival | Not in share section | facebook.com |
| Grid pictures | Four single scans | Four single scans |

October has an edited headline whose ranking line still says 2 of 25. The rebuild preserves authored headlines; this factual mismatch must be reviewed against the rebuilt phone data before completion.

The wrong-location 407 check is `job_mw1boydd_uzkqip|0`, 3 November, 3:35 PM PST (23:35 UTC), Fresno on desktop. A free job-status read confirmed the one-check job is done with one answered check and no waiting tasks. No recurring/running job was found in that source job.

## Deployment and live verification

Deployment is waiting for explicit approval. Automatic approval review rejected the attempted push to `main` and `claude/github-repo-push-84767e` because this chat had not explicitly authorized those production destinations. No push occurred.

After approval: deploy the reviewed branch, verify new backend/report-version evidence rather than a restart alone, rebuild both 407 drafts from stored data, inspect Phone labels/tracker lines, core markets, directory-free competitor names, AI-box counts and excluded bars, review suppression and map layout. Record actual after numbers here. Keep drafts unapproved and unsent.
