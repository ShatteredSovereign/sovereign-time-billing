/**
 * Additive migration helpers for nested client-file records.
 * Unknown fields survive; omitted clientId/engagementId stay omitted.
 */
import { asArray, asRecord } from './copy.ts';
import { optionalSafeClientId } from './ids.ts';

function bindOptionalId(rec: Record<string, unknown>, key: 'clientId' | 'engagementId'): Record<string, unknown> {
  const value = rec[key];
  if (value === undefined) return rec;
  if (typeof value !== 'string') return dropKey(rec, key);
  const bound = optionalSafeClientId(value, key);
  if (bound === undefined) return dropKey(rec, key);
  return { ...rec, [key]: bound };
}

/** Copies one nested record and binds optional client/engagement ids when present. */
export function migrateLinkedRecord(raw: unknown, label: string): Record<string, unknown> {
  const rec = asRecord(raw, label);
  return bindOptionalId(bindOptionalId(rec, 'clientId'), 'engagementId');
}

/** Migrates a list of nested linked records without dropping unknown fields. */
export function migrateLinkedList<T>(value: unknown, label: string): T[] {
  return asArray(value).map((item, idx) => migrateLinkedRecord(item, `${label}[${idx}]`) as T);
}

/** Migrates a list of JSON objects, preserving unknown fields. */
export function migrateObjectList<T>(value: unknown, label: string): T[] {
  return asArray(value).map((item, idx) => asRecord(item, `${label}[${idx}]`) as T);
}

function readProfileString(rec: Record<string, unknown>, key: string, fallback: string): string {
  const value = rec[key];
  return typeof value === 'string' ? value : fallback;
}

/** Deep-copies a profile object and binds optional ids. */
export function migrateProfile(value: unknown, fallbackId: string): {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly taxId: string;
  readonly active: boolean;
  readonly createdAt: string;
  readonly clientId?: string;
  readonly engagementId?: string;
} {
  const rec = value === undefined
    ? { id: fallbackId, name: 'Standalone Client', email: '', taxId: '', active: true, createdAt: '' }
    : migrateLinkedRecord(value, 'profile');
  return {
    ...rec,
    id: readProfileString(rec, 'id', fallbackId),
    name: readProfileString(rec, 'name', 'Standalone Client'),
    email: readProfileString(rec, 'email', ''),
    taxId: readProfileString(rec, 'taxId', ''),
    active: rec['active'] !== false,
    createdAt: readProfileString(rec, 'createdAt', ''),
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

/** Reads a non-negative integer cents field, defaulting to 0. */
export function readCents(rec: { readonly [field: string]: unknown }, key: string): number {
  const value = rec[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return 0;
  return value;
}
