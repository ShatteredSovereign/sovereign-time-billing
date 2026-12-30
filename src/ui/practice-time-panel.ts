/**
 * Log time against staff, engagements, and billing codes.
 */
import type { TimeBillingLedger } from '../domain/index.ts';
import { practiceFormOpen, practiceInput, practiceOptions, practiceSelect, practiceSubmit } from './practice-setup-panel.ts';

function staffOptions(ledger: TimeBillingLedger): string {
  return practiceOptions(ledger.staff.filter((s) => s.active).map((s) => ({ id: s.id, label: s.name })), 'Choose staff');
}

function engagementOptions(ledger: TimeBillingLedger): string {
  const rows = ledger.engagements.filter((e) => e.status === 'active').map((e) => {
    const client = ledger.clients.find((c) => c.id === e.clientId)?.name ?? e.clientId;
    return { id: e.id, label: `${e.name} · ${client}` };
  });
  return practiceOptions(rows, 'Choose an engagement');
}

function codeOptions(ledger: TimeBillingLedger): string {
  const rows = ledger.billingCodes.filter((c) => c.active).map((c) => ({ id: c.id, label: `${c.code} · ${c.name}` }));
  return practiceOptions(rows, 'No billing code');
}

/** Render the log-time form used after staff and engagements exist. */
export function renderPracticeTimePanel(ledger: TimeBillingLedger, asOfDate: string): string {
  return [
    '<section class="panel" id="log-time" data-testid="log-time">',
    '<h2>Log time</h2>',
    '<p class="hint">Record hours for a staff member and engagement. Billable time appears as unbilled work in progress and can be invoiced.</p>',
    practiceFormOpen('practice-time-form', 'time'),
    practiceSelect('time-staff', 'staffId', 'Staff', staffOptions(ledger)),
    practiceSelect('time-engagement', 'engagementId', 'Engagement', engagementOptions(ledger)),
    practiceSelect('time-code', 'billingCodeId', 'Billing code (optional)', codeOptions(ledger)),
    practiceInput('time-date', 'date', 'Date', { value: asOfDate, extra: 'type="date" required' }),
    practiceInput('time-hours', 'hours', 'Hours', { extra: 'required inputmode="decimal" placeholder="1.50"' }),
    practiceInput('time-desc', 'description', 'What was done', { extra: 'required maxlength="400"' }),
    '<label class="practice-check"><input id="time-billable" name="billable" type="checkbox" checked> Billable</label>',
    practiceSubmit('Save time'),
    '</form></section>',
  ].join('');
}
