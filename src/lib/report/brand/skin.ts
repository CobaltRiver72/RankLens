// ---------------------------------------------------------------------------
// The Shop Positioner skin for every report RankLens renders (HTML and PDF): the agency's own report CSS (SEO-Main/_Reporting/_Brand/sp-brand.css)
// adapted to the class names RankLens's sections already use, plus the page around them: the black cover, the logo and ghost mark on every
// page, the footer, the numbered sections in the kit's order and the black closing panel.
//
// The colours and fonts are locked by the kit: RED ED1E24, BLACK 0B0B0D, INK 1B1E22, DGRAY 5C6168, GRAY 9A9A9A, LINE D9D9D9, FILL F5F5F5;
// Orbitron for every heading, label and big figure (always capitals), Arial for every word of body copy. No other colour is added; the map
// scan's green-to-yellow cells are the gold-standard report's own legend for a Google Maps grid.
//
// The app's own screens keep the RankLens design system (docs/DESIGN-SYSTEM.md); this is for client-facing reports only.
// Self-contained on purpose: the font and logos are data URIs in one style block (`id="sp-assets"`), so the page prints the same from a
// sandboxed frame, from the private link and from a saved file. Nothing is fetched. Pure.
// ---------------------------------------------------------------------------

import { LOCKUP_PNG, MARK_BLACK_PNG, MARK_WHITE_PNG, ORBITRON_TTF } from "./assets.ts";
import { esc } from "./parts.ts";
import { glossaryFor, noEmDash } from "./plain.ts";
import { SP_BRAND, brandKey, type BrandSpec } from "./brands.ts";

export const BRAND = { red: "#ED1E24", black: "#0B0B0D", ink: "#1B1E22", dgray: "#5C6168", gray: "#9A9A9A", line: "#D9D9D9", fill: "#F5F5F5" } as const;

/** The agency's name and site as printed on a report (the kit: "On reports and decks: yes"). Wrapped in markers so the hard-rule check can tell furniture from content. */
const MARK_OPEN = "<!--sp:brand-->";
const MARK_CLOSE = "<!--/sp:brand-->";
const furniture = (html: string) => `${MARK_OPEN}${html}${MARK_CLOSE}`;
/** The page with the agency's own furniture (cover line, footer, closing line) taken out: what is left is the content the agency-name rule applies to. */
export const withoutBrandFurniture = (html: string) => html.replace(/<!--sp:brand-->[\s\S]*?<!--\/sp:brand-->/g, " ");

/** The fonts and logos, as one block. The only place the data lives, so a viewer that does not need them (a model reading the page) can leave it out. */
export function assetsBlock(brand: BrandSpec = SP_BRAND): string {
  if (brand.kind === "agency") return `<style id="sp-assets">${brand.logo ? `:root{--logo-lockup:url('${brand.logo}')}` : ""}</style>`;
  return `<style id="sp-assets">@font-face{font-family:'Orbitron';font-style:normal;font-weight:400 900;src:url('data:font/ttf;base64,${ORBITRON_TTF}') format('truetype')}:root{--logo-lockup:url('data:image/png;base64,${LOCKUP_PNG}');--logo-mark-black:url('data:image/png;base64,${MARK_BLACK_PNG}');--logo-mark-white:url('data:image/png;base64,${MARK_WHITE_PNG}')}</style>`;
}
/** The same page without the embedded font and logos (for a reader that only needs the words). It would print in a fallback font, so it is never stored. */
export const withoutAssets = (html: string) => html.replace(/<style id="sp-assets">[\s\S]*?<\/style>/, "<!-- brand fonts and logos are embedded in the stored page -->");

