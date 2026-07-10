import { db } from "@/lib/db";

/** Serialize a full project (all snapshots + rows + plan/tags/annotations) for the MCP bridge. */
export async function exportProjectData(projectId: string): Promise<object> {
  const project = await db.project.get(projectId);
  const [
    snapshots, queryRows, pageRows, dateRows, queryPageRows, deviceRows, countryRows, gamePlan, tags, annotations,
    backlinkImports, backlinkRows, verificationResults, linkActions,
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
    db.backlinkRow.where("projectId").equals(projectId).toArray(),
    db.verificationResult.where("projectId").equals(projectId).toArray(),
    db.linkAction.where("projectId").equals(projectId).toArray(),
  ]);

  return {
    format: "ranklens-export",
    // v2 adds the backlink module. Derived tables (linkEntity/domainEntity) are
    // intentionally omitted — they recompute from backlinkRows on restore.
    version: 2,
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
