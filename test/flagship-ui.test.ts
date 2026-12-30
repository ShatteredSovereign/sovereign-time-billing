import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { describe, it } from 'node:test';
import {
  addClient,
  addEngagement,
  addStaff,
  addTimeEntry,
  createEmptyLedger,
  interruptActiveWork,
  registerAccessSeat,
  saveLedger,
  setEngagementBenchmark,
  startTimeBillingServer,
  startTimer,
  type TimeBillingLedger,
} from '../src/index.ts';
import { renderClientScript, THEME_BOOT_SCRIPT } from '../src/ui/client-script.ts';
import { renderAuditIndicator } from '../src/ui/isolation-panel.ts';
import { renderDashboardHtml } from '../src/ui/render.ts';

function populated(): TimeBillingLedger {
  const l = createEmptyLedger();
  addStaff(l, { id: 'owner1', name: 'Owner <One>', title: 'Partner', standardRateCents: 30000, costRateCents: 9000 });
  addStaff(l, { id: 's2', name: 'Jamie', title: 'Staff', standardRateCents: 15000, costRateCents: 6000 });
  addClient(l, { id: 'c1', name: 'Gulf & Coast' });
  addEngagement(l, { id: 'e1', clientId: 'c1', name: '2026 Audit', type: 'audit', billingModel: 'hourly', taxYear: 2026 });
  addEngagement(l, { id: 'e2', clientId: 'c1', name: '2026 Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
  addTimeEntry(l, { staffId: 'owner1', engagementId: 'e1', date: '2026-03-01', minutes: 120, description: 'Fieldwork' });
  setEngagementBenchmark(l, { engagementId: 'e1', priorYearMinutes: 3000, priorYearBilledCents: 1_200_000, annualAdjustmentPct: 5, scopeStatus: 'scope_expanded', scopeChangeNote: 'Inventory <obs>' });
  startTimer(l, { staffId: 's2', engagementId: 'e1', description: 'Testing' });
  interruptActiveWork(l, { staffId: 's2', engagementId: 'e2', description: 'Urgent tax question' });
  return l;
}

describe('Flagship UI: themes, Ctrl+K palette, showcase panels, replayable tutorial', () => {
  it('renders the flagship shell with crown, theme toggle, Ctrl+K palette, and Replay Tutorial', () => {
    const html = renderDashboardHtml(populated(), '2026-03-31', 'Demo Firm');
    for (const needle of ['sov-emblem', 'data-theme="dark"', 'id="theme-toggle"', 'id="cmd-palette"', 'id="replay-tutorial"', 'Replay Tutorial', 'Ctrl+K', '[data-theme="light"]', 'tabular-nums', "localStorage.getItem('sov-theme')", 'sov-time-billing-tutorial']) {
      assert.ok(html.includes(needle), `missing ${needle}`);
    }
    assert.ok(html.includes(THEME_BOOT_SCRIPT));
    assert.equal(html.split('<script>').length - 1, 6); // theme boot, client script, license, invoices, practice forms, Support Info copy
  });

  it('showcases the timeline, owner WIP workbench, and staff isolation with workstation audit log', () => {
    const html = renderDashboardHtml(populated(), '2026-03-31');
    assert.ok(html.includes('id="timeline"') && html.includes('Suspended Timer (interrupted)'));
    assert.ok(html.includes('Jamie') && html.includes('Live &amp; Suspended Capture'));
    assert.ok(html.includes('$12,000.00') && html.includes('5.00%') && html.includes('$12,600.00'));
    assert.ok(html.includes('scope expanded') && html.includes('Inventory &lt;obs&gt;'));
    assert.ok(html.includes('Commercial Client Discounts') && html.includes('WIP Write-Ups / Write-Downs'));
    assert.ok(html.includes('2 staff on the roster') && html.includes('No sign-in seats have been set up yet'));
    assert.ok(html.includes('Change history (tamper-evident): verified'));
    assert.ok(html.includes('License &amp; Updates') && html.includes('Activate Offline'));
  });

  it('renders empty-state rows and enforced isolation with anomaly flags', () => {
    const empty = renderDashboardHtml(createEmptyLedger(), '2026-03-31');
    for (const needle of ['No active capture.', 'No time recorded yet.', 'No engagements yet.', 'Audit log is empty.']) assert.ok(empty.includes(needle), needle);
    const l = populated();
    registerAccessSeat(l, { seatId: 'seat-owner', staffId: 'owner1', role: 'owner' });
    registerAccessSeat(l, { seatId: 'seat-s2', staffId: 's2', role: 'staff', actorSeatId: 'seat-owner' });
    const html = renderDashboardHtml(l, '2026-03-31');
    assert.ok(html.includes('Isolation enforced') && html.includes('2 active seats · 1 privileged'));
    assert.ok(html.includes('Owner &lt;One&gt;'));
    assert.ok(!html.includes('Owner <One>'));
  });

  it('marks a broken audit chain in the header indicator', () => {
    const l = populated();
    const first = l.auditLog[0];
    assert.ok(first !== undefined);
    l.auditLog[0] = { ...first, action: 'tampered' };
    assert.ok(renderAuditIndicator(l).includes('Change history (tamper-evident): needs attention'));
  });

  it('rejects unsafe tutorial storage keys before embedding them in script', () => {
    assert.throws(() => renderClientScript("x'</script>"), /Invalid tutorial storage key/);
    assert.throws(() => renderClientScript(''), /Invalid tutorial storage key/);
    const js = renderClientScript('sov-ok-key');
    assert.ok(js.includes("var tourKey = 'sov-ok-key';"));
    assert.doesNotThrow(() => new Script(js));
  });

  it('escapes hostile company names and keeps the dashboard seat-gated', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-flagship-'));
    try {
      const l = populated();
      saveLedger(dir, l);
      const { server, url } = await startTimeBillingServer({ dataDir: dir, companyName: '<img src=x onerror=alert(1)>', port: 0 });
      try {
        const html = await (await fetch(url)).text();
        assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
        assert.ok(!html.includes('<img src=x'));
        saveLedger(dir, (() => { registerAccessSeat(l, { seatId: 'seat-owner', staffId: 'owner1', role: 'owner' }); registerAccessSeat(l, { seatId: 'seat-s2', staffId: 's2', role: 'staff', actorSeatId: 'seat-owner' }); return l; })());
        const staffView = await fetch(url, { headers: { 'x-stb-seat-id': 'seat-s2' } });
        assert.equal(staffView.status, 200);
        assert.ok((await staffView.text()).includes('You can see only your own time'));
        assert.equal((await fetch(url, { headers: { 'x-stb-seat-id': 'seat-owner' } })).status, 200);
        assert.ok((await (await fetch(url)).text()).includes('Choose who is using this computer'));
      } finally {
        await new Promise((r) => server.close(r));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
