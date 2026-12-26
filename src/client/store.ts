/**
 * Atomic persistence for the year-scoped client billing catalog.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { assertInsideRoot, ensureSafeDir, fail, parseJsonSafe, readBoundedUtf8, writeJsonAtomic } from '../core/index.ts';
import { loadLedger } from '../domain/store.ts';
import { migrateBillingClientCatalog } from './migrate.ts';
import { snapshotClientBillingStore } from './snapshot.ts';
import type { ClientBillingStore } from './types.ts';

const CATALOG_FILENAME = 'client-files.json';

/** Empty multi-year client billing catalog. */
export function createEmptyClientBillingStore(): ClientBillingStore {
  return { files: [], rollovers: [] };
}

/** Loads the client-file catalog, snapshotting from the live ledger when absent. */
export function loadClientBillingStore(dataDir: string): ClientBillingStore {
  const safeDir = ensureSafeDir(dataDir);
  const filePath = assertInsideRoot(safeDir, CATALOG_FILENAME);
  if (!existsSync(filePath)) return snapshotClientBillingStore(loadLedger(safeDir));
  const parsed = parseJsonSafe(readBoundedUtf8(filePath));
  if (parsed === null || typeof parsed !== 'object') {
    fail('STORAGE_CORRUPT', `Invalid client billing catalog at ${filePath}`);
  }
  return migrateBillingClientCatalog(parsed);
}

/** Persists the client-file catalog atomically. Live ledger.json is left untouched. */
export function saveClientBillingStore(dataDir: string, store: ClientBillingStore): string {
  const safeDir = ensureSafeDir(dataDir);
  const filePath = assertInsideRoot(safeDir, CATALOG_FILENAME);
  writeJsonAtomic(filePath, store);
  return join(safeDir, CATALOG_FILENAME);
}
