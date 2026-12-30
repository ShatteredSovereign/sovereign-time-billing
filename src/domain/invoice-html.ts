/**
 * HTML/PDF-ready invoice renderer with 4-pointed Sovereign Crown SVG emblem and print CSS.
 */
import { daysBetweenIsoDates, formatCents } from '../core/index.ts';
import { invoiceStatusLabel, readableLabel } from '../ui/practice-labels.ts';
import { escapeHtml, renderSovereignEmblemSvg } from '../ui/brand.ts';
import type { ClientRecord, Invoice, InvoiceLine, InvoiceStatus, TimeBillingLedger } from './types.ts';

const MINUTES_PER_HOUR = 60;
const HOUR_HUNDREDTHS = 100;

/** Firm details printed on a client invoice. */
export interface InvoiceFirmDetails {
  readonly name: string;
  readonly address?: string;
  readonly phone?: string;
  readonly email?: string;
}

/** Buyer-facing invoice status: approved invoices display as issued. */
export function invoiceDisplayStatus(status: InvoiceStatus): string {
  return status === 'approved' ? 'issued' : status;
}

function formatHours(minutes: number): string {
  const whole = Math.floor(minutes / MINUTES_PER_HOUR);
  const frac = Math.round(((minutes % MINUTES_PER_HOUR) * HOUR_HUNDREDTHS) / MINUTES_PER_HOUR);
  if (frac === HOUR_HUNDREDTHS) return `${whole + 1}.00`;
  return `${whole}.${String(frac).padStart(2, '0')}`;
}

function paymentTerms(invoice: Invoice): string {
  const days = daysBetweenIsoDates(invoice.issueDate, invoice.dueDate);
  return days <= 0 ? 'Due on receipt' : `Net ${days}`;
}

function invoiceTotalCents(invoice: Invoice): number {
  return invoice.totalCents ?? invoice.subtotalCents - (invoice.discountCents ?? 0);
}

function lineHoursRate(line: InvoiceLine, ledger: TimeBillingLedger | undefined): { hours: string; rate: string } {
  if (ledger === undefined || line.kind !== 'time') return { hours: '—', rate: '—' };
  const entry = ledger.timeEntries.find((t) => t.id === line.sourceId);
  if (entry === undefined) return { hours: '—', rate: '—' };
  return { hours: formatHours(entry.billedMinutes), rate: `${formatCents(entry.rateCentsPerHour)}/hr` };
}

function lineType(line: InvoiceLine): string {
  if (line.kind !== 'wip-adjustment') return readableLabel(line.kind);
  return line.amountCents < 0 ? 'Write-down' : 'Write-up';
}

function serviceDate(line: InvoiceLine, ledger: TimeBillingLedger | undefined): string {
  if (ledger === undefined) return '—';
  const dates = new Map<string, string>([
    ...ledger.timeEntries.map((row) => [row.id, row.date] as const),
    ...ledger.expenses.map((row) => [row.id, row.date] as const),
    ...ledger.milestones.map((row) => [row.id, row.dueDate] as const),
    ...ledger.wipAdjustments.map((row) => [row.id, row.date] as const),
  ]);
  return dates.get(line.sourceId) ?? '—';
}

function clientDescription(line: InvoiceLine): string {
  return line.description
    .replace(/^Time \(\d+m\):\s*/, '')
    .replace(/^Expense \([^)]+\):\s*/, '')
    .replace(/^Milestone:\s*/, '')
    .replace(/^WIP Adjustment \([^)]+\):\s*/, '')
    .replace(/^Client Discount \(([^)]+)\)/, (_all, reason: string) => `Client discount (${readableLabel(reason)})`);
}

function renderLineRow(line: InvoiceLine, ledger: TimeBillingLedger | undefined): string {
  const metrics = lineHoursRate(line, ledger);
  return `<tr><td>${escapeHtml(serviceDate(line, ledger))}</td><td>${escapeHtml(lineType(line))}</td><td>${escapeHtml(clientDescription(line))}</td><td class="num">${escapeHtml(metrics.hours)}</td><td class="num">${escapeHtml(metrics.rate)}</td><td class="num">${escapeHtml(formatCents(line.amountCents))}</td></tr>`;
}

