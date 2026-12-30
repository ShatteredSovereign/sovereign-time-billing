/**
 * Approve invoices, record payments, and post segregated trust / IOLTA activity.
 */
import { formatCents } from '../core/index.ts';
import type { Invoice, TimeBillingLedger } from '../domain/index.ts';
import { invoiceStatusLabel, readableLabel } from './practice-labels.ts';
import { escapeHtml } from './brand.ts';
import { practiceFormOpen, practiceInput, practiceOptions, practiceSelect, practiceSubmit } from './practice-setup-panel.ts';

function invoiceLabel(ledger: TimeBillingLedger, invoice: Invoice): string {
  const client = ledger.clients.find((c) => c.id === invoice.clientId)?.name ?? invoice.clientId;
  return `${invoice.invoiceNumber} · ${client} · ${formatCents(invoice.balanceCents)} open · ${invoiceStatusLabel(invoice.status)}`;
}

function draftInvoiceOptions(ledger: TimeBillingLedger): string {
  const rows = ledger.invoices.filter((inv) => inv.status === 'draft').map((inv) => ({ id: inv.id, label: invoiceLabel(ledger, inv) }));
  return practiceOptions(rows, rows.length === 0 ? 'No draft invoices' : 'Choose a draft invoice');
}

function payableInvoiceOptions(ledger: TimeBillingLedger): string {
  const rows = ledger.invoices
    .filter((inv) => inv.status === 'approved' && inv.balanceCents > 0)
    .map((inv) => ({ id: inv.id, label: invoiceLabel(ledger, inv) }));
  return practiceOptions(rows, rows.length === 0 ? 'None unpaid' : 'Choose an invoice');
}

function clientOptions(ledger: TimeBillingLedger): string {
  return practiceOptions(ledger.clients.map((c) => ({ id: c.id, label: c.name })), 'Choose a client');
}

function approveForm(ledger: TimeBillingLedger): string {
  return [
    '<h3>Issue an invoice</h3>',
    '<p class="hint">Generated invoices start as drafts. Issue the invoice before recording a payment. Use Print / Save PDF to keep a copy.</p>',
    practiceFormOpen('practice-approve-form', 'invoice-approve'),
    practiceSelect('approve-invoice', 'invoiceId', 'Draft invoice', draftInvoiceOptions(ledger)),
    practiceSubmit('Issue invoice'),
    '</form>',
  ].join('');
}

function paymentForm(ledger: TimeBillingLedger, asOfDate: string): string {
  const methods = [
    '<option value="check">Check</option>',
    '<option value="ach">ACH</option>',
    '<option value="wire">Wire</option>',
    '<option value="card">Card</option>',
  ].join('');
  return [
    '<h3>Record a payment</h3>',
    practiceFormOpen('practice-payment-form', 'payment'),
    practiceSelect('payment-invoice', 'invoiceId', 'Issued invoice', payableInvoiceOptions(ledger)),
    practiceInput('payment-date', 'date', 'Date', { value: asOfDate, extra: 'type="date" required' }),
    practiceInput('payment-amount', 'amount', 'Amount ($)', { extra: 'required inputmode="decimal"' }),
    practiceSelect('payment-method', 'method', 'Method', methods),
    practiceInput('payment-ref', 'reference', 'Reference', { extra: 'required maxlength="120"' }),
    practiceSubmit('Record payment'),
    '</form>',
  ].join('');
}

function trustForm(ledger: TimeBillingLedger, asOfDate: string): string {
  const kinds = [
    '<option value="deposit">Deposit retainer</option>',
    '<option value="refund">Refund client</option>',
    '<option value="disbursement">Pay a third party</option>',
    '<option value="transfer">Transfer earned fees to operating</option>',
  ].join('');
  return [
    '<h3>Record trust / IOLTA activity</h3>',
    '<p class="hint">Client trust stays in a separate subledger. Transfers to operating require an issued invoice for the same client and cannot exceed the trust balance.</p>',
    practiceFormOpen('practice-trust-form', 'trust'),
    practiceSelect('trust-client', 'clientId', 'Client', clientOptions(ledger)),
    practiceSelect('trust-kind', 'kind', 'Activity', kinds),
    practiceSelect('trust-invoice', 'invoiceId', 'Invoice for transfer', payableInvoiceOptions(ledger)),
    practiceInput('trust-date', 'date', 'Date', { value: asOfDate, extra: 'type="date" required' }),
    practiceInput('trust-amount', 'amount', 'Amount ($)', { extra: 'required inputmode="decimal"' }),
    practiceInput('trust-ref', 'reference', 'Reference', { extra: 'required maxlength="120"' }),
    practiceInput('trust-memo', 'memo', 'Memo', { value: 'Client retainer deposit', extra: 'maxlength="300"' }),
    practiceSubmit('Save trust activity'),
    '</form>',
  ].join('');
}

function paymentRows(ledger: TimeBillingLedger): string {
  if (ledger.payments.length === 0) return '<tr><td colspan="4" class="muted">No payments recorded yet.</td></tr>';
  return ledger.payments.map((p) => {
    const inv = ledger.invoices.find((i) => i.id === p.invoiceId)?.invoiceNumber ?? p.invoiceId;
    return `<tr><td>${escapeHtml(p.date)}</td><td>${escapeHtml(inv)}</td><td>${escapeHtml(readableLabel(p.method))}</td><td class="num">${escapeHtml(formatCents(p.amountCents))}</td></tr>`;
  }).join('');
}

function trustRows(ledger: TimeBillingLedger): string {
  if (ledger.trustTransactions.length === 0) return '<tr><td colspan="5" class="muted">No trust activity yet.</td></tr>';
  return ledger.trustTransactions.map((tx) => {
    const client = ledger.clients.find((c) => c.id === tx.clientId)?.name ?? tx.clientId;
    return `<tr><td>${escapeHtml(tx.date)}</td><td>${escapeHtml(client)}</td><td>${escapeHtml(readableLabel(tx.type))}</td><td>${escapeHtml(tx.reference)}</td><td class="num">${escapeHtml(formatCents(tx.deltaCents))}</td></tr>`;
  }).join('');
}

/** Render invoice issue, payment, and trust forms plus the payment list. */
export function renderPracticeCashPanel(ledger: TimeBillingLedger, asOfDate: string): string {
  return [
    '<section class="panel" id="payments" data-testid="payments">',
    '<h2>Payments</h2>',
    approveForm(ledger),
    paymentForm(ledger, asOfDate),
    '<h3>Payment history</h3>',
    '<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Invoice</th><th>Method</th><th class="num">Amount</th></tr></thead><tbody>',
    paymentRows(ledger),
    '</tbody></table></div></section>',
    '<section class="panel" id="trust-activity" data-testid="trust-activity">',
    '<h2>Trust and IOLTA activity</h2>',
    trustForm(ledger, asOfDate),
    '<h3>Trust activity history</h3>',
    '<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Client</th><th>Activity</th><th>Reference</th><th class="num">Amount</th></tr></thead><tbody>',
    trustRows(ledger),
    '</tbody></table></div></section>',
  ].join('');
}
