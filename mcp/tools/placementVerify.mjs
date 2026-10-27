// Live versions: what a placement's page says today, against what was sent.
// The weekly re-check (server/placementMonitor.mjs) keeps them after this.
import zlib from "node:zlib";
import { z } from "zod";
import { projectDomain } from "../../src/lib/projectDomain.ts";
import { checkPlacementDetailed } from "../../src/lib/placement/checkPlacement.ts";
import { buildLiveVersion, diffFlags, itemAfterCheck, newLiveAt } from "../../src/lib/placement/diff.ts";
import { linkLiveAnnotation } from "../../src/lib/placement/results.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { fileLink, uploadFile } from "../filesSource.mjs";
import { authedFetch } from "../vaultSource.mjs";
import { DEDUPE, DRY_RUN, EVIDENCE, allProjects, guarded, json, matchProject, projectRef, refuseTrashed, writeReport } from "../toolkit.mjs";
import { showPlanItem } from "./marketplace.mjs";
import { placementFetch } from "../placementFetch.mjs";

const hostPath = (u) => {
  try {
    const x = new URL(u);
    return `${x.hostname}${x.pathname === "/" ? "" : x.pathname.replace(/[^a-z0-9]+/gi, "-")}`.slice(0, 120);
  } catch {
    return "page";
  }
};

/** The live version without the article text: what a tool says back. */
export const showLiveVersion = (v) => ({
  id: v.id,
  capturedAt: new Date(v.capturedAt).toISOString(),
  url: v.url,
  title: v.title ?? null,
  words: v.copyText.split(/\s+/).filter(Boolean).length,
  links: v.links.length,
  linkContext: v.linkContext ?? null,
  diff: v.diff ?? null,
  flags: diffFlags(v.diff),
  snapshot: v.snapshot ? { sha256: v.snapshot.sha256, size: v.snapshot.size } : null,
});

