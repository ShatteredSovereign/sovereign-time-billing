/**
 * Resolve the firm name and contact details printed on client invoices.
 */
import { loadLedger, type TimeBillingLedger } from '../domain/index.ts';
import { entityProfileDisplayName } from '../support/entity-profile.ts';
import type { InvoiceFirmDetails } from '../domain/invoice-html.ts';

function addressLine(ledger: TimeBillingLedger): string {
  const address = ledger.firmProfile?.address;
  if (address === undefined) return '';
  return [address.line1, address.line2, address.city, address.state, address.postalCode, address.country]
    .filter((part) => part !== '')
    .join(', ');
}

/** Build invoice letterhead details from the stored firm profile. */
export function invoiceFirmFromLedger(ledger: TimeBillingLedger, fallbackName: string): InvoiceFirmDetails {
  const profile = ledger.firmProfile;
  if (profile === null) return { name: fallbackName };
  return {
    name: entityProfileDisplayName(profile),
    address: addressLine(ledger),
    phone: profile.phone,
    email: profile.email,
  };
}

/** Load the current firm letterhead for a data directory. */
export function invoiceFirmFromDataDir(dataDir: string, fallbackName: string): InvoiceFirmDetails {
  return invoiceFirmFromLedger(loadLedger(dataDir), fallbackName);
}
