import { pageSearchQuery, pageSearchText } from "../src/lib/utils";
import { scoreMatch } from "../src/lib/engine/search";
const page = "https://nvscustoms.com/window-tinting-wilmington-nc-578211bc/";
const cand = pageSearchText(page);
const other = pageSearchText("https://nvscustoms.com/ceramic-coating-raleigh-nc/");
for (const q of [
  "https://nvscustoms.com/window-tinting-wilmington-nc-578211bc/",
  "nvscustoms.com/window-tinting-wilmington-nc-578211bc/",
  "window-tinting-wilmington-nc-578211bc",
  "window tinting wilmington",
]) {
  const nq = pageSearchQuery(q);
  console.log(`"${q}"\n   -> normalized: "${nq}"  | score(target)=${scoreMatch(nq,cand).toFixed(0)}  score(other)=${scoreMatch(nq,other).toFixed(0)}`);
}
