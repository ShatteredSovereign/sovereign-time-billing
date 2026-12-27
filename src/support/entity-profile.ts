/**
 * Fail-closed reader for the Sovereign Suite shared `entity-profile.json`
 * (`sovereign.entity-profile.v1`). Rejects symlinks, oversized files, invalid
 * JSON, prototype-pollution keys, and unknown schema versions.
 */
import { lstatSync } from 'node:fs';
import { TimeBillingError, fail, parseJsonSafe, readBoundedUtf8 } from '../core/index.ts';
import { maskEinTin } from './ein-mask.ts';
import { parseEntityProfile, type EntityProfile } from './entity-profile-fields.ts';

export { maskEinTin, redactEinTinText } from './ein-mask.ts';
export {
  ENTITY_PROFILE_SCHEMA,
  parseEntityProfile,
  type EntityProfile,
  type EntityProfileAddress,
} from './entity-profile-fields.ts';

/** Default filename used by Sovereign Suite workspaces. */
export const ENTITY_PROFILE_FILENAME = 'entity-profile.json';

/** Maximum accepted profile size in bytes. */
export const ENTITY_PROFILE_MAX_BYTES = 64 * 1024;

/** Public view of a profile with EIN masked to `**-***XXXX`. */
export interface MaskedEntityProfile extends Omit<EntityProfile, 'ein'> {
  readonly ein: string;
}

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

/** Read and validate a shared entity profile from disk. */
export function readEntityProfileFile(filePath: string): EntityProfile {
  return parseEntityProfile(parseProfileJson(readProfileBytes(filePath)));
}

/** Display name preferring DBA, then legal name. */
export function entityProfileDisplayName(profile: EntityProfile): string {
  return profile.dbaName !== '' ? profile.dbaName : profile.legalName;
}

/** Copy a profile with EIN masked for logs, CLI JSON, and UI/API output. */
export function maskEntityProfile(profile: EntityProfile): MaskedEntityProfile {
  return { ...profile, ein: profile.ein === '' ? '' : maskEinTin(profile.ein) };
}
