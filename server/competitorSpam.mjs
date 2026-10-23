// ---------------------------------------------------------------------------
// Which of a client's competitor-linking sites are spam, and which sites the client already has links from, for the market store's link
// routes (GET /api/market/backlinks/links). The rule is the app's and the MCP's, not a new one: src/lib/spam/engine.ts (competitorSpamReason),
// fed the way useCompetitorSpam (the app) and spamReasons (mcp/tools/competitorBacklinks.mjs) feed it: the operator's global spam / not-spam
// marks, this client's toxic verdicts, Ahrefs' flags on the client's own links, and the competitor data's own signals. `ours` is the
// client's referring domains as the link gap reads them (src/lib/market/linkGap.ts), so "clientHasLink" is decided the way the gap decides.
//
// Reads the vault (the in-process transport; no loopback call) and writes nothing. The MCP code is imported when first needed, inside the
// request, so a failure to load it can never stop the market routes from starting (docs/memory/ranklens-hostinger-loopback.md).
// ---------------------------------------------------------------------------

import { clientDomainSet } from "../src/lib/market/linkGap.ts";

/**
 * @param {{ readTables: (names: string[]) => Promise<Record<string, any[]>> }} o  the in-process vault's table reader
 * @returns {(project: object, domains: object[]) => Promise<{ reasons: Map<string, string>, ours: Set<string> }>}
 */
export function createCompetitorSpam({ readTables }) {
  return async function competitorSpam(project, domains) {
    const [{ linksWithQuarantine }, { spamReasons }, { __splitByProject }] = await Promise.all([import("../mcp/anchors.mjs"), import("../mcp/tools/competitorBacklinks.mjs"), import("../mcp/vaultSource.mjs")]);
    const names = ["backlinkImport", "backlinkRow", "verificationResult", "linkVerdict", "backlinkMeta"];
    const tables = await readTables(names);
    const mine = (rows) => (rows || []).filter((r) => r && r.projectId === project.id);
    const exp = __splitByProject({
      project: [project],
      backlinkImport: mine(tables.backlinkImport),
      backlinkRow: mine(tables.backlinkRow),
      verificationResult: mine(tables.verificationResult),
      linkVerdict: mine(tables.linkVerdict),
      backlinkMeta: (tables.backlinkMeta || []).filter((m) => m?.id === project.id),
    })[0];
    const links = await linksWithQuarantine(exp);
    return { reasons: await spamReasons(exp, links, domains), ours: clientDomainSet(links.domains) };
  };
}
