import assert from "node:assert/strict";
import { buildEntities } from "../src/lib/market/entities.ts";
import { buildCompetitorView } from "../src/lib/market/competitorsView.ts";
const check = {id:"c",keyword:"tint kissimmee", location:"Kissimmee, FL",checkedAt:1,depth:10,items:[
 {type:"maps",cid:"111",title:"First Tint Shop",domain:"facebook.com",rankGroup:1},
 {type:"maps",cid:"222",title:"Second Tint Shop",domain:"facebook.com",rankGroup:2},
 {type:"maps",cid:"333",title:"Third Tint Shop",domain:"yelp.com",rankGroup:3}]};
const organic = [{...check,items:[{type:"organic",domain:"facebook.com",rankGroup:1}]}];
const view = buildCompetitorView({organic,maps:[check],ownDomain:"own.test"});
assert.equal(view.mapsOnly.length,3);
assert.ok(view.mapsOnly.every(r => r.domain === null));
const r=buildEntities({marketOfKeyword:{"tint kissimmee":"m"},organic,maps:[check],grid:[],aiRuns:[],ownDomain:"own.test",ownNames:["Own Shop"],chosenByMarket:{},chosenAll:["facebook.com"],refDomains:{},rosterKey:s=>s});
assert.equal(r.competitors.length,3);
assert.deepEqual(new Set(r.competitors.map(c=>c.entityId)),new Set(["cid:111","cid:222","cid:333"]));
assert.ok(r.competitors.every(c=> !["facebook.com","yelp.com"].includes(c.name)));
console.log("report fixes: business listing competitors passed");
