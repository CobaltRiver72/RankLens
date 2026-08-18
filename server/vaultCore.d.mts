// Hand-written declarations for server/vaultCore.mjs.
//
// The core is plain ESM JS because it is also the Hostinger entry point's
// dependency and must run under `node` with no build step. This declaration
// exists so `tsc -b` still type-checks vite-vault.ts, which imports it.

import type { IncomingMessage, ServerResponse } from "node:http";

export const SHRINK_GUARDED_TABLES: readonly string[];

export interface VaultRouteOptions {
  dataDir: string;
  gzipBackups?: boolean;
  requirePrecondition?: boolean;
  refuseShrink?: boolean;
  sentinelGate?: boolean;
  readOnly?: () => boolean;
  maxPutBytes?: number;
}

export interface VaultRoutes {
  handle(req: IncomingMessage, res: ServerResponse, url: string): Promise<void>;
  sweepTmp(): Promise<void>;
  sendJson(res: ServerResponse, code: number, obj: unknown): void;
  paths: { dataDir: string; file: string; backupsDir: string };
}

export function createVaultRoutes(opts: VaultRouteOptions): VaultRoutes;
