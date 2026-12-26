/**
 * Builds year-scoped client billing files from a live Time & Billing ledger.
 */
import type { TimeBillingLedger } from '../domain/types.ts';
import { deepCopySafe } from './copy.ts';
import { ownedByClient } from './file-scope.ts';
import type { ClientBillingFile, ClientBillingProfile, ClientBillingStore } from './types.ts';
import { CLIENT_FILE_SCHEMA } from './types.ts';

function yearOfDate(iso: string): number {
  const year = Number(iso.slice(0, 4));
  return Number.isInteger(year) ? year : 0;
}

function profileOf(ledger: TimeBillingLedger, clientId: string): ClientBillingProfile {
  const client = ledger.clients.find((row) => row.id === clientId);
  if (client === undefined) {
    return { id: clientId, name: clientId, email: '', taxId: '', active: true, createdAt: '', clientId };
  }
  return { ...client, clientId };
}

function engagementYear(ledger: TimeBillingLedger, engagementId: string): number | undefined {
  return ledger.engagements.find((row) => row.id === engagementId)?.taxYear;
}

function trustThroughYear(ledger: TimeBillingLedger, clientId: string, year: number) {
  return ledger.trustTransactions.filter((row) => row.clientId === clientId && yearOfDate(row.date) <= year);
}

function billedWipCents(ledger: TimeBillingLedger, clientId: string, year: number): number {
  const time = ledger.timeEntries
    .filter((row) => row.clientId === clientId && yearOfDate(row.date) === year && row.invoiceId !== null)
    .reduce((sum, row) => sum + row.amountCents, 0);
  return time;
}

function invoicesForYear(ledger: TimeBillingLedger, clientId: string, year: number) {
  return ledger.invoices.filter((row) => {
    if (row.clientId !== clientId) return false;
    const taxYear = engagementYear(ledger, row.engagementId);
    return taxYear === year || yearOfDate(row.issueDate) === year;
  });
}

function paymentsForFile(ledger: TimeBillingLedger, clientId: string, year: number, invoiceIds: ReadonlySet<string>) {
  return ledger.payments.filter((row) => {
    if (!ownedByClient(row, clientId)) return false;
    return yearOfDate(row.date) === year || invoiceIds.has(row.invoiceId);
  });
}

function clientRateCards(ledger: TimeBillingLedger, clientId: string) {
  return ledger.rateOverrides.filter((row) => ownedByClient(row, clientId));
}

/** Snapshots one year-scoped client billing file from the live ledger. */
export function snapshotClientBillingFile(ledger: TimeBillingLedger, clientId: string, year: number): ClientBillingFile {
  const engagements = ledger.engagements.filter((row) => row.clientId === clientId && row.taxYear === year);
  const engagementIds = new Set(engagements.map((row) => row.id));
  const trustLedger = trustThroughYear(ledger, clientId, year).map((row) => deepCopySafe(row) as typeof row);
  const invoices = invoicesForYear(ledger, clientId, year);
  const invoiceIds = new Set(invoices.map((row) => row.id));
  return {
    schemaVersion: CLIENT_FILE_SCHEMA,
    fileId: `billing:${clientId}:${year}`,
    year,
    clientId,
    profile: profileOf(ledger, clientId),
    rateCards: clientRateCards(ledger, clientId),
    engagements: engagements.map((row) => deepCopySafe(row) as typeof row),
    recurringFees: ledger.recurringFees.filter((row) => row.clientId === clientId && engagementIds.has(row.engagementId)),
    evergreenRetainers: ledger.evergreenRetainers.filter((row) => row.clientId === clientId && engagementIds.has(row.engagementId)),
    timeEntries: ledger.timeEntries.filter((row) => row.clientId === clientId && yearOfDate(row.date) === year),
    expenses: ledger.expenses.filter((row) => row.clientId === clientId && yearOfDate(row.date) === year),
    invoices,
    payments: paymentsForFile(ledger, clientId, year, invoiceIds),
    trustLedger,
    trustOpeningBalanceCents: 0,
    billedWipCents: billedWipCents(ledger, clientId, year),
    realizationBps: 0,
  };
}

function yearsForClient(ledger: TimeBillingLedger, clientId: string): number[] {
  const years = new Set(ledger.engagements.filter((row) => row.clientId === clientId).map((row) => row.taxYear));
  return [...years].sort((a, b) => a - b);
}

/** Builds a multi-year catalog by snapshotting every client/year present on the ledger. */
export function snapshotClientBillingStore(ledger: TimeBillingLedger): ClientBillingStore {
  const files: ClientBillingFile[] = [];
  for (const client of ledger.clients) {
    for (const year of yearsForClient(ledger, client.id)) {
      files.push(snapshotClientBillingFile(ledger, client.id, year));
    }
  }
  return { files, rollovers: [] };
}
