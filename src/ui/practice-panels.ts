/**
 * Practice dashboard sections and the browser script for the owner view.
 * Dynamic text is written with textContent; the page reloads after a successful save.
 */
import type { TimeBillingLedger } from '../domain/index.ts';
import { renderEntityProfilePanel } from './entity-profile-panel.ts';
import { renderPracticeCashPanel } from './practice-cash-panel.ts';
import { renderPracticeFirmPanel } from './practice-firm-panel.ts';
import { renderPracticeSetupPanel } from './practice-setup-panel.ts';
import { renderPracticeTimePanel } from './practice-time-panel.ts';
import { renderPracticeTimerPanel } from './practice-timer-panel.ts';

export { renderEntityProfilePanel, renderPracticeCashPanel };
export { readableLabel } from './practice-labels.ts';

const PRACTICE_FIELD_KEYS = [
  'name', 'title', 'rate', 'costRate', 'email', 'code', 'category', 'clientId', 'type', 'year',
  'staffId', 'engagementId', 'billingCodeId', 'date', 'hours', 'description', 'invoiceId', 'amount',
  'method', 'reference', 'kind', 'memo', 'legalName', 'dbaName', 'ein', 'line1', 'line2', 'city',
  'state', 'postalCode', 'country', 'phone', 'promptId', 'idleAction', 'reason', 'priorHours',
  'priorBilled', 'annualPct', 'scopeStatus', 'note', 'role',
] as const;

/** Render the practice setup, letterhead, time, and timer sections. */
export function renderPracticeSections(ledger: TimeBillingLedger, asOfDate: string): string {
  return [
    renderPracticeSetupPanel(ledger, asOfDate),
    renderPracticeFirmPanel(ledger),
    renderPracticeTimePanel(ledger, asOfDate),
    renderPracticeTimerPanel(ledger),
  ].join('');
}

/** Field names copied from a practice form into the JSON body. */
export function practiceFieldKeys(): readonly string[] {
  return PRACTICE_FIELD_KEYS;
}

/** True when the practice script writes status with textContent and never innerHTML. */
export function practiceScriptIsSafe(script: string): boolean {
  return script.includes('textContent') && !script.includes('innerHTML') && script.includes('/api/practice');
}

function fieldKeyLiteral(): string {
  return PRACTICE_FIELD_KEYS.map((key) => `'${key}'`).join(',');
}

/** Browser script for practice forms, seat switching, and idle heartbeats. */
export const PRACTICE_CLIENT_SCRIPT = `(function () {
  function csrf() {
    var meta = document.querySelector('meta[name="csrf-token"]');
    return meta && meta.content ? meta.content : '';
  }
  function statusEl() { return document.getElementById('practice-status'); }
  function show(text, isErr) {
    var out = statusEl();
    if (!out) return;
    out.textContent = text;
    out.className = isErr ? 'hint err' : 'hint';
  }
  function fieldValue(form, name) {
    var el = form.elements.namedItem(name);
    if (!el) return '';
    if (el.type === 'checkbox') return el.checked;
    return el.value;
  }
  function payload(form) {
    var action = form.getAttribute('data-practice-action') || '';
    var body = { action: action, csrf: csrf() };
    [${fieldKeyLiteral()}].forEach(function (key) {
      if (form.elements.namedItem(key)) body[key] = fieldValue(form, key);
    });
    if (form.elements.namedItem('billable')) body.billable = fieldValue(form, 'billable');
    return body;
  }
  function bindForm(form) {
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      fetch('/api/practice', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': csrf() },
        body: JSON.stringify(payload(form))
      }).then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
        .then(function (out) {
          if (!out.ok) { show(out.body && out.body.error ? String(out.body.error) : 'Could not save.', true); return; }
          rememberSeat(out.body && out.body.result);
          window.location.reload();
        }).catch(function () { show('Could not save. Check your entries and try again.', true); });
    });
  }
  function rememberSeat(result) {
    if (!result || !result.seatId) return;
    if (document.cookie.indexOf('stb-seat=') !== -1) return;
    document.cookie = 'stb-seat=' + encodeURIComponent(result.seatId) + '; Path=/; SameSite=Strict';
  }
  Array.prototype.forEach.call(document.querySelectorAll('form.practice-form'), bindForm);
  var clearSeat = document.getElementById('seat-clear');
  if (clearSeat) clearSeat.addEventListener('click', function () {
    document.cookie = 'stb-seat=; Path=/; SameSite=Strict; Max-Age=0';
    window.location.reload();
  });
  var switchForm = document.getElementById('seat-switch-form');
  if (switchForm) switchForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var sel = document.getElementById('seat-switch');
    var id = sel && sel.value ? sel.value : '';
    if (!id) return;
    document.cookie = 'stb-seat=' + encodeURIComponent(id) + '; Path=/; SameSite=Strict';
    window.location.reload();
  });
  var timers = document.getElementById('timers');
  var running = timers ? (timers.getAttribute('data-running-staff') || '') : '';
  if (running) {
    running.split(',').filter(Boolean).forEach(function (staffId) {
      fetch('/api/practice', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': csrf() },
        body: JSON.stringify({ action: 'heartbeat', staffId: staffId, csrf: csrf() })
      }).then(function (res) { return res.json(); }).then(function (body) {
        if (body && body.result && body.result.idlePrompt) window.location.reload();
      }).catch(function () { /* idle check stays silent until the next visit */ });
    });
  }
})();`;
