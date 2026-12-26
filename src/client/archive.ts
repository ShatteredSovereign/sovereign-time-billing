/**
 * Deterministic client-binder archive exporter.
 */
import { sha256Canonical } from './canonical.ts';
import {
  buildArtifactDigests,
  collectMaskedEngagements,
  collectMaskedFiles,
  collectMaskedInvoices,
  collectMaskedTrustLedgers,
} from './archive-build.ts';
import { fail } from '../core/errors.ts';
import { assertSafeClientId, listClientBillingFiles, listClientYears } from './ids.ts';
import type { BillingRolloverLink, ClientBillingArchive, ClientBillingStore } from './types.ts';
import { CLIENT_ARCHIVE_SCHEMA } from './types.ts';

function clientRollovers(store: ClientBillingStore, clientId: string): BillingRolloverLink[] {
  return store.rollovers
    .filter((link) => link.clientId === clientId)
    .slice()
    .sort((a, b) => a.sourceYear - b.sourceYear || a.targetYear - b.targetYear);
}

/** Exports a portable, SHA-256 sealed client-binder archive. */
export function exportClientBillingArchive(store: ClientBillingStore, clientId: string): ClientBillingArchive {
  const id = assertSafeClientId(clientId, 'clientId');
  if (listClientBillingFiles(store, id).length === 0) {
    fail('NOT_FOUND', `No billing client file for ${id}.`);
  }
  const billingFiles = collectMaskedFiles(store, id);
  const engagements = collectMaskedEngagements(store, id);
  const invoices = collectMaskedInvoices(store, id);
  const trustLedgers = collectMaskedTrustLedgers(store, id);
  const rolloverLinks = clientRollovers(store, id);
  const body: Omit<ClientBillingArchive, 'manifestSha256'> = {
    schemaVersion: CLIENT_ARCHIVE_SCHEMA,
    clientId: id,
    years: listClientYears(store, id),
    billingFiles,
    engagements,
    invoices,
    trustLedgers,
    rolloverLinks,
    artifacts: buildArtifactDigests({
      files: billingFiles,
      engagements,
      invoices,
      trustLedgers,
      rollovers: rolloverLinks,
    }),
  };
  return { ...body, manifestSha256: sha256Canonical(body) };
}
