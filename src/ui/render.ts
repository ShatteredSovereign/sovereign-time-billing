/**
 * Standalone local Web UI dashboard renderer using the Sovereign Flagship Design System.
 */
import { formatCents, formatPercentBps, sumCents } from '../core/index.ts';
import {
  buildReviewQueueSummary,
  computeArAging,
  computeStaffMetrics,
  getBusinessPreset,
  getClientTrustBalanceCents,
  getEngagementWip,
  getTotalTrustLiabilityCents,
  type TimeBillingLedger,
} from '../domain/index.ts';
import { TIME_BILLING_MANIFEST } from '../module-contract/index.ts';
import { escapeHtml } from './brand.ts';
import { THEME_BOOT_SCRIPT, renderClientScript } from './client-script.ts';
import { renderIsolationPanel, renderAuditIndicator } from './isolation-panel.ts';
import { INVOICE_CLIENT_SCRIPT, renderInvoicesPanel, renderTimelinePanel, renderWorkbenchPanel } from './panels.ts';
import {
  PRACTICE_CLIENT_SCRIPT,
  readableLabel,
  renderEntityProfilePanel,
  renderPracticeCashPanel,
  renderPracticeSections,
} from './practice-panels.ts';
import { LICENSE_CLIENT_SCRIPT, TUTORIAL_STORAGE_KEY, injectBillingPanel, renderLicensePanelHtml, renderOverlays, renderTopbar, withSupportInfoPanel, type DashboardLicenseView } from './shell-chrome.ts';
import { renderStylesheet } from './styles.ts';

function renderKpiCard(label: string, value: string, sub: string, accent = false): string {
  const cls = accent ? 'card kpi-gold' : 'card';
  return `<div class="${cls}"><div class="kpi-label">${escapeHtml(label)}</div><div class="kpi-val">${escapeHtml(value)}</div><div class="kpi-sub">${escapeHtml(sub)}</div></div>`;
}

function renderOverviewCards(ledger: TimeBillingLedger, asOfDate: string): string {
  const totalWip = sumCents(ledger.engagements.map((e) => getEngagementWip(ledger, e.id).netUnbilledWipCents));
  const totalAr = sumCents(computeArAging(ledger, asOfDate).map((a) => a.totalOpenCents));
  const totalTrust = getTotalTrustLiabilityCents(ledger);
  const preset = getBusinessPreset(ledger.settings.preset);
  const queue = buildReviewQueueSummary(ledger);
  return [
    '<div class="grid" id="overview">',
    renderKpiCard('Unbilled WIP', formatCents(totalWip), `${ledger.engagements.length} ${preset.containerLabel.toLowerCase()}s`, true),
    renderKpiCard('Open AR', formatCents(totalAr), `${ledger.invoices.length} invoices`),
    renderKpiCard('Review Queue', String(queue.items.length), `${queue.flaggedCount} flagged · ${queue.pendingIdlePrompts.length} idle prompts`),
    renderKpiCard('Time tracking', String(ledger.activeTimers.length + ledger.passiveSessions.length), String(ledger.activeTimers.length) + ' timers running · ' + String(ledger.passiveSessions.length) + ' automatic sessions · ' + String(ledger.interruptedSessions.length) + ' paused'),
    renderKpiCard('Client Trust (IOLTA)', formatCents(totalTrust), 'Segregated · zero commingling'),
    '</div>',
  ].join('');
}

function renderStaffRows(ledger: TimeBillingLedger): string {
  const rows = computeStaffMetrics(ledger);
  if (rows.length === 0) return '<tr><td colspan="5" class="muted">No staff members yet.</td></tr>';
  return rows
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.staffName)}</td><td class="num">${r.billableMinutes}m</td><td class="num">${escapeHtml(formatPercentBps(r.utilizationBps))}</td><td class="num">${escapeHtml(formatPercentBps(r.realizationBps))}</td><td class="num">${escapeHtml(formatCents(r.billedValueCents))}</td></tr>`,
    )
    .join('');
}

function renderReviewRows(ledger: TimeBillingLedger): string {
  const q = buildReviewQueueSummary(ledger);
  if (q.items.length === 0) return '<tr><td colspan="6" class="muted">Review queue is clear.</td></tr>';
  return q.items
    .map((item) => {
      const flags = item.integrityFlags.length > 0 ? item.integrityFlags.map((flag) => readableLabel(flag)).join(', ') : 'None';
      const staff = ledger.staff.find((s) => s.id === item.staffId)?.name ?? item.staffId;
      const eng = ledger.engagements.find((e) => e.id === item.engagementId)?.name ?? item.engagementId;
      return `<tr><td>${escapeHtml(staff)}</td><td>${escapeHtml(eng)}</td><td>${escapeHtml(readableLabel(item.source))}</td><td>${escapeHtml(readableLabel(item.reviewState))}</td><td class="num">${item.rawSeconds}s / ${item.billedMinutes}m</td><td>${escapeHtml(flags)}</td></tr>`;
    })
    .join('');
}

function renderCodeRows(ledger: TimeBillingLedger): string {
  if (ledger.billingCodes.length === 0) return '<tr><td colspan="4" class="muted">No billing codes configured yet.</td></tr>';
  return ledger.billingCodes
    .map((c) => `<tr><td>${escapeHtml(c.code)}</td><td>${escapeHtml(c.name)}</td><td>${escapeHtml(readableLabel(c.category))}</td><td>${c.active ? 'Active' : 'Archived'}</td></tr>`)
    .join('');
}

function renderAgingRows(ledger: TimeBillingLedger, asOfDate: string): string {
  const rows = computeArAging(ledger, asOfDate);
  if (rows.length === 0) return '<tr><td colspan="7" class="muted">No clients yet.</td></tr>';
  return rows
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.clientName)}</td><td class="num">${escapeHtml(formatCents(r.currentCents))}</td><td class="num">${escapeHtml(formatCents(r.days1To30Cents))}</td><td class="num">${escapeHtml(formatCents(r.days31To60Cents))}</td><td class="num">${escapeHtml(formatCents(r.days61To90Cents))}</td><td class="num">${escapeHtml(formatCents(r.days91To120Cents + r.daysOver120Cents))}</td><td class="num"><strong>${escapeHtml(formatCents(r.totalOpenCents))}</strong></td></tr>`,
    )
    .join('');
}

