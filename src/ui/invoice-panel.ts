/**
 * Local browser Invoices panel: list, WIP generate form, and printable preview host.
 */
import { formatCents } from '../core/index.ts';
import { getEngagementWip, type Invoice, type TimeBillingLedger } from '../domain/index.ts';
import { invoiceDisplayStatus } from '../domain/invoice-html.ts';
import { escapeHtml } from './brand.ts';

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
      const status = invoiceDisplayStatus(inv.status);
      return `<tr class="invoice-row" data-invoice-id="${escapeHtml(inv.id)}" tabindex="0"><td class="mono">${escapeHtml(inv.invoiceNumber)}</td><td>${escapeHtml(clientName(ledger, inv.clientId))}</td><td>${escapeHtml(inv.issueDate)}</td><td>${escapeHtml(inv.dueDate)}</td><td class="num">${escapeHtml(formatCents(invoiceTotalCents(inv)))}</td><td><span class="pill">${escapeHtml(status)}</span></td></tr>`;
    })
    .join('');
}

function engagementOption(ledger: TimeBillingLedger, engagementId: string): string {
  const eng = ledger.engagements.find((e) => e.id === engagementId);
  if (eng === undefined) return '';
  const wip = getEngagementWip(ledger, eng.id);
  const label = `${eng.name} · ${clientName(ledger, eng.clientId)} · ${formatCents(wip.netUnbilledWipCents)} WIP`;
  return `<option value="${escapeHtml(eng.id)}">${escapeHtml(label)}</option>`;
}

function renderEngagementOptions(ledger: TimeBillingLedger): string {
  const options = ledger.engagements.map((e) => engagementOption(ledger, e.id)).join('');
  return `<option value="">All engagements with unbilled WIP</option>${options}`;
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
    '<div class="actions" style="margin-top:10px">',
    '<button type="submit" class="btn-accent" id="invoice-generate">Generate Invoice from Unbilled WIP</button>',
    '</div></form>',
    '<p class="hint" id="invoice-out">Generate a numbered invoice from approved unbilled WIP, then preview or print it.</p>',
  ].join('');
}

/** Render the Invoices list, generate-from-WIP form, and preview pane. */
export function renderInvoicesPanel(ledger: TimeBillingLedger, asOfDate: string, csrf = ''): string {
  return [
    `<section class="panel" id="${INVOICES_PANEL_ID}" data-testid="invoices">`,
    '<h2>Invoices</h2>',
    renderGenerateForm(ledger, asOfDate, csrf),
    '<h3>Invoice List</h3>',
    '<div class="table-wrap"><table id="invoice-list"><thead><tr><th>Invoice</th><th>Client</th><th>Issued</th><th>Due</th><th class="num">Total</th><th>Status</th></tr></thead>',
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
  function cell(text, cls) {
    var td = document.createElement('td');
    if (cls) td.className = cls;
    td.textContent = text;
    return td;
  }
  function renderList(invoices) {
    var body = document.getElementById('invoice-list-body');
    if (!body) return;
    body.textContent = '';
    if (!invoices || invoices.length === 0) {
      var empty = document.createElement('tr');
      var td = cell('No invoices yet. Generate one from unbilled WIP.', 'muted');
      td.colSpan = 6;
      empty.appendChild(td);
      body.appendChild(empty);
      return;
    }
    invoices.forEach(function (inv) {
      var tr = document.createElement('tr');
      tr.className = 'invoice-row';
      tr.setAttribute('data-invoice-id', inv.id);
      tr.tabIndex = 0;
      tr.appendChild(cell(inv.invoiceNumber, 'mono'));
      tr.appendChild(cell(inv.clientName));
      tr.appendChild(cell(inv.issueDate));
      tr.appendChild(cell(inv.dueDate));
      tr.appendChild(cell(inv.total, 'num'));
      var status = document.createElement('td');
      var pill = document.createElement('span');
      pill.className = 'pill';
      pill.textContent = inv.displayStatus;
      status.appendChild(pill);
      tr.appendChild(status);
      body.appendChild(tr);
    });
    bindRows();
  }
  function replaceSection(id, doc) {
    var next = doc.getElementById(id);
    var cur = document.getElementById(id);
    if (next && cur) cur.replaceWith(document.importNode(next, true));
  }
  function refreshLiveTotals() {
    return fetch('/').then(function (res) { return res.text(); }).then(function (html) {
      var doc = new DOMParser().parseFromString(html, 'text/html');
      replaceSection('overview', doc);
      replaceSection('workbench', doc);
      var nextSel = doc.getElementById('invoice-engagement');
      var curSel = document.getElementById('invoice-engagement');
      if (nextSel && curSel) curSel.innerHTML = nextSel.innerHTML;
    });
  }
  function refreshList(selectId) {
    return fetch('/api/invoices').then(function (res) { return res.json(); }).then(function (payload) {
      renderList(payload.invoices || []);
      if (selectId) loadPreview(selectId);
      return refreshLiveTotals();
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
    fetch('/api/invoices', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sovereign-csrf': csrf() },
      body: JSON.stringify({
        engagementId: eng && eng.value ? eng.value : '',
        issueDate: issue && issue.value ? issue.value : '',
        dueDate: due && due.value ? due.value : '',
        csrf: csrf()
      })
    }).then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
      .then(function (out) {
        if (!out.ok) { show(out.body && out.body.error ? String(out.body.error) : 'Invoice generation failed.', true); return; }
        var created = out.body.invoice;
        show(created ? ('Created ' + created.invoiceNumber + '.') : 'Invoices generated.', false);
        return refreshList(created ? created.id : null);
      }).catch(function () { show('Invoice generation failed.', true); });
  });
})();`;
