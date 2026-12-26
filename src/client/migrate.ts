/**
 * Lossless additive schema migration for billing client files and catalogs.
 * Unknown fields survive version updates for client-to-CPA handoff.
 */
import { fail } from '../core/errors.ts';
import { asRecord } from './copy.ts';
import { assertClientYear, optionalSafeClientId } from './ids.ts';
import {
  migrateLinkedList,
  migrateLinkedRecord,
  migrateObjectList,
  migrateProfile,
  readCents,
} from './migrate-records.ts';
import type { ClientBillingFile, ClientBillingStore } from './types.ts';
import { CLIENT_FILE_SCHEMA } from './types.ts';

function readString(rec: Record<string, unknown>, key: string, fallback: string): string {
  const value = rec[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

function readYear(rec: Record<string, unknown>): number {
  const value = rec['year'] ?? rec['taxYear'];
  if (typeof value !== 'number') fail('INVALID_INPUT', 'client billing file year is required.');
  return assertClientYear(value, 'year');
}

function defaultFileId(rec: Record<string, unknown>, year: number): string {
  const clientId = typeof rec['clientId'] === 'string' ? rec['clientId'] : 'unbound';
  return `billing:${clientId}:${year}`;
}

function bindOptionalIds(rec: Record<string, unknown>): Record<string, unknown> {
  const next = migrateLinkedRecord(rec, 'billing client file');
  const clientId = typeof next['clientId'] === 'string' ? optionalSafeClientId(next['clientId'], 'clientId') : undefined;
  const engagementId = typeof next['engagementId'] === 'string'
    ? optionalSafeClientId(next['engagementId'], 'engagementId')
    : undefined;
  const withoutClient = dropKey(next, 'clientId');
  const withoutIds = dropKey(withoutClient, 'engagementId');
  return {
    ...withoutIds,
    ...(clientId !== undefined ? { clientId } : {}),
    ...(engagementId !== undefined ? { engagementId } : {}),
  };
}

function dropKey(rec: Record<string, unknown>, key: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const current of Object.keys(rec)) {
    if (current !== key && current !== '__proto__' && current !== 'constructor' && current !== 'prototype') {
      out[current] = rec[current];
    }
  }
  return out;
}

function optionalRolledFrom(rec: Record<string, unknown>): { rolledFromYear?: number } {
  const value = rec['rolledFromYear'];
  if (typeof value !== 'number') return {};
  return { rolledFromYear: assertClientYear(value, 'rolledFromYear') };
}

/** Migrates one stored billing client file without dropping unknown fields. */
export function migrateBillingClientFile(raw: unknown): ClientBillingFile {
  const rec = bindOptionalIds(asRecord(raw, 'billing client file'));
  const year = readYear(rec);
  const fileId = readString(rec, 'fileId', defaultFileId(rec, year));
  const profileId = typeof rec['clientId'] === 'string' ? rec['clientId'] : 'unbound';
  return {
    ...rec,
    schemaVersion: readString(rec, 'schemaVersion', CLIENT_FILE_SCHEMA),
    fileId,
    year,
    profile: migrateProfile(rec['profile'], profileId),
    rateCards: migrateLinkedList<ClientBillingFile['rateCards'][number]>(rec['rateCards'], 'rateCards'),
    engagements: migrateLinkedList<ClientBillingFile['engagements'][number]>(rec['engagements'], 'engagements'),
    recurringFees: migrateLinkedList<ClientBillingFile['recurringFees'][number]>(rec['recurringFees'], 'recurringFees'),
    evergreenRetainers: migrateLinkedList<ClientBillingFile['evergreenRetainers'][number]>(rec['evergreenRetainers'], 'evergreenRetainers'),
    timeEntries: migrateLinkedList<ClientBillingFile['timeEntries'][number]>(rec['timeEntries'], 'timeEntries'),
    expenses: migrateLinkedList<NonNullable<ClientBillingFile['expenses']>[number]>(rec['expenses'], 'expenses'),
    invoices: migrateLinkedList<ClientBillingFile['invoices'][number]>(rec['invoices'], 'invoices'),
    payments: migrateLinkedList<NonNullable<ClientBillingFile['payments']>[number]>(rec['payments'], 'payments'),
    trustLedger: migrateLinkedList<ClientBillingFile['trustLedger'][number]>(rec['trustLedger'], 'trustLedger'),
    trustOpeningBalanceCents: readCents(rec, 'trustOpeningBalanceCents'),
    billedWipCents: readCents(rec, 'billedWipCents'),
    realizationBps: readCents(rec, 'realizationBps'),
    ...optionalRolledFrom(rec),
  };
}

function migrateRollovers(value: unknown): ClientBillingStore['rollovers'] {
  return migrateObjectList<ClientBillingStore['rollovers'][number]>(value, 'rollovers');
}

/** Migrates a catalog or a single client file into a multi-year store. */
export function migrateBillingClientCatalog(raw: unknown): ClientBillingStore {
  if (Array.isArray(raw)) {
    return { files: raw.map((item) => migrateBillingClientFile(item)), rollovers: [] };
  }
  const rec = asRecord(raw, 'billing client catalog');
  if (Array.isArray(rec['files'])) {
    return {
      ...rec,
      files: rec['files'].map((item) => migrateBillingClientFile(item)),
      rollovers: migrateRollovers(rec['rollovers']),
    };
  }
  return { files: [migrateBillingClientFile(rec)], rollovers: [] };
}
