import { esc } from "./brand/parts.ts";
import { richText } from "./content.ts";

/** Presentation only: retain the saved authored copy and reject ambiguous rows. */
export function serviceQueryTable(block: { title: string; text: string; html?: string }): string | undefined {
  if (block.html !== undefined || !/services.*search data/i.test(block.title)) return undefined;
  const lines = block.text.split(/\r?\n/);
  const first = lines.findIndex(line => /^\*\*[^*]+:\*\*/.test(line));
  if (first < 0) return undefined;
  let end = first;
  const rows: string[] = [];
  let measured = 0;
  while (end < lines.length && lines[end].trim()) {
    const match = /^\*\*([^*]+):\*\*\s+(.+)$/.exec(lines[end]);
    if (!match) return undefined;
    const [, service, value] = match;
    const values = /^([^|]+)\s*\|\s*(\d[\d,]*) shown\s*\|\s*(\d[\d,]*) clicks?\s*\|\s*position (\d+(?:\.\d+)?)\.?$/.exec(value);
    if (values) {
      const [, query, shown, clicks, position] = values;
      if (Number(position) <= 0 || Number(clicks.replaceAll(",", "")) > Number(shown.replaceAll(",", ""))) return undefined;
      rows.push(`<tr><th scope="row">${esc(service)}</th><td data-label="Exact search">${esc(query.trim())}</td><td data-label="Times shown" class="sqt-number">${esc(shown)}</td><td data-label="Clicks" class="sqt-number">${esc(clicks)}</td><td data-label="Average position" class="sqt-number">${esc(position)}</td></tr>`);
      measured++;
    } else if (/^No row was available for .+\. That does not prove the service never appeared\.$/.test(value)) {
      rows.push(`<tr class="sqt-unavailable"><th scope="row">${esc(service)}</th><td colspan="4" data-label="Data status">${esc(value)}</td></tr>`);
    } else return undefined;
    end++;
  }
  if (!measured || rows.length < 2 || lines.slice(end).some(line => /^\*\*[^*]+:\*\*/.test(line))) return undefined;
  const paragraphs = (text: string) => text.trim().split(/\n\s*\n/).filter(Boolean).map(p => `<p>${richText(p)}</p>`).join("");
  return `<section class="service-query-section"><style>${SERVICE_QUERY_TABLE_CSS}</style><h2>${esc(block.title)}</h2>${paragraphs(lines.slice(0, first).join("\n"))}<div class="service-query-table"><table aria-label="Service search data"><thead><tr><th scope="col">Service</th><th scope="col">Exact search</th><th scope="col">Times shown</th><th scope="col">Clicks</th><th scope="col">Average position</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>${paragraphs(lines.slice(end).join("\n"))}</section>`;
}

export const SERVICE_QUERY_TABLE_CSS = `
.service-query-table{margin:20px 0 24px;width:100%}
.service-query-table table{width:100%;table-layout:fixed;border-collapse:collapse;font-size:16px;line-height:1.45}
.service-query-table th,.service-query-table td{padding:12px 10px;border-bottom:1px solid #dce1e7;vertical-align:top;overflow-wrap:anywhere;text-align:left}
.service-query-table thead th{background:#f1f4f7;font-weight:700;font-size:13px;line-height:1.35}
.service-query-table thead th:first-child{width:23%}.service-query-table thead th:nth-child(2){width:37%}
.service-query-table thead th:nth-child(n+3){width:13.333%;text-align:right}
.service-query-table tbody th{font-weight:700}.service-query-table td.sqt-number{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.service-query-table .sqt-unavailable td{color:#505968;font-size:14px}
@media screen and (max-width:600px){
.service-query-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.service-query-table table,.service-query-table tbody,.service-query-table tr{display:block;width:100%}
.service-query-table tr{padding:12px 0;border-bottom:1px solid #dce1e7}
.service-query-table tbody th{display:block;border:0;padding:0 0 8px;font-size:17px}
.service-query-table td,.service-query-table td.sqt-number{display:grid;grid-template-columns:minmax(105px,38%) minmax(0,1fr);gap:12px;border:0;padding:4px 0;text-align:left;white-space:normal}
.service-query-table td:before{content:attr(data-label);font-size:13px;font-weight:600;color:#505968}
}
@media print{.service-query-section{break-inside:avoid;page-break-inside:avoid}.service-query-table{overflow:visible}.service-query-table table{font-size:13px}.service-query-table th,.service-query-table td{padding:8px}.service-query-table thead{display:table-header-group}.service-query-table tr{break-inside:avoid;page-break-inside:avoid}}
`;
