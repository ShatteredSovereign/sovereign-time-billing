/**
 * Local browser Invoices panel: list, WIP generate form, and printable preview host.
 */
import { formatCents } from '../core/index.ts';
import { getEngagementWip, type Invoice, type TimeBillingLedger } from '../domain/index.ts';
import { escapeHtml } from './brand.ts';
import { invoiceStatusLabel } from './practice-labels.ts';

export const INVOICES_PANEL_ID = 'invoices';

function clientName(ledger: TimeBillingLedger, clientId: string): string {
  return ledger.clients.find((c) => c.id === clientId)?.name ?? clientId;
}

function invoiceTotalCents(invoice: Invoice): number {
  return invoice.totalCents ?? invoice.subtotalCents - (invoice.discountCents ?? 0);
}

function renderInvoiceRows(ledger: TimeBillingLedger): string {
  if (ledger.invoices.length === 0) {
    return '<tr><td colspan="6" class="muted">No invoices yet. Generate one from unbilled WIP.</td></tr>';
  }
  return ledger.invoices
    .map((inv) => {
      const status = invoiceStatusLabel(inv.status);
      return `<tr class="invoice-row" data-invoice-id="${escapeHtml(inv.id)}" tabindex="0"><td class="mono">${escapeHtml(inv.invoiceNumber)}</td><td>${escapeHtml(clientName(ledger, inv.clientId))}</td><td>${escapeHtml(inv.issueDate)}</td><td>${escapeHtml(inv.dueDate)}</td><td class="num">${escapeHtml(formatCents(invoiceTotalCents(inv)))}</td><td><span class="pill">${escapeHtml(status)}</span></td></tr>`;
    })
    .join('');
}

function engagementOption(ledger: TimeBillingLedger, engagementId: string): string {
  const eng = ledger.engagements.find((e) => e.id === engagementId);
  if (eng === undefined) return '';
  const wip = getEngagementWip(ledger, eng.id);
  const label = `${eng.name} · ${formatCents(wip.netUnbilledWipCents)} WIP`;
  return `<option value="${escapeHtml(eng.id)}">${escapeHtml(label)}</option>`;
}

function renderEngagementOptions(ledger: TimeBillingLedger): string {
  const options = ledger.engagements.map((e) => engagementOption(ledger, e.id)).join('');
  return `<option value="">All unbilled engagements</option>${options}`;
}

function renderGenerateForm(ledger: TimeBillingLedger, asOfDate: string, csrf: string): string {
  return [
    '<form id="invoice-generate-form">',
    `<input type="hidden" name="csrf" id="invoice-csrf" value="${escapeHtml(csrf)}" />`,
    '<label for="invoice-engagement">Engagement<br>',
    `<select id="invoice-engagement" name="engagementId">${renderEngagementOptions(ledger)}</select></label>`,
    '<label for="invoice-issue-date">Issue date<br>',
    `<input id="invoice-issue-date" name="issueDate" type="date" value="${escapeHtml(asOfDate)}" /></label>`,
    '<label for="invoice-due-date">Due date<br>',
    `<input id="invoice-due-date" name="dueDate" type="date" value="${escapeHtml(asOfDate)}" /></label>`,
    '<label for="invoice-discount-kind">Client discount<br>',
    '<select id="invoice-discount-kind" name="discountKind"><option value="">No discount</option><option value="percent">Percent</option><option value="flat">Dollar amount</option></select></label>',
    '<label for="invoice-discount-value">Discount value<br>',
    '<input id="invoice-discount-value" name="discountValue" inputmode="decimal" /></label>',
    '<label for="invoice-discount-reason">Discount reason<br>',
    '<select id="invoice-discount-reason" name="discountReason"><option value="courtesy">Courtesy</option><option value="nonprofit">Nonprofit</option><option value="legacy_client">Long-standing client</option><option value="bundle">Bundle</option><option value="custom">Custom</option></select></label>',
    '<div class="actions" style="margin-top:10px">',
    '<button type="submit" class="btn-accent" id="invoice-generate">Generate Invoice from Unbilled WIP</button>',
    '</div></form>',
    '<p class="hint" id="invoice-out">A client discount is recorded on the invoice and does not rewrite WIP. A write-down appears on the invoice only when its date is on or before the issue date. Generate the invoice, then preview or print it.</p>',
  ].join('');
}

