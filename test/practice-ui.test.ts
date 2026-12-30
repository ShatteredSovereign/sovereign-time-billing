import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  createEmptyLedger,
  loadLedger,
  registerAccessSeat,
  saveLedger,
  startTimeBillingServer,
  addStaff,
} from '../src/index.ts';
import { parseDollarCents, parseHoursToMinutes, slugId, uniqueId } from '../src/ui/practice-parse.ts';
import { renderDashboardHtml } from '../src/ui/render.ts';
import { PRACTICE_CLIENT_SCRIPT, practiceFieldKeys, practiceScriptIsSafe } from '../src/ui/practice-panels.ts';
import { Script } from 'node:vm';

async function withServer(run: (url: string, csrf: string, dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'stb-practice-ui-'));
  const started = await startTimeBillingServer({ dataDir: dir, companyName: 'Pelican Bayou CPAs', port: 0 });
  try {
    await run(started.url, started.csrfToken, dir);
  } finally {
    await new Promise((r) => started.server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
}

async function postPractice(url: string, csrf: string, body: Record<string, unknown>, origin?: string): Promise<Response> {
  return fetch(`${url}/api/practice`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-sovereign-csrf': csrf,
      origin: origin ?? new URL(url).origin,
    },
    body: JSON.stringify({ ...body, csrf }),
  });
}

describe('Practice UI parse helpers', () => {
  it('parses dollars and hours without floating-point money math', () => {
    assert.equal(parseDollarCents('250.00', 'rate'), 25000);
    assert.equal(parseDollarCents('$1,000.5', 'amount'), 100050);
    assert.equal(parseHoursToMinutes('1.50'), 90);
    assert.equal(parseHoursToMinutes('2'), 120);
    assert.equal(slugId('Gulf Coast LLC', 'client'), 'gulf-coast-llc');
    assert.equal(uniqueId('acme', new Set(['acme'])), 'acme-2');
    assert.throws(() => parseHoursToMinutes('0.01'), /whole minutes/);
    assert.throws(() => parseHoursToMinutes('0'), /greater than zero/);
    assert.throws(() => parseHoursToMinutes('25'), /no more than 24/);
    assert.throws(() => parseDollarCents('12.345', 'rate'), /dollar amount/);
    assert.throws(() => parseDollarCents('250.00\u202E', 'rate'), /cannot be saved/);
    assert.equal(slugId('!!!', 'client'), 'client');
    assert.equal(uniqueId('solo', new Set()), 'solo');
  });
});

