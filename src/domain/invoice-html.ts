/**
 * HTML/PDF-ready invoice renderer with 4-pointed Sovereign Crown SVG emblem and print CSS.
 */
import { formatCents } from '../core/index.ts';
import { escapeHtml, renderSovereignEmblemSvg } from '../ui/brand.ts';
import type { ClientRecord, Invoice } from './types.ts';

/** Render a standalone print/PDF-ready HTML invoice document. */
export function renderInvoiceHtml(
  invoice: Invoice,
  client: ClientRecord,
  firmName = 'Sovereign Practice',
): string {
  const rows = invoice.lines
    .map(
      (line) =>
        `<tr><td>${escapeHtml(line.kind)}</td><td>${escapeHtml(line.description)}</td><td class="num">${escapeHtml(formatCents(line.amountCents))}</td></tr>`,
    )
    .join('');

  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"/>',
    `<title>${escapeHtml(invoice.invoiceNumber)} — ${escapeHtml(firmName)}</title>`,
    '<style>body{font-family:system-ui,sans-serif;color:#121118;background:#fff;max-width:780px;margin:24px auto;padding:24px;}',
    '.hdr{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #342056;padding-bottom:12px;margin-bottom:20px;}',
    '.brand{display:flex;align-items:center;gap:10px;font-size:1.25rem;font-weight:700;color:#342056;}',
    'table{width:100%;border-collapse:collapse;margin-top:16px;}th,td{border-bottom:1px solid #e5e1ec;padding:8px;text-align:left;}',
    'th{background:#f3f0f7;color:#342056;}.num{text-align:right;font-variant-numeric:tabular-nums;}',
    '.totals{margin-top:16px;text-align:right;font-variant-numeric:tabular-nums;}',
    '@media print{body{margin:0;padding:12px;}}</style></head><body>',
    `<div class="hdr"><div class="brand">${renderSovereignEmblemSvg()}<span>${escapeHtml(firmName)}</span></div>`,
    `<div><strong>${escapeHtml(invoice.invoiceNumber)}</strong><div>Issued: ${escapeHtml(invoice.issueDate)} | Due: ${escapeHtml(invoice.dueDate)}</div></div></div>`,
    `<div><strong>Bill To:</strong> ${escapeHtml(client.name)} ${client.email ? `(${escapeHtml(client.email)})` : ''}</div>`,
    `<table><thead><tr><th>Type</th><th>Description</th><th class="num">Amount</th></tr></thead><tbody>${rows}</tbody></table>`,
    `<div class="totals"><div>Subtotal: ${escapeHtml(formatCents(invoice.subtotalCents))}</div>`,
    `<div>Credits: ${escapeHtml(formatCents(invoice.creditCents))}</div>`,
    `<div>Paid: ${escapeHtml(formatCents(invoice.paidCents))}</div>`,
    `<div><strong>Balance Due: ${escapeHtml(formatCents(invoice.balanceCents))}</strong></div></div>`,
    '</body></html>',
  ].join('');
}
