/**
 * Empty-practice setup: staff, clients, billing codes, and engagements.
 */
import { formatCents } from '../core/index.ts';
import type { TimeBillingLedger } from '../domain/index.ts';
import { escapeHtml } from './brand.ts';
import { readableLabel } from './practice-labels.ts';

/** Optional HTML attributes for a practice input. */
export interface PracticeInputAttrs {
  readonly value?: string;
  readonly extra?: string;
}

/** Render a labeled text, date, or dollar input. */
export function practiceInput(id: string, name: string, label: string, attrs: PracticeInputAttrs = {}): string {
  const value = attrs.value ?? '';
  const extra = attrs.extra ?? '';
  return `<label for="${escapeHtml(id)}">${escapeHtml(label)}<br><input id="${escapeHtml(id)}" name="${escapeHtml(name)}" value="${escapeHtml(value)}" ${extra}></label>`;
}

/** Render a labeled select from option HTML. */
export function practiceSelect(id: string, name: string, label: string, options: string): string {
  return `<label for="${escapeHtml(id)}">${escapeHtml(label)}<br><select id="${escapeHtml(id)}" name="${escapeHtml(name)}">${options}</select></label>`;
}

/** Render a submit button for one practice form. */
export function practiceSubmit(label: string): string {
  return `<div class="actions"><button type="submit" class="btn-accent">${escapeHtml(label)}</button></div>`;
}

/** Build `<option>` tags from id/label pairs, with an optional empty prompt. */
export function practiceOptions(rows: readonly { readonly id: string; readonly label: string }[], emptyLabel: string): string {
  const empty = `<option value="">${escapeHtml(emptyLabel)}</option>`;
  return empty + rows.map((row) => `<option value="${escapeHtml(row.id)}">${escapeHtml(row.label)}</option>`).join('');
}

/** Open a CSRF-protected practice form. */
export function practiceFormOpen(id: string, action: string): string {
  return `<form class="practice-form" id="${escapeHtml(id)}" data-practice-action="${escapeHtml(action)}">`;
}

function staffRows(ledger: TimeBillingLedger): string {
  if (ledger.staff.length === 0) return '<tr><td colspan="4" class="muted">No staff yet. Add the first person below.</td></tr>';
  return ledger.staff.map((s) => `<tr><td>${escapeHtml(s.name)}</td><td>${escapeHtml(s.title)}</td><td class="num">${escapeHtml(formatCents(s.standardRateCents))}</td><td class="num">${escapeHtml(formatCents(s.costRateCents))}</td></tr>`).join('');
}

function clientRows(ledger: TimeBillingLedger): string {
  if (ledger.clients.length === 0) return '<tr><td colspan="2" class="muted">No clients yet. Add the first client below.</td></tr>';
  return ledger.clients.map((c) => `<tr><td>${escapeHtml(c.name)}</td><td>${escapeHtml(c.email)}</td></tr>`).join('');
}

function codeRows(ledger: TimeBillingLedger): string {
  if (ledger.billingCodes.length === 0) return '<tr><td colspan="3" class="muted">No billing codes yet. Add a code such as TAX or AUDIT.</td></tr>';
  return ledger.billingCodes.map((c) => `<tr><td>${escapeHtml(c.code)}</td><td>${escapeHtml(c.name)}</td><td>${escapeHtml(readableLabel(c.category))}</td></tr>`).join('');
}

function engagementRows(ledger: TimeBillingLedger): string {
  if (ledger.engagements.length === 0) return '<tr><td colspan="3" class="muted">No engagements yet. Add a client first, then an engagement.</td></tr>';
  return ledger.engagements.map((e) => {
    const client = ledger.clients.find((c) => c.id === e.clientId)?.name ?? e.clientId;
    return `<tr><td>${escapeHtml(e.name)}</td><td>${escapeHtml(client)}</td><td>${escapeHtml(readableLabel(e.type))}</td></tr>`;
  }).join('');
}

