/**
 * Owner workbench forms: prior-year benchmark, write-downs, and target bills.
 */
import type { TimeBillingLedger } from '../domain/index.ts';
import { formatCents } from '../core/index.ts';
import { escapeHtml } from './brand.ts';
import { readableLabel } from './practice-labels.ts';
import { practiceFormOpen, practiceInput, practiceOptions, practiceSelect, practiceSubmit } from './practice-setup-panel.ts';

function engagementOptions(ledger: TimeBillingLedger): string {
  const rows = ledger.engagements.map((e) => ({ id: e.id, label: e.name }));
  return practiceOptions(rows, 'Choose an engagement');
}

function reasonOptions(): string {
  return [
    ['efficiency', 'Staff efficiency'],
    ['scope-creep', 'Scope creep'],
    ['client-goodwill', 'Client goodwill'],
    ['fixed-fee-cap', 'Fixed-fee cap'],
    ['billing-error', 'Billing error'],
    ['partner-discretion', 'Partner discretion'],
  ].map(([id, label]) => `<option value="${id}">${label}</option>`).join('');
}

function scopeOptions(): string {
  return [
    ['new_engagement', 'New engagement'],
    ['same_scope', 'Same scope'],
    ['scope_expanded', 'Scope expanded'],
    ['scope_reduced', 'Scope reduced'],
  ].map(([id, label]) => `<option value="${id}">${label}</option>`).join('');
}

function adjustmentRows(ledger: TimeBillingLedger): string {
  if (ledger.wipAdjustments.length === 0) return '<tr><td colspan="5" class="muted">No write-downs or write-ups yet.</td></tr>';
  return ledger.wipAdjustments.map((a) => {
    const eng = ledger.engagements.find((e) => e.id === a.engagementId)?.name ?? a.engagementId;
    const status = a.status === 'approved' ? 'Approved' : a.status === 'rejected' ? 'Rejected' : 'Pending';
    return `<tr><td>${escapeHtml(a.date)}</td><td>${escapeHtml(eng)}</td><td>${escapeHtml(readableLabel(a.reason))}</td><td>${escapeHtml(status)}</td><td class="num">${escapeHtml(formatCents(a.deltaCents))}</td></tr>`;
  }).join('');
}

/** Render workbench mutation forms kept separate from invoice-level client discounts. */
export function renderWorkbenchForms(ledger: TimeBillingLedger, asOfDate: string): string {
  return [
    '<h3>Prior-year benchmark</h3>',
    practiceFormOpen('practice-benchmark-form', 'benchmark'),
    practiceSelect('bench-engagement', 'engagementId', 'Engagement', engagementOptions(ledger)),
    practiceInput('bench-hours', 'priorHours', 'Prior-year hours', { extra: 'required inputmode="decimal"' }),
    practiceInput('bench-billed', 'priorBilled', 'Prior-year billed ($)', { extra: 'required inputmode="decimal"' }),
    practiceInput('bench-pct', 'annualPct', 'Annual change (%)', { value: '0', extra: 'inputmode="decimal"' }),
    practiceSelect('bench-scope', 'scopeStatus', 'Scope', scopeOptions()),
    practiceInput('bench-note', 'note', 'Scope note', { extra: 'maxlength="300"' }),
    practiceSubmit('Save benchmark'),
    '</form>',
    '<h3>WIP write-down</h3>',
    '<p class="hint">A write-down reduces unbilled work for staff efficiency or a billing correction. It is not a client discount. Date the write-down on or before the invoice issue date so it is included.</p>',
    practiceFormOpen('practice-writedown-form', 'write-down'),
    practiceSelect('wd-engagement', 'engagementId', 'Engagement', engagementOptions(ledger)),
    practiceInput('wd-date', 'date', 'Date', { value: asOfDate, extra: 'type="date" required' }),
    practiceInput('wd-amount', 'amount', 'Write-down amount ($)', { extra: 'required inputmode="decimal"' }),
    practiceSelect('wd-reason', 'reason', 'Reason', reasonOptions()),
    practiceInput('wd-memo', 'memo', 'Memo', { extra: 'required maxlength="400"' }),
    practiceSubmit('Save write-down'),
    '</form>',
    '<h3>Set the proposed bill</h3>',
    practiceFormOpen('practice-bill-form', 'workbench-bill'),
    practiceSelect('bill-engagement', 'engagementId', 'Engagement', engagementOptions(ledger)),
    practiceInput('bill-date', 'date', 'Date', { value: asOfDate, extra: 'type="date" required' }),
    practiceInput('bill-amount', 'amount', 'Target bill ($)', { extra: 'required inputmode="decimal"' }),
    practiceSelect('bill-reason', 'reason', 'Reason', reasonOptions()),
    practiceInput('bill-memo', 'memo', 'Memo', { extra: 'required maxlength="300"' }),
    practiceSubmit('Apply target bill'),
    '</form>',
    '<h3>Write-down history</h3>',
    '<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Engagement</th><th>Reason</th><th>Status</th><th class="num">Amount</th></tr></thead><tbody>',
    adjustmentRows(ledger),
    '</tbody></table></div>',
  ].join('');
}
