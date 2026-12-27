/**
 * Fail-closed reader for the Sovereign Suite shared `entity-profile.json`
 * (`sovereign.entity-profile.v1`). Rejects symlinks, oversized files, invalid
 * JSON, prototype-pollution keys, and unknown schema versions.
 */
import { lstatSync } from 'node:fs';
import { TimeBillingError, fail, parseJsonSafe, readBoundedUtf8, writeJsonAtomic } from '../core/index.ts';
import { assertNoProfilePollution, normalizeEntityType, writeSafeProfileProperty } from './entity-profile-compat.ts';
import {
  ENTITY_PROFILE_SCHEMA,
  parseEntityProfile,
  type EntityProfile,
} from './entity-profile-fields.ts';

export { maskEinTin, redactEinTinText, maskAccountLast4 } from './ein-mask.ts';
export { maskEntityProfile, type MaskedEntityProfile } from './entity-profile-mask.ts';
export {
  ENTITY_PROFILE_SCHEMA,
  parseEntityProfile,
  type EntityProfile,
  type EntityProfileAddress,
  type EntityProfileRegistration,
} from './entity-profile-fields.ts';

/** Default filename used by Sovereign Suite workspaces. */
export const ENTITY_PROFILE_FILENAME = 'entity-profile.json';

/** Maximum accepted profile size in bytes. */
export const ENTITY_PROFILE_MAX_BYTES = 64 * 1024;

function readProfileBytes(filePath: string): string {
  try {
    const lst = lstatSync(filePath);
    if (lst.isSymbolicLink()) fail('FS_SECURITY', 'Refusing to read symlink entity-profile.json');
    return readBoundedUtf8(filePath, ENTITY_PROFILE_MAX_BYTES);
  } catch (err) {
    if (err instanceof TimeBillingError) throw err;
    fail('FS_SECURITY', 'Unable to read entity-profile.json');
  }
}

function parseProfileJson(raw: string): unknown {
  try {
    return parseJsonSafe(raw);
  } catch (err) {
    if (err instanceof TimeBillingError) throw err;
    fail('STORAGE_CORRUPT', 'entity-profile.json is not valid JSON');
  }
}

function existingRawProfile(filePath: string): Record<string, unknown> | null {
  try {
    lstatSync(filePath);
  } catch {
    // intentional-fallback: missing profile is created on first write
    return null;
  }
  const parsed = parseProfileJson(readProfileBytes(filePath));
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('STORAGE_CORRUPT', 'entity-profile.json must be a JSON object');
  }
  const obj = parsed as Record<string, unknown>;
  assertNoProfilePollution(obj);
  return obj;
}

function preservedEntityType(existing: Record<string, unknown> | null, nextType: string): string {
  const raw = existing?.['entityType'];
  if (typeof raw !== 'string' || raw.trim() === '') return nextType;
  if (nextType === '') return raw;
  return normalizeEntityType(raw) === nextType ? raw : nextType;
}

function assignKnownWriterFields(
  body: Record<string, unknown>,
  profile: EntityProfile,
  existing: Record<string, unknown> | null,
): void {
  body['schemaVersion'] = ENTITY_PROFILE_SCHEMA;
  delete body['schema'];
  body['legalName'] = profile.legalName;
  body['dbaName'] = profile.dbaName;
  body['ein'] = profile.ein;
  body['entityType'] = preservedEntityType(existing, profile.entityType);
  body['fiscalYearEnd'] = profile.fiscalYearEnd;
  body['accountingMethod'] = profile.accountingMethod;
  body['phone'] = profile.phone;
  body['email'] = profile.email;
}

function assignOptionalWriterFields(
  body: Record<string, unknown>,
  profile: EntityProfile,
  existing: Record<string, unknown> | null,
): void {
  if (existing === null || existing['address'] === undefined) body['address'] = profile.address;
  if (profile.state !== '') body['state'] = profile.state;
  if (profile.companyId !== '') body['companyId'] = profile.companyId;
  if (profile.clientId !== '') body['clientId'] = profile.clientId;
  if (profile.taxYear !== undefined) body['taxYear'] = profile.taxYear;
  if (profile.stateRegistrations.length > 0) body['stateRegistrations'] = profile.stateRegistrations;
}

function writerDocument(profile: EntityProfile, existing: Record<string, unknown> | null): Record<string, unknown> {
  const body: Record<string, unknown> = existing === null ? {} : { ...existing };
  assignKnownWriterFields(body, profile, existing);
  assignOptionalWriterFields(body, profile, existing);
  for (const [key, value] of Object.entries(profile)) {
    if (key === 'schema' || key in body) continue;
    writeSafeProfileProperty(body, key, value);
  }
  return body;
}

/** Read and validate a shared entity profile from disk. */
export function readEntityProfileFile(filePath: string): EntityProfile {
  return parseEntityProfile(parseProfileJson(readProfileBytes(filePath)));
}

/** Read-modify-write a shared profile, preserving unknown keys and original entityType spelling. */
export function writeEntityProfileFile(filePath: string, profile: EntityProfile): void {
  const existing = existingRawProfile(filePath);
  const body = writerDocument(profile, existing);
  const encoded = `${JSON.stringify(body, null, 2)}\n`;
  if (encoded.length > ENTITY_PROFILE_MAX_BYTES) fail('FS_SECURITY', 'entity-profile.json exceeds 64 KiB');
  writeJsonAtomic(filePath, body);
}

/** Display name preferring DBA, then legal name. */
export function entityProfileDisplayName(profile: EntityProfile): string {
  return profile.dbaName !== '' ? profile.dbaName : profile.legalName;
}

