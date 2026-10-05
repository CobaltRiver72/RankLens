// What people search for across every client (read-only).
//   fleet_keywords   For every client with Search Console connected, every keyword in the range (default: all
//                    stored history, ~16 months) from the lifetime store, added up across clients three ways:
//                    the exact keyword, its pattern (the city becomes "{city}": "ceramic coating {city}"), and
//                    its service ("ceramic coating"). Impressions, clicks, CTR, impression-weighted position, and
//                    how many clients share it. Branded searches are left out unless asked for. Optionally
//                    writes the full lists as CSV files to a local folder.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { gsc, gscClients, makeEnricher, excludedQueriesFor } from "../gscSource.mjs";
import { guarded, json } from "../toolkit.mjs";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Two clients at a time: each is one large read of the shared store. */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

/** Add one client's keyword row to a list keyed by exact keyword, pattern or service. */
export function addRow(map, key, r, client) {
  const e = map.get(key) ?? { key, impressions: 0, clicks: 0, posWeighted: 0, clients: new Map(), keywords: new Set() };
  e.impressions += r.impressions;
  e.clicks += r.clicks;
  e.posWeighted += r.position * r.impressions;
  e.clients.set(client, (e.clients.get(client) ?? 0) + r.impressions);
  e.keywords.add(r.query);
  map.set(key, e);
}

/** A list as rows, most impressions first. */
export function toRows(map, top, minClients = 1) {
  return [...map.values()]
    .filter((e) => e.clients.size >= minClients)
    .sort((a, b) => b.impressions - a.impressions || b.clients.size - a.clients.size || a.key.localeCompare(b.key))
    .slice(0, top)
    .map((e) => ({
      keyword: e.key,
      impressions: e.impressions,
      clicks: e.clicks,
      ctrPct: e.impressions ? +((e.clicks / e.impressions) * 100).toFixed(2) : 0,
      avgPosition: e.impressions ? +(e.posWeighted / e.impressions).toFixed(1) : null,
      clients: e.clients.size,
      topClients: [...e.clients.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, impressions]) => ({ name, impressions })),
      ...(e.keywords.size > 1 ? { variants: e.keywords.size, examples: [...e.keywords].slice(0, 3) } : {}),
    }));
}

export function toCsv(list) {
  const cols = ["keyword", "impressions", "clicks", "ctrPct", "avgPosition", "clients", "topClients", "variants"];
  const cell = (r, c) => {
    const v = c === "topClients" ? r.topClients.map((x) => `${x.name} (${x.impressions})`).join(" | ") : (r[c] ?? "");
    const s = String(v);
    // A cell starting with = + - @ is a formula to a spreadsheet: prefix it so it stays text.
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [cols.join(","), ...list.map((r) => cols.map((c) => cell(r, c)).join(","))].join("\n");
}

export function registerFleetKeywordTools(server) {
  server.registerTool(
    "fleet_keywords",
    {
      title: "Most-searched keywords across all clients",
      description:
        'Read-only. What people search for across EVERY client with Search Console connected, from the lifetime store (default range: all stored history, about 16 months, to 3 days ago). Every client\'s keywords are added up across clients three ways — exact keyword, pattern (the city becomes {city}, a ZIP {zip}: "ceramic coating {city}"; "near me" kept) and service ("ceramic coating": places, near-me and modifiers stripped) — with impressions, clicks, CTR, impression-weighted average position, how many clients share it and which clients have the most. Branded searches (each client\'s own name) are left out unless includeBranded. URL exclusions apply as in the app. With outDir, the full lists are also written as CSV files there (an absolute path in your home or a temp folder).',
      inputSchema: {
        start: z.string().regex(DAY).optional().describe("Default: 16 months ago."),
        end: z.string().regex(DAY).optional().describe("Default: 3 days ago."),
        top: z.number().int().min(1).max(1000).optional().describe("Rows per list returned (default 100; the CSVs have every row)."),
        includeBranded: z.boolean().optional(),
        minClients: z.number().int().min(1).max(50).optional().describe("Only keywords shared by at least this many clients (default 1)."),
        outDir: z.string().max(1000).optional(),
      },
    },
    guarded(async ({ start, end, top = 100, includeBranded = false, minClients = 1, outDir }) => {
      const now = Date.now();
      const e = end ?? iso(now - 3 * 86_400_000);
      const s =
        start ??
        (() => {
          const d = new Date(now);
          d.setUTCMonth(d.getUTCMonth() - 16);
          return iso(d.getTime() + 86_400_000);
        })();
      if (outDir) {
        if (!path.isAbsolute(outDir)) throw new Error("outDir must be an absolute path.");
        const real = path.resolve(outDir);
        const inside = (b) => real === b || real.startsWith(b + path.sep);
        if (![os.homedir(), os.tmpdir(), "/tmp", "/private/tmp"].some(inside)) throw new Error("outDir must be inside your home folder or a temp folder.");
      }
      const { keywordPattern, coreService } = await import("../../src/lib/engine/enrich.ts");
      const clients = (await gscClients()).filter((c) => c.gscProperty && c.stored?.daysWithData);
      const exact = new Map();
      const pattern = new Map();
      const service = new Map();
      const perClient = await mapLimit(clients, 2, async (c) => {
        try {
          const [res, enrich, hidden] = await Promise.all([gsc.queries(c, s, e, { limit: 200000 }), makeEnricher(c), excludedQueriesFor(c, s, e)]);
          const cities = c.rules?.cities ?? [];
          let kept = 0;
          let branded = 0;
          for (const raw of res.rows || []) {
            if (hidden.has(raw.query)) continue;
            const r = enrich(raw);
            if (r.branded && !includeBranded) {
              branded++;
              continue;
            }
            kept++;
            const q = String(r.query).toLowerCase().trim();
            addRow(exact, q, r, c.name);
            addRow(pattern, keywordPattern(q, cities), r, c.name);
            addRow(service, coreService(q, cities), r, c.name);
          }
          return { name: c.name, keywords: kept, brandedLeftOut: branded };
        } catch (err) {
          return { name: c.name, error: String(err?.message || err) };
        }
      });
      const out = {
        range: { start: s, end: e },
        clientsRead: perClient.filter((x) => !x.error).map((x) => ({ name: x.name, keywords: x.keywords })),
        clientsFailed: perClient.filter((x) => x.error),
        brandedLeftOut: !includeBranded,
        totals: {
          distinctKeywords: exact.size,
          distinctPatterns: pattern.size,
          distinctServices: service.size,
          impressions: [...exact.values()].reduce((n, v) => n + v.impressions, 0),
          clicks: [...exact.values()].reduce((n, v) => n + v.clicks, 0),
        },
        topKeywords: toRows(exact, top, minClients),
        topPatterns: toRows(pattern, top, minClients),
        topServices: toRows(service, top, minClients),
      };
      if (outDir) {
        const real = path.resolve(outDir);
        await fs.mkdir(real, { recursive: true });
        const files = {};
        for (const [name, m] of [["keywords", exact], ["patterns", pattern], ["services", service]]) {
          const f = path.join(real, `fleet-${name}-${s}-to-${e}.csv`);
          await fs.writeFile(f, toCsv(toRows(m, 10_000_000, minClients)), "utf8");
          files[name] = f;
        }
        out.files = files;
      }
      return json(out);
    }),
  );
}