// One unit for type: 1pt on paper, a size that reads on a screen. Everything below is written in `--u`, so the report is the same page in both.
// The page margin is 0 on purpose: a browser prints its own header and footer (the address, the date) in the page margin, and with none there
// is nowhere for them to go, so a client's PDF never carries a file path. The 11 / 12 / 10 mm of the kit are made inside the page instead
// (the repeating logo row at the top, the side padding, the fixed footer).
export const BASE_CSS = `@page{size:A4;margin:0}
:root{--red:#5048e5;--black:#1b1f2a;--ink:#1b1f2a;--dgray:#566070;--gray:#8a93a3;--line:#e3e6ec;--fill:#f4f5fb;--mute:var(--dgray);--accent:var(--red);--soft:var(--fill);--u:1pt;--display:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;--body:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;--caps:none;color-scheme:light only}
@media screen{:root{--u:1.62px}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:#fff;color:var(--ink);font:calc(9.2*var(--u))/1.45 var(--body);-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sp-page{width:100%;table-layout:fixed;border-collapse:collapse;break-inside:auto}
.sp-page>thead>tr>td,.sp-page>tbody>tr>td,.sp-page>tfoot>tr>td{padding:0;border:0}
@media screen{.sp-page{max-width:200mm;margin:0 auto}.sp-page>thead>tr>td,.sp-page>tbody>tr>td,.sp-page>tfoot>tr>td{padding:0 16px}}
.sp-head{position:relative;height:14mm}
.sp-head .lockup{position:absolute;right:0;top:1.5mm;width:34mm;height:9mm;background:var(--logo-lockup) no-repeat right center/contain}
.sp-foot-spacer{height:11mm}
.sp-foot{border-top:1px solid var(--line);padding:2.5mm 0 6mm;margin:8mm auto 0;max-width:200mm;font:calc(7.6*var(--u))/1 var(--body);color:var(--dgray);background:#fff}
@media screen{.sp-foot{padding-left:16px;padding-right:16px}}
@media print{.sp-page>thead>tr>td,.sp-page>tbody>tr>td,.sp-page>tfoot>tr>td{padding-left:12mm;padding-right:12mm}.sp-head{height:25mm}.sp-head .lockup{top:12.5mm}.sp-foot-spacer{display:block;height:21mm}.sp-foot{position:fixed;bottom:10mm;left:12mm;right:12mm;z-index:2;margin:0;max-width:none;padding:2.5mm 0 0}}
@media screen{.sp-foot-spacer{display:none}}
main{position:relative;z-index:1}
.cover{position:relative;z-index:5;background:var(--black);color:#fff;margin:0 0 8mm;padding:12mm 11mm 11mm;overflow:hidden}
.cover:before{content:"";position:absolute;top:0;left:0;right:0;height:2.2mm;background:var(--red)}
.cover .eyebrow{font-family:var(--display);font-size:calc(7.6*var(--u));font-weight:700;letter-spacing:.34em;color:var(--gray);text-transform:var(--caps);margin-bottom:6mm;position:relative;z-index:2}
.cover h1{font-family:var(--display);font-weight:800;font-size:calc(25*var(--u));line-height:1.14;letter-spacing:-.01em;text-transform:var(--caps);margin:0;position:relative;z-index:2;overflow-wrap:anywhere;color:#fff}
.cover h1.l{font-size:calc(20*var(--u))}.cover h1.xl{font-size:calc(16*var(--u))}
.cover h1 .red{color:var(--red)}
.cover .sub{font-size:calc(9.4*var(--u));color:var(--gray);margin-top:6mm;padding-top:4mm;border-top:1px solid rgba(255,255,255,.2);position:relative;z-index:2}
.close{position:relative;background:var(--black);color:#fff;margin:2mm 0 0;padding:4.5mm 8mm 3.5mm;overflow:hidden;break-inside:avoid}
.close .eyebrow{color:var(--gray);letter-spacing:.34em;position:relative;z-index:2;margin-bottom:2mm}
.close h2{font-size:calc(13*var(--u));color:#fff;border:0;padding:0;margin:0 0 2mm;line-height:1.16;position:relative;z-index:2}
.close h2 .red{color:var(--red)}
.close h2 br{display:none}.close h2 .red{margin-left:.35em}
.close p{color:var(--gray);font-size:calc(9*var(--u));position:relative;z-index:2;margin:0}
.eyebrow{font-family:var(--display);font-size:calc(7.4*var(--u));font-weight:700;letter-spacing:.28em;color:var(--red);text-transform:var(--caps);margin:0 0 1.5mm;break-after:avoid}
h1,h2,h3,h4{font-family:var(--display);color:var(--ink)}
h2{font-size:calc(12*var(--u));font-weight:700;text-transform:var(--caps);letter-spacing:-.005em;margin:0 0 3mm;padding-bottom:2mm;border-bottom:2px solid var(--red);break-after:avoid;line-height:1.3}
h3{font-size:calc(8.6*var(--u));font-weight:700;text-transform:var(--caps);letter-spacing:.06em;margin:4mm 0 1.5mm;break-after:avoid}
h4{font-size:calc(7.6*var(--u));font-weight:700;text-transform:var(--caps);letter-spacing:.06em;color:var(--dgray);margin:3mm 0 1mm;break-after:avoid}
section,.sec{margin:0 0 5mm}
p{margin:0 0 2.6mm;orphans:3;widows:3}
.sub,.src,.note,.then{font-size:calc(8.4*var(--u));color:var(--dgray)}
.sub{margin:0 0 2.2mm}.src{margin:0 0 2.2mm}
.tc{color:var(--red)!important;font-weight:700;letter-spacing:.04em}
/* stat boxes: the figure first, whatever order the markup has */
.kpis,.cmp,.stats{display:flex;flex-wrap:wrap;gap:3mm;margin:3mm 0 4mm}
.kpi,.stat{flex:1 1 34mm;min-width:30mm;display:flex;flex-direction:column;align-items:center;border:1px solid var(--line);border-top:3px solid var(--red);background:#fff;padding:3.5mm 2mm;text-align:center;break-inside:avoid}
.kpi .kv,.stat .n{order:1;font-family:var(--display);font-weight:800;font-size:calc(15*var(--u));line-height:1.05;color:var(--ink);overflow-wrap:anywhere}
.kpi .kv.tc,.stat .n.tc{font-size:calc(9*var(--u));font-weight:800;line-height:1.25}
.kpi .kl,.stat .t{order:2;font-size:calc(7.6*var(--u));line-height:1.3;color:var(--dgray);margin-top:1.5mm}
.kpi .then{order:3;margin-top:1mm}.kpi .kc{order:4;font-size:calc(7.6*var(--u));margin-top:1mm;color:var(--dgray)}
.good{color:var(--ink);font-weight:700}.bad{color:var(--red);font-weight:700}
ul.bars,ul.headline,ul.work{list-style:none;margin:0 0 3mm;padding:0}
ul.bars li,ul.headline li,ul.work li{position:relative;padding-left:6mm;margin:0 0 2.4mm;break-inside:avoid}
ul.bars li:before,ul.headline li:before,ul.work li:before{content:"";position:absolute;left:0;top:1.4mm;width:2.6mm;height:2.6mm;background:var(--red)}
ul.bars li b,ul.work li strong{color:var(--ink)}ul.bars li span{color:var(--dgray)}
ul.work li .d{color:var(--gray);margin-right:1.5mm;font-variant-numeric:tabular-nums}
.side{margin-top:3mm}
.table-wrap{margin:2mm 0 4mm}
@media screen{.table-wrap{max-width:100%;overflow-x:auto}main{min-width:0;overflow-wrap:anywhere}}
table{width:100%;border-collapse:collapse;margin:2mm 0 4mm;font-size:calc(8.8*var(--u));break-inside:avoid}
.table-wrap>table{margin:0}
/* A narrow screen scrolls data tables inside their wrapper. It must not
   allocate a keyword or heading only one or two characters of width. */
@media screen{
.table-wrap>table[data-columns="3"]{min-width:360px}
.table-wrap>table[data-columns="4"]{min-width:480px}
.table-wrap>table[data-columns="5"]{min-width:560px}
.table-wrap>table[data-columns="6"]{min-width:660px}
.table-wrap>table[data-columns="7"]{min-width:740px}
}
table.long{break-inside:auto}
th{font-family:var(--display);font-size:calc(7.2*var(--u));font-weight:700;letter-spacing:.08em;text-transform:var(--caps);background:var(--black);color:#fff;text-align:left;padding:2mm 2.5mm;vertical-align:bottom;overflow-wrap:normal;word-break:normal}
thead{display:table-header-group}
tr{break-inside:avoid}
td{padding:1.7mm 2.5mm;border-bottom:1px solid var(--line);vertical-align:top}
td.n,th.n{text-align:right}
td.n{font-variant-numeric:tabular-nums}
td.was{color:var(--gray);white-space:nowrap}
/* figures in a table stay in the body type so a client can read them (a stylised display face can make an 8 look like a B) */
/* Search visibility includes sentences as well as short numbers. Keep its
   columns readable; on phones scroll the table instead of crushing labels. */
.visibility-table>table{table-layout:fixed}
.visibility-table td{white-space:normal;overflow-wrap:break-word;word-break:normal}
.visibility-table td.reading{text-align:left;font-weight:400}
@media screen{.table-wrap.visibility-table>table{min-width:620px}}
td.now{font-family:var(--body);font-weight:700;font-size:calc(9*var(--u));color:var(--red);white-space:normal}
td .sub{margin:.5mm 0 0}
td.tc{white-space:nowrap}
.tag{display:inline-block;border:1px solid var(--line);color:var(--dgray);padding:0 1.5mm;font-size:calc(6.8*var(--u));text-transform:var(--caps);letter-spacing:.06em;white-space:nowrap;vertical-align:middle}
.panel{background:var(--fill);border-left:3px solid var(--red);padding:3.5mm 4.5mm;margin:0 0 3.5mm;break-inside:avoid}
.panel h4{font-size:calc(8.4*var(--u));letter-spacing:.04em;color:var(--ink);margin:0 0 2mm}
.panel p:last-child,.panel ul:last-child{margin-bottom:0}
.panel ul{margin:0;padding-left:5mm}.panel li{margin:0 0 1.6mm}
.dark{background:var(--black);color:#fff;padding:4mm 5mm;margin:0 0 3.5mm;break-inside:avoid}
.dark .eyebrow{color:var(--red);margin-bottom:2mm}.dark p{color:#E8E8E8;margin:0}.dark b{color:#fff}
.cols{display:flex;gap:7mm;align-items:flex-start;break-inside:avoid;margin:0 0 3mm}.cols>div{flex:1;min-width:0}
@media screen and (max-width:560px){.cols{flex-direction:column;gap:3mm}.cover{padding:10mm 7mm}}
.chart{margin:0}.chart svg{display:block;width:100%;height:auto;max-width:100mm}.chart-title{font-family:var(--display);font-size:calc(7.4*var(--u));font-weight:700;letter-spacing:.12em;text-transform:var(--caps);color:var(--dgray);margin:0 0 1mm}
ol.steps{list-style:none;counter-reset:s;margin:0 0 3mm;padding:0}
ol.steps li{counter-increment:s;position:relative;padding-left:8mm;margin-bottom:2.6mm;break-inside:avoid}
ol.steps li:before{content:counter(s);position:absolute;left:0;top:0;width:5mm;height:5mm;background:var(--black);color:#fff;font-family:var(--display);font-size:calc(7.4*var(--u));font-weight:700;display:flex;align-items:center;justify-content:center}
ol.steps li b{color:var(--ink)}
.shots{display:flex;flex-wrap:wrap;gap:4mm}.shots figure{margin:0;flex:1 1 70mm;min-width:0;break-inside:avoid}.shots img{width:100%;height:auto;border:1px solid var(--line);display:block}.shots figcaption{color:var(--dgray);font-size:calc(7.6*var(--u));margin-top:1mm}
.keep{break-inside:avoid}
.chart .b0{fill:var(--gray)}.chart .b1{fill:var(--red)}.chart .tg{fill:var(--dgray)}.chart .ti{fill:var(--ink)}
/* an intro, a stat row or a short list travels with the table or chart it introduces; the honest part stays on one page when it fits */
h2+.sub,h2+.src,h3+.sub,.kpis,.cmp{break-after:avoid}
.sub+.table-wrap,.src+.table-wrap,.kpis+.table-wrap,.cmp+.table-wrap,ul.work+.table-wrap,.sub+.kpis,.src+.cmp,.sub+.cols{break-before:avoid}

a{color:inherit;text-decoration:none}
/* since we started */
.gridpair{display:flex;gap:6mm;margin:2mm 0 3mm;break-inside:avoid}.gridpair>div{flex:1;min-width:0}
.gpics{display:grid;grid-template-columns:minmax(0,1fr);gap:5mm}.gpics.gsmall{grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-flow:row dense}.gcard{min-width:0;border:1px solid var(--line);border-radius:2mm;padding:3mm;break-inside:avoid}.gcard.gcompare{grid-column:1/-1}.gridchange{margin:2mm 0 0}.gcard .mini{max-width:100%}
@media screen and (max-width:700px){.gpics.gsmall{grid-template-columns:minmax(0,1fr)}.gcard .gridpair{flex-direction:column}}
.mini{border-collapse:separate;border-spacing:2px;margin:2px 0;font-size:calc(7*var(--u));width:auto;break-inside:avoid}.mini td{width:5mm;height:5mm;padding:0;border:0;text-align:center;vertical-align:middle;font-variant-numeric:tabular-nums}
.gridpair .mini{font-size:calc(7.6*var(--u))}.gridpair .mini td{width:6.4mm;height:6.4mm}
.r1{background:#2E7D4F;color:#fff}.r2{background:#7FB069;color:#fff}.r3{background:#E8A33D;color:#1B1E22}.r4{background:#F1D04B;color:#1B1E22}.r5{background:var(--line);color:var(--dgray)}
.said{border-left:3px solid var(--line);margin:1.5mm 0;padding:.5mm 3mm;font-size:calc(8.6*var(--u));break-inside:avoid}.said .sub{margin:0}
.twocol{display:flex;gap:5mm;break-inside:avoid}.twocol>div{flex:1;min-width:0}
@media screen and (max-width:560px){.gridpair,.twocol{flex-direction:column}}
/* year in review */
.trends{display:flex;flex-wrap:wrap;gap:4mm;margin:0 0 3mm}.trend{flex:1 1 52mm;min-width:0;border:1px solid var(--line);border-top:3px solid var(--red);padding:2.5mm 3mm;break-inside:avoid}.trend .kl{font-family:var(--display);font-size:calc(7*var(--u));font-weight:700;letter-spacing:.06em;text-transform:var(--caps);color:var(--dgray);margin-bottom:1mm}.trend .sub{margin:1mm 0 0}.trend svg{display:block;width:100%;height:auto}
.plan{border:1px dashed var(--line);padding:3mm 4mm;break-inside:avoid}.plan .rule{border-bottom:1px solid var(--line);height:8mm}
.bar{height:2.4mm;background:var(--red)}
@media print{*{-webkit-print-color-adjust:exact;print-color-adjust:exact}.table-wrap{overflow:visible}}`;

