/**
 * Strict self-only Staff Time/Pay Isolation panel and workstation-attributed audit log indicator.
 */
import { detectAccessAnomalies, verifyAuditChain, type TimeBillingLedger } from '../domain/index.ts';
import { escapeHtml } from './brand.ts';
import { readableAction, readableLabel } from './practice-labels.ts';
import { practiceFormOpen, practiceOptions, practiceSelect, practiceSubmit } from './practice-setup-panel.ts';
import { privilegedRole } from './seat-cookie.ts';

const MAX_AUDIT_ROWS = 12;
const HASH_PREVIEW_LEN = 12;

const TIER_RULES: readonly (readonly [string, string])[] = [
  ['Staff, bookkeeper, preparer', 'Self-only: own time entries and own summary. Other staff time, cost rates, and pay are never returned.'],
  ['Reviewer, senior, manager', 'Assigned engagements only: team hours, dates, codes, and memos, with cost rate, cost, and margin fields omitted.'],
  ['Owner, partner, payroll administrator', 'Firm-wide timesheets, cost rates, realization, anomaly review, and elevation approvals.'],
];

function staffSummary(ledger: TimeBillingLedger): string {
  if (ledger.staff.length === 0) return '<p class="muted">No staff have been added yet.</p>';
  const names = ledger.staff.map((s) => escapeHtml(s.name)).join(', ');
  return `<p>${ledger.staff.length} staff on the roster: ${names}.</p>`;
}

function renderSeatSummary(ledger: TimeBillingLedger): string {
  const seats = ledger.accessSeats.filter((s) => s.active);
  if (seats.length === 0) {
    return `${staffSummary(ledger)}<p class="muted">No sign-in seats have been set up yet. Until the first owner seat is saved, everyone using this computer sees the owner view. A staff member gets the restricted view only after a staff seat is registered and that seat is selected.</p>`;
  }
  const privileged = seats.filter((s) => privilegedRole(s.role)).length;
  const pills = seats.map((s) => {
    const staff = ledger.staff.find((m) => m.id === s.staffId)?.name ?? s.staffId;
    return `<span class="pill">${escapeHtml(staff)} · ${escapeHtml(readableLabel(s.role))}</span>`;
  }).join('');
  return `<p><span class="pill pill-ok">Isolation enforced</span> ${seats.length} active seats · ${privileged} privileged · ${ledger.engagementAssignments.length} reviewer assignments · ${ledger.accessElevations.filter((e) => e.status === 'pending').length} pending elevation requests</p><div>${pills}</div>`;
}

function seatForm(ledger: TimeBillingLedger): string {
  const staff = practiceOptions(ledger.staff.map((s) => ({ id: s.id, label: s.name })), 'Choose staff');
  const roles = [
    ['owner', 'Owner'], ['partner', 'Partner'], ['payroll_admin', 'Payroll administrator'],
    ['manager', 'Manager'], ['senior', 'Senior'], ['reviewer', 'Reviewer'],
    ['preparer', 'Preparer'], ['staff', 'Staff'], ['bookkeeper', 'Bookkeeper'], ['read-only', 'Read only'],
  ].map(([id, label]) => `<option value="${id}">${label}</option>`).join('');
  return [
    '<h3>Set up a sign-in seat</h3>',
    '<p class="hint">The first seat must be an owner, partner, or payroll administrator. After that, add a staff seat. Then choose that staff seat to open the restricted view.</p>',
    practiceFormOpen('practice-seat-form', 'seat'),
    practiceSelect('seat-staff', 'staffId', 'Staff member', staff),
    practiceSelect('seat-role', 'role', 'Role', roles),
    practiceSubmit('Save seat'),
    '</form>',
  ].join('');
}

