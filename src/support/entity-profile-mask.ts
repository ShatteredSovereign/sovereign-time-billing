/**
 * Fail-closed PII masking for shared entity-profile display surfaces.
 */
import { maskAccountLast4, maskEinTin } from './ein-mask.ts';
import { writeSafeProfileProperty } from './entity-profile-compat.ts';
import type { EntityProfile } from './entity-profile-fields.ts';
import { maskProfileRegistrations, type EntityProfileRegistration } from './entity-profile-regs.ts';

const OWNER_TIN_KEYS: ReadonlySet<string> = new Set([
  'tin', 'ownerTin', 'ownerTIN', 'ownerSsn', 'ownerSSN', 'ssn',
]);
const ACCOUNT_MAP_KEYS: ReadonlySet<string> = new Set(['stateTaxIds', 'payrollAccountIds']);

function maskAccountMap(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    writeSafeProfileProperty(out, key, typeof item === 'string' ? maskAccountLast4(item) : item);
  }
  return out;
}

function maskUnknownPii(profile: MaskedEntityProfile): MaskedEntityProfile {
  const out: MaskedEntityProfile & { [key: string]: unknown } = { ...profile };
  for (const key of Object.keys(out)) {
    const value = out[key];
    if (OWNER_TIN_KEYS.has(key) && typeof value === 'string') {
      writeSafeProfileProperty(out, key, maskEinTin(value));
    }
    if (ACCOUNT_MAP_KEYS.has(key)) {
      writeSafeProfileProperty(out, key, maskAccountMap(value));
    }
  }
  return out;
}

/** Public view of a profile with EIN and state accounts masked. */
export interface MaskedEntityProfile extends Omit<EntityProfile, 'ein' | 'stateRegistrations'> {
  readonly ein: string;
  readonly stateRegistrations: readonly EntityProfileRegistration[];
}

/** Copy a profile with EIN/TIN and state account numbers masked. */
export function maskEntityProfile(profile: EntityProfile): MaskedEntityProfile {
  return maskUnknownPii({
    ...profile,
    ein: profile.ein === '' ? '' : maskEinTin(profile.ein),
    stateRegistrations: maskProfileRegistrations(profile.stateRegistrations),
  });
}