/** What is Shop Positioner's alone: Orbitron and capitals, the ghost mark on every page and the red/white mark bleeding off the cover and the closing panel. */
export const SP_THEME_CSS = `:root{--red:#ED1E24;--black:#0B0B0D;--ink:#1B1E22;--dgray:#5C6168;--gray:#9A9A9A;--line:#D9D9D9;--fill:#F5F5F5;--display:Orbitron,Arial,sans-serif;--body:Arial,Helvetica,sans-serif;--caps:uppercase}
.sp-ghost{position:fixed;top:66mm;right:-34mm;width:100mm;height:100mm;background:var(--logo-mark-black) no-repeat center/contain;opacity:.04;z-index:0;pointer-events:none}
.cover:after{content:"";position:absolute;top:-26mm;right:-20mm;width:92mm;height:92mm;background:var(--logo-mark-white) no-repeat center/contain;opacity:.22}
.close:after{content:"";position:absolute;bottom:-30mm;right:-20mm;width:88mm;height:88mm;background:var(--logo-mark-white) no-repeat center/contain;opacity:.2}`;
/** The agency's own report skin: the kit's CSS with its theme. */
export const BRAND_CSS = BASE_CSS + SP_THEME_CSS;

/**
 * The clean look for a custom agency (the RankLens report template before the Shop Positioner skin): system sans type, no capitals, soft panels, the agency's one
 * accent colour in place of the red. Layered over the same structure and print rules, so nothing about the page's order or breaks differs.
 */
