// Fan-out content ideas: the searches the AIs ran to build their answers (ChatGPT's fan-out queries), as work the operator approves.
// One work item per query, with a stable key so adding twice adds nothing. Pure: the app and the MCP both use it.

import { textHash } from "../linkmap/decisions.ts";
import { safeLine } from "../report/evidence.ts";

export interface FanOut {
  query: string;
  count: number;
  prompts: number;
}

export const ideaKey = (query: string) => `ai-fanout:${textHash(query)}`;
export const ideaItemId = (projectId: string, query: string) => `wi|aif|${projectId}|${textHash(query)}`;

/** The Work Plan item a fan-out query becomes: a content idea about that search, with why it is suggested. */
export function ideaWorkInput(f: FanOut, clientDomain?: string | null) {
  const q = f.query.trim().slice(0, 200);
  return {
    kind: "blog",
    title: `Content idea: ${q}`,
    subjectKind: "keyword" as const,
    subjectValue: q,
    notes: [
      `The AIs ran this search ${f.count} time${f.count === 1 ? "" : "s"} while answering ${f.prompts} of the client's prompts, so it is a question they break the topic down into.`,
      clientDomain ? `Check whether ${clientDomain} has a page that answers it; if not, this is a page or post to write.` : "Check whether the client has a page that answers it; if not, this is a page or post to write.",
      "From AI Visibility (fan-out searches). A suggestion, not a finding.",
    ].join("\n"),
    evidence: `AI fan-out search, ${f.count} run${f.count === 1 ? "" : "s"}`,
    dedupeKey: ideaKey(q),
    clientLine: safeLine(`Wrote a page answering a question customers ask: "${q}".`, "Wrote a page answering a question customers ask."),
    source: "ai" as const,
    keyword: q,
    reason: `The AIs search for this when answering ${f.prompts} of the client's prompts.`,
  };
}
