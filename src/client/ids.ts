/**
 * Fail-closed client-file identifier, year validators, and catalog queries.
 */
import { fail } from '../core/errors.ts';
import type { ClientBillingFile, ClientBillingStore } from './types.ts';

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RESERVED_IDS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

/** Validates a client, engagement, or file identifier. */
export function assertSafeClientId(raw: string, label: string): string {
  const value = raw.trim();
  if (!ID_PATTERN.test(value) || RESERVED_IDS.has(value)) {
    fail('INVALID_INPUT', `${label} must be 1-64 characters of letters, digits, '.', '_' or '-' and start alphanumeric.`);
  }
  return value;
}

/** Validates an optional identifier; blank values are treated as omitted. */
export function optionalSafeClientId(raw: string | undefined, label: string): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  return assertSafeClientId(trimmed, label);
}

/** Validates a client-file billing year. */
export function assertClientYear(year: number, label: string): number {
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
    fail('INVALID_INPUT', `${label} must be an integer year between ${MIN_YEAR} and ${MAX_YEAR}.`);
  }
  return year;
}

function compareFiles(a: ClientBillingFile, b: ClientBillingFile): number {
  if (a.year !== b.year) return a.year - b.year;
  return a.fileId.localeCompare(b.fileId);
}

/** Lists billing client files bound to clientId, sorted by year then fileId. */
export function listClientBillingFiles(store: ClientBillingStore, clientId: string): ClientBillingFile[] {
  const id = assertSafeClientId(clientId, 'clientId');
  return store.files.filter((file) => file.clientId === id).slice().sort(compareFiles);
}

/** Distinct billing years present for a client, sorted ascending. */
export function listClientYears(store: ClientBillingStore, clientId: string): number[] {
  const years = new Set(listClientBillingFiles(store, clientId).map((file) => file.year));
  return [...years].sort((a, b) => a - b);
}

/** Finds the unique client billing file for (clientId, year), or undefined. */
export function findClientBillingFile(
  store: ClientBillingStore,
  clientId: string,
  year: number,
): ClientBillingFile | undefined {
  const matches = listClientBillingFiles(store, clientId).filter((file) => file.year === year);
  return matches[0];
}
