// The fetch the MCP's placement tools (record_live_version, verify_link_placement) read live pages with: the same guarded one the server's weekly
// monitor uses (server/placementMonitor.mjs createGuardedFetch: no loopback, LAN or link-local address, the address judged on the connecting socket,
// every redirect hop checked again, bodies capped). The global fetch would reach http://localhost or http://169.254.169.254 for any liveUrl a model
// is steered into passing (security audit 2026-10-27). Tests swap in a fake through placementNet; nothing else sets it.
import { createGuardedFetch } from "../server/placementMonitor.mjs";

export const placementNet = { fetchImpl: undefined };
let guarded = null;
export const placementFetch = () => placementNet.fetchImpl ?? (guarded ??= createGuardedFetch());
