/**
 * Start and stop timers, and resolve return-only idle prompts.
 */
import type { TimeBillingLedger } from '../domain/index.ts';
import { escapeHtml } from './brand.ts';
import { readableLabel } from './practice-labels.ts';
import { practiceFormOpen, practiceInput, practiceOptions, practiceSelect, practiceSubmit } from './practice-setup-panel.ts';

function staffOptions(ledger: TimeBillingLedger): string {
  return practiceOptions(ledger.staff.filter((s) => s.active).map((s) => ({ id: s.id, label: s.name })), 'Choose staff');
}

function engagementOptions(ledger: TimeBillingLedger): string {
  const rows = ledger.engagements.filter((e) => e.status === 'active').map((e) => {
    const client = ledger.clients.find((c) => c.id === e.clientId)?.name ?? e.clientId;
    return { id: e.id, label: `${e.name} · ${client}` };
  });
  return practiceOptions(rows, 'Choose an engagement');
}

function runningRows(ledger: TimeBillingLedger): string {
  if (ledger.activeTimers.length === 0) return '<tr><td colspan="4" class="muted">No timers running.</td></tr>';
  return ledger.activeTimers.map((t) => {
    const staff = ledger.staff.find((s) => s.id === t.staffId)?.name ?? t.staffId;
    const eng = ledger.engagements.find((e) => e.id === t.engagementId)?.name ?? t.engagementId;
    return `<tr><td>${escapeHtml(staff)}</td><td>${escapeHtml(eng)}</td><td>${escapeHtml(t.description)}</td><td>${escapeHtml(t.startedAt.slice(11, 16))}</td></tr>`;
  }).join('');
}

function idleForms(ledger: TimeBillingLedger): string {
  const pending = ledger.pendingIdlePrompts.filter((p) => p.status === 'pending');
  if (pending.length === 0) return '<p class="muted">No idle prompts. If a timer is left idle and work resumes, a prompt appears here.</p>';
  return pending.map((prompt) => {
    const staff = ledger.staff.find((s) => s.id === prompt.staffId)?.name ?? prompt.staffId;
    const minutes = Math.floor(prompt.idleSeconds / 60);
    const actions = [
      `<option value="keep">${escapeHtml(readableLabel('keep'))}</option>`,
      `<option value="reassign">${escapeHtml(readableLabel('reassign'))}</option>`,
      `<option value="move_to_overhead">${escapeHtml(readableLabel('move_to_overhead'))}</option>`,
      `<option value="trim_discard">${escapeHtml(readableLabel('trim_discard'))}</option>`,
    ].join('');
    return [
      `<div class="idle-card"><p>${escapeHtml(staff)} was idle for ${minutes} minutes.</p>`,
      practiceFormOpen(`idle-${prompt.id}`, 'idle-resolve'),
      `<input type="hidden" name="promptId" value="${escapeHtml(prompt.id)}">`,
      practiceSelect(`idle-action-${prompt.id}`, 'idleAction', 'What should happen to the idle time?', actions),
      practiceSelect(`idle-eng-${prompt.id}`, 'engagementId', 'Engagement if moving the time', engagementOptions(ledger)),
      practiceInput(`idle-reason-${prompt.id}`, 'reason', 'Note', { value: 'Idle time reviewed', extra: 'maxlength="300"' }),
      practiceSubmit('Save idle choice'),
      '</form></div>',
    ].join('');
  }).join('');
}

/** Render timer start/stop controls and idle prompts. */
export function renderPracticeTimerPanel(ledger: TimeBillingLedger): string {
  const running = ledger.activeTimers.map((t) => t.staffId).join(',');
  return [
    `<section class="panel" id="timers" data-testid="timers" data-running-staff="${escapeHtml(running)}">`,
    '<h2>Timers and idle time</h2>',
    '<p class="hint">Start a timer while you work. The app quietly records activity. If you return after the idle limit, you choose what to do with the idle time. Nothing pops up while you are away.</p>',
    '<div class="table-wrap"><table class="data-table"><thead><tr><th>Staff</th><th>Engagement</th><th>Work</th><th>Started</th></tr></thead><tbody>',
    runningRows(ledger),
    '</tbody></table></div>',
    practiceFormOpen('practice-timer-start', 'timer-start'),
    practiceSelect('timer-staff', 'staffId', 'Staff', staffOptions(ledger)),
    practiceSelect('timer-engagement', 'engagementId', 'Engagement', engagementOptions(ledger)),
    practiceInput('timer-desc', 'description', 'What are you working on?', { extra: 'required maxlength="400"' }),
    practiceSubmit('Start timer'),
    '</form>',
    practiceFormOpen('practice-timer-stop', 'timer-stop'),
    practiceSelect('timer-stop-staff', 'staffId', 'Staff', staffOptions(ledger)),
    practiceSubmit('Stop timer'),
    '</form>',
    '<h3>Idle time to review</h3>',
    idleForms(ledger),
    '</section>',
  ].join('');
}
