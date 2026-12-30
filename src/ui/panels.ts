/**
 * Flagship showcase panels: unified Timeline + 1-click Interrupt/Carve-Out, Owner WIP Billing Workbench,
 * and strict self-only Staff Time/Pay Isolation with the workstation-attributed audit log indicator.
 * Read-only views over the ledger; mutations stay on the audited CLI / API surfaces.
 */
import { formatCents, formatPercentBps } from '../core/index.ts';
import {
  buildWipWorkbenchRow,
  computeSeparatedRealization,
  type TimeBillingLedger,
  type TimeEntry,
} from '../domain/index.ts';
import { escapeHtml } from './brand.ts';
import { readableAction, readableLabel } from './practice-labels.ts';
import { renderWorkbenchForms } from './practice-workbench-forms.ts';

export { INVOICE_CLIENT_SCRIPT, renderInvoicesPanel } from './invoice-panel.ts';

const MAX_TIMELINE_ROWS = 25;
const MAX_WORKBENCH_ROWS = 25;
const SECONDS_PER_MINUTE = 60;

function minutesOf(seconds: number): string {
  return `${String(Math.floor(seconds / SECONDS_PER_MINUTE))}m`;
}

function clockOf(iso: string | null): string {
  if (iso === null || iso.length < 16) return '—';
  return iso.slice(11, 16);
}

function staffName(ledger: TimeBillingLedger, staffId: string): string {
  return ledger.staff.find((s) => s.id === staffId)?.name ?? staffId;
}

function engagementName(ledger: TimeBillingLedger, engagementId: string): string {
  return ledger.engagements.find((e) => e.id === engagementId)?.name ?? engagementId;
}

interface LiveRow {
  readonly staffId: string;
  readonly engagementId: string;
  readonly kind: string;
  readonly since: string;
  readonly description: string;
}

function collectLiveRows(ledger: TimeBillingLedger): LiveRow[] {
  const timers = ledger.activeTimers.map((t) => ({ staffId: t.staffId, engagementId: t.engagementId, kind: 'Live timer', since: t.startedAt, description: t.description }));
  const passive = ledger.passiveSessions.map((p) => ({ staffId: p.staffId, engagementId: p.engagementId, kind: p.paused ? 'Passive (paused)' : 'Passive capture', since: p.startedAt, description: p.description }));
  const suspended = ledger.interruptedSessions.map((s) => ({ staffId: s.staffId, engagementId: s.engagementId, kind: `Suspended ${readableLabel(s.kind)} (interrupted)`, since: s.interruptedAt, description: s.description }));
  return [...timers, ...passive, ...suspended];
}

function renderLiveRows(ledger: TimeBillingLedger): string {
  const rows = collectLiveRows(ledger);
  if (rows.length === 0) return '<tr><td colspan="5" class="muted">No active time recording. Add a time entry to record your work.</td></tr>';
  return rows
    .map((r) => `<tr><td>${escapeHtml(staffName(ledger, r.staffId))}</td><td>${escapeHtml(engagementName(ledger, r.engagementId))}</td><td><span class="pill pill-gold">${escapeHtml(r.kind)}</span></td><td class="mono">${escapeHtml(clockOf(r.since))}</td><td>${escapeHtml(r.description)}</td></tr>`)
    .join('');
}

function entryFlags(entry: TimeEntry, carvedIds: ReadonlySet<string>): string {
  const pills = [`<span class="pill">${escapeHtml(readableLabel(entry.source))}</span>`, `<span class="pill">${escapeHtml(readableLabel(entry.reviewState))}</span>`];
  if (carvedIds.has(entry.id)) pills.push('<span class="pill pill-gold">Carve-out</span>');
  for (const flag of entry.integrityFlags) pills.push(`<span class="pill pill-warn">${escapeHtml(readableAction(flag))}</span>`);
  return pills.join('');
}

function renderTimelineRows(ledger: TimeBillingLedger): string {
  const carvedIds = new Set(ledger.timeAdjustments.filter((a) => a.action === 'carve_out').map((a) => a.entryId));
  const entries = [...ledger.timeEntries]
    .sort((a, b) => (b.startedAt ?? b.date).localeCompare(a.startedAt ?? a.date) || b.id.localeCompare(a.id))
    .slice(0, MAX_TIMELINE_ROWS);
  if (entries.length === 0) return '<tr><td colspan="6" class="muted">No time recorded yet.</td></tr>';
  return entries
    .map((e) => `<tr><td class="mono">${escapeHtml(e.localDate)} ${escapeHtml(clockOf(e.startedAt))}–${escapeHtml(clockOf(e.endedAt))}</td><td>${escapeHtml(staffName(ledger, e.staffId))}</td><td>${escapeHtml(engagementName(ledger, e.engagementId))}</td><td class="num">${minutesOf(e.rawSeconds)} / ${e.billedMinutes}m</td><td>${entryFlags(e, carvedIds)}</td><td>${escapeHtml(e.reviewFlagReason === null ? '' : readableAction(e.reviewFlagReason))}</td></tr>`)
    .join('');
}