export function registerPlacementVerifyTools(server) {
  server.registerTool(
    "record_live_version",
    {
      title: "Record a placement's live version",
      description:
        "Fetch the page a placement is live on and record what it says: the article text (approximate: the main-content block), every link in it (exact), and the link context (the anchor, the sentence around it, rel, href, where it resolves). A gzipped HTML snapshot of the page is stored in the file store (no screenshots). The live version is compared with the Sent version and the diff says what changed: anchor changed, target changed, a link added or removed (all exact), and how much of the copy is left (approximate). Also marks the plan item verified / wrong-target / lost like verify_link_placement. An unreachable page records nothing. The server re-checks every live placement weekly and records a new live version only when the result changes.",
      inputSchema: {
        planItemId: z.string(),
        liveUrl: z.string().url().optional().describe("The page the link is on. Defaults to the plan item's liveUrl."),
        snapshot: z.boolean().optional().describe("Store the HTML snapshot (default true)."),
        evidence: EVIDENCE,
        dedupeKey: DEDUPE,
        confirm: z.boolean().optional().describe("true: when the link is verified, also ask Google whether the page is indexed (one paid query, about $0.002, inside the daily ceiling). Without it nothing is spent."),
        dryRun: DRY_RUN,
      },
    },
    guarded(async ({ planItemId, liveUrl, snapshot = true, evidence, dedupeKey, confirm, dryRun }) => {
      const { tables } = await readTables(["linkPlanItem", "placementKit", "placementVersion"]);
      const item = (tables.linkPlanItem || []).find((i) => i.id === planItemId);
      if (!item) throw new Error(`No planned link with id ${planItemId}.`);
      const url = liveUrl ?? item.liveUrl;
      if (!url) throw new Error("This plan item has no live URL: pass liveUrl.");
      const p = refuseTrashed(matchProject(await allProjects(), item.projectId));
      if (!p) throw new Error("The plan item's client was not found.");
      const domain = projectDomain(p);
      if (!domain) throw new Error(`${p.name} has no domain on file.`);

      const detailed = await checkPlacementDetailed(url, domain, { targetPage: item.targetPage, anchorText: item.anchorText, fetchImpl: placementFetch() });
      const check = detailed.result;
      if (check.outcome === "unreachable") {
        return json({ project: projectRef(p), liveUrl: url, check, saved: false, note: `The page could not be fetched (${check.error}); nothing was recorded.` });
      }

      let ref;
      let snapshotNote;
      if (snapshot && detailed.html) {
        const gz = zlib.gzipSync(Buffer.from(detailed.html, "utf8"), { level: 9 });
        if (dryRun) snapshotNote = `Would store a ${Math.round(gz.length / 1024)} KB snapshot.`;
        else {
          // A full or missing file store must not lose the version: it is saved without the snapshot, and says so.
          try {
            const { deduped: _d, ...r } = await uploadFile(gz, "text/html", `${hostPath(url)}.html.gz`);
            ref = r;
          } catch (e) {
            snapshotNote = `No snapshot stored (${String(e?.message || e).replace(/\. Nothing was stored\.?$/, "")}); the live version is saved without it.`;
          }
        }
      }

      const out = await writeTables(
        ["linkPlanItem", "placementKit", "placementVersion", "annotation"],
        (t) => {
          const cur = (t.linkPlanItem || []).find((i) => i.id === item.id);
          const { now } = clock();
          const kit = (t.placementKit || []).find((k) => k.linkPlanItemId === item.id) ?? null;
          const sent = kit?.sentVersionId ? (t.placementVersion || []).find((v) => v.id === kit.sentVersionId) ?? null : null;
          const version = buildLiveVersion({ item: { ...cur, liveUrl: url }, kit, sent, detailed, clientDomain: domain, snapshot: ref, now, actor: CLAUDE, evidence });
          const id = dedupeKey ? `pv|live|${item.id}|${dedupeKey}` : version.id;
          const row = { ...(itemAfterCheck(cur, check, { now, actor: CLAUDE }) ?? cur), liveUrl: url };
          // Its live date on the client's timeline, once (an insert, as update_link_plan_item does it).
          const ann = newLiveAt(cur, row) ? linkLiveAnnotation(row, CLAUDE, now) : null;
          return {
            ops: [
              { op: dedupeKey ? "insert" : "put", table: "placementVersion", row: { ...version, id, ...(dedupeKey ? { dedupeKey } : {}) } },
              { op: "put", table: "linkPlanItem", row },
              ...(ann ? [{ op: "insert", table: "annotation", row: ann }] : []),
            ],
            result: { version: { ...version, id } },
          };
        },
        { dryRun },
      );
      const version = out.result.version;
      const flags = diffFlags(version.diff);
      const said = {
        verified: "the page links to the target page, dofollow",
        "wrong-target": `the page links to the client, but to ${check.resolvedUrl ?? check.linkUrl}, not ${item.targetPage}`,
        lost: check.found ? `the only link to the client is ${check.rel}` : "no link to the client on that page",
      }[check.outcome];
      const link = ref && !dryRun ? await fileLink(ref.sha256).catch(() => null) : null;
      // Is the page in Google? Asked now, at verification, not at next week's re-check: one paid query through the server's ceiling,
      // only with confirm (it spends).
      let indexed = null;
      if (check.outcome === "verified" && (dryRun || !confirm)) indexed = { status: "not-checked", reason: "Asking Google whether the page is indexed costs about $0.002: pass confirm: true (after the user's yes), or leave it to the weekly re-check." };
      else if (check.outcome === "verified") {
        indexed = await authedFetch(`/api/placement/index?id=${encodeURIComponent(item.id)}`, { method: "POST" })
          .then(async (r) => (r.ok ? (await r.json()).indexed ?? null : { status: "not-checked", reason: r.status === 503 ? "the server's placement monitor is off" : `HTTP ${r.status}` }))
          .catch((e) => ({ status: "not-checked", reason: String(e?.message || e) }));
      }
      return json({
        project: projectRef(p),
        liveUrl: url,
        check,
        ...writeReport(`${dryRun ? "Would record" : "Recorded"} the live version: ${said}. ${flags.length ? `Against what was sent: ${flags.join(", ")}.` : version.diff ? "Nothing changed against what was sent." : "No Sent version to compare with."}${snapshotNote ? ` ${snapshotNote}` : ""}`, out),
        version: showLiveVersion(version),
        ...(link ? { snapshotLink: link } : {}),
        ...(indexed ? { indexed } : {}),
        item: showPlanItem(out.changes.find((c) => c.table === "linkPlanItem").after),
      });
    }),
  );
}