export const agencyCss = (accent: string) => `:root{--red:${accent};--accent:${accent}}
.sp-head .lockup{background-position:right center}
.sp-head .agency-name{position:absolute;right:0;top:3mm;font:700 calc(10*var(--u))/1.2 var(--body);color:var(--red);text-align:right;max-width:90mm}
.cover{background:#fff;color:var(--ink);padding:7mm 0 5mm;margin:0 0 7mm;border-top:3px solid var(--red);border-bottom:1px solid var(--line)}
.cover:before,.cover:after,.close:after{display:none}
.cover .eyebrow{color:var(--red);font-weight:700;letter-spacing:.06em;font-size:calc(8.4*var(--u));margin-bottom:4mm}
.cover h1{color:var(--ink);font-weight:700;font-size:calc(24*var(--u));letter-spacing:0;line-height:1.2}
.cover h1.l{font-size:calc(20*var(--u))}.cover h1.xl{font-size:calc(16*var(--u))}
.cover h1 .red{color:var(--red)}
.cover .sub{color:var(--dgray);border-top:1px solid var(--line);margin-top:4mm;padding-top:3mm}
.close{background:var(--fill);color:var(--ink);border-left:4px solid var(--red);padding:4mm 8mm 4mm}
.close .eyebrow{color:var(--red);letter-spacing:.06em}.close h2{color:var(--ink);font-size:calc(13*var(--u))}.close p{color:var(--dgray)}
.eyebrow{letter-spacing:.06em;font-size:calc(8.2*var(--u))}
h2{font-size:calc(14*var(--u));letter-spacing:0;border-bottom-width:2px}
h3{font-size:calc(10.5*var(--u));letter-spacing:0}
h4{font-size:calc(8.6*var(--u));letter-spacing:0}
th{background:var(--fill);color:var(--dgray);letter-spacing:0;font-size:calc(7.8*var(--u));border-bottom:1px solid var(--line)}
.kpi,.stat{border:1px solid var(--line);border-radius:10px}
.kpi .kv,.stat .n{font-weight:700;font-size:calc(17*var(--u))}
.kpi .kv.tc,.stat .n.tc{font-size:calc(9*var(--u))}
.panel{border-radius:0 8px 8px 0}
.dark{background:var(--fill);color:var(--ink);border-left:3px solid var(--red);border-radius:0 8px 8px 0}.dark .eyebrow{color:var(--red)}.dark p,.dark b{color:var(--ink)}
.tag{border-radius:4px;background:#eef0f6;border-color:#eef0f6;text-transform:none;letter-spacing:0}
ol.steps li:before{background:var(--red);border-radius:50%;font-family:var(--body)}
.chart-title,.trend .kl{letter-spacing:.02em}
.sp-foot{color:var(--mute)}`;

