import assert from "node:assert/strict";
import { checkOne } from "../server/linkCheckApi.mjs";
import { copyChecks } from "../src/lib/html/copyChecks.ts";
const methods:string[]=[];
const answer=await checkOne("https://shop.test/",async (_u:any,o:any)=>{
 methods.push(o.method); assert.ok(o.timeoutMs >= 20000); assert.match(o.headers["user-agent"],/AppleWebKit.*Chrome.*Safari/);
 return {status:o.method === "HEAD" ? 403 : 200,body:{cancel:async()=>{}}};
});
assert.deepEqual(methods,["HEAD","GET"]); assert.equal(answer.status,200); assert.equal(answer.ok,true);
const finding=copyChecks({kind:"release",html:'<p><a href="https://shop.test/">Shop</a></p>',answers:{"https://shop.test/":answer}}).find(f=>f.id==="targets");
assert.match(finding?.detail ?? "",/HTTP 200/);
assert.equal((await checkOne("file:///private/test",()=>{throw Error("no fetch")})).ok,false);
console.log("report fixes: browser link checker and HTTP status passed");
