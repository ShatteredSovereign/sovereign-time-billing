/**
 * JSON / CSV / HTML exports for firm utilization, realization, and profitability analytics.
 */
import { encodeCsv, formatCents, formatPercentBps } from '../core/index.ts';
import { escapeHtml } from '../ui/brand.ts';
import { computeFirmAnalytics, type FirmAnalyticsReport, type MarginRow } from './analytics.ts';
import { renderHtmlTable, renderReportHtml } from './report-html.ts';
import type { TimeBillingLedger } from './types.ts';

/** Export format for practice reports. */
export type ReportExportFormat = 'json' | 'csv' | 'html';

function marginCsvRows(rows: readonly MarginRow[]): (readonly (string | number)[])[] {
  return rows.map((r) => [
    r.id, r.name, r.billedCents, r.collectedCents, r.staffCostCents,
    r.billedMarginCents, r.collectedMarginCents, r.billedMarginBps, r.collectedMarginBps,
  ]);
}

/** Encode firm analytics as formula-safe CSV. */
export function exportFirmAnalyticsCsv(report: FirmAnalyticsReport): string {
  const headers = ['Section', 'Id', 'Name', 'BilledCents', 'CollectedCents', 'StaffCostCents', 'BilledMarginCents', 'CollectedMarginCents', 'BilledMarginBps', 'CollectedMarginBps'];
  const staffRows = report.staff.map((s) => [
    'staff', s.staffId, s.staffName, s.billedValueCents, s.standardValueCents, s.billableMinutes,
    s.targetMinutes, s.utilizationBps, s.realizationBps, 0,
  ]);
  const clientRows = marginCsvRows(report.clients).map((r) => ['client', ...r]);
  const engRows = marginCsvRows(report.engagements).map((r) => ['engagement', ...r]);
  const aging = report.wipAging;
  const agingRow = ['wip-aging', report.asOfDate, 'unbilled', aging.days0To30Cents, aging.days31To60Cents, aging.days61To90Cents, aging.daysOver90Cents, aging.totalCents, 0, 0];
  return encodeCsv(headers, [...staffRows, ...clientRows, ...engRows, agingRow]);
}

function marginHtmlRows(rows: readonly MarginRow[]): string[][] {
  return rows.map((r) => [
    escapeHtml(r.name),
    `<span class="num">${escapeHtml(formatCents(r.billedCents))}</span>`,
    `<span class="num">${escapeHtml(formatCents(r.collectedCents))}</span>`,
    `<span class="num">${escapeHtml(formatCents(r.staffCostCents))}</span>`,
    `<span class="num">${escapeHtml(formatCents(r.collectedMarginCents))}</span>`,
    `<span class="num">${escapeHtml(formatPercentBps(r.collectedMarginBps))}</span>`,
  ]);
}

function formatHourlyRate(cents: number | null): string {
  return cents === null ? 'n/a' : formatCents(cents);
}

/** Render print-ready HTML for firm analytics. */
export function renderFirmAnalyticsHtml(report: FirmAnalyticsReport, firmName = 'Sovereign Practice'): string {
  const kpis = [
    `<p>As of ${escapeHtml(report.asOfDate)}</p>`,
    `<p>Utilization ${escapeHtml(formatPercentBps(report.firmUtilizationBps))} · Billing realization ${escapeHtml(formatPercentBps(report.billingRealizationBps))} · Collection realization ${escapeHtml(formatPercentBps(report.collectionRealizationBps))} · Effective realization ${escapeHtml(formatPercentBps(report.effectiveRealizationBps))}</p>`,
    `<p>Standard WIP ${escapeHtml(formatCents(report.standardWipCents))} · Billed ${escapeHtml(formatCents(report.billedCents))} · Collected ${escapeHtml(formatCents(report.collectedCents))} · Effective hourly rate ${escapeHtml(formatHourlyRate(report.effectiveHourlyRateCents))}</p>`,
  ].join('');
  const staff = renderHtmlTable(
    ['Staff', 'Billable min', 'Utilization', 'Realization'],
    report.staff.map((s) => [escapeHtml(s.staffName), String(s.billableMinutes), escapeHtml(formatPercentBps(s.utilizationBps)), escapeHtml(formatPercentBps(s.realizationBps))]),
  );
  const clients = renderHtmlTable(['Client', 'Billed', 'Collected', 'Staff cost', 'Collected margin', 'Margin %'], marginHtmlRows(report.clients));
  const aging = report.wipAging;
  const agingHtml = renderHtmlTable(
    ['0-30', '31-60', '61-90', '90+', 'Total'],
    [[formatCents(aging.days0To30Cents), formatCents(aging.days31To60Cents), formatCents(aging.days61To90Cents), formatCents(aging.daysOver90Cents), formatCents(aging.totalCents)].map((c) => escapeHtml(c))],
  );
  return renderReportHtml('Firm Utilization, Realization & Profitability', `${kpis}${staff}${clients}<h2>Unbilled WIP Aging</h2>${agingHtml}`, firmName);
}

/** Build firm analytics and serialize as JSON, CSV, or HTML. */
export function exportFirmAnalytics(
  ledger: TimeBillingLedger,
  asOfDate: string,
  format: ReportExportFormat,
): string {
  const report = computeFirmAnalytics(ledger, asOfDate);
  if (format === 'csv') return exportFirmAnalyticsCsv(report);
  if (format === 'html') return renderFirmAnalyticsHtml(report);
  return `${JSON.stringify(report, null, 2)}\n`;
}
