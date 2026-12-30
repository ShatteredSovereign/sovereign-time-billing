/**
 * Restricted staff dashboard: own time only, no cost rates or firm-wide money.
 */
import { formatCents } from '../core/index.ts';
import type { AccessSeat, TimeBillingLedger } from '../domain/index.ts';
import { escapeHtml } from './brand.ts';
import { renderStylesheet } from './styles.ts';
import { THEME_BOOT_SCRIPT } from './client-script.ts';
import { PRACTICE_CLIENT_SCRIPT } from './practice-panels.ts';
import { readableLabel } from './practice-labels.ts';
import { practiceFormOpen, practiceInput, practiceOptions, practiceSelect, practiceSubmit } from './practice-setup-panel.ts';

function ownRows(ledger: TimeBillingLedger, staffId: string): string {
  const rows = ledger.timeEntries.filter((e) => e.staffId === staffId);
  if (rows.length === 0) return '<tr><td colspan="4" class="muted">No time recorded yet.</td></tr>';
  return rows.map((e) => {
    const eng = ledger.engagements.find((x) => x.id === e.engagementId)?.name ?? e.engagementId;
    return `<tr><td>${escapeHtml(e.date)}</td><td>${escapeHtml(eng)}</td><td>${escapeHtml(e.description)}</td><td class="num">${e.billedMinutes} min</td></tr>`;
  }).join('');
}

function engagementOptions(ledger: TimeBillingLedger): string {
  return practiceOptions(ledger.engagements.filter((e) => e.status === 'active').map((e) => ({ id: e.id, label: e.name })), 'Choose an engagement');
}

/** Render the self-only staff view for a registered staff seat. */
export function renderStaffDashboardHtml(ledger: TimeBillingLedger, seat: AccessSeat, csrf: string, asOfDate: string): string {
  const staff = ledger.staff.find((s) => s.id === seat.staffId);
  const name = staff?.name ?? seat.staffId;
  return [
    '<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"/>',
    `<meta name="csrf-token" content="${escapeHtml(csrf)}"/>`,
    `<script>${THEME_BOOT_SCRIPT}</script>`,
    `<title>My time — ${escapeHtml(name)}</title><style>${renderStylesheet()}</style></head><body>`,
    `<main><section class="panel" id="staff-home"><h2>My time</h2>`,
    `<p>Signed in as ${escapeHtml(name)} · ${escapeHtml(readableLabel(seat.role))}. You can see only your own time. Cost rates and other staff pay are hidden.</p>`,
    '<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Engagement</th><th>Work</th><th class="num">Time</th></tr></thead><tbody>',
    ownRows(ledger, seat.staffId),
    '</tbody></table></div>',
    practiceFormOpen('staff-time-form', 'time'),
    `<input type="hidden" name="staffId" value="${escapeHtml(seat.staffId)}">`,
    practiceSelect('staff-engagement', 'engagementId', 'Engagement', engagementOptions(ledger)),
    practiceInput('staff-date', 'date', 'Date', { value: asOfDate, extra: 'type="date" required' }),
    practiceInput('staff-hours', 'hours', 'Hours', { extra: 'required inputmode="decimal"' }),
    practiceInput('staff-desc', 'description', 'What was done', { extra: 'required maxlength="400"' }),
    practiceSubmit('Save time'),
    '</form>',
    '<p class="hint" id="practice-status" role="status"></p>',
    `<p class="hint">Your billing rate is ${escapeHtml(formatCents(staff?.standardRateCents ?? 0))} per hour.</p>`,
    '<p><button type="button" class="btn-accent" id="seat-clear">Choose a different seat</button></p>',
    '</section></main>',
    `<script>${PRACTICE_CLIENT_SCRIPT}</script></body></html>`,
  ].join('');
}

/** Render a seat picker when isolation is on and no seat is selected. */
export function renderSeatPickerHtml(ledger: TimeBillingLedger, csrf: string): string {
  const options = ledger.accessSeats.filter((s) => s.active).map((seat) => {
    const staff = ledger.staff.find((s) => s.id === seat.staffId)?.name ?? seat.staffId;
    return `<option value="${escapeHtml(seat.seatId)}">${escapeHtml(staff)} · ${escapeHtml(readableLabel(seat.role))}</option>`;
  }).join('');
  return [
    '<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"/>',
    `<meta name="csrf-token" content="${escapeHtml(csrf)}"/>`,
    `<script>${THEME_BOOT_SCRIPT}</script>`,
    `<title>Choose who is using Time and Billing</title><style>${renderStylesheet()}</style></head><body>`,
    '<main><section class="panel"><h2>Choose who is using this computer</h2>',
    '<p>Staff isolation is on. Pick your seat to open the matching view. Staff seats see only their own time.</p>',
    '<form class="practice-form" id="seat-picker-form">',
    `<label for="seat-pick">Seat<br><select id="seat-pick" name="seatId"><option value="">Choose a seat</option>${options}</select></label>`,
    '<div class="actions"><button type="submit" class="btn-accent">Continue</button></div></form>',
    '<p class="hint" id="practice-status"></p></section></main>',
    `<script>(function(){var f=document.getElementById('seat-picker-form');if(!f)return;f.addEventListener('submit',function(ev){ev.preventDefault();var sel=document.getElementById('seat-pick');var id=sel&&sel.value?sel.value:'';if(!id)return;document.cookie='stb-seat='+encodeURIComponent(id)+'; Path=/; SameSite=Strict';window.location.reload();});})();</script>`,
    '</body></html>',
  ].join('');
}