/** The groups of sections and their eyebrows, in the kit's locked order (README, "Section order, same as the deck"). */
export const KIT_GROUPS = [
  { key: "rank", label: "Where you rank now" },
  { key: "gbp", label: "Your Google Business Profile" },
  { key: "ai", label: "Showing up in AI search" },
  { key: "honest", label: "The honest part" },
  { key: "onpage", label: "What was done, on the site" },
  { key: "offpage", label: "What was done, off the site" },
  { key: "next", label: "What happens next" },
] as const;

export interface BrandSection {
  group: string;
  html: string;
}
export interface BrandDoc {
  /** Monthly copy catalog only; other report kinds keep their existing markup. */
  copyScopes?: boolean;
  /** Fixed opening note, before the short version. */
  opening?: string;
  /** Monthly reports use the shared, final-text glossary. */
  sharedGlossary?: boolean;
  title: string;
  lang?: string;
  /** Printed in the footer: "© Shop Positioner LLC <year>". */
  year: number;
  cover: { eyebrow: string; lines: [string, string]; red: string; sub: string };
  /** Section 1: red-bar bullets (already text) and the stat row (already html). Null: no short version (an internal page). */
  short: { eyebrow?: string; title: string; bullets: string[]; empty?: string; stats?: string } | null;
  sections: BrandSection[];
  groups?: readonly { key: string; label: string }[];
  /** The sections are already in the order to print (a client's own order): each time the group changes a new numbered part starts. Default: the groups' order. */
  inOrder?: boolean;
  /** `note` defaults to "Questions on anything in this report go to your <brand> contact and get answered there." */
  closing: { eyebrow: string; line1: string; line2: string; note?: string };
  css?: string;
  /** An internal page (the portfolio): its own groups, no jargon rewriting by the caller. */
}

