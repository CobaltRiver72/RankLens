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
