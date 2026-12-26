/**
 * Lossless additive migration for stored Time & Billing ledgers.
 * Unknown top-level and nested fields survive version updates.
 */
import { asArray, asRecord } from './copy.ts';
import { migrateLinkedList, migrateObjectList } from './migrate-records.ts';

const LINKED_LEDGER_KEYS: readonly string[] = [
  'engagements',
  'rateOverrides',
  'timeEntries',
  'invoices',
  'trustTransactions',
  'recurringFees',
  'evergreenRetainers',
  'expenses',
  'wipAdjustments',
  'payments',
  'creditMemos',
  'replenishmentRequests',
];

const PLAIN_LEDGER_KEYS: readonly string[] = [
  'clients',
  'staff',
  'billingCodes',
  'workTargets',
  'milestones',
  'activeTimers',
  'passiveSessions',
  'pendingIdlePrompts',
  'interruptedSessions',
  'timeAdjustments',
  'auditLog',
  'accessSeats',
  'engagementAssignments',
  'accessElevations',
  'progressBudgets',
  'trustBankStatements',
  'trustOutstandingChecks',
];

function migrateLedgerArrays(rec: Record<string, unknown>): Record<string, unknown> {
  const next = { ...rec };
  for (const key of LINKED_LEDGER_KEYS) next[key] = migrateLinkedList(rec[key], key);
  for (const key of PLAIN_LEDGER_KEYS) next[key] = migrateObjectList(rec[key], key);
  return next;
}

/** Migrates a stored billing ledger without dropping unknown fields. */
export function migrateBillingLedgerAdditive(raw: unknown): Record<string, unknown> {
  const rec = asRecord(raw, 'billing ledger');
  const settings = rec['settings'] === undefined ? {} : asRecord(rec['settings'], 'settings');
  return {
    ...migrateLedgerArrays(rec),
    schemaVersion: typeof rec['schemaVersion'] === 'string' ? rec['schemaVersion'] : '1.0.0',
    settings,
    nextInvoiceSeq: typeof rec['nextInvoiceSeq'] === 'number' ? rec['nextInvoiceSeq'] : 1,
    clients: migrateObjectList(rec['clients'] ?? asArray(rec['clients']), 'clients'),
  };
}
