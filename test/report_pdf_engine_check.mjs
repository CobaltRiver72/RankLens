import assert from 'node:assert/strict';
// Reproduce Passenger's unavailable stdin without changing the parent's stream.
Object.defineProperty(process, 'stdin', {get() {throw Object.assign(new Error('open EEXIST'), {code:'EEXIST'});}});
const {reportPdf} = await import('../server/reportPdf.mjs');
const bytes = await reportPdf('<!doctype html><html><head><style>@page{size:Letter;margin:0}</style></head><body><h1>A saved report</h1></body></html>');
assert.equal(bytes.subarray(0,5).toString(), '%PDF-');
assert.ok(bytes.length > 1000);
console.log('PDF export works with unavailable host stdin.');
