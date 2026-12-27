/**
 * Cross-suite address, entityType, alias, and pollution guards for entity profiles.
 */
import { fail } from '../core/index.ts';
import { redactEinTinText } from './ein-mask.ts';

/** Postal address carried on the shared entity profile. */
export interface EntityProfileAddress {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly state: string;
  readonly postalCode: string;
  readonly country: string;
}

const MAX_TEXT = 200;
const MAX_ADDRESS_TEXT = 400;
const MAX_SHORT = 80;
const MAX_STATE = 32;
const MAX_POSTAL = 16;
const MAX_COUNTRY = 56;
export const BLOCKED_PROFILE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** Write an own enumerable property, failing closed on prototype-pollution keys. */
export function writeSafeProfileProperty(target: object, key: string, value: unknown): void {
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
    fail('STORAGE_CORRUPT', `Forbidden JSON key detected: ${key}`);
  }
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}
const ENTITY_TYPE_ALIASES: ReadonlyMap<string, string> = new Map([
  ['smllc', 'smllc'],
  ['llc', 'smllc'],
  ['llc_single', 'smllc'],
  ['single_member_llc', 'smllc'],
  ['single_member', 'smllc'],
  ['disregarded_entity', 'smllc'],
  ['llc_multi', 'llc_multi'],
  ['multi_member_llc', 'llc_multi'],
  ['llc_partnership', 'llc_multi'],
  ['s_corp', 's_corp'],
  ['scorp', 's_corp'],
  ['s_corporation', 's_corp'],
  ['c_corp', 'c_corp'],
  ['ccorp', 'c_corp'],
  ['c_corporation', 'c_corp'],
  ['corporation', 'c_corp'],
  ['sole_prop', 'sole_prop'],
  ['sole_proprietor', 'sole_prop'],
  ['sole_proprietorship', 'sole_prop'],
  ['partnership', 'partnership'],
  ['nonprofit', 'nonprofit'],
  ['trust', 'trust'],
  ['individual', 'individual'],
  ['estate', 'estate'],
]);

function failProfile(message: string): never {
  fail('INVALID_INPUT', redactEinTinText(message));
}

function emptyAddress(): EntityProfileAddress {
  return { line1: '', line2: '', city: '', state: '', postalCode: '', country: '' };
}

function optionalAddressText(obj: Record<string, unknown>, key: string, maxLen: number): string {
  const value = obj[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') failProfile(`entity-profile.json field "${key}" must be a string`);
  const trimmed = value.trim();
  if (trimmed.length > maxLen) failProfile(`entity-profile.json field "${key}" exceeds ${maxLen} characters`);
  return trimmed;
}

function firstAddressText(
  obj: Record<string, unknown>,
  primary: string,
  alias: string,
  maxLen: number,
): string {
  const preferred = optionalAddressText(obj, primary, maxLen);
  if (preferred !== '') return preferred;
  return optionalAddressText(obj, alias, maxLen);
}

function parseAddressObject(raw: Record<string, unknown>): EntityProfileAddress {
  return {
    line1: firstAddressText(raw, 'line1', 'street', MAX_TEXT),
    line2: optionalAddressText(raw, 'line2', MAX_TEXT),
    city: optionalAddressText(raw, 'city', MAX_SHORT),
    state: optionalAddressText(raw, 'state', MAX_STATE),
    postalCode: firstAddressText(raw, 'postalCode', 'zip', MAX_POSTAL),
    country: optionalAddressText(raw, 'country', MAX_COUNTRY),
  };
}

function parseAddressString(raw: string): EntityProfileAddress {
  if (raw.length > MAX_ADDRESS_TEXT) {
    failProfile(`entity-profile.json field "address" exceeds ${MAX_ADDRESS_TEXT} characters`);
  }
  return { ...emptyAddress(), line1: raw };
}

/** Accept a structured address object or a plain address string. */
export function parseProfileAddress(raw: unknown): EntityProfileAddress {
  if (raw === undefined || raw === null) return emptyAddress();
  if (typeof raw === 'string') return parseAddressString(raw);
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    failProfile('entity-profile.json address must be a string or object');
  }
  return parseAddressObject(raw as Record<string, unknown>);
}

function normalizeEntityTypeKey(value: string): string {
  return value.trim().toLowerCase().replace(/[-\s]+/g, '_');
}

/** Map tolerant entityType aliases onto the canonical underscore enum. */
export function normalizeEntityType(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') return '';
  const canonical = ENTITY_TYPE_ALIASES.get(normalizeEntityTypeKey(trimmed));
  if (canonical === undefined) failProfile(`entity-profile.json entityType is invalid (${trimmed})`);
  return canonical;
}

function asProfileRecord(obj: unknown): Record<string, unknown> {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    failProfile('entity-profile.json must be a JSON object');
  }
  return obj as Record<string, unknown>;
}

/** Read the first present string alias from a profile object. */
export function aliasedProfileText(
  obj: unknown,
  primary: string,
  alias: string,
  maxLen: number,
): string {
  const preferred = optionalRootText(obj, primary, maxLen);
  if (preferred !== '') return preferred;
  return optionalRootText(obj, alias, maxLen);
}

/** Read an optional trimmed string field. */
export function optionalRootText(obj: unknown, key: string, maxLen: number): string {
  const value = asProfileRecord(obj)[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') failProfile(`entity-profile.json field "${key}" must be a string`);
  const trimmed = value.trim();
  if (trimmed.length > maxLen) failProfile(`entity-profile.json field "${key}" exceeds ${maxLen} characters`);
  return trimmed;
}

/** Fail closed when prototype-pollution keys appear at any depth. */
export function assertNoProfilePollution(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) assertNoProfilePollution(item);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (BLOCKED_PROFILE_KEYS.has(key)) fail('STORAGE_CORRUPT', `Forbidden JSON key detected: ${key}`);
    assertNoProfilePollution(child);
  }
}
