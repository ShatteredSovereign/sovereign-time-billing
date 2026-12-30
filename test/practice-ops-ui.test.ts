import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadLedger, saveLedger, startTimeBillingServer } from '../src/index.ts';
import { renderInvoiceHtml } from '../src/domain/invoice-html.ts';
import { readableLabel } from '../src/ui/practice-labels.ts';

const CLI_BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'cli', 'bin.ts');

async function postPractice(url: string, csrf: string, body: Record<string, unknown>, extra: Record<string, string> = {}): Promise<Response> {
  return fetch(`${url}/api/practice`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-sovereign-csrf': csrf, origin: new URL(url).origin, ...extra },
    body: JSON.stringify({ ...body, csrf }),
  });
}

function waitForClose(child: ReturnType<typeof spawn>): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('close', () => { resolve(); });
    if (child.exitCode !== null || child.signalCode !== null) resolve();
  });
}

async function stopUi(child: ReturnType<typeof spawn>): Promise<void> {
  const closed = waitForClose(child);
  if (child.exitCode === null && child.signalCode === null) child.kill();
  await closed;
}

function waitForUiUrl(child: ReturnType<typeof spawn>): Promise<string> {
  return new Promise((resolve, reject) => {
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      const match = /http:\/\/127\.0\.0\.1:\d+/.exec(chunk.toString('utf8'));
      if (match !== null) resolve(match[0]);
    });
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
    child.on('error', reject);
    child.on('exit', (code) => {
      reject(new Error(stderr.trim() || `UI exited before listening (${String(code)})`));
    });
  });
}

