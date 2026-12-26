/**
 * Idempotent year-over-year client billing rollover.
 * Prior-year files stay immutable; repeating the same triple returns the existing file.
 */
import { fail } from '../core/errors.ts';
import { sha256Canonical } from './canonical.ts';
import { deepCopySafe } from './copy.ts';
import { assertClientYear, assertSafeClientId, findClientBillingFile, listClientBillingFiles } from './ids.ts';
import { buildRolledBillingFile, endingTrustBalanceCents } from './rollover-carry.ts';
import type {
  BillingRolloverLink,
  ClientBillingFile,
  ClientBillingStore,
  RolloverClientBillingYearInput,
  RolloverClientBillingYearResult,
} from './types.ts';

function cloneStore(store: ClientBillingStore): ClientBillingStore {
  return deepCopySafe(store) as ClientBillingStore;
}

function resolveYears(input: RolloverClientBillingYearInput): { sourceYear: number; targetYear: number } {
  const sourceYear = assertClientYear(input.sourceYear, 'sourceYear');
  const targetYear = assertClientYear(input.targetYear ?? sourceYear + 1, 'targetYear');
  if (targetYear <= sourceYear) {
    fail('INVALID_INPUT', `targetYear ${targetYear} must be after sourceYear ${sourceYear}.`);
  }
  return { sourceYear, targetYear };
}

function requireSourceFile(store: ClientBillingStore, clientId: string, sourceYear: number): ClientBillingFile {
  const matches = listClientBillingFiles(store, clientId).filter((file) => file.year === sourceYear);
  if (matches.length === 0) fail('NOT_FOUND', `No billing client file for ${clientId} year ${sourceYear}.`);
  if (matches.length > 1) fail('INVALID_INPUT', `Ambiguous billing client files for ${clientId} year ${sourceYear}.`);
  const source = matches[0];
  if (source === undefined) fail('NOT_FOUND', `No billing client file for ${clientId} year ${sourceYear}.`);
  return source;
}

function findLink(
  store: ClientBillingStore,
  clientId: string,
  sourceYear: number,
  targetYear: number,
): BillingRolloverLink | undefined {
  return store.rollovers.find((link) =>
    link.clientId === clientId && link.sourceYear === sourceYear && link.targetYear === targetYear);
}

function buildLink(clientId: string, source: ClientBillingFile, target: ClientBillingFile): BillingRolloverLink {
  const carried = target.engagements.map((row) => row.id).sort((a, b) => a.localeCompare(b));
  const base: Omit<BillingRolloverLink, 'hash'> = {
    clientId,
    sourceYear: source.year,
    targetYear: target.year,
    sourceFileId: source.fileId,
    targetFileId: target.fileId,
    carriedEngagementIds: carried,
    openingTrustCents: endingTrustBalanceCents(source),
  };
  return { ...base, hash: sha256Canonical(base) };
}

function requireOwnedTargetFile(store: ClientBillingStore, link: BillingRolloverLink): ClientBillingFile {
  const file = store.files.find((row) => row.fileId === link.targetFileId);
  if (file === undefined) fail('NOT_FOUND', `Rolled-over billing file missing: ${link.targetFileId}`);
  if (file.clientId !== link.clientId) {
    fail('STATE_CONFLICT', `Rolled-over billing file ${link.targetFileId} is owned by another client.`);
  }
  return file;
}

function existingResult(store: ClientBillingStore, link: BillingRolloverLink): RolloverClientBillingYearResult {
  const file = requireOwnedTargetFile(store, link);
  return {
    alreadyRolledOver: true,
    store,
    file,
    link,
    carriedForwardEngagementIds: link.carriedEngagementIds,
    openingTrustCents: link.openingTrustCents,
  };
}

function assertTargetFree(store: ClientBillingStore, clientId: string, targetYear: number): void {
  if (findClientBillingFile(store, clientId, targetYear) !== undefined) {
    fail('INVALID_INPUT', `Billing client file already exists for ${clientId} year ${targetYear}.`);
  }
}

function assertFileIdFree(store: ClientBillingStore, fileId: string, clientId: string): void {
  const clash = store.files.find((row) => row.fileId === fileId);
  if (clash === undefined) return;
  if (clash.clientId !== clientId) {
    fail('STATE_CONFLICT', `Billing fileId ${fileId} is owned by another client.`);
  }
  fail('INVALID_INPUT', `Billing client file already exists for ${clientId} fileId ${fileId}.`);
}

function assertNonNegativeOpening(source: ClientBillingFile): void {
  if (endingTrustBalanceCents(source) < 0) {
    fail('TRUST_INSUFFICIENT', 'Cannot roll over a negative trust/retainer ending balance.');
  }
}

/** Rolls a client billing file into targetYear (default sourceYear + 1). */
export function rolloverClientBillingYear(
  store: ClientBillingStore,
  input: RolloverClientBillingYearInput,
): RolloverClientBillingYearResult {
  const clientId = assertSafeClientId(input.clientId, 'clientId');
  const { sourceYear, targetYear } = resolveYears(input);
  const existing = findLink(store, clientId, sourceYear, targetYear);
  if (existing !== undefined) return existingResult(cloneStore(store), existing);
  const source = requireSourceFile(store, clientId, sourceYear);
  assertTargetFree(store, clientId, targetYear);
  assertFileIdFree(store, `billing:${clientId}:${targetYear}`, clientId);
  assertNonNegativeOpening(source);
  const file = buildRolledBillingFile(source, targetYear);
  const link = buildLink(clientId, source, file);
  const cloned = cloneStore(store);
  const next: ClientBillingStore = { ...cloned, files: [...cloned.files, file], rollovers: [...cloned.rollovers, link] };
  return {
    alreadyRolledOver: false,
    store: next,
    file,
    link,
    carriedForwardEngagementIds: link.carriedEngagementIds,
    openingTrustCents: link.openingTrustCents,
  };
}

/** Alias for rolloverClientBillingYear. */
export { rolloverClientBillingYear as rolloverClientBillingFile };