function renderTrustRows(ledger: TimeBillingLedger): string {
  if (ledger.clients.length === 0) return '<tr><td colspan="3" class="muted">No client trust subledgers yet.</td></tr>';
  return ledger.clients
    .map((c) => {
      const bal = getClientTrustBalanceCents(ledger, c.id);
      const count = ledger.trustTransactions.filter((t) => t.clientId === c.id).length;
      return `<tr><td>${escapeHtml(c.name)}</td><td class="num">${count}</td><td class="num emerald">${escapeHtml(formatCents(bal))}</td></tr>`;
    })
    .join('');
}

/** Render the standalone Sovereign Time & Billing Flagship local web dashboard HTML. */
export function renderDashboardHtml(
  ledger: TimeBillingLedger,
  asOfDate: string,
  companyName = 'Standalone Practice',
  licenseView?: DashboardLicenseView,
): string {
  const preset = getBusinessPreset(ledger.settings.preset);
  const badge = `${companyName} · ${preset.displayName} · ${TIME_BILLING_MANIFEST.moduleContractTag}`;
  const html = [
    '<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"/>',
    '<meta name="viewport" content="width=device-width, initial-scale=1"/>',
    '<link rel="icon" href="data:,"/>',
    `<meta name="csrf-token" content="${escapeHtml(licenseView?.csrf ?? '')}"/>`,
    `<script>${THEME_BOOT_SCRIPT}</script>`,
    `<title>Sovereign Time &amp; Billing — ${escapeHtml(companyName)}</title><style>${renderStylesheet()}</style></head><body>`,
    renderTopbar(badge, renderAuditIndicator(ledger)),
    renderDashboardMain(ledger, asOfDate, licenseView),
    renderOverlays(),
    ...dashboardScripts(),
  ].join('');
  return injectBillingPanel(withSupportInfoPanel(html, 'n/a'), 'time-billing');
}

function renderDashboardMain(ledger: TimeBillingLedger, asOfDate: string, licenseView?: DashboardLicenseView): string {
  const preset = getBusinessPreset(ledger.settings.preset);
  return [
    '<main>',
    renderOverviewCards(ledger, asOfDate),
    renderPracticeSections(ledger, asOfDate),
    renderLicensePanelHtml(licenseView),
    renderEntityProfilePanel(ledger),
    renderTimelinePanel(ledger),
    renderWorkbenchPanel(ledger, asOfDate),
    renderInvoicesPanel(ledger, asOfDate, licenseView?.csrf ?? ''),
    renderPracticeCashPanel(ledger, asOfDate),
    renderIsolationPanel(ledger),
    `<section class="panel" id="review-queue"><h2>Owner Review Queue &amp; Integrity Flags</h2><div class="table-wrap"><table class="data-table"><thead><tr><th>Staff</th><th>${escapeHtml(preset.containerLabel)}</th><th>Source</th><th>State</th><th class="num">Raw / Billed</th><th>Integrity Flags</th></tr></thead><tbody>${renderReviewRows(ledger)}</tbody></table></div></section>`,
    `<section class="panel" id="billing-codes"><h2>Billing Codes (${escapeHtml(preset.displayName)})</h2><div class="table-wrap"><table class="data-table"><thead><tr><th>Code</th><th>Name</th><th>Category</th><th>Status</th></tr></thead><tbody>${renderCodeRows(ledger)}</tbody></table></div></section>`,
    `<section class="panel" id="staff-metrics"><h2>Staff Utilization &amp; Realization</h2><div class="table-wrap"><table class="data-table"><thead><tr><th>Staff</th><th class="num">Billable</th><th class="num">Utilization</th><th class="num">Realization</th><th class="num">Billed</th></tr></thead><tbody>${renderStaffRows(ledger)}</tbody></table></div></section>`,
    `<section class="panel" id="ar-aging"><h2>AR Aging (30 / 60 / 90 / 120+ Days as of ${escapeHtml(asOfDate)})</h2><div class="table-wrap"><table class="data-table"><thead><tr><th>${escapeHtml(preset.partyLabel)}</th><th class="num">Current</th><th class="num">1-30</th><th class="num">31-60</th><th class="num">61-90</th><th class="num">91-120+</th><th class="num">Total Open</th></tr></thead><tbody>${renderAgingRows(ledger, asOfDate)}</tbody></table></div></section>`,
    `<section class="panel" id="trust"><h2>Segregated Client Trust / IOLTA Subledgers</h2><div class="table-wrap"><table class="data-table"><thead><tr><th>${escapeHtml(preset.partyLabel)}</th><th class="num">Transactions</th><th class="num">Trust Balance</th></tr></thead><tbody>${renderTrustRows(ledger)}</tbody></table></div></section>`,
    '</main>',
  ].join('');
}

function dashboardScripts(): string[] {
  return [
    `<script>${renderClientScript(TUTORIAL_STORAGE_KEY)}</script>`,
    `<script>${LICENSE_CLIENT_SCRIPT}</script>`,
    `<script>${INVOICE_CLIENT_SCRIPT}</script>`,
    `<script>${PRACTICE_CLIENT_SCRIPT}</script></body></html>`,
  ];
}
