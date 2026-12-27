/**
 * Apply a shared entity profile to firm metadata or a new client record.
 */
import { loadLedger, saveLedger, type TimeBillingLedger } from '../domain/index.ts';
import { appendAuditEvent } from '../domain/store.ts';
import {
  entityProfileDisplayName,
  maskEntityProfile,
  readEntityProfileFile,
  type MaskedEntityProfile,
} from './entity-profile.ts';

/** Load a profile from disk and persist it as firm metadata on the ledger. */
export function importFirmEntityProfile(dataDir: string, filePath: string): MaskedEntityProfile {
  const profile = readEntityProfileFile(filePath);
  const ledger = loadLedger(dataDir);
  ledger.firmProfile = profile;
  appendAuditEvent(ledger, 'profile:import', null, entityProfileDisplayName(profile));
  saveLedger(dataDir, ledger);
  return maskEntityProfile(profile);
}

/** Resolve client creation fields, filling blanks from `--entity-profile`. */
export function clientFieldsFromProfile(
  flags: ReadonlyMap<string, string>,
): { readonly name: string; readonly email: string; readonly taxId: string } {
  const path = flags.get('entity-profile');
  const profile = path !== undefined && path.trim() !== '' ? readEntityProfileFile(path) : null;
  return {
    name: pickField(flags.get('name'), profile !== null ? entityProfileDisplayName(profile) : ''),
    email: pickField(flags.get('email'), profile?.email ?? ''),
    taxId: pickField(flags.get('tax-id'), profile?.ein ?? ''),
  };
}

function pickField(explicit: string | undefined, fallback: string): string {
  if (explicit !== undefined && explicit.trim() !== '') return explicit;
  return fallback;
}

function firmDisplayName(ledger: TimeBillingLedger, fallback: string): string {
  const profile = ledger.firmProfile;
  if (profile === null) return fallback;
  return entityProfileDisplayName(profile);
}

/** Resolve the UI company name from an explicit option or the stored firm profile. */
export function resolveUiCompanyName(dataDir: string, companyName: string | undefined): string {
  if (companyName !== undefined && companyName.trim() !== '') return companyName;
  return firmDisplayName(loadLedger(dataDir), 'Standalone Practice');
}

/** Masked firm profile for UI/API, or null when none is stored. */
export function maskedFirmProfile(ledger: TimeBillingLedger): MaskedEntityProfile | null {
  const profile = ledger.firmProfile;
  if (profile === null) return null;
  return maskEntityProfile(profile);
}
