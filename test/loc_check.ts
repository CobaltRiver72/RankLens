import { enrichQuery, parseLocation, coreService } from "../src/lib/engine/enrich";
const qs = ["ceramic coating keller tx","car detailing fayetteville nc","mobile detailing near me","paint correction euless tx","car detailing","best plumber san antonio tx","window tinting 28314","detailing raleigh durham nc","ceramic coating cost","auto detailing hope mills nc"];
for (const q of qs) {
  const e = enrichQuery(q, false, { services: ["ceramic coating","detailing","paint correction","window tinting","plumber"] });
  console.log(`${q.padEnd(34)} | intent=${(e.intent).padEnd(13)} geo=${(e.geo||"-").padEnd(16)} service="${coreService(q)}"`);
}