/**
 * Roughly how much of a page a section takes, in lines: a section that is short enough is kept whole on one page (it moves to the next page
 * rather than being cut), a longer one flows and breaks between its rows and blocks. Hand-counted from the markup, never measured.
 */
export function sectionWeight(html: string): number {
  const count = (re: RegExp) => (html.match(re) ?? []).length;
  return count(/<tr\b/g) * 1.2 + count(/<li\b/g) * 1.4 + count(/class="kpis"|class="cmp"/g) * 4 + count(/<h3\b|<h4\b/g) * 1.6 + count(/<svg\b/g) * 7 + count(/<p\b/g) * 1.6 + count(/class="mini"/g) * 6 + count(/<img\b/g) * 12;
}
const KEEP_BELOW = 9;

const titleSize = (name: string) => (name.length > 30 ? "xl" : name.length > 19 ? "l" : "");

/**
 * The page. Sections come in the order of `groups`; each present group is numbered ("Section 2 · Where you rank now") on its first section,
 * the short version being section 1. A section's own `<h2>` stays. Tables long enough to cross a page are allowed to, with their header repeated;
 * every other table, chart and stat row moves whole to the next page (the kit's print rules).
 */
export function renderBrandDoc(d: BrandDoc, brand: BrandSpec = SP_BRAND): string {
  const groups = d.groups ?? KIT_GROUPS;
  let n = d.short ? 1 : 0;
  const body: string[] = [];
  const keep = (html: string) => (sectionWeight(html) <= KEEP_BELOW ? html.replace(/<section(?![^>]*\bclass=)/, '<section class="keep"') : html);
  // The sections in print order: by group (the default), or as given (a client's own order), where a new numbered part starts at each change of group.
  const seq = d.inOrder ? d.sections.filter((s) => s.html.trim()) : groups.flatMap((g) => d.sections.filter((s) => s.group === g.key && s.html.trim()));
  let prev: string | null = null;
  for (const s of seq) {
    const html = keep(s.html);
    if (s.group === prev) {
      body.push(html);
      continue;
    }
    prev = s.group;
    n += 1;
    const label = groups.find((g) => g.key === s.group)?.label ?? "";
    body.push(html.replace(/<section([^>]*)>/, `<section$1><div class="eyebrow">Section ${n} &middot; ${esc(label)}</div>`));
  }
  // The agency's name, logo and website, on the cover, the logo row and the footer: the only places a brand is named.
  const named = (s: string) => s.replace(/\{brand\}/g, esc(brand.name));
  const head = brand.kind === "sp" ? '<div data-report-scope="brand" class="sp-head"><div class="lockup" role="img" aria-label="Shop Positioner"></div></div>' : brand.logo ? `<div data-report-scope="brand" class="sp-head"><div class="lockup" role="img" aria-label="${esc(brand.name)}"></div></div>` : `<div data-report-scope="brand" class="sp-head"><div class="agency-name">${esc(brand.name)}</div></div>`;
  const footer = brand.kind === "sp" ? `&copy; Shop Positioner LLC ${d.year} &nbsp;|&nbsp; shoppositioner.com` : `&copy; ${esc(brand.name)} ${d.year}${brand.website ? ` &nbsp;|&nbsp; ${esc(brand.website)}` : ""}`;
  const sh = d.short;
  const short = sh
    ? `<section data-report-scope="short" class="keep"><div class="eyebrow">${esc(sh.eyebrow ?? "Section 1 · The short version")}</div><h2>${esc(sh.title)}</h2>${sh.bullets.length ? `<ul class="bars">${sh.bullets.join("")}</ul>` : `<p>${esc(sh.empty ?? "")}</p>`}${sh.stats ?? ""}</section>`
    : "";
  const bodyHtml = (short + body.join("")).replace(/<table\b([^>]*)>([\s\S]*?)<\/table>/g, (_m, attrs: string, inner: string) => {
    const header = /<thead\b[^>]*>([\s\S]*?)<\/thead>/.exec(inner)?.[1] ?? "";
    const columns = (header.match(/<th\b/g) ?? []).length;
    // Attributes keep existing copy ids intact; a new class would rename them.
    const measured = columns ? `${attrs} data-columns="${Math.min(columns, 7)}"` : attrs;
    const long = !/\bclass=/.test(attrs) && (inner.match(/<tr\b/g) ?? []).length > 6;
    return `<table${long ? ' class="long"' : ""}${measured}>${inner}</table>`;
  });
  // One plain sentence for any concept that had to be named (the kit: never a term left bare).
  const text = bodyHtml.replace(/<[^>]*>/g, " ");
  const gloss = d.sharedGlossary ? [] : glossaryFor(text);
  const glossHtml = gloss.length ? `<div data-report-scope="glossary" class="panel"><h4>In plain words</h4>${gloss.map((g) => `<p>${esc(g)}</p>`).join("")}</div>` : "";
  const html = `<!doctype html><html lang="${d.lang ?? "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.title)}</title>${furniture(`<meta name="report-brand" content="${esc(brandKey(brand))}"><meta name="report-brand-name" content="${esc(brand.name)}">`)}${assetsBlock(brand)}<style>
${brand.kind === "agency" ? BASE_CSS + agencyCss(brand.accent) : BRAND_CSS}${d.css ?? ""}
</style></head><body>${brand.kind === "sp" ? '<div class="sp-ghost"></div>' : ""}<table class="sp-page"><thead><tr><td>${furniture(head)}</td></tr></thead><tfoot><tr><td><div class="sp-foot-spacer"></div></td></tr></tfoot><tbody><tr><td><main>
<div data-report-scope="cover" class="cover">${furniture(`<div class="eyebrow">${named(d.cover.eyebrow)}</div>`)}<h1 class="${titleSize(d.cover.lines[0])}">${esc(d.cover.lines[0])}<br>${esc(d.cover.lines[1])}<br><span class="red">${esc(d.cover.red)}</span></h1><div class="sub">${d.cover.sub}</div></div>
${d.opening ?? ""}${bodyHtml}${glossHtml}
<div data-report-scope="closing" class="close">${furniture(`<div class="eyebrow">${named(d.closing.eyebrow)}</div>`)}<h2>${esc(d.closing.line1)}<br><span class="red">${esc(d.closing.line2)}</span></h2><p>${furniture(esc(d.closing.note ?? `Questions on anything in this report go to your ${brand.name} contact and get answered there.`))}</p></div>
</main></td></tr></tbody></table>${furniture(`<div data-report-scope="footer" class="sp-foot">${footer}</div>`)}</body></html>`;
  // No em dash anywhere on the page (the kit's hard rule), whatever text a client's own data brought in.
  return noEmDash(d.copyScopes ? html : html.replace(/\sdata-report-scope="[^"]*"/g,""));
}

/** The cover eyebrow every client report carries. */
export const COVER_EYEBROW = "{brand} &nbsp;&middot;&nbsp; SEO Progress Report";
