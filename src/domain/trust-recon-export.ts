/**
 * CSV and print-ready HTML exports for IOLTA three-way trust reconciliation.
 */
import { encodeCsv, formatCents } from '../core/index.ts';
import { escapeHtml } from '../ui/brand.ts';
import { renderHtmlTable, renderReportHtml } from './report-html.ts';
import {
  computeThreeWayTrustReconciliation,
  type ThreeWayTrustReconciliation,
} from './trust-recon.ts';
import type { TimeBillingLedger } from './types.ts';
import type { ReportExportFormat } from './analytics-export.ts';

/** Encode a three-way trust reconciliation as formula-safe CSV. */
export function exportThreeWayTrustCsv(report: ThreeWayTrustReconciliation): string {
  const headers = ['Section', 'Id', 'Name', 'AmountCents', 'VarianceCents', 'Balanced'];
  const summary: (readonly (string | number | boolean)[])[] = [
    ['adjusted-bank', report.statementId, report.statementDate, report.adjustedBankBalanceCents, report.bankVsBookVarianceCents, report.balanced],
    ['trust-book', report.statementId, report.statementDate, report.trustBookLedgerBalanceCents, report.bookVsSubledgerVarianceCents, report.balanced],
    ['client-subledgers', report.statementId, report.statementDate, report.clientSubledgerSumCents, report.bankVsSubledgerVarianceCents, report.balanced],
  ];
  const clients = report.clients.map((c) => ['client', c.clientId, c.clientName, c.balanceCents, 0, report.balanced]);
  return encodeCsv(headers, [...summary, ...clients]);
}

/** Render print-ready HTML for a three-way trust reconciliation. */
export function renderThreeWayTrustHtml(report: ThreeWayTrustReconciliation, firmName = 'Sovereign Practice'): string {
  const status = report.balanced ? '<p class="ok">IN BALANCE</p>' : '<p class="bad">OUT OF BALANCE</p>';
  const totals = renderHtmlTable(
    ['Leg', 'Amount', 'Variance'],
    [
      ['Adjusted bank', formatCents(report.adjustedBankBalanceCents), formatCents(report.bankVsBookVarianceCents)],
      ['Trust book ledger', formatCents(report.trustBookLedgerBalanceCents), formatCents(report.bookVsSubledgerVarianceCents)],
      ['Client sub-ledgers', formatCents(report.clientSubledgerSumCents), formatCents(report.bankVsSubledgerVarianceCents)],
    ].map((r) => r.map((c) => escapeHtml(c))),
  );
  const clients = renderHtmlTable(
    ['Client', 'Trust balance'],
    report.clients.map((c) => [escapeHtml(c.clientName), escapeHtml(formatCents(c.balanceCents))]),
  );
  const meta = `<p>Statement ${escapeHtml(report.statementId)} as of ${escapeHtml(report.statementDate)}</p>`;
  return renderReportHtml('IOLTA Three-Way Trust Reconciliation', `${meta}${status}${totals}${clients}`, firmName);
}

/** Build a three-way reconciliation and serialize as JSON, CSV, or HTML. */
export function exportThreeWayTrustReconciliation(
  ledger: TimeBillingLedger,
  statementId: string,
  format: ReportExportFormat,
): string {
  const report = computeThreeWayTrustReconciliation(ledger, statementId);
  if (format === 'csv') return exportThreeWayTrustCsv(report);
  if (format === 'html') return renderThreeWayTrustHtml(report);
  return `${JSON.stringify(report, null, 2)}\n`;
}
