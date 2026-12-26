/**
 * Builds masked client-binder artifacts and per-artifact SHA-256 digests.
 */
import { sha256Canonical } from './canonical.ts';
import { maskArchiveRecord } from './archive-mask.ts';
import { scopeClientFile } from './file-scope.ts';
import { listClientBillingFiles } from './ids.ts';
import type { ClientArchiveArtifactDigest, ClientBillingFile, ClientBillingStore } from './types.ts';

function digest(id: string, kind: string, payload: unknown): ClientArchiveArtifactDigest {
  return { id, kind, sha256: sha256Canonical(payload) };
}

function ownedFiles(store: ClientBillingStore, clientId: string): ClientBillingFile[] {
  return listClientBillingFiles(store, clientId).map((file) => scopeClientFile(file, clientId));
}

/** Collects masked billing files for a client, sorted by year. */
export function collectMaskedFiles(store: ClientBillingStore, clientId: string): unknown[] {
  return ownedFiles(store, clientId).map((file) => maskArchiveRecord(file));
}

/** Collects masked engagements across a client's years. */
export function collectMaskedEngagements(store: ClientBillingStore, clientId: string): unknown[] {
  return ownedFiles(store, clientId).flatMap((file) => file.engagements.map((row) => maskArchiveRecord(row)));
}

/** Collects masked invoices across a client's years. */
export function collectMaskedInvoices(store: ClientBillingStore, clientId: string): unknown[] {
  return ownedFiles(store, clientId).flatMap((file) => file.invoices.map((row) => maskArchiveRecord(row)));
}

/** Collects masked trust/retainer ledgers, one per year file. */
export function collectMaskedTrustLedgers(store: ClientBillingStore, clientId: string): unknown[] {
  return ownedFiles(store, clientId).map((file) => maskArchiveRecord({
    fileId: file.fileId,
    year: file.year,
    clientId: file.clientId,
    openingBalanceCents: file.trustOpeningBalanceCents,
    entries: file.trustLedger,
  }));
}

function labeledDigests(prefix: string, kind: string, items: readonly unknown[]): ClientArchiveArtifactDigest[] {
  return items.map((payload, idx) => digest(`${prefix}:${idx}`, kind, payload));
}

/** Artifact groups sealed into a client-binder archive. */
export interface ArchiveArtifactGroups {
  readonly files: readonly unknown[];
  readonly engagements: readonly unknown[];
  readonly invoices: readonly unknown[];
  readonly trustLedgers: readonly unknown[];
  readonly rollovers: readonly unknown[];
}

/** Builds per-artifact digests for files, engagements, invoices, trust ledgers, and rollover links. */
export function buildArtifactDigests(groups: ArchiveArtifactGroups): ClientArchiveArtifactDigest[] {
  return [
    ...labeledDigests('file', 'billing-file', groups.files),
    ...labeledDigests('engagement', 'engagement', groups.engagements),
    ...labeledDigests('invoice', 'invoice', groups.invoices),
    ...labeledDigests('trust', 'trust-ledger', groups.trustLedgers),
    ...labeledDigests('rollover', 'rollover-link', groups.rollovers),
  ];
}
