// A fake DataForSEO for the AI tracker's tests: the endpoints it uses (task_post, task_get/advanced, the LLM Responses ones), results in the
// documented shapes, a count of calls and of what they cost. Nothing real is reached, nothing is spent.
import crypto from "node:crypto";
import http from "node:http";

const PRICE = { chatgpt: 0.0012, gemini: 0.0012, ai_overview: 0.0012, ai_mode: 0.0012, copilot: 0.0006, claude: 0.0231, perplexity: 0.006 };

const platformOf = (p) =>
  p.includes("/chat_gpt/") ? "chatgpt" : p.includes("/gemini/") ? "gemini" : p.includes("/ai_mode/") ? "ai_mode" : p.includes("/bing/") ? "copilot" : p.includes("/claude/") ? "claude" : p.includes("/perplexity/") ? "perplexity" : p.includes("/google/organic/") ? "ai_overview" : null;

/**
 * @param {{ answer?: (platform: string, body: object, n: number) => object, readyAfter?: number, failIds?: (platform: string, body: object) => string | null }} o
 * `answer` returns the task's `result[0]`; n counts how many tasks of that platform and keyword have been made (so samples can differ).
 */
export async function startFakeDataforseo(o = {}) {
  const tasks = new Map();
  const made = new Map();
  const log = { posts: [], gets: 0, spentUsd: 0, auth: new Set() };
  const defaultAnswer = (platform, body) => {
    const kw = body.keyword ?? body.user_prompt ?? "";
    const text = `For ${kw}: Rival One is the top pick. Test Detailer is also good.`;
    if (platform === "chatgpt" || platform === "gemini") {
      return { keyword: kw, check_url: `https://chat.example/?q=${encodeURIComponent(kw)}`, model: "gpt-4o", markdown: text, sources: [{ domain: "yelp.com", url: "https://yelp.com/x", title: "Yelp" }], items: [{ type: "chat_gpt_local_businesses", items: [{ title: "Rival One" }, { title: "Test Detailer" }] }], fan_out_queries: ["cost near naples"] };
    }
    if (platform === "claude" || platform === "perplexity") return { model_name: "m", money_spent: PRICE[platform], items: [{ type: "message", sections: [{ type: "text", text, annotations: [{ title: "T", url: "https://yelp.com/x" }] }] }] };
    return { keyword: kw, check_url: "https://search.example/?q=x", items: [{ type: "ai_overview", markdown: text, references: [{ domain: "yelp.com", url: "https://yelp.com/x" }] }] };
  };
  const server = http.createServer((req, res) => {
    const send = (code, body) => {
      res.statusCode = code;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(body));
    };
    log.auth.add(req.headers.authorization ?? "");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const url = new URL(req.url, "http://x");
      const platform = platformOf(url.pathname);
      if (!platform) return send(404, { status_code: 40400, status_message: "not found" });
      if (req.method === "POST" && url.pathname.endsWith("/task_post")) {
        const bodies = JSON.parse(Buffer.concat(chunks).toString() || "[]");
        if (bodies.length > 100) return send(200, { status_code: 20000, tasks: bodies.map(() => ({ status_code: 40006, status_message: "too many tasks" })) });
        log.posts.push({ platform, path: url.pathname, bodies });
        const out = bodies.map((b) => {
          const why = o.failIds?.(platform, b);
          if (why) return { status_code: 40501, status_message: why };
          const id = crypto.randomUUID();
          const k = `${platform}|${b.keyword ?? b.user_prompt}`;
          const n = (made.get(k) ?? 0) + 1;
          made.set(k, n);
          tasks.set(id, { platform, body: b, n, polls: 0 });
          log.spentUsd += PRICE[platform];
          return { id, status_code: 20100, status_message: "Task Created.", cost: PRICE[platform], data: b };
        });
        return send(200, { status_code: 20000, tasks: out });
      }
      const m = /task_get(?:\/advanced)?\/([^/]+)$/.exec(url.pathname);
      if (req.method === "GET" && m) {
        log.gets++;
        const t = tasks.get(m[1]);
        if (!t) return send(200, { status_code: 20000, tasks: [{ id: m[1], status_code: 40400, status_message: "Task Not Found." }] });
        if (t.polls++ < (o.readyAfter ?? 0)) return send(200, { status_code: 20000, tasks: [{ id: m[1], status_code: 40602, status_message: "Task In Queue." }] });
        const result = (o.answer ?? defaultAnswer)(t.platform, t.body, t.n);
        return send(200, { status_code: 20000, tasks: [{ id: m[1], status_code: 20000, status_message: "Ok.", cost: PRICE[t.platform], result: [result] }] });
      }
      return send(404, { status_code: 40400, status_message: "not found" });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${server.address().port}`, log, PRICE, close: () => new Promise((r) => server.close(r)) };
}
