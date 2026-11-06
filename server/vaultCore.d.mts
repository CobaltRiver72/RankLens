// Hand-written declarations for server/vaultCore.mjs.
//
// The core is plain ESM JS because it is also the Hostinger entry point's
// dependency and must run under `node` with no build step. This declaration
// exists so `tsc -b` still type-checks vite-vault.ts, which imports it.

import type { IncomingMessage, ServerResponse } from "node:http";

export const SHRINK_GUARDED_TABLES: readonly string[];
/** Tables whose rows live in a server store of their own, not in the vault. */
export const MOVED_TABLES: readonly string[];

export interface VaultRouteOptions {
  dataDir: string;
  gzipBackups?: boolean;
  requirePrecondition?: boolean;
  refuseShrink?: boolean;
  sentinelGate?: boolean;
  readOnly?: () => boolean;
  maxPutBytes?: number;
  maxInflatedBytes?: number;
  /** Where the backlink rows are: not moved yet, being moved, or in their own store (server/backlinkStore.mjs). Unset: the vault is judged as before. */
  backlinkMove?: () => { moved: boolean; running?: boolean } | null;
  /** Called after a save lands that may have changed issues (the issue history, server/historyStore.mjs). Never throws. */
  onIssueRows?: (change: Record<string, unknown>) => void;
}

export interface VaultRoutes {
  handle(req: IncomingMessage, res: ServerResponse, url: string): Promise<void>;
  sweepTmp(): Promise<void>;
  /** Write a backup when none is newer than maxAgeMs and the vault changed since; true when one was written. */
  checkpoint(maxAgeMs?: number): Promise<boolean>;
  sendJson(res: ServerResponse, code: number, obj: unknown): void;
  /** Run fn with every other vault writer locked out (server/backlinkMigrate.mjs). */
  exclusive<T>(fn: (h: Record<string, any>) => Promise<T>): Promise<T>;
  withReadSnapshot<T>(snapshot: {mtimeMs: number; tables: Record<string, unknown[]>}, fn: () => T): T;
  paths: { dataDir: string; file: string; backupsDir: string };
}

export function createVaultRoutes(opts: VaultRouteOptions): VaultRoutes;
