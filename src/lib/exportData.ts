import { db } from "@/lib/db";
import { rowsByProject } from "@/lib/backlinks/rowStore";

/** Serialize a full project (all snapshots + rows + plan/tags/annotations) for the MCP bridge. */
export async function exportProjectData(projectId: string): Promise<object> {
  const project = await db.project.get(projectId);
  const [
    snapshots, queryRows, pageRows, dateRows, queryPageRows, deviceRows, countryRows, gamePlan, tags, annotations,
    backlinkImports, backlinkRows, verificationResults, linkActions,
    workItems, trackedKeywords, playbooks, linkVerdicts, profileEntries, servicePages, sitePages,
    intakeAnswers, serpChecks, domainPrimaries, issues, linkPlanItems, linkBudgets,
  ] = await Promise.all([
    db.snapshot.where("projectId").equals(projectId).toArray(),
    db.queryRow.where("projectId").equals(projectId).toArray(),
    db.pageRow.where("projectId").equals(projectId).toArray(),
    db.dateRow.where("projectId").equals(projectId).toArray(),
    db.queryPageRow.where("projectId").equals(projectId).toArray(),
    db.deviceRow.where("projectId").equals(projectId).toArray(),
    db.countryRow.where("projectId").equals(projectId).toArray(),
    db.gamePlanItem.where("projectId").equals(projectId).toArray(),
    db.tag.where("projectId").equals(projectId).toArray(),
    db.annotation.where("projectId").equals(projectId).toArray(),
    db.backlinkImport.where("projectId").equals(projectId).toArray(),
    rowsByProject(projectId), // server mode: read from the server's backlink store
    db.verificationResult.where("projectId").equals(projectId).toArray(),
    db.linkAction.where("projectId").equals(projectId).toArray(),
    db.workItem.where("projectId").equals(projectId).toArray(),
    db.trackedKeyword.where("projectId").equals(projectId).toArray(),
    db.playbook.toArray(),
    db.linkVerdict.where("projectId").equals(projectId).toArray(),
    db.profileEntry.where("projectId").equals(projectId).toArray(),
    db.servicePage.where("projectId").equals(projectId).toArray(),
    db.sitePage.where("projectId").equals(projectId).toArray(),
    db.intakeAnswer.where("projectId").equals(projectId).toArray(),
    db.serpCheck.where("projectId").equals(projectId).toArray(),
    db.domainPrimary.where("projectId").equals(projectId).toArray(),
    db.issue.where("projectId").equals(projectId).toArray(),
    db.linkPlanItem.where("projectId").equals(projectId).toArray(),
    db.linkBudget.where("projectId").equals(projectId).toArray(),
  ]);

  return {
    format: "ranklens-export",
    // v3 adds the work plan (workItem), the campaign templates (playbook) and
    // the tracked-keyword roster. These are the hand-made rows a monthly deck
    // needs — what was done, on what date, and what was observed after.
    //
    // Derived tables (linkEntity/domainEntity) stay omitted: they recompute from
    // backlinkRows on restore. rankFact also stays out, for the same reason it is
    // excluded from the vault — hundreds of thousands of rows that Search Console
    // will hand back for free. An export is for the irreplaceable rows.
    //
    // playbook is global rather than project-scoped, so the export carries the
    // whole set. Without it a workItem's playbookId would point at nothing and
    // the campaign grid would come back empty on the far side.
    //
    // sitePage is included even though a crawl could rediscover its URLs, because
    // the URLs are not the irreplaceable part: the CONFIRMED page kinds are. Each
    // one is a judgement somebody made about a page, the generator refuses to
    // build from anything else, and no crawl can hand them back.
    // intakeAnswer is the clearest case this list has: a client's own words
    // about their own business, which no crawl, API or re-run can reproduce.
    //
    // v8 adds serpCheck and domainPrimary, irreplaceable by this list's own
    // rule and missing from it until now. A SERP check is paid for, and is a
    // picture of a day that has passed — no provider hands yesterday's results
    // page back. A pinned primary link is somebody's judgement about which page
    // on a domain is the one worth opening.
    //
    // v9 adds the issue register and the link plan (with its budgets): what was
    // found wrong on the site, and which links were bought for it at what price.
    version: 9,
    project,
    snapshots,
    queryRows,
    pageRows,
    dateRows,
    queryPageRows,
    deviceRows,
    countryRows,
    gamePlan,
    tags,
    annotations,
    backlinkImports,
    backlinkRows,
    verificationResults,
    linkActions,
    workItems,
    trackedKeywords,
    playbooks,
    linkVerdicts,
    // v5 — the per-client profile inventory. Hand-made and irreplaceable: a
    // re-import cannot rediscover which profiles the client actually controls.
    profileEntries,
    servicePages,
    sitePages,
    intakeAnswers,
    serpChecks,
    domainPrimaries,
    issues,
    linkPlanItems,
    linkBudgets,
  };
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "project";
}

/** Download a project's data as JSON for the MCP server's data folder. */
export async function downloadProjectJson(projectId: string, name: string): Promise<void> {
  const data = await exportProjectData(projectId);
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `ranklens-${slug(name)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
