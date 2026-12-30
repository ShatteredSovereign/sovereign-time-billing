import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { describe, it } from 'node:test';
import {
  addClient,
  addEngagement,
  addStaff,
  addTimeEntry,
  approveInvoice,
  createEmptyLedger,
  createStandaloneContext,
  generateEngagementInvoice,
  loadLedger,
  saveLedger,
  startTimeBillingServer,
  type TimeBillingLedger,
} from '../src/index.ts';
import { invoiceDisplayStatus, renderInvoiceHtml } from '../src/domain/invoice-html.ts';
import { isSameOriginRequest } from '../src/ui/csrf.ts';
import { renderInvoicesPanel } from '../src/ui/invoice-panel.ts';
import { renderDashboardHtml } from '../src/ui/render.ts';

const ownerCtx = createStandaloneContext('Sovereign CPAs', 2026);

function billedLedger(): TimeBillingLedger {
  const ledger = createEmptyLedger();
  addStaff(ledger, { id: 's1', name: 'Alex CPA', title: 'Partner', standardRateCents: 25000, costRateCents: 9000 });
  addClient(ledger, { id: 'c1', name: 'Acme Manufacturing', email: 'ap@acme.test' });
  addEngagement(ledger, { id: 'e1', clientId: 'c1', name: '2026 Audit', type: 'audit', billingModel: 'hourly', taxYear: 2026 });
  addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-01', minutes: 150, description: 'Fieldwork' });
  return ledger;
}

function withInvoice(): TimeBillingLedger {
  const ledger = billedLedger();
  generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-15', dueDate: '2026-04-14' }, ownerCtx);
  return ledger;
}