function invoiceStyles(): string {
  return [
    'body{font-family:system-ui,sans-serif;color:#121118;background:#fff;max-width:780px;margin:24px auto;padding:24px;}',
    '.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #342056;padding-bottom:12px;margin-bottom:20px;gap:16px;}',
    '.brand{display:flex;align-items:center;gap:10px;font-size:1.25rem;font-weight:700;color:#342056;}',
    '.firm-meta{color:#342056;font-size:.9rem;margin-top:6px;}',
    'table{width:100%;border-collapse:collapse;margin-top:16px;table-layout:fixed;}th,td{border-bottom:1px solid #e5e1ec;padding:8px;text-align:left;}',
    'th{background:#f3f0f7;color:#342056;}.num{text-align:right;font-variant-numeric:tabular-nums;}',
    '.totals{margin-top:16px;text-align:right;font-variant-numeric:tabular-nums;}',
    '.print-btn{margin:16px 0;padding:8px 14px;font-weight:600;cursor:pointer;}',
    '@media print{body{margin:0;padding:12px;}.no-print{display:none;}}',
  ].join('');
}

function firmMeta(firm: InvoiceFirmDetails): string {
  const bits = [firm.address, firm.phone, firm.email].filter((part) => part !== undefined && part !== '');
  return bits.length === 0 ? '' : `<div class="firm-meta">${bits.map((part) => escapeHtml(part ?? '')).join('<br>')}</div>`;
}

function renderHeader(invoice: Invoice, firm: InvoiceFirmDetails): string {
  return [
    `<div class="hdr"><div><div class="brand">${renderSovereignEmblemSvg()}<span>${escapeHtml(firm.name)}</span></div>`,
    firmMeta(firm),
    `</div><div><strong>${escapeHtml(invoice.invoiceNumber)}</strong>`,
    `<div>Issued: ${escapeHtml(invoice.issueDate)} | Due: ${escapeHtml(invoice.dueDate)}</div>`,
    `<div>Status: ${escapeHtml(invoiceStatusLabel(invoice.status))}</div></div></div>`,
  ].join('');
}

function renderTotals(invoice: Invoice): string {
  const discount = invoice.discountCents ?? 0;
  const discountRow = discount > 0 ? `<div>Client discount: ${escapeHtml(formatCents(discount))}</div>` : '';
  return [
    `<div class="totals"><div>Subtotal: ${escapeHtml(formatCents(invoice.subtotalCents))}</div>`,
    discountRow,
    `<div>Total: ${escapeHtml(formatCents(invoiceTotalCents(invoice)))}</div>`,
    `<div>Credits: ${escapeHtml(formatCents(invoice.creditCents))}</div>`,
    `<div>Paid: ${escapeHtml(formatCents(invoice.paidCents))}</div>`,
    `<div><strong>Balance Due: ${escapeHtml(formatCents(invoice.balanceCents))}</strong></div>`,
    `<div>Payment terms: ${escapeHtml(paymentTerms(invoice))}</div></div>`,
  ].join('');
}

function asFirm(firm: string | InvoiceFirmDetails): InvoiceFirmDetails {
  return typeof firm === 'string' ? { name: firm } : firm;
}

/** Render a standalone print/PDF-ready HTML invoice document. */
export function renderInvoiceHtml(
  invoice: Invoice,
  client: ClientRecord,
  firm: string | InvoiceFirmDetails = 'Sovereign Practice',
  ledger?: TimeBillingLedger,
): string {
  const details = asFirm(firm);
  const rows = invoice.lines.map((line) => renderLineRow(line, ledger)).join('');
  const email = client.email ? ` (${escapeHtml(client.email)})` : '';
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"/>',
    `<title>${escapeHtml(invoice.invoiceNumber)} — ${escapeHtml(details.name)}</title>`,
    `<style>${invoiceStyles()}</style></head><body>`,
    '<div class="invoice-doc" id="invoice-doc">',
    renderHeader(invoice, details),
    `<div><strong>Bill To:</strong> ${escapeHtml(client.name)}${email}</div>`,
    '<table><thead><tr><th>Date of service</th><th>Type</th><th>Description</th><th class="num">Hours</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead>',
    `<tbody>${rows}</tbody></table>`,
    renderTotals(invoice),
    '</div>',
    '<p class="no-print"><button type="button" class="print-btn" onclick="window.print()">Print / Save PDF</button></p>',
    '</body></html>',
  ].join('');
}