/** Render the Invoices list, generate-from-WIP form, and preview pane. */
export function renderInvoicesPanel(ledger: TimeBillingLedger, asOfDate: string, csrf = ''): string {
  return [
    `<section class="panel" id="${INVOICES_PANEL_ID}" data-testid="invoices">`,
    '<h2>Invoices</h2>',
    renderGenerateForm(ledger, asOfDate, csrf),
    '<h3>Invoice List</h3>',
    '<div class="table-wrap"><table class="data-table" id="invoice-list"><thead><tr><th>Invoice</th><th>Client</th><th>Issued</th><th>Due</th><th class="num">Total</th><th>Status</th></tr></thead>',
    `<tbody id="invoice-list-body">${renderInvoiceRows(ledger)}</tbody></table></div>`,
    '<h3>Invoice Preview</h3>',
    '<div class="actions"><button type="button" class="btn-accent" id="invoice-print">Print / Save PDF</button></div>',
    '<div id="invoice-preview" class="invoice-preview"><p class="muted">Select an invoice to preview.</p></div>',
    '</section>',
  ].join('');
}

/** Browser script for the Invoices panel: list refresh, preview, print, and WIP generate. */
export const INVOICE_CLIENT_SCRIPT = `(function () {
  function csrf() {
    var el = document.getElementById('invoice-csrf');
    if (el && el.value) return el.value;
    var meta = document.querySelector('meta[name="csrf-token"]');
    return meta && meta.content ? meta.content : '';
  }
  function show(text, isErr) {
    var out = document.getElementById('invoice-out');
    if (!out) return;
    out.textContent = text;
    out.className = isErr ? 'hint err' : 'hint';
  }
  function previewHost() { return document.getElementById('invoice-preview'); }
  function loadPreview(id) {
    var host = previewHost();
    if (!host || !id) return;
    host.setAttribute('data-invoice-id', id);
    fetch('/api/invoice/' + encodeURIComponent(id) + '/html').then(function (res) {
      if (!res.ok) throw new Error('preview');
      return res.text();
    }).then(function (html) {
      var doc = new DOMParser().parseFromString(html, 'text/html');
      var src = doc.getElementById('invoice-doc');
      host.textContent = '';
      if (src) host.appendChild(document.importNode(src, true));
    }).catch(function () { show('Could not load invoice preview.', true); });
  }
  function bindRows() {
    var rows = document.querySelectorAll('#invoice-list-body .invoice-row');
    Array.prototype.forEach.call(rows, function (row) {
      row.addEventListener('click', function () { loadPreview(row.getAttribute('data-invoice-id')); });
      row.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); loadPreview(row.getAttribute('data-invoice-id')); }
      });
    });
  }
  bindRows();
  var first = document.querySelector('#invoice-list-body .invoice-row');
  if (first) loadPreview(first.getAttribute('data-invoice-id'));
  var printBtn = document.getElementById('invoice-print');
  if (printBtn) printBtn.addEventListener('click', function () { window.print(); });
  var form = document.getElementById('invoice-generate-form');
  if (!form) return;
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var eng = document.getElementById('invoice-engagement');
    var issue = document.getElementById('invoice-issue-date');
    var due = document.getElementById('invoice-due-date');
    var kind = document.getElementById('invoice-discount-kind');
    var value = document.getElementById('invoice-discount-value');
    var reason = document.getElementById('invoice-discount-reason');
    fetch('/api/invoices', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sovereign-csrf': csrf() },
      body: JSON.stringify({
        engagementId: eng && eng.value ? eng.value : '',
        issueDate: issue && issue.value ? issue.value : '',
        dueDate: due && due.value ? due.value : '',
        discountKind: kind && kind.value ? kind.value : '',
        discountValue: value && value.value ? value.value : '',
        discountReason: reason && reason.value ? reason.value : '',
        csrf: csrf()
      })
    }).then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
      .then(function (out) {
        if (!out.ok) { show(out.body && out.body.error ? String(out.body.error) : 'Invoice generation failed.', true); return; }
        window.location.reload();
      }).catch(function () { show('Invoice generation failed.', true); });
  });
})();`;