function seatPicker(ledger: TimeBillingLedger): string {
  if (ledger.accessSeats.length === 0) return '';
  const options = ledger.accessSeats.filter((s) => s.active).map((seat) => {
    const staff = ledger.staff.find((s) => s.id === seat.staffId)?.name ?? seat.staffId;
    return `<option value="${escapeHtml(seat.seatId)}">${escapeHtml(staff)} · ${escapeHtml(readableLabel(seat.role))}</option>`;
  }).join('');
  return [
    '<h3>Open a seat</h3>',
    '<form class="practice-form" id="seat-switch-form">',
    `<label for="seat-switch">Who is using this computer?<br><select id="seat-switch" name="seatId"><option value="">Choose a seat</option>${options}</select></label>`,
    '<div class="actions"><button type="submit" class="btn-accent">Open this seat</button></div></form>',
  ].join('');
}

function renderTierRules(): string {
  return `<div class="table-wrap"><table class="data-table"><thead><tr><th>Seat tier</th><th>What they can see</th></tr></thead><tbody>${TIER_RULES.map(([tier, rule]) => `<tr><td>${escapeHtml(tier)}</td><td>${escapeHtml(rule)}</td></tr>`).join('')}</tbody></table></div>`;
}

function renderAnomalies(ledger: TimeBillingLedger): string {
  const anomalies = detectAccessAnomalies(ledger);
  if (anomalies.length === 0) return '<p><span class="pill pill-ok">No snooping anomalies</span></p>';
  return `<ul>${anomalies.map((a) => `<li class="danger">${escapeHtml(readableLabel(a.kind))} · seat ${escapeHtml(a.seatId)} · ${a.count} events · computers: ${escapeHtml(a.workstations.join(', ') || 'unknown')}</li>`).join('')}</ul>`;
}

function renderAuditRows(ledger: TimeBillingLedger): string {
  const rows = ledger.auditLog.slice(-MAX_AUDIT_ROWS).reverse();
  if (rows.length === 0) return '<tr><td colspan="6" class="muted">No changes have been recorded yet.</td></tr>';
  return rows
    .map((e) => `<tr><td class="num">${e.seq}</td><td class="mono">${escapeHtml(e.ts)}</td><td>${escapeHtml(readableAction(e.action))}</td><td>${escapeHtml(e.seatId ?? '—')}</td><td>${escapeHtml(e.workstation ?? '—')}</td><td class="mono">${escapeHtml(e.hash.slice(0, HASH_PREVIEW_LEN))}…</td></tr>`)
    .join('');
}

/** Header indicator: audit chain validity plus how many events carry workstation attribution. */
export function renderAuditIndicator(ledger: TimeBillingLedger): string {
  const valid = verifyAuditChain(ledger);
  const attributed = ledger.auditLog.filter((e) => e.workstation !== undefined).length;
  const cls = valid ? 'pill pill-ok' : 'pill pill-warn';
  return `<a href="#audit-log" id="audit-indicator" class="${cls}" title="Shows whether your recorded changes are intact or have been altered.">Change history (tamper-evident): ${valid ? 'verified' : 'needs attention'} · ${attributed}/${ledger.auditLog.length} entries recorded by a user</a>`;
}

/** Render the staff isolation rules, seat setup, anomaly flags, and recent audit events. */
export function renderIsolationPanel(ledger: TimeBillingLedger): string {
  return [
    '<section class="panel" id="isolation"><h2>Staff time and pay privacy</h2>',
    renderSeatSummary(ledger),
    renderTierRules(),
    seatForm(ledger),
    seatPicker(ledger),
    '<h3>Owner anomaly review</h3>',
    renderAnomalies(ledger),
    '<p class="hint">A staff user gets the restricted view by selecting their staff seat. That seat can see only their own time. Firm-wide screens stay closed to staff seats.</p>',
    '</section>',
    '<section class="panel" id="audit-log"><h2>Change history</h2>',
    `<p>${renderAuditIndicator(ledger)}</p>`,
    '<div class="table-wrap"><table class="data-table"><thead><tr><th class="num">Number</th><th>When</th><th>Action</th><th>Seat</th><th>Computer</th><th>Check</th></tr></thead><tbody>',
    renderAuditRows(ledger),
    '</tbody></table></div></section>',
  ].join('');
}
