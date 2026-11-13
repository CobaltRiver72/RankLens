import { isAuthed, sameSiteWrite } from "./auth.mjs";

// Follow the browser-only settings routes, and reject the synthetic sessions
// used by in-process MCP/Slack readers even if they supply browser metadata.
export function reportOwnerSession(req, secret, epoch, publicBaseUrl) {
  const headers = req.headers ?? {};
  return headers["sec-fetch-site"] === "same-origin"
    && !headers.authorization
    && !headers["x-ranklens-internal"]
    && !headers["x-companion-token"]
    && isAuthed(req, secret, epoch)
    && sameSiteWrite(req, publicBaseUrl);
}
