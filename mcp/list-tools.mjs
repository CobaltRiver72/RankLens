#!/usr/bin/env node
// Print every MCP tool with its input schema as Markdown, straight from the
// server's own registry, so the reference can never drift from the code.
// Run: node mcp/list-tools.mjs > docs/MCP-TOOLS.md
// Makes no network call: the server module is imported, not started.
process.env.RANKLENS_URL ||= "http://127.0.0.1:9";
process.env.RANKLENS_PASSWORD ||= "unused";

const { server } = await import("./server.mjs");
const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");

const WRITE = new Set([
  "create_work_item", "bulk_create_work_items", "update_work_item", "complete_work_item",
  "create_game_plan_item", "update_game_plan_item",
  "create_playbook", "update_playbook", "apply_playbook",
  "create_issue", "bulk_create_issues", "update_issue", "verify_issue", "link_issue_to_work_item",
  "add_annotation",
  "add_tracked_keyword", "update_tracked_keyword", "add_tracked_keywords", "update_tracked_keywords", "untrack_keywords", "set_target_page", "connect_gsc_property", "add_google_update", "record_cost",
  "create_placement_kit", "update_placement_kit", "upsert_author_profile",
  "update_vendor_status", "create_link_plan_item", "update_link_plan_item", "set_link_budget", "verify_link_placement",
  "set_project_domain", "backfill_project_domains", "run_serp_check", "qualify_keywords",
  "set_domain_flag", "undo_domain_flag", "set_link_verdict", "upsert_vendor", "choose_competitor",
  "import_competitor_backlinks", "run_site_inventory", "reguess_page_kinds", "set_page_kind", "confirm_page_kinds", "trace_redirects", "queue_citation", "set_citation_status", "unqueue_citation", "queue_link_action", "update_queue_item",
  "create_pr_release", "update_pr_release", "approve_pr_release", "add_syndication_urls",
  "set_home_point", "set_keyword_check_from", "set_check_location", "set_gbp_tracking", "grid_scan", "import_grid_scan", "set_grid_scan_aside", "set_grid_schedule", "set_area_shops", "set_keyword_volumes", "keyword_difficulty",
  "set_local_finder", "save_serp_screenshot", "set_report_screenshots",
  "add_cost", "update_cost", "set_comparison_price", "set_platforms", "set_platform_costs",
  // MCP session A (docs/MCP-PARITY-PLAN.md §1-§5, §10, §11, §13)
  "create_project", "update_project", "set_exclusions", "onboarding_set", "apply_onboarding_profile", "grid_size_plan",
  "gsc_sync_now", "gsc_track",
  "run_due_checks", "gbp_read_now", "area_pull_now", "take_screenshot_set", "placement_recheck", "evidence_run_now", "linkmap_job", "linkmap_scan_now", "linkmap_verify_redirects",
  "upsert_service", "seed_profiles", "upsert_profile", "update_intake_answer", "carry_intake_answer",
  "review_check_locations", "set_report_headline", "revert_report_headline", "build_all_reports", "ai_tick",
  "update_annotation", "screenshot_of_check", "upload_file", "recover_lost_checks", "set_serp_check_aside", "set_broken_checks_aside", "reread_goto_results", "rescore_grid_scans",
  "update_request", "set_report_defaults", "set_report_glossary", "set_report_brand", "set_report_preferences", "set_report_searches", "edit_report_draft", "set_report_goals", "save_report_template", "apply_report_template",
]);
const EXISTING = new Set([
  "list_projects", "list_requests", "list_snapshots", "search_keywords", "top_opportunities", "pages_for_keyword", "keywords_for_page",
  "keywords_by_city", "game_plan", "summary", "list_backlinks", "backlink_gaps", "anchor_report", "refdomain_summary",
  "work_log", "work_plan", "campaign_status", "gsc_history", "top_pages", "refresh_data",
]);

const [a, b] = InMemoryTransport.createLinkedPair();
await server.connect(a);
const client = new Client({ name: "list-tools", version: "1" });
await client.connect(b);
const { tools } = await client.listTools();

const type = (s) => {
  if (!s) return "any";
  if (s.$ref) return "string"; // zod reuses an identical schema (the project field) by reference
  if (s.enum) return s.enum.map((v) => `\`${v}\``).join(" | ");
  if (s.anyOf) return s.anyOf.map(type).join(" | ");
  if (s.const !== undefined) return `\`${s.const}\``;
  if (s.type === "array") return `${type(s.items)}[]`;
  if (s.type === "object" && s.properties) return `{ ${Object.entries(s.properties).map(([k, v]) => `${k}${(s.required ?? []).includes(k) ? "" : "?"}: ${type(v)}`).join(", ")} }`;
  return s.type ?? "any";
};
const cell = (t) => String(t ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");

const out = [];
out.push("# RankLens MCP tools");
out.push("");
out.push(`Generated from the server's registry by \`node mcp/list-tools.mjs\`. ${tools.length} tools: ${tools.filter((t) => !EXISTING.has(t.name)).length} new (read/write, 2026-09-25) and ${EXISTING.size} that already existed.`);
out.push("");
out.push("Every **write** tool takes `dryRun` (returns the exact before/after, writes nothing), stamps `createdBy`/`updatedBy: \"claude\"`, accepts `evidence`, and — for creates — a `dedupeKey` that makes a repeat call return the existing record. Writes go through `POST /__vault/patch` with the vault version they read (`X-Vault-Base-Mtime`); a stale base is refused (412) and the change is recomputed from a fresh read, up to 3 retries. Nothing is ever hard-deleted. See `mcp/vaultWrite.mjs` and `docs/ROADMAP-2026-09-25-seo-suite.md` §2.");
out.push("");
out.push("Every `project` accepts a name, a domain in any spelling (`https://www.acme.com/`, `acme.com`, `sc-domain:acme.com`) or an id; an unknown or ambiguous one is refused.");
out.push("");
const groups = [
  ["Write tools (new)", (t) => WRITE.has(t.name)],
  ["Read tools (new)", (t) => !WRITE.has(t.name) && !EXISTING.has(t.name)],
  ["Read tools (existing, some extended)", (t) => EXISTING.has(t.name)],
];
for (const [title, pick] of groups) {
  out.push(`## ${title}`);
  out.push("");
  for (const t of tools.filter(pick)) {
    out.push(`### \`${t.name}\``);
    out.push("");
    out.push(t.description ?? "");
    out.push("");
    const props = t.inputSchema?.properties ?? {};
    const req = new Set(t.inputSchema?.required ?? []);
    if (!Object.keys(props).length) {
      out.push("_No input._");
    } else {
      out.push("| Field | Type | Required | Description |");
      out.push("|---|---|---|---|");
      for (const [k, v] of Object.entries(props)) out.push(`| \`${k}\` | ${cell(type(v))} | ${req.has(k) ? "yes" : ""} | ${cell(v.description)} |`);
    }
    out.push("");
  }
}
process.stdout.write(out.join("\n"));
await client.close();
process.exit(0);
