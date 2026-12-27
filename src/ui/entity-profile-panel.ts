/**
 * Read-only firm metadata panel sourced from an imported entity-profile.json.
 */
import type { TimeBillingLedger } from '../domain/index.ts';
import { maskedFirmProfile } from '../support/entity-profile-apply.ts';
import { escapeHtml } from './brand.ts';

function addressLine(profile: NonNullable<ReturnType<typeof maskedFirmProfile>>): string {
  const parts = [
    profile.address.line1,
    profile.address.line2,
    profile.address.city,
    profile.address.state,
    profile.address.postalCode,
    profile.address.country,
  ].filter((part) => part !== '');
  return parts.join(', ');
}

function row(label: string, value: string): string {
  if (value === '') return '';
  return `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`;
}

/** Render the firm entity-profile panel; empty state points at CLI import. */
export function renderEntityProfilePanel(ledger: TimeBillingLedger): string {
  const profile = maskedFirmProfile(ledger);
  if (profile === null) {
    return '<section class="panel" id="entity-profile"><h2>Firm Entity Profile</h2><p class="muted">No entity-profile.json imported. Run <span class="mono">stb profile import &lt;path&gt;</span> or <span class="mono">stb init --entity-profile &lt;path&gt;</span>.</p></section>';
  }
  const body = [
    row('Legal name', profile.legalName),
    row('DBA', profile.dbaName),
    row('EIN', profile.ein),
    row('Entity type', profile.entityType),
    row('Fiscal year end', profile.fiscalYearEnd),
    row('Accounting method', profile.accountingMethod),
    row('Address', addressLine(profile)),
    row('Phone', profile.phone),
    row('Email', profile.email),
    row('State registrations', profile.stateRegistrations.map((item) => `${item.state} ${item.accountType} ${item.accountNumber}`).join('; ')),
  ].join('');
  return `<section class="panel" id="entity-profile"><h2>Firm Entity Profile</h2><div class="table-wrap"><table><tbody>${body}</tbody></table></div></section>`;
}