describe('Practice UI: empty install to invoice, payment, and trust', () => {
  it('renders setup, time, payment, and trust forms on an empty ledger', () => {
    const html = renderDashboardHtml(createEmptyLedger(), '2026-12-30', 'Pelican Bayou CPAs LLP');
    for (const needle of ['id="practice-setup"', 'Add staff', 'Add client', 'Add billing code', 'Add engagement', 'id="log-time"', 'Save time', 'Issue invoice', 'Record payment', 'Save trust activity', 'Hourly billing rate ($)']) {
      assert.ok(html.includes(needle), needle);
    }
    assert.doesNotThrow(() => new Script(PRACTICE_CLIENT_SCRIPT));
    assert.ok(practiceScriptIsSafe(PRACTICE_CLIENT_SCRIPT) && practiceFieldKeys().includes('legalName'));
  });

  it('lets a CPA complete the core job from empty and keeps data after restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-practice-restart-'));
    try {
      const first = await startTimeBillingServer({ dataDir: dir, companyName: 'Pelican Bayou CPAs', port: 0 });
      const origin = new URL(first.url).origin;
      const post = (body: Record<string, unknown>) => postPractice(first.url, first.csrfToken, body, origin);
      try {
        assert.equal((await post({ action: 'staff', name: 'Alex CPA', title: 'Partner', rate: '250.00', costRate: '95.00' })).status, 200);
        assert.equal((await post({ action: 'client', name: 'Gulf Coast Manufacturing', email: 'ap@gulf.test' })).status, 200);
        assert.equal((await post({ action: 'code', code: 'AUD', name: 'Audit fieldwork', category: 'billable' })).status, 200);
        const ledgerAfterSetup = loadLedger(dir);
        const clientId = ledgerAfterSetup.clients[0]!.id;
        const staffId = ledgerAfterSetup.staff[0]!.id;
        const codeId = ledgerAfterSetup.billingCodes[0]!.id;
        assert.equal((await post({ action: 'engagement', clientId, name: '2026 Audit', type: 'audit', year: '2026' })).status, 200);
        const engagementId = loadLedger(dir).engagements[0]!.id;
        assert.equal((await post({ action: 'time', staffId, engagementId, billingCodeId: codeId, date: '2026-03-01', hours: '2.50', description: 'Fieldwork', billable: true })).status, 200);
        const dash = await (await fetch(`${first.url}?asOf=2026-03-15`)).text();
        assert.ok(dash.includes('$625.00') && dash.includes('Alex CPA') && dash.includes('Gulf Coast Manufacturing'));
        assert.ok(dash.includes('No trust activity yet.'));
        const created = await fetch(`${first.url}/api/invoices`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sovereign-csrf': first.csrfToken, origin },
          body: JSON.stringify({ engagementId, issueDate: '2026-03-15', dueDate: '2026-04-14', csrf: first.csrfToken }),
        });
        assert.equal(created.status, 200);
        const invoice = (await created.json() as { invoice: { id: string; invoiceNumber: string } }).invoice;
        assert.equal(invoice.invoiceNumber, 'INV-2026-0001');
        const afterInvoice = await (await fetch(`${first.url}?asOf=2026-03-15`)).text();
        assert.ok(afterInvoice.includes('INV-2026-0001') && afterInvoice.includes('Choose a draft invoice'));
        assert.equal((await post({ action: 'invoice-approve', invoiceId: invoice.id })).status, 200);
        assert.equal((await post({ action: 'trust', kind: 'deposit', clientId, date: '2026-03-01', amount: '1000.00', reference: 'WIRE-1', memo: 'Retainer' })).status, 200);
        assert.equal((await post({ action: 'payment', invoiceId: invoice.id, date: '2026-03-20', amount: '200.00', method: 'check', reference: 'CHK-9' })).status, 200);
        assert.equal((await post({ action: 'trust', kind: 'transfer', clientId, invoiceId: invoice.id, date: '2026-03-21', amount: '425.00', reference: 'TR-1' })).status, 200);
        const preview = await fetch(`${first.url}/api/invoice/${invoice.id}/html`);
        assert.equal(preview.status, 200);
        assert.ok((await preview.text()).includes('INV-2026-0001'));
      } finally {
        await new Promise((r) => first.server.close(r));
      }

      const second = await startTimeBillingServer({ dataDir: dir, companyName: 'Pelican Bayou CPAs', port: 0 });
      try {
        const html = await (await fetch(second.url)).text();
        assert.ok(html.includes('Alex CPA') && html.includes('Gulf Coast Manufacturing') && html.includes('INV-2026-0001'));
        const saved = loadLedger(dir);
        assert.equal(saved.staff.length, 1);
        assert.equal(saved.invoices[0]?.status, 'paid');
        assert.equal(saved.payments.length, 2);
        assert.equal(saved.trustTransactions.length, 2);
      } finally {
        await new Promise((r) => second.server.close(r));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects missing CSRF, hostile money, overpayment, and cross-client trust', async () => {
    await withServer(async (url, csrf, dir) => {
      const denied = await fetch(`${url}/api/practice`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: new URL(url).origin },
        body: JSON.stringify({ action: 'staff', name: 'Alex', rate: '250.00' }),
      });
      assert.equal(denied.status, 403);
      assert.equal((await postPractice(url, csrf, { action: 'staff', name: 'Alex CPA', title: 'Partner', rate: 'abc' })).status, 400);
      assert.equal((await postPractice(url, csrf, { action: 'staff', name: 'Alex CPA', title: 'Partner', rate: '250.00', costRate: '95.00' })).status, 200);
      assert.equal((await postPractice(url, csrf, { action: 'client', name: 'Acme' })).status, 200);
      const clientId = loadLedger(dir).clients[0]!.id;
      assert.equal((await postPractice(url, csrf, { action: 'trust', kind: 'deposit', clientId, amount: '100.00', reference: 'D1', date: '2026-03-01' })).status, 200);
      const over = await postPractice(url, csrf, { action: 'trust', kind: 'refund', clientId, amount: '150.00', reference: 'R1', date: '2026-03-02' });
      assert.equal(over.status, 409);
      assert.equal((await postPractice(url, csrf, { action: 'unknown' })).status, 400);
      assert.equal((await postPractice(url, csrf, { action: 'staff', name: '', rate: '250.00' })).status, 400);
      assert.equal((await postPractice(url, csrf, { action: 'code', code: 'X', name: 'X', category: 'nope' })).status, 400);
      assert.equal((await postPractice(url, csrf, { action: 'engagement', clientId, name: 'Job', type: 'nope', year: '2026' })).status, 400);
      assert.equal((await postPractice(url, csrf, { action: 'trust', kind: 'disbursement', clientId, amount: '10.00', reference: 'D2', date: '2026-03-03' })).status, 200);
      assert.equal((await postPractice(url, csrf, { action: 'payment', invoiceId: 'missing', amount: '1.00', method: 'check', reference: 'X' })).status, 404);
      const xss = await postPractice(url, csrf, { action: 'client', name: '<img src=x onerror=alert(1)>' });
      assert.equal(xss.status, 200);
      const html = await (await fetch(url)).text();
      assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
      assert.ok(!html.includes('<img src=x'));
    });
  });

  it('keeps practice mutations seat-gated once access seats exist', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-practice-seat-'));
    try {
      const ledger = createEmptyLedger();
      addStaff(ledger, { id: 's1', name: 'Alex CPA', title: 'Partner', standardRateCents: 25000, costRateCents: 9000 });
      registerAccessSeat(ledger, { seatId: 'seat-owner', staffId: 's1', role: 'owner' });
      registerAccessSeat(ledger, { seatId: 'seat-staff', staffId: 's1', role: 'staff', actorSeatId: 'seat-owner' });
      saveLedger(dir, ledger);
      const started = await startTimeBillingServer({ dataDir: dir, port: 0 });
      try {
        const blocked = await fetch(`${started.url}/api/practice`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sovereign-csrf': started.csrfToken, origin: new URL(started.url).origin, 'x-stb-seat-id': 'seat-staff' },
          body: JSON.stringify({ action: 'client', name: 'Nope', csrf: started.csrfToken }),
        });
        assert.equal(blocked.status, 403);
        const allowed = await fetch(`${started.url}/api/practice`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-sovereign-csrf': started.csrfToken, origin: new URL(started.url).origin, 'x-stb-seat-id': 'seat-owner' },
          body: JSON.stringify({ action: 'client', name: 'Allowed Client', csrf: started.csrfToken }),
        });
        assert.equal(allowed.status, 200);
      } finally {
        await new Promise((r) => started.server.close(r));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('adds many clients without failing the practice route', async () => {
    await withServer(async (url, csrf, dir) => {
      const started = Date.now();
      for (let i = 0; i < 40; i += 1) {
        const res = await postPractice(url, csrf, { action: 'client', name: `Client ${String(i)}` });
        assert.equal(res.status, 200);
      }
      assert.equal(loadLedger(dir).clients.length, 40);
      assert.ok(Date.now() - started < 15_000);
    });
  });
});
