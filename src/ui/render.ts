/**
 * Standalone local Web UI dashboard renderer (Obsidian / Deep-Purple / Gold / Emerald).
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
import { SOVEREIGN_DARK_TOKENS, escapeHtml, renderSovereignEmblemSvg } from './brand.ts';

function renderKpiCard(label: string, value: string, sub: string, accent = false): string {
  const cls = accent ? 'card kpi-gold' : 'card';
  return `<div class="${cls}"><div class="kpi-label">${escapeHtml(label)}</div><div class="kpi-val">${escapeHtml(value)}</div><div class="kpi-sub">${escapeHtml(sub)}</div></div>`;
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
      const flags = item.integrityFlags.length > 0 ? item.integrityFlags.join(', ') : 'none';
      return `<tr><td>${escapeHtml(item.staffId)}</td><td>${escapeHtml(item.engagementId)}</td><td>${escapeHtml(item.source)}</td><td>${escapeHtml(item.reviewState)}</td><td class="num">${item.rawSeconds}s / ${item.billedMinutes}m</td><td>${escapeHtml(flags)}</td></tr>`;
    })
    .join('');
}

function renderCodeRows(ledger: TimeBillingLedger): string {
  if (ledger.billingCodes.length === 0) return '<tr><td colspan="4" class="muted">No billing codes configured yet.</td></tr>';
  return ledger.billingCodes
    .map((c) => `<tr><td>${escapeHtml(c.code)}</td><td>${escapeHtml(c.name)}</td><td>${escapeHtml(c.category)}</td><td>${c.active ? 'active' : 'archived'}</td></tr>`)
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

function buildDashboardCss(): string {
  const t = SOVEREIGN_DARK_TOKENS;
  return [
    `body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:${t.bgCanvas};color:${t.inkPrimary};}`,
    `header{background:${t.bgNav};border-bottom:1px solid ${t.borderStrong};padding:14px 24px;display:flex;justify-content:space-between;align-items:center;}`,
    '.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:1.1rem;}',
    `.badge{background:${t.bgSubtle};border:1px solid ${t.borderStrong};color:${t.gold};padding:4px 10px;border-radius:999px;font-size:.78rem;}`,
    'main{max-width:1120px;margin:24px auto;padding:0 20px 40px;}',
    '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin-bottom:24px;}',
    `.card{background:${t.bgSurface};border:1px solid ${t.border};border-radius:10px;padding:16px;}`,
    `.kpi-gold{border-color:${t.borderStrong};}`,
    `.kpi-label{color:${t.inkMuted};font-size:.82rem;text-transform:uppercase;letter-spacing:.05em;}`,
    `.kpi-val{font-size:1.6rem;font-weight:700;margin:6px 0 4px;font-variant-numeric:tabular-nums;color:${t.gold};}`,
    `.kpi-sub{color:${t.inkSecondary};font-size:.85rem;}`,
    `.panel{background:${t.bgSurface};border:1px solid ${t.border};border-radius:10px;padding:18px;margin-bottom:18px;}`,
    `h2{margin:0 0 12px;font-size:1rem;color:${t.inkPrimary};border-left:3px solid ${t.accent};padding-left:10px;}`,
    'table{width:100%;border-collapse:collapse;font-size:.9rem;}',
    `th,td{padding:8px 10px;border-bottom:1px solid ${t.border};text-align:left;}`,
    `th{color:${t.inkMuted};font-weight:600;background:${t.bgSubtle};}`,
    '.num{text-align:right;font-variant-numeric:tabular-nums;}',
    `.emerald{color:${t.emerald};font-weight:600;}`,
    `.muted{color:${t.inkMuted};}`,
  ].join('');
}

/** Render the standalone Sovereign Time & Billing local web dashboard HTML. */
export function renderDashboardHtml(ledger: TimeBillingLedger, asOfDate: string, companyName = 'Standalone Practice'): string {
  const totalWip = sumCents(ledger.engagements.map((e) => getEngagementWip(ledger, e.id).netUnbilledWipCents));
  const totalAr = sumCents(computeArAging(ledger, asOfDate).map((a) => a.totalOpenCents));
  const totalTrust = getTotalTrustLiabilityCents(ledger);
  const preset = getBusinessPreset(ledger.settings.preset);
  const queue = buildReviewQueueSummary(ledger);
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"/>',
    `<title>Sovereign Time &amp; Billing — ${escapeHtml(companyName)}</title><style>${buildDashboardCss()}</style></head><body>`,
    `<header><div class="brand">${renderSovereignEmblemSvg()}<span>Sovereign Time &amp; Billing</span></div>`,
    `<div class="badge">${escapeHtml(companyName)} · ${escapeHtml(preset.displayName)} · ${escapeHtml(TIME_BILLING_MANIFEST.moduleContractTag)}</div></header><main>`,
    '<div class="grid">',
    renderKpiCard('Unbilled WIP', formatCents(totalWip), `${ledger.engagements.length} ${preset.containerLabel.toLowerCase()}s`, true),
    renderKpiCard('Open AR', formatCents(totalAr), `${ledger.invoices.length} invoices`),
    renderKpiCard('Review Queue', String(queue.items.length), `${queue.flaggedCount} flagged · ${queue.pendingIdlePrompts.length} idle prompts`),
    renderKpiCard('Active Capture', `${ledger.activeTimers.length}T / ${ledger.passiveSessions.length}P`, `${ledger.interruptedSessions.length} suspended · ${escapeHtml(ledger.settings.timeZone)}`),
    renderKpiCard('Client Trust (IOLTA)', formatCents(totalTrust), 'Segregated · zero commingling'),
    '</div>',
    `<section class="panel"><h2>Owner Review Queue &amp; Integrity Flags</h2><table><thead><tr><th>Staff</th><th>${escapeHtml(preset.containerLabel)}</th><th>Source</th><th>State</th><th class="num">Raw / Billed</th><th>Integrity Flags</th></tr></thead><tbody>${renderReviewRows(ledger)}</tbody></table></section>`,
    `<section class="panel"><h2>Billing Codes (${escapeHtml(preset.displayName)})</h2><table><thead><tr><th>Code</th><th>Name</th><th>Category</th><th>Status</th></tr></thead><tbody>${renderCodeRows(ledger)}</tbody></table></section>`,
    `<section class="panel"><h2>Staff Utilization &amp; Realization</h2><table><thead><tr><th>Staff</th><th class="num">Billable</th><th class="num">Utilization</th><th class="num">Realization</th><th class="num">Billed</th></tr></thead><tbody>${renderStaffRows(ledger)}</tbody></table></section>`,
    `<section class="panel"><h2>AR Aging (30 / 60 / 90 / 120+ Days as of ${escapeHtml(asOfDate)})</h2><table><thead><tr><th>${escapeHtml(preset.partyLabel)}</th><th class="num">Current</th><th class="num">1-30</th><th class="num">31-60</th><th class="num">61-90</th><th class="num">91-120+</th><th class="num">Total Open</th></tr></thead><tbody>${renderAgingRows(ledger, asOfDate)}</tbody></table></section>`,
    `<section class="panel"><h2>Segregated Client Trust / IOLTA Subledgers</h2><table><thead><tr><th>${escapeHtml(preset.partyLabel)}</th><th class="num">Transactions</th><th class="num">Trust Balance</th></tr></thead><tbody>${renderTrustRows(ledger)}</tbody></table></section>`,
    '</main></body></html>',
  ].join('');
}