function staffForm(): string {
  return [
    practiceFormOpen('practice-staff-form', 'staff'),
    practiceInput('staff-name', 'name', 'Staff name', { extra: 'required maxlength="200"' }),
    practiceInput('staff-title', 'title', 'Title', { value: 'Staff', extra: 'maxlength="120"' }),
    practiceInput('staff-rate', 'rate', 'Hourly billing rate ($)', { extra: 'required inputmode="decimal"' }),
    practiceInput('staff-cost', 'costRate', 'Hourly cost rate ($)', { extra: 'inputmode="decimal"' }),
    practiceSubmit('Add staff'),
    '</form>',
  ].join('');
}

function clientForm(): string {
  return [
    practiceFormOpen('practice-client-form', 'client'),
    practiceInput('client-name', 'name', 'Client name', { extra: 'required maxlength="200"' }),
    practiceInput('client-email', 'email', 'Email (optional)', { extra: 'maxlength="200"' }),
    practiceSubmit('Add client'),
    '</form>',
  ].join('');
}

function codeForm(): string {
  const cats = [
    '<option value="billable">Billable</option>',
    '<option value="non_billable">Non-billable</option>',
    '<option value="admin">Admin</option>',
    '<option value="pto">Paid time off</option>',
    '<option value="cpe">Continuing education</option>',
  ].join('');
  return [
    practiceFormOpen('practice-code-form', 'code'),
    practiceInput('code-code', 'code', 'Code', { extra: 'required maxlength="40" placeholder="TAX"' }),
    practiceInput('code-name', 'name', 'Name', { extra: 'required maxlength="160" placeholder="Tax preparation"' }),
    practiceSelect('code-category', 'category', 'Category', cats),
    practiceSubmit('Add billing code'),
    '</form>',
  ].join('');
}

function engagementForm(ledger: TimeBillingLedger, asOfDate: string): string {
  const clients = practiceOptions(ledger.clients.map((c) => ({ id: c.id, label: c.name })), 'Choose a client');
  const types = [
    '<option value="tax">Tax</option>',
    '<option value="audit">Audit</option>',
    '<option value="advisory">Advisory</option>',
    '<option value="bookkeeping">Bookkeeping</option>',
  ].join('');
  return [
    practiceFormOpen('practice-engagement-form', 'engagement'),
    practiceSelect('engagement-client', 'clientId', 'Client', clients),
    practiceInput('engagement-name', 'name', 'Engagement name', { extra: 'required maxlength="200" placeholder="2026 tax return"' }),
    practiceSelect('engagement-type', 'type', 'Type', types),
    practiceInput('engagement-year', 'year', 'Year', { value: asOfDate.slice(0, 4), extra: 'required inputmode="numeric" maxlength="4"' }),
    practiceSubmit('Add engagement'),
    '</form>',
  ].join('');
}

function setupTable(headers: string, rows: string): string {
  return `<div class="table-wrap"><table class="data-table"><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** Render staff, client, billing-code, and engagement setup for an empty practice. */
export function renderPracticeSetupPanel(ledger: TimeBillingLedger, asOfDate: string): string {
  return [
    '<section class="panel" id="practice-setup" data-testid="practice-setup">',
    '<h2>Set up the practice</h2>',
    '<p class="hint">Start here on a new install. Add staff, clients, billing codes, and engagements. Amounts are in dollars. Saved records stay after you close and reopen Time and Billing.</p>',
    '<p class="hint" id="practice-status" role="status"></p>',
    '<div class="split">',
    '<div><h3>Staff</h3>', setupTable('<th>Name</th><th>Title</th><th class="num">Billing rate</th><th class="num">Cost rate</th>', staffRows(ledger)), staffForm(), '</div>',
    '<div><h3>Clients</h3>', setupTable('<th>Name</th><th>Email</th>', clientRows(ledger)), clientForm(), '</div>',
    '</div>',
    '<div class="split">',
    '<div><h3>Billing codes</h3>', setupTable('<th>Code</th><th>Name</th><th>Category</th>', codeRows(ledger)), codeForm(), '</div>',
    '<div><h3>Engagements</h3>', setupTable('<th>Engagement</th><th>Client</th><th>Type</th>', engagementRows(ledger)), engagementForm(ledger, asOfDate), '</div>',
    '</div></section>',
  ].join('');
}
