// A client's pinned links (the row at the top of the Client page): Drive folders of GBP photos, docs, sheets, any page the owner keeps
// going back to. pinned_links reads them; pin_link adds, edits, unpins or pins again (dryRun first). Nothing is deleted: unpinned links
// are kept. The rules are src/lib/client/pinnedLinks.ts, shared with the app.
import crypto from "node:crypto";
import { z } from "zod";
import { KINDS, NAME_MAX, NOTE_MAX, editLink, pinLink, pinnedOf, setPinned, unpinnedOf } from "../../src/lib/client/pinnedLinks.ts";
import { CLAUDE, clock, readTables, writeTables } from "../vaultWrite.mjs";
import { DRY_RUN, EVIDENCE, PROJECT, forgetProjects, guarded, json, projectRef, resolveProject, writeReport } from "../toolkit.mjs";

const iso = (ms) => (typeof ms === "number" ? new Date(ms).toISOString() : undefined);
const shape = (l) => ({
  id: l.id,
  name: l.name,
  url: l.url,
  kind: l.kind,
  ...(l.note ? { note: l.note } : {}),
  addedAt: iso(l.addedAt),
  addedBy: l.addedBy ?? "operator",
  ...(l.updatedAt ? { updatedAt: iso(l.updatedAt) } : {}),
  ...(l.archivedAt ? { unpinnedAt: iso(l.archivedAt) } : {}),
});

async function freshProject(project) {
  const p = await resolveProject(project);
  const { project: rows = [] } = await readTables(["project"]);
  return rows.find((x) => x.id === p.id) ?? p;
}

export function registerPinnedLinkTools(server) {
  server.registerTool(
    "pinned_links",
    {
      title: "A client's pinned links",
      description:
        "Read-only. The links pinned at the top of the client's page (Client → Pinned links): Google Drive folders of GBP photos, docs, sheets, videos, any page the owner keeps going back to. Each: name, url, kind (folder, photos, doc, sheet, video, site, other), note, when and by whom it was added. Look here first when the owner asks for a client's photos, files or folders (\"the coating photos\"). includeUnpinned adds the ones taken off the row (kept, never deleted).",
      inputSchema: { project: PROJECT, includeUnpinned: z.boolean().optional() },
    },
    guarded(async ({ project, includeUnpinned }) => {
      const p = await freshProject(project);
      const links = p.pinnedLinks ?? [];
      return json({
        project: projectRef(p),
        pinned: pinnedOf(links).map(shape),
        ...(includeUnpinned ? { unpinned: unpinnedOf(links).map(shape) } : { unpinnedCount: unpinnedOf(links).length }),
      });
    }),
  );

  server.registerTool(
    "pin_link",
    {
      title: "Pin, edit or unpin a client's link",
      description:
        "Write (dryRun: true first, show the owner, run it only on their yes). action add: pins a link (name and url; kind is guessed from the address when left out: a Drive folder is a folder, a Google Doc a document…). action edit: changes a link's name, url, kind or note (id from pinned_links). action unpin: takes it off the row; it is kept and can be pinned again (action repin). Nothing is deleted. A url already pinned is refused, and so is a 31st pinned link.",
      inputSchema: {
        project: PROJECT,
        action: z.enum(["add", "edit", "unpin", "repin"]),
        id: z.string().optional().describe("The link's id (edit, unpin, repin)."),
        name: z.string().min(1).max(NAME_MAX).optional(),
        url: z.string().min(4).max(2000).optional(),
        kind: z.enum(KINDS).optional(),
        note: z.string().max(NOTE_MAX).optional(),
        dryRun: DRY_RUN,
        evidence: EVIDENCE,
      },
    },
    guarded(async ({ project, action, id, name, url, kind, note, dryRun, evidence }) => {
      const p = await resolveProject(project);
      if (action !== "add" && !id) throw new Error(`${action} needs the link's id (pinned_links lists them).`);
      if (action === "add" && (!name || !url)) throw new Error("add needs a name and a url.");
      const c = clock();
      let before = null;
      let after = null;
      const out = await writeTables(
        ["project"],
        (t) => {
          const cur = (t.project || []).find((x) => x.id === p.id);
          if (!cur) throw new Error("The client is gone.");
          if (cur.trashedAt) throw new Error(`${cur.name} is in the trash. Restore it in the app first.`);
          const links = cur.pinnedLinks ?? [];
          let next;
          if (action === "add") {
            next = pinLink(links, { name, url, kind, note }, crypto.randomUUID(), c.now, "claude");
            after = next[next.length - 1];
          } else {
            before = links.find((l) => l.id === id) ?? null;
            if (!before) throw new Error("That link isn't on this client (pinned_links lists them, includeUnpinned: true for the unpinned).");
            next =
              action === "edit"
                ? editLink(links, id, { ...(name !== undefined ? { name } : {}), ...(url !== undefined ? { url } : {}), ...(kind !== undefined ? { kind } : {}), ...(note !== undefined ? { note } : {}) }, c.now)
                : setPinned(links, id, action === "repin", c.now);
            after = next.find((l) => l.id === id);
          }
          return { ops: [{ op: "put", table: "project", row: { ...cur, pinnedLinks: next, updatedAt: c.now, updatedBy: CLAUDE } }] };
        },
        { dryRun },
      );
      forgetProjects();
      const verb = { add: "pin", edit: "change", unpin: "unpin", repin: "pin again" }[action];
      const say = `${dryRun ? "Would" : "Did"} ${verb} "${after?.name ?? before?.name}".`;
      return json({
        project: projectRef(p),
        ...writeReport(say, { ...out, changes: [{ before: before ? shape(before) : null, after: after ? shape(after) : null }] }),
        ...(evidence ? { evidence } : {}),
      });
    }),
  );
}