describe('Practice ops UI: firm, timers, write-downs, discounts, seats', () => {
  it('saves firm letterhead, discounts, write-downs, timers, and staff seats', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-ops-ui-'));
    const started = await startTimeBillingServer({ dataDir: dir, companyName: 'Standalone Practice', port: 0 });
    try {
      const post = (body: Record<string, unknown>) => postPractice(started.url, started.csrfToken, body);
      assert.equal((await post({ action: 'firm', legalName: 'Pelican Bayou CPAs LLP', dbaName: 'Pelican Bayou CPAs', ein: '12-3450100', line1: '100 Main St', city: 'Houma', state: 'LA', postalCode: '70360', country: 'US', phone: '985-555-0100', email: 'billing@pelican.test' })).status, 200);
      assert.equal((await post({ action: 'staff', name: 'Alex CPA', title: 'Partner', rate: '250.00', costRate: '95.00' })).status, 200);
      assert.equal((await post({ action: 'staff', name: 'Jamie Staff', title: 'Staff', rate: '150.00' })).status, 200);
      assert.equal((await post({ action: 'client', name: 'Gulf Coast Manufacturing' })).status, 200);
      const ledger = loadLedger(dir);
      assert.equal((await post({ action: 'engagement', clientId: ledger.clients[0]!.id, name: '2026 Audit', type: 'audit', year: '2026' })).status, 200);
      const ready = loadLedger(dir);
      assert.equal((await post({ action: 'time', staffId: ready.staff[0]!.id, engagementId: ready.engagements[0]!.id, date: '2026-03-01', hours: '2.50', description: 'Fieldwork', billable: true })).status, 200);
      assert.equal((await post({ action: 'benchmark', engagementId: ready.engagements[0]!.id, priorHours: '10', priorBilled: '2000.00', annualPct: '5', scopeStatus: 'same_scope' })).status, 200);
      assert.equal((await post({ action: 'write-down', engagementId: ready.engagements[0]!.id, date: '2026-03-02', amount: '25.00', reason: 'efficiency', memo: 'Learning curve' })).status, 200);
      const created = await fetch(`${started.url}/api/invoices`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': started.csrfToken, origin: new URL(started.url).origin },
        body: JSON.stringify({ engagementId: ready.engagements[0]!.id, issueDate: '2026-03-15', dueDate: '2026-04-14', discountKind: 'flat', discountValue: '25.00', discountReason: 'courtesy', csrf: started.csrfToken }),
      });
      assert.equal(created.status, 200);
      const createdBody = await created.json() as { invoice: { id: string; totalCents: number } };
      const invoice = createdBody.invoice;
      assert.equal(invoice.totalCents, 57500);
      const preview = await (await fetch(`${started.url}/api/invoice/${invoice.id}/html`)).text();
      assert.ok(preview.includes('Pelican Bayou CPAs') && preview.includes('100 Main St') && preview.includes('Date of service'));
      assert.ok(preview.includes('Fieldwork') && preview.includes('Client discount') && !preview.includes('Time (150m)') && !preview.includes('Status: draft'));
      assert.equal((await post({ action: 'timer-start', staffId: ready.staff[0]!.id, engagementId: ready.engagements[0]!.id, description: 'Review workpapers' })).status, 200);
      const timed = loadLedger(dir);
      const timer = timed.activeTimers[0]!;
      timed.activeTimers[0] = { ...timer, lastHeartbeatAt: '2026-03-01T10:00:00.000Z' };
      saveLedger(dir, timed);
      assert.equal((await post({ action: 'heartbeat', staffId: ready.staff[0]!.id })).status, 200);
      const idleHtml = await (await fetch(started.url)).text();
      assert.ok(idleHtml.includes('was idle for') && idleHtml.includes('What should happen to the idle time?'));
      const promptId = loadLedger(dir).pendingIdlePrompts.find((p) => p.status === 'pending')!.id;
      assert.equal((await post({ action: 'idle-resolve', promptId, idleAction: 'keep', reason: 'Still billable' })).status, 200);
      assert.equal((await post({ action: 'timer-stop', staffId: ready.staff[0]!.id })).status, 200);
      assert.equal((await post({ action: 'workbench-bill', engagementId: ready.engagements[0]!.id, amount: '500.00', reason: 'partner-discretion', memo: 'Target bill' })).status, 200);
      assert.equal((await post({ action: 'firm', legalName: 'Pelican Bayou CPAs LLP', ein: '**-***0100' })).status, 200);
      assert.equal(loadLedger(dir).firmProfile?.ein, '12-3450100');
      assert.ok(!(await (await fetch(started.url)).text()).includes('12-3450100'));
      assert.equal((await post({ action: 'seat', staffId: ready.staff[0]!.id, role: 'owner' })).status, 200);
      const ownerSeat = loadLedger(dir).accessSeats[0]!.seatId;
      assert.equal((await postPractice(started.url, started.csrfToken, { action: 'seat', staffId: ready.staff[1]!.id, role: 'staff' }, { 'x-stb-seat-id': ownerSeat })).status, 200);
      const staffSeat = loadLedger(dir).accessSeats.find((s) => s.role === 'staff')!.seatId;
      const staffView = await fetch(started.url, { headers: { 'x-stb-seat-id': staffSeat } });
      assert.equal(staffView.status, 200);
      const staffHtml = await staffView.text();
      assert.ok(staffHtml.includes('You can see only your own time') && !staffHtml.includes('$95.00'));
      const dash = await (await fetch(started.url, { headers: { cookie: `stb-seat=${ownerSeat}` } })).text();
      assert.ok(dash.includes('Jamie Staff') && dash.includes('A staff user gets the restricted view'));
      assert.ok(dash.includes('Target bill') || dash.includes('Write-down history'));
      assert.equal(readableLabel('trust-transfer'), 'Trust transfer');
      assert.equal(readableLabel('sub_threshold_noise'), 'Too short to bill');
    } finally {
      await new Promise((r) => started.server.close(r));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('renders a client invoice without raw type or minute codes', () => {
    const html = renderInvoiceHtml({
      id: 'inv-1', invoiceNumber: 'INV-2026-0001', clientId: 'c1', engagementId: 'e1', issueDate: '2026-03-15', dueDate: '2026-04-14',
      status: 'draft', lines: [{ kind: 'time', sourceId: 't1', description: 'Time (150m): Fieldwork', amountCents: 62500 }],
      subtotalCents: 62500, creditCents: 0, paidCents: 0, balanceCents: 62500, createdBySeatId: null, approvedBySeatId: null, idempotencyKey: 'k',
    }, { id: 'c1', name: 'Acme', email: '', taxId: '', active: true, createdAt: '2026-03-01T00:00:00.000Z' }, { name: 'Pelican Bayou CPAs', address: '100 Main St' });
    assert.ok(html.includes('Pelican Bayou CPAs') && html.includes('100 Main St') && html.includes('Fieldwork') && html.includes('Status: Draft'));
    assert.ok(!html.includes('Time (150m)') && !html.includes('Standalone Practice'));
  });
});

describe('Desktop launch persistence', () => {
  it('keeps records when launched as ui --no-open --port from the Data Folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-desktop-launch-'));
    const child = spawn(process.execPath, [CLI_BIN, 'ui', '--no-open', '--port', '0'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      const url = await waitForUiUrl(child);
      const html = await (await fetch(url)).text();
      const csrf = /csrf-token" content="([^"]+)"/.exec(html)?.[1] ?? '';
      const saved = await postPractice(url, csrf, { action: 'client', name: 'Desktop Client' });
      assert.equal(saved.status, 200);
      assert.equal(existsSync(join(dir, '.sovereign-time-billing', 'time-billing', 'ledger.json')), true);
      await stopUi(child);
      const again = spawn(process.execPath, [CLI_BIN, 'ui', '--no-open', '--port', '0'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
      try {
        const url2 = await waitForUiUrl(again);
        assert.ok((await (await fetch(url2)).text()).includes('Desktop Client'));
      } finally {
        await stopUi(again);
      }
    } finally {
      await stopUi(child);
      rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
    }
  });
});
