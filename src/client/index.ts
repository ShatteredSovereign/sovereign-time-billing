/** Client-file YoY linking, rollover, additive migration, and SHA-256 binder archives. */
export { exportClientBillingArchive } from './archive.ts';
export { verifyClientBillingArchive } from './archive-verify.ts';
export { sha256Canonical, canonicalize } from './canonical.ts';
export { assertClientYear, assertSafeClientId, findClientBillingFile, listClientBillingFiles, listClientYears } from './ids.ts';
export { migrateBillingClientCatalog, migrateBillingClientFile } from './migrate.ts';
export { migrateBillingLedgerAdditive } from './migrate-ledger.ts';
export { rolloverClientBillingFile, rolloverClientBillingYear } from './rollover.ts';
export { snapshotClientBillingFile, snapshotClientBillingStore } from './snapshot.ts';
export {
  createEmptyClientBillingStore,
  loadClientBillingStore,
  saveClientBillingStore,
} from './store.ts';
export {
  CLIENT_ARCHIVE_SCHEMA,
  CLIENT_FILE_SCHEMA,
  type BillingRolloverLink,
  type ClientArchiveArtifactDigest,
  type ClientBillingArchive,
  type ClientBillingArchiveVerification,
  type ClientBillingFile,
  type ClientBillingProfile,
  type ClientBillingRolloverAudit,
  type ClientBillingStore,
  type RolloverClientBillingYearInput,
  type RolloverClientBillingYearResult,
} from './types.ts';
