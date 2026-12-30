/**
 * Firm letterhead form: the name and details that print on client invoices.
 */
import type { TimeBillingLedger } from '../domain/index.ts';
import { maskEinTin } from '../support/entity-profile.ts';
import { practiceFormOpen, practiceInput, practiceSubmit } from './practice-setup-panel.ts';

function profileValue(ledger: TimeBillingLedger, key: 'legalName' | 'dbaName' | 'phone' | 'email'): string {
  return ledger.firmProfile?.[key] ?? '';
}

function maskedEin(ledger: TimeBillingLedger): string {
  const ein = ledger.firmProfile?.ein ?? '';
  return ein.length === 0 ? '' : maskEinTin(ein);
}

function addressValue(ledger: TimeBillingLedger, key: 'line1' | 'line2' | 'city' | 'state' | 'postalCode' | 'country'): string {
  return ledger.firmProfile?.address[key] ?? '';
}

/** Render the firm details form used as invoice letterhead. */
export function renderPracticeFirmPanel(ledger: TimeBillingLedger): string {
  return [
    '<section class="panel" id="firm-details" data-testid="firm-details">',
    '<h2>Firm details for invoices</h2>',
    '<p class="hint">These details print on invoices sent to clients. The display name uses the DBA when one is saved, otherwise the legal name.</p>',
    practiceFormOpen('practice-firm-form', 'firm'),
    practiceInput('firm-legal', 'legalName', 'Legal name', { value: profileValue(ledger, 'legalName'), extra: 'required maxlength="200"' }),
    practiceInput('firm-dba', 'dbaName', 'DBA (optional)', { value: profileValue(ledger, 'dbaName'), extra: 'maxlength="200"' }),
    practiceInput('firm-ein', 'ein', 'EIN (optional)', { value: maskedEin(ledger), extra: 'maxlength="32"' }),
    practiceInput('firm-line1', 'line1', 'Address', { value: addressValue(ledger, 'line1'), extra: 'maxlength="200"' }),
    practiceInput('firm-line2', 'line2', 'Address line 2', { value: addressValue(ledger, 'line2'), extra: 'maxlength="200"' }),
    practiceInput('firm-city', 'city', 'City', { value: addressValue(ledger, 'city'), extra: 'maxlength="80"' }),
    practiceInput('firm-state', 'state', 'State', { value: addressValue(ledger, 'state'), extra: 'maxlength="2"' }),
    practiceInput('firm-postal', 'postalCode', 'ZIP', { value: addressValue(ledger, 'postalCode'), extra: 'maxlength="16"' }),
    practiceInput('firm-country', 'country', 'Country', { value: addressValue(ledger, 'country'), extra: 'maxlength="56"' }),
    practiceInput('firm-phone', 'phone', 'Phone', { value: profileValue(ledger, 'phone'), extra: 'maxlength="40"' }),
    practiceInput('firm-email', 'email', 'Email', { value: profileValue(ledger, 'email'), extra: 'maxlength="200"' }),
    practiceSubmit('Save firm details'),
    '</form></section>',
  ].join('');
}
