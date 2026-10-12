import { rankStrings, scoreMatch } from "../src/lib/engine/search";
const kws = ["plumber near me","emergency plumber near me","water heater repair","best plumber austin","how to fix a leaky faucet","drain cleaning near me","acme plumbing","tankless water heater installation"];
function show(q: string){
  console.log(`\nquery: "${q}"`);
  rankStrings(q, kws).slice(0,4).forEach(r => console.log(`  ${kws[r.index].padEnd(34)} score=${r.score.toFixed(0)}`));
}
show("plumber");
show("plumer near me");
show("water heater");
show("near me");
console.log("\nexact:", scoreMatch("acme plumbing","acme plumbing"), "| prefix 'plumb'->'plumber near me':", scoreMatch("plumb","plumber near me").toFixed(0));

// Quoted phrases joined by OR (the Local cell's "Open in Keywords"): any one group matching is a match; nothing else is.
const or = rankStrings(`"water heater repair" OR "drain cleaning near me"`, kws).map((r) => kws[r.index]);
if (or.length !== 2 || !or.includes("water heater repair") || !or.includes("drain cleaning near me")) {
  console.error("FAIL: OR of quoted phrases", or);
  process.exit(1);
}
if (scoreMatch(`"plumber" "austin" OR "faucet"`, "best plumber austin") <= 0 || scoreMatch(`"plumber" "austin" OR "faucet"`, "plumber near me") !== 0) {
  console.error("FAIL: a group needs all of its phrases");
  process.exit(1);
}
if (scoreMatch(`"this or that"`, "this or that thing") <= 0) {
  console.error("FAIL: an 'or' inside quotes is part of the phrase");
  process.exit(1);
}
console.log("OR of quoted phrases: ok");
