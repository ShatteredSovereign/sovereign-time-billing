/**
 * Strict client ownership filters and owned views of nested billing-file records.
 * Untagged or foreign clientId values never match the target client.
 */
import type { ClientBillingFile } from './types.ts';

/** True only when a nested record is explicitly owned by clientId. */
export function ownedByClient(
  record: { readonly clientId?: string | null },
  clientId: string,
): boolean {
  return record.clientId === clientId;
}

/** Keeps nested records whose clientId exactly matches the target client. */
export function filterOwned<T extends { readonly clientId?: string | null }>(
  rows: readonly T[] | undefined,
  clientId: string,
): T[] {
  if (rows === undefined) return [];
  return rows.filter((row) => ownedByClient(row, clientId));
}

/** Returns a copy of file whose inner collections belong only to clientId. */
export function scopeClientFile(file: ClientBillingFile, clientId: string): ClientBillingFile {
  return {
    ...file,
    rateCards: filterOwned(file.rateCards, clientId),
    engagements: filterOwned(file.engagements, clientId),
    recurringFees: filterOwned(file.recurringFees, clientId),
    evergreenRetainers: filterOwned(file.evergreenRetainers, clientId),
    timeEntries: filterOwned(file.timeEntries, clientId),
    invoices: filterOwned(file.invoices, clientId),
    trustLedger: filterOwned(file.trustLedger, clientId),
    expenses: filterOwned(file.expenses, clientId),
    payments: filterOwned(file.payments, clientId),
  };
}

/** Resolves the owning clientId for a billing file. */
export function fileOwnerId(file: ClientBillingFile): string {
  return file.clientId ?? file.profile.id;
}
