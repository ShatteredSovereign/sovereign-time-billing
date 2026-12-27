/**
 * Field parsers for sovereign.entity-profile.v1 documents.
 */
import { fail } from '../core/index.ts';
import { redactEinTinText } from './ein-mask.ts';
import {
  aliasedProfileText,
  assertNoProfilePollution,
  normalizeEntityType,
  optionalRootText,
  parseProfileAddress,
  writeSafeProfileProperty,
  type EntityProfileAddress,
} from './entity-profile-compat.ts';
import {
  parseProfileAccountingMethod,
  parseProfileEin,
  parseProfileFiscalYearEnd,
  parseProfileState,
  parseProfileTaxYear,
} from './entity-profile-ids.ts';
import {
  parseProfileRegistrations,
  type EntityProfileRegistration,
} from './entity-profile-regs.ts';

export type { EntityProfileAddress } from './entity-profile-compat.ts';
export type { EntityProfileRegistration } from './entity-profile-regs.ts';

/** Canonical schema tag for the shared entity profile. */
export const ENTITY_PROFILE_SCHEMA = 'sovereign.entity-profile.v1';

/** Parsed `sovereign.entity-profile.v1` document. */
export interface EntityProfile {
  readonly schemaVersion: typeof ENTITY_PROFILE_SCHEMA;
  readonly schema: typeof ENTITY_PROFILE_SCHEMA;
  readonly legalName: string;
  readonly dbaName: string;
  readonly ein: string;
  readonly entityType: string;
  readonly fiscalYearEnd: string;
  readonly accountingMethod: string;
  readonly address: EntityProfileAddress;
  readonly phone: string;
  readonly email: string;
  readonly state: string;
  readonly companyId: string;
  readonly clientId: string;
  readonly taxYear?: number;
  readonly stateRegistrations: readonly EntityProfileRegistration[];
}

const MAX_TEXT = 200;
const MAX_SHORT = 80;
const MAX_PHONE = 40;
const MAX_ID = 80;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const KNOWN_PROFILE_KEYS: ReadonlySet<string> = new Set([
  'schema', 'schemaVersion', 'legalName', 'dbaName', 'ein', 'entityType', 'fiscalYearEnd',
  'accountingMethod', 'address', 'phone', 'email', 'state', 'companyId', 'clientId', 'taxYear',
  'stateRegistrations',
]);

function failProfile(message: string): never {
  fail('INVALID_INPUT', redactEinTinText(message));
}

function asProfileObject(raw: unknown): Record<string, unknown> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    failProfile('entity-profile.json must be a JSON object');
  }
  return raw as Record<string, unknown>;
}

function schemaTag(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function readProfileSchema(obj: Record<string, unknown>): typeof ENTITY_PROFILE_SCHEMA {
  const schema = obj['schema'];
  const version = obj['schemaVersion'];
  if (typeof schema === 'string' && typeof version === 'string' && schema !== version) {
    fail('STORAGE_CORRUPT', 'entity-profile.json schema and schemaVersion disagree');
  }
  const tag = schemaTag(version) !== '' ? schemaTag(version) : schemaTag(schema);
  if (tag !== ENTITY_PROFILE_SCHEMA) {
    fail('STORAGE_CORRUPT', `entity-profile.json schema must be "${ENTITY_PROFILE_SCHEMA}"`);
  }
  return ENTITY_PROFILE_SCHEMA;
}

function parseProfileEmail(obj: Record<string, unknown>): string {
  const raw = optionalRootText(obj, 'email', MAX_TEXT);
  if (raw === '') return '';
  if (!EMAIL_RE.test(raw)) failProfile('entity-profile.json email is invalid');
  return raw;
}

function parseLegalName(obj: Record<string, unknown>): string {
  const legalName = aliasedProfileText(obj, 'legalName', 'entityName', MAX_TEXT);
  if (legalName === '') failProfile('entity-profile.json legalName is required');
  return legalName;
}

function knownProfileFields(obj: Record<string, unknown>): EntityProfile {
  const address = parseProfileAddress(obj['address']);
  const state = parseProfileState(obj, address.state);
  const taxYear = parseProfileTaxYear(obj);
  const profile: EntityProfile = {
    schemaVersion: readProfileSchema(obj),
    schema: ENTITY_PROFILE_SCHEMA,
    legalName: parseLegalName(obj),
    dbaName: aliasedProfileText(obj, 'dbaName', 'dba', MAX_TEXT),
    ein: parseProfileEin(obj),
    entityType: normalizeEntityType(optionalRootText(obj, 'entityType', MAX_SHORT)),
    fiscalYearEnd: parseProfileFiscalYearEnd(obj),
    accountingMethod: parseProfileAccountingMethod(obj),
    address,
    phone: optionalRootText(obj, 'phone', MAX_PHONE),
    email: parseProfileEmail(obj),
    state,
    companyId: optionalRootText(obj, 'companyId', MAX_ID),
    clientId: optionalRootText(obj, 'clientId', MAX_ID),
    stateRegistrations: parseProfileRegistrations(obj, state),
  };
  return taxYear === undefined ? profile : { ...profile, taxYear };
}

function attachUnknownProfileFields(src: Record<string, unknown>, dest: EntityProfile): EntityProfile {
  const extra: Record<string, unknown> = {};
  for (const key of Object.keys(src)) {
    if (KNOWN_PROFILE_KEYS.has(key)) continue;
    writeSafeProfileProperty(extra, key, src[key]);
  }
  return Object.assign(dest, extra);
}

/** Parse a profile object; unknown schema versions fail closed. */
export function parseEntityProfile(raw: unknown): EntityProfile {
  const obj = asProfileObject(raw);
  assertNoProfilePollution(obj);
  return attachUnknownProfileFields(obj, knownProfileFields(obj));
}
