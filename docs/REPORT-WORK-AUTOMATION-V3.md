# Reporting work evidence and recurring scope

Version: `2026-11-06-completion-v1` / `2026-11-06-monthly-scope-v3`.

The existing `workItem` table remains the only work ledger. No task creation publishes content, approves a report, enables tracking, or buys a check.

## Completion evidence

`createEvidence` accepts the existing durable activity log (`activity`), an optional `completionEvents(project)` provider, and the owner's `zone` provider. `run({clientId, storedOnly:true})` performs stored-data reconciliation without probing websites.

Supported sources:

- Saved changes to tracking settings, AI prompts/identities, keyword tracking and confirmed service research from the activity log. The original log ID, action, time and actor are retained.
- Historical roster filing from the keyword's original `addedAt` and `createdBy`, plus the onboarding profile's explicit applied marker (`profile.at` and `profile.by`). A current enabled switch or an approved gate is never converted into a historical completion.
- First usable Google search/Maps results and completed map-grid results from the stored market data. The earliest result is queried separately from the newest-history cap, and monthly monitoring proof retains the constituent original check/scan IDs. Configuration and first-result records are separate.
- Concise monthly monitoring summaries. A recurring scan is not another setup deliverable. The raw event IDs and targets remain in proof.
- Additional explicitly recorded baseline, research or external-work events through the injected provider. Unknown/client/third-party ownership does not become agency work.

Public Business Profile changes require explicit recorded agency ownership, actor and an action/work-item reference matching the task before completing it. Otherwise they become one internal observation note and retain their original task status/date. Public owner replies do not establish agency execution and create no automatic completed-work records. Existing historical records are retained; the report's separate review-data and start-date eligibility rules still apply.

No completion date falls back to the build time when an older link/publication record has no usable date. Retry keys are stable. Owner-edited client lines are retained when a monitoring aggregate refreshes.

## Recurring internal work

`createReportWorkPlan({vault,now,zone,contextFor}).reconcile({clientId,month,dryRun})` creates proposals before report data is gathered. Context can supply measured `serviceGaps:[{serviceId,reason}]` and saved `approvedPriorities:[{id,text,date?,dueOn?,owner?,approved?}]`. The latter name refers to the saved copy catalog: ordinary authored copy is recorded, never silently approved.

The report service checks the existing tracking-first gate before asking for execution tasks. A locked client gets one actionable exception while its report and setup/research evidence continue; no client is unlocked by this feature. The five setup/research evidence kinds are explicitly open work kinds; website/profile/link execution kinds remain locked.

The three scope slots are listing review, weekly service-focused post preparation, and a concrete service-page priority. Existing equivalent tasks, explicit dropped tasks and saved client scope exceptions win. Unfinished tasks keep their original month, due day and status. Rebuilds and restarts do not create duplicates. Missing confirmed service inputs yield one review exception; they do not generate placeholder service commitments.

A saved concrete page priority can become a linked Work Plan record with its source ID. An existing active FAQ or equivalent page task on that service page wins, preserving the original words, status and agreed due day. Otherwise the linked record keeps the authored words; an ordinary prose date is not parsed into an agreed date. The default owner is explicitly `Unassigned agency role`. Generated timing is a proposed due rule, not a due day or client promise.

## Verified checks

- `test/work_automation_v3_check.ts`: durable configuration versus first result, original event/actor/ownership, Pacific reporting day at a UTC month boundary, public-change observations, no gate-as-execution inference, safe historical backfill, six retained 407 planned October tasks, no inferred review work, recurring task reuse, sparse-input exception, restart/retry idempotency.
- `test/reporting_scheduler_v3_check.mjs`: actual monthly scheduler, owner-zone fourth-day boundary, reconciliation before build, late-source refresh preserving owner copy, byte-identical approved report, persistent restart, dynamic new client policy inheritance, next-month tasks, no duplicated migrations/templates/reports/work.
- `test/evidence_large_history_v3_check.mjs`: a real store with 20,001 checks retains the true October first result despite the newest-reader cap, original IDs and idempotent retries.
- Existing evidence unit, isolated server and MCP checks; existing work due-day and work/rank regression checks.

All checks use stored data or isolated fixtures. Deployment and live verification are separate integration steps.
