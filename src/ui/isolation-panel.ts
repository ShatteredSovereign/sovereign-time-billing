/**
 * Strict self-only Staff Time/Pay Isolation panel and entries linked to a workstation audit log indicator.
 * Rendered only on the dashboard, which the server already restricts to privileged seats once any seat exists.
 */
import { detectAccessAnomalies, verifyAuditChain, type TimeBillingLedger } from '../domain/index.ts';
import { escapeHtml } from './brand.ts';

const MAX_AUDIT_ROWS = 12;
const HASH_PREVIEW_LEN = 12;
const PRIVILEGED_ROLES: ReadonlySet<string> = new Set(['owner', 'partner', 'payroll_admin']);

const TIER_RULES: readonly (readonly [string, string])[] = [
  ['staff · bookkeeper · preparer', 'Self-only: own time entries and own summary. Other staff time, cost rates, and pay are never returned.'],
  ['reviewer · senior · manager', 'Assigned engagements only: team hours, dates, codes, and memos, with cost rate, cost, and margin fields omitted.'],
  ['owner · partner · payroll_admin', 'Firm-wide timesheets, cost rates, realization, anomaly review, and elevation approvals.'],
];

function renderSeatSummary(ledger: TimeBillingLedger): string {
  const seats = ledger.accessSeats.filter((s) => s.active);
  if (seats.length === 0) {
    return '<p class="muted">No access seats registered yet: single-operator mode. Register seats with <span class="mono">stb access seat-add</span> to enforce isolation.</p>';
  }
  const privileged = seats.filter((s) => PRIVILEGED_ROLES.has(s.role)).length;
  const byRole = new Map<string, number>();
  for (const s of seats) byRole.set(s.role, (byRole.get(s.role) ?? 0) + 1);
  const pills = [...byRole.entries()].map(([role, n]) => `<span class="pill">${escapeHtml(role)} × ${n}</span>`).join('');
  return `<p><span class="pill pill-ok">Isolation enforced</span>${seats.length} active seats · ${privileged} privileged · ${ledger.engagementAssignments.length} reviewer assignments · ${ledger.accessElevations.filter((e) => e.status === 'pending').length} pending elevation requests</p><div>${pills}</div>`;
}

function renderTierRules(): string {
  return `<div class="table-wrap"><table><thead><tr><th>Seat Tier</th><th>What They Can See</th></tr></thead><tbody>${TIER_RULES.map(([tier, rule]) => `<tr><td>${escapeHtml(tier)}</td><td>${escapeHtml(rule)}</td></tr>`).join('')}</tbody></table></div>`;
}

function renderAnomalies(ledger: TimeBillingLedger): string {
  const anomalies = detectAccessAnomalies(ledger);
  if (anomalies.length === 0) return '<p><span class="pill pill-ok">No snooping anomalies</span></p>';
  return `<ul>${anomalies.map((a) => `<li class="danger">${escapeHtml(a.kind)} · seat ${escapeHtml(a.seatId)} · ${a.count} events · workstations: ${escapeHtml(a.workstations.join(', ') || 'unknown')}</li>`).join('')}</ul>`;
}

function renderAuditRows(ledger: TimeBillingLedger): string {
  const rows = ledger.auditLog.slice(-MAX_AUDIT_ROWS).reverse();
  if (rows.length === 0) return '<tr><td colspan="6" class="muted">Audit log is empty.</td></tr>';
  return rows
    .map((e) => `<tr><td class="num">${e.seq}</td><td class="mono">${escapeHtml(e.ts)}</td><td>${escapeHtml(e.action)}</td><td>${escapeHtml(e.seatId ?? '—')}</td><td>${escapeHtml(e.workstation ?? '—')}</td><td class="mono">${escapeHtml(e.hash.slice(0, HASH_PREVIEW_LEN))}…</td></tr>`)
    .join('');
}

/** Header indicator: audit chain validity plus how many events carry workstation attribution. */
export function renderAuditIndicator(ledger: TimeBillingLedger): string {
  const valid = verifyAuditChain(ledger);
  const attributed = ledger.auditLog.filter((e) => e.workstation !== undefined).length;
  const cls = valid ? 'pill pill-ok' : 'pill pill-warn';
  return `<a href="#audit-log" id="audit-indicator" class="${cls}" title="SHA-256 hash-chained audit log">Audit history ${valid ? 'verified' : 'needs attention'} · ${attributed}/${ledger.auditLog.length} entries linked to a workstation</a>`;
}

/** Render the staff isolation rules, anomaly flags, and recent entries linked to a workstation audit events. */
export function renderIsolationPanel(ledger: TimeBillingLedger): string {
  return [
    '<section class="panel" id="isolation"><h2>Staff Time &amp; Pay Isolation (Strict Self-Only)</h2>',
    renderSeatSummary(ledger),
    renderTierRules(),
    '<h3>Owner Anomaly Review</h3>',
    renderAnomalies(ledger),
    '<p class="hint">Seat identity is resolved from the persisted seat registry, never from caller claims. Denied and cross-staff views are recorded as <span class="mono">access:denied</span> / <span class="mono">access:view</span> events with the workstation bound into the row hash. Staff can request scoped elevation (session, 24h, engagement, permanent); self-approval is blocked.</p>',
    '</section>',
    '<section class="panel" id="audit-log"><h2>Workstation Audit Log</h2>',
    `<p>${renderAuditIndicator(ledger)}</p>`,
    '<div class="table-wrap"><table><thead><tr><th class="num">Seq</th><th>Timestamp</th><th>Action</th><th>Seat</th><th>Workstation</th><th>Hash</th></tr></thead><tbody>',
    renderAuditRows(ledger),
    '</tbody></table></div></section>',
  ].join('');
}