/** Render the unified Timeline panel with live capture, suspended interrupts, and carve-out history. */
export function renderTimelinePanel(ledger: TimeBillingLedger): string {
  const carveOuts = ledger.timeAdjustments.filter((a) => a.action === 'carve_out').length;
  return [
    '<section class="panel" id="timeline"><h2>Unified Timeline · 1-Click Interrupt &amp; Carve-Out</h2>',
    '<div>',
    `<span class="pill pill-gold">${ledger.activeTimers.length} live timers</span>`,
    `<span class="pill pill-gold">${ledger.passiveSessions.length} passive sessions</span>`,
    `<span class="pill">${ledger.interruptedSessions.length} suspended by interrupt</span>`,
    `<span class="pill">${carveOuts} carve-outs</span>`,
    `<span class="pill">${ledger.pendingIdlePrompts.length} idle prompts</span>`,
    '</div>',
    '<h3>Live &amp; Suspended Capture</h3><div class="table-wrap"><table><thead><tr><th>Staff</th><th>Engagement</th><th>Capture</th><th>Since</th><th>Description</th></tr></thead><tbody>',
    renderLiveRows(ledger),
    '</tbody></table></div>',
    '<h3>Recorded Timeline (newest first · raw / billed)</h3><div class="table-wrap"><table><thead><tr><th>When</th><th>Staff</th><th>Engagement</th><th class="num">Raw / Billed</th><th>Source · State</th><th>Review Note</th></tr></thead><tbody>',
    renderTimelineRows(ledger),
    '</tbody></table></div>',
    '<p class="hint">Pause your current timer when you need to switch to other work, then resume it afterward. You can move part of a time entry to another engagement without overlapping times. Every change is recorded in the protected history.</p>',
    '</section>',
  ].join('');
}

function optionalCents(cents: number | null): string {
  return cents === null ? '—' : escapeHtml(formatCents(cents));
}

function optionalBps(bps: number | null): string {
  return bps === null ? '—' : escapeHtml(formatPercentBps(bps));
}


function renderWorkbenchRows(ledger: TimeBillingLedger, asOfDate: string): string {
  if (ledger.engagements.length === 0) return '<tr><td colspan="9" class="muted">No engagements yet.</td></tr>';
  return ledger.engagements
    .slice(0, MAX_WORKBENCH_ROWS)
    .map((eng) => {
      const r = buildWipWorkbenchRow(ledger, eng.id, asOfDate);
      const scope = `<span class="pill">${escapeHtml(readableLabel(r.scopeStatus))}</span>${r.scopeChangeNote.length > 0 ? '<div class="muted">' + escapeHtml(r.scopeChangeNote) + '</div>' : ''}`;
      return `<tr><td>${escapeHtml(r.engagementName)}</td><td>${scope}</td><td class="num">${optionalCents(r.priorYearBilledCents)}</td><td class="num">${optionalBps(r.annualAdjustmentBps)}</td><td class="num">${optionalCents(r.targetFeeCents)}</td><td class="num">${escapeHtml(formatCents(r.standardWipCents))}</td><td class="num">${escapeHtml(formatCents(r.heldWipCents))}</td><td class="num">${escapeHtml(formatCents(r.proposedBilledCents))}</td><td class="num">${optionalCents(r.varianceVsTargetCents)}</td></tr>`;
    })
    .join('');
}

function signedCents(cents: number): string {
  return `${cents > 0 ? '+' : ''}${escapeHtml(formatCents(cents))}`;
}

function renderRealizationSplit(ledger: TimeBillingLedger): string {
  const s = computeSeparatedRealization(ledger);
  return [
    '<div class="split" id="realization-split">',
    `<div class="card"><div class="kpi-label">WIP Write-Ups / Write-Downs (staff efficiency)</div><div class="kpi-val">${signedCents(s.wipEfficiencyAdjustmentCents)}</div><div class="kpi-sub">Staff efficiency realization ${escapeHtml(formatPercentBps(s.staffEfficiencyRealizationBps))} of ${escapeHtml(formatCents(s.standardWipCents))} standard WIP</div></div>`,
    `<div class="card"><div class="kpi-label">Commercial Client Discounts (invoice-level)</div><div class="kpi-val">${escapeHtml(formatCents(s.clientDiscountCents))}</div><div class="kpi-sub">Net commercial realization ${escapeHtml(formatPercentBps(s.netCommercialRealizationBps))} · net billed ${escapeHtml(formatCents(s.netBilledCents))}</div></div>`,
    '</div>',
  ].join('');
}

/** Render the Owner WIP Billing Workbench with prior-year benchmarks, scope tags, and separated realization. */
export function renderWorkbenchPanel(ledger: TimeBillingLedger, asOfDate: string): string {
  return [
    '<section class="panel" id="workbench"><h2>Owner WIP Billing Workbench</h2>',
    '<div class="table-wrap"><table class="data-table workbench-table"><thead><tr><th>Engagement</th><th>Scope</th><th class="num">Prior-year billed</th><th class="num">Annual %</th><th class="num">Target fee</th><th class="num">Standard WIP</th><th class="num">Held WIP</th><th class="num">Proposed bill</th><th class="num">vs target</th></tr></thead><tbody>',
    renderWorkbenchRows(ledger, asOfDate),
    '</tbody></table></div>',
    renderRealizationSplit(ledger),
    renderWorkbenchForms(ledger, asOfDate),
    '<p class="hint">Target Fee = prior-year billed × (1 + annual %). Scope tags (same scope, scope expanded, scope reduced, new engagement) explain year-over-year movement. Commercial discounts are recorded on the invoice and never rewrite WIP; WIP write-downs are partner-approved adjustments with a reason code, so staff efficiency and pricing concessions stay separately measurable. The owner can bill, hold, release, or reassign unbilled work.</p>',
    '</section>',
  ].join('');
}
