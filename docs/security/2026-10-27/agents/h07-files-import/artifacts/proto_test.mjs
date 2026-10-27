// Builds crafted xlsx variants in memory and checks whether xlsx@0.18.5 pollutes Object.prototype.
import { createRequire } from "node:module";
const R = createRequire("/Users/kalrajvirk/Claude/RankLens/.claude/worktrees/elegant-wozniak-b78e64/package.json");
const XLSX = R("xlsx"); const JSZip = R("jszip");
const base = (sheetName, extraWb = "", sheetXml = '<row r="1"><c r="A1" t="inlineStr"><is><t>url</t></is></c></row>', props = "") => {
  const z = new JSZip();
  z.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');
  z.file("_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  z.file("xl/_rels/workbook.xml.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>');
  z.file("xl/workbook.xml", `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>${extraWb}</workbook>`);
  z.file("xl/worksheets/sheet1.xml", `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetXml}</sheetData></worksheet>`);
  return z.generateAsync({ type: "uint8array" });
};
const variants = {
  sheetProto: () => base("__proto__"),
  definedName: () => base("S", '<definedNames><definedName name="__proto__">S!A1</definedName></definedNames>'),
  cellProto: () => base("S", "", '<row r="1"><c r="__proto__" t="inlineStr"><is><t>x</t></is></c></row>'),
};
for (const [n, f] of Object.entries(variants)) {
  const bytes = await f();
  let err = null, wb;
  try { wb = XLSX.read(bytes.buffer, { type: "array" }); } catch (e) { err = String(e.message).slice(0, 80); }
  const polluted = Object.getOwnPropertyNames(Object.prototype).filter(k => !["constructor","__defineGetter__","__defineSetter__","hasOwnProperty","__lookupGetter__","__lookupSetter__","isPrototypeOf","propertyIsEnumerable","toString","valueOf","__proto__","toLocaleString"].includes(k));
  console.log(n, "err=", err, "sheets=", wb && JSON.stringify(wb.SheetNames), "polluted=", JSON.stringify(polluted));
}
