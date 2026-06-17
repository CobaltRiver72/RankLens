import { toCsv } from "../src/lib/export";
const rows = [
  { q: 'plumber, near me', n: 'say "hi"', c: 129 },
  { q: 'multi\nline', n: '', c: 0 },
];
console.log(toCsv([
  { key: "q", label: "Query", value: r => r.q },
  { key: "n", label: "Note", value: r => r.n },
  { key: "c", label: "Clicks", value: r => r.c },
], rows));