describe('Invoice UI: list, preview, and generate-from-WIP', () => {
  it('renders invoice list, preview host, and generate-from-WIP controls', () => {
    const empty = renderDashboardHtml(createEmptyLedger(), '2026-03-15', 'Demo Firm');
    assert.ok(empty.includes('id="invoices"') && empty.includes('Generate Invoice from Unbilled WIP'));
    assert.ok(empty.includes('window.location.reload()'));
    assert.ok(empty.includes('No invoices yet. Generate one from unbilled WIP.'));
    const wipHtml = renderDashboardHtml(billedLedger(), '2026-03-15', 'Demo Firm');
    assert.ok(wipHtml.includes('$625.00 WIP'));
    const html = renderDashboardHtml(withInvoice(), '2026-03-15', 'Demo Firm');
    for (const needle of ['INV-2026-0001', 'Acme Manufacturing', '2026-03-15', '2026-04-14', '$625.00', 'Draft', 'Print / Save PDF', 'id="invoice-preview"']) {
      assert.ok(html.includes(needle), `missing ${needle}`);
    }
    const issued = withInvoice();
    approveInvoice(issued, issued.invoices[0]!.id, ownerCtx);
    assert.ok(renderInvoicesPanel(issued, '2026-03-15').includes('Issued'));
    assert.equal(invoiceDisplayStatus('approved'), 'issued');
    assert.equal(invoiceDisplayStatus('paid'), 'paid');
  });

  it('renders a client-ready invoice preview with hours, rates, terms, and print', () => {
    const ledger = withInvoice();
    const inv = ledger.invoices[0]!;
    const html = renderInvoiceHtml(inv, ledger.clients[0]!, 'Sovereign CPAs', ledger);
    for (const needle of ['INV-2026-0001', 'Acme Manufacturing', 'Bill To:', 'Date of service', 'Hours', 'Rate', '2.50', '$250.00/hr', '$625.00', 'Payment terms: Net 30', 'Print / Save PDF', 'window.print()', 'Fieldwork', '2026-03-01', 'Status: Draft']) {
      assert.ok(html.includes(needle), `missing ${needle}`);
    }
    assert.ok(!html.includes('Time (150m)') && !html.includes('>time<'));
  });

  it('accepts Origin: null when Sec-Fetch-Site is same-origin', () => {
    const req = new IncomingMessage(new Socket());
    req.headers.origin = 'null';
    req.headers['sec-fetch-site'] = 'same-origin';
    assert.equal(isSameOriginRequest(req, 'http://127.0.0.1:4109'), true);
    req.headers['sec-fetch-site'] = 'cross-site';
    assert.equal(isSameOriginRequest(req, 'http://127.0.0.1:4109'), false);
    delete req.headers['sec-fetch-site'];
    req.headers.referer = 'http://127.0.0.1:4109/';
    assert.equal(isSameOriginRequest(req, 'http://127.0.0.1:4109'), true);
  });

  it('lists invoices over HTTP, previews them, and generates from unbilled WIP', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-inv-ui-'));
    try {
      saveLedger(dir, billedLedger());
      const started = await startTimeBillingServer({ dataDir: dir, companyName: 'Sovereign CPAs', port: 0 });
      try {
        const origin = new URL(started.url).origin;
        const dash = await (await fetch(started.url)).text();
        assert.ok(dash.includes('id="invoices"') && dash.includes('$625.00'));
        assert.equal((await fetch(`${started.url}/api/invoices`).then((r) => r.json()) as { invoices: unknown[] }).invoices.length, 0);

        const denied = await fetch(`${started.url}/api/invoices`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin },
          body: JSON.stringify({ engagementId: 'e1', issueDate: '2026-03-15', dueDate: '2026-04-14' }),
        });
        assert.equal(denied.status, 403);

        const created = await fetch(`${started.url}/api/invoices`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-sovereign-csrf': started.csrfToken,
            origin: 'null',
            'sec-fetch-site': 'same-origin',
          },
          body: JSON.stringify({ engagementId: 'e1', issueDate: '2026-03-15', dueDate: '2026-04-14', csrf: started.csrfToken }),
        });
        assert.equal(created.status, 200);
        const payload = await created.json() as { invoice: { id: string; invoiceNumber: string; total: string; displayStatus: string } };
        assert.equal(payload.invoice.invoiceNumber, 'INV-2026-0001');
        assert.equal(payload.invoice.total, '$625.00');
        assert.equal(payload.invoice.displayStatus, 'draft');

        const listed = await (await fetch(`${started.url}/api/invoices`)).json() as { invoices: { invoiceNumber: string; clientName: string }[] };
        assert.equal(listed.invoices[0]?.invoiceNumber, 'INV-2026-0001');
        assert.equal(listed.invoices[0]?.clientName, 'Acme Manufacturing');

        const preview = await fetch(`${started.url}/api/invoice/${payload.invoice.id}/html`);
        assert.equal(preview.status, 200);
        const previewHtml = await preview.text();
        assert.ok(previewHtml.includes('INV-2026-0001') && previewHtml.includes('2.50') && previewHtml.includes('Print / Save PDF'));

        const after = await (await fetch(`${started.url}?asOf=2026-03-15`)).text();
        assert.ok(after.includes('INV-2026-0001') && after.includes('Acme Manufacturing') && after.includes('Draft'));
        assert.equal(loadLedger(dir).invoices.length, 1);

        const cross = await fetch(`${started.url}/api/invoices`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sovereign-csrf': started.csrfToken, origin: 'http://evil.example' },
          body: JSON.stringify({ engagementId: 'e1', issueDate: '2026-03-16', dueDate: '2026-04-15' }),
        });
        assert.equal(cross.status, 403);

        const emptyWip = await fetch(`${started.url}/api/invoices`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sovereign-csrf': started.csrfToken, origin },
          body: JSON.stringify({ engagementId: 'e1', issueDate: '2026-03-16', dueDate: '2026-04-15' }),
        });
        assert.equal(emptyWip.status, 409);
      } finally {
        await new Promise((r) => started.server.close(r));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
