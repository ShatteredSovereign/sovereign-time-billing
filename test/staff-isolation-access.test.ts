import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  TimeBillingError,
  activeGrants,
  addClient,
  addEngagement,
  addStaff,
  addTimeEntry,
  appendAuditEvent,
  approveAccessElevation,
  assignEngagementReviewer,
  createEmptyLedger,
  denyAccessElevation,
  detectAccessAnomalies,
  endAccessSession,
  loadLedger,
  queryScopedRealization,
  queryScopedStaff,
  queryScopedStaffMetrics,
  queryScopedTimeEntries,
  queryScopedWip,
  registerAccessSeat,
  requestAccessElevation,
  sanitizeWorkstation,
  saveLedger,
  startTimeBillingServer,
  verifyAuditChain,
} from '../src/index.ts';
import { runCli } from '../src/cli/main.ts';

function denied(fn: () => unknown): void {
  assert.throws(fn, (e: unknown) => e instanceof TimeBillingError && e.code === 'ACCESS_DENIED');
}

function fixture() {
  const l = createEmptyLedger();
  for (const id of ['owner1', 'alice', 'bob', 'rev']) {
    addStaff(l, { id, name: id, title: 'Staff', standardRateCents: 20000, costRateCents: 8000 });
  }
  addClient(l, { id: 'c1', name: 'Client' });
  addEngagement(l, { id: 'e1', clientId: 'c1', name: 'E1', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
  addEngagement(l, { id: 'e2', clientId: 'c1', name: 'E2', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
  addTimeEntry(l, { staffId: 'alice', engagementId: 'e1', date: '2026-03-01', minutes: 60, description: 'alice e1' });
  addTimeEntry(l, { staffId: 'bob', engagementId: 'e1', date: '2026-03-02', minutes: 90, description: 'bob e1' });
  addTimeEntry(l, { staffId: 'bob', engagementId: 'e2', date: '2026-03-03', minutes: 30, description: 'bob e2' });
  registerAccessSeat(l, { seatId: 'seat-owner', staffId: 'owner1', role: 'owner' });
  registerAccessSeat(l, { seatId: 'seat-alice', staffId: 'alice', role: 'staff', actorSeatId: 'seat-owner' });
  registerAccessSeat(l, { seatId: 'seat-bob', staffId: 'bob', role: 'bookkeeper', actorSeatId: 'seat-owner' });
  registerAccessSeat(l, { seatId: 'seat-rev', staffId: 'rev', role: 'reviewer', actorSeatId: 'seat-owner' });
  assignEngagementReviewer(l, { actorSeatId: 'seat-owner', engagementId: 'e1', staffId: 'rev' });
  return l;
}

function hasComp(row: object): boolean {
  return ['costRateCents', 'costCents', 'costRateCentsPerHour', 'effectiveCostRateCents'].some((k) => Object.hasOwn(row, k));
}

describe('staff isolation', () => {
  it('staff sees only own entries and own cost; cross-staff query denied and audited with workstation', () => {
    const l = fixture();
    const own = queryScopedTimeEntries(l, { seatId: 'seat-alice', workstation: 'PC-07' });
    assert.deepEqual(own.map((t) => t.staffId), ['alice']);
    assert.equal(hasComp(own[0]!), true);
    denied(() => queryScopedTimeEntries(l, { seatId: 'seat-alice', staffId: 'bob', workstation: 'PC-07' }));
    const last = l.auditLog[l.auditLog.length - 1]!;
    assert.equal(last.action, 'access:denied');
    assert.equal(last.workstation, 'PC-07');
    assert.equal(last.targetStaffId, 'bob');
    assert.equal(last.actorStaffId, 'alice');
    assert.equal(verifyAuditChain(l), true);
    denied(() => queryScopedTimeEntries(l, { seatId: 'nope' }));
    denied(() => queryScopedStaff(l, { seatId: 'seat-bob', staffId: 'alice' }));
    const staff = queryScopedStaff(l, { seatId: 'seat-bob' });
    assert.deepEqual(staff.map((s) => s.id), ['bob']);
  });

  it('reviewer sees team hours on assigned engagements with compensation stripped', () => {
    const l = fixture();
    const rows = queryScopedTimeEntries(l, { seatId: 'seat-rev' });
    assert.deepEqual(rows.map((t) => t.description).sort(), ['alice e1', 'bob e1']);
    for (const r of rows) assert.equal(hasComp(r), false);
    assert.ok(!JSON.stringify(rows).includes('costCents'));
    denied(() => queryScopedTimeEntries(l, { seatId: 'seat-rev', engagementId: 'e2', staffId: 'bob' }));
    const staff = queryScopedStaff(l, { seatId: 'seat-rev' });
    assert.ok(staff.length >= 2);
    for (const s of staff) assert.equal(Object.hasOwn(s, 'costRateCents'), false);
    const metrics = queryScopedStaffMetrics(l, { seatId: 'seat-alice' });
    assert.deepEqual(metrics.map((m) => m.staffId), ['alice']);
    denied(() => queryScopedStaffMetrics(l, { seatId: 'seat-alice', staffId: 'bob' }));
  });

  it('owner sees firm-wide entries, cost rates, and realization; staff realization denied', () => {
    const l = fixture();
    const rows = queryScopedTimeEntries(l, { seatId: 'seat-owner', export: true });
    assert.equal(rows.length, 3);
    assert.equal(hasComp(rows[0]!), true);
    assert.equal(l.auditLog[l.auditLog.length - 1]!.action, 'access:export');
    const staff = queryScopedStaff(l, { seatId: 'seat-owner' });
    assert.equal(staff.length, 4);
    assert.equal(Object.hasOwn(staff[0]!, 'costRateCents'), true);
    const real = queryScopedRealization(l, { seatId: 'seat-owner' });
    assert.equal(typeof real.standardWipCents, 'number');
    denied(() => queryScopedRealization(l, { seatId: 'seat-alice' }));
    denied(() => queryScopedRealization(l, { seatId: 'seat-rev' }));
    const wipStaff = queryScopedWip(l, { seatId: 'seat-alice' });
    assert.ok(wipStaff.every((w) => w.engagementId === 'e1'));
    const wipOwner = queryScopedWip(l, { seatId: 'seat-owner' });
    assert.equal(wipOwner.length, 2);
    const wipRev = queryScopedWip(l, { seatId: 'seat-rev' });
    assert.ok(wipRev.every((w) => w.unbilledCostCents === undefined));
  });

  it('elevation request, approval grants, expiry, denial, session end, self-approval blocked', () => {
    const l = fixture();
    requestAccessElevation(l, { seatId: 'seat-alice', id: 'r1', scope: 'staff_timesheets', targetStaffId: 'bob', reason: 'coverage' });
    denied(() => approveAccessElevation(l, { seatId: 'seat-alice', requestId: 'r1', grant: 'permanent' }));
    const ok = approveAccessElevation(l, { seatId: 'seat-owner', requestId: 'r1', grant: 'permanent' });
    assert.equal(ok.status, 'approved');
    const bobRows = queryScopedTimeEntries(l, { seatId: 'seat-alice', staffId: 'bob' });
    assert.equal(bobRows.length, 2);
    assert.throws(() => approveAccessElevation(l, { seatId: 'seat-owner', requestId: 'r1', grant: 'permanent' }), (e: unknown) => e instanceof TimeBillingError && e.code === 'STATE_CONFLICT');

    requestAccessElevation(l, { seatId: 'seat-bob', id: 'r2', scope: 'realization', reason: 'review' });
    approveAccessElevation(l, { seatId: 'seat-owner', requestId: 'r2', grant: '24h' });
    assert.equal(queryScopedRealization(l, { seatId: 'seat-bob' }).engagementId, null);
    assert.equal(activeGrants(l, 'seat-bob', Date.now() + 25 * 3_600_000).length, 0);

    requestAccessElevation(l, { seatId: 'seat-rev', id: 'r3', scope: 'compensation', reason: 'cost review' });
    approveAccessElevation(l, { seatId: 'seat-owner', requestId: 'r3', grant: 'session' });
    const revRows = queryScopedTimeEntries(l, { seatId: 'seat-rev' });
    assert.equal(hasComp(revRows[0]!), true);
    assert.equal(endAccessSession(l, { seatId: 'seat-rev' }), 1);
    assert.equal(hasComp(queryScopedTimeEntries(l, { seatId: 'seat-rev' })[0]!), false);

    requestAccessElevation(l, { seatId: 'seat-bob', id: 'r4', scope: 'staff_timesheets', targetStaffId: 'alice', engagementId: 'e1', reason: 'x' });
    assert.equal(denyAccessElevation(l, { seatId: 'seat-owner', requestId: 'r4' }).status, 'denied');
    denied(() => queryScopedTimeEntries(l, { seatId: 'seat-bob', staffId: 'alice' }));
    assert.throws(() => approveAccessElevation(l, { seatId: 'seat-owner', requestId: 'missing', grant: '24h' }), (e: unknown) => e instanceof TimeBillingError && e.code === 'NOT_FOUND');
    assert.equal(verifyAuditChain(l), true);
  });

  it('detects snooping anomalies and keeps legacy chain valid; sanitizes workstation', () => {
    const l = fixture();
    appendAuditEvent(l, 'legacy:event', null, 'x');
    for (let i = 0; i < 3; i += 1) {
      denied(() => queryScopedTimeEntries(l, { seatId: 'seat-alice', staffId: 'bob', workstation: i === 0 ? 'PC|1' : 'PC-2\u200b' }));
    }
    const flags = detectAccessAnomalies(l);
    assert.ok(flags.some((f) => f.kind === 'cross_staff_snooping' && f.seatId === 'seat-alice'));
    assert.ok(flags.some((f) => f.kind === 'repeated_denied'));
    assert.equal(verifyAuditChain(l), true);
    const tampered = structuredClone(l);
    const idx = tampered.auditLog.findIndex((r) => r.action === 'access:denied');
    const row = tampered.auditLog[idx]! ;
    tampered.auditLog[idx] = { ...row, workstation: 'OTHER-PC' };
    assert.equal(verifyAuditChain(tampered), false);
    assert.equal(sanitizeWorkstation('\u202ePC 9'), 'PC-9');
    assert.equal(sanitizeWorkstation('|||'), 'unknown-workstation');
    assert.ok(sanitizeWorkstation(hostname()).length > 0);
    assert.equal(detectAccessAnomalies(l, Number.NaN).length >= 1, true);
  });

  it('seat registration rules fail closed', () => {
    const l = createEmptyLedger();
    addStaff(l, { id: 'a', name: 'A', title: 'T', standardRateCents: 1, costRateCents: 1 });
    assert.throws(() => registerAccessSeat(l, { seatId: 's', staffId: 'a', role: 'staff' }), (e: unknown) => e instanceof TimeBillingError && e.code === 'ACCESS_DENIED');
    assert.throws(() => registerAccessSeat(l, { seatId: 's', staffId: 'a', role: 'root' }), (e: unknown) => e instanceof TimeBillingError && e.code === 'INVALID_INPUT');
    assert.throws(() => registerAccessSeat(l, { seatId: 's', staffId: 'zz', role: 'owner' }), (e: unknown) => e instanceof TimeBillingError && e.code === 'NOT_FOUND');
    registerAccessSeat(l, { seatId: 's', staffId: 'a', role: 'partner' });
    assert.throws(() => registerAccessSeat(l, { seatId: 's', staffId: 'a', role: 'partner', actorSeatId: 's' }), (e: unknown) => e instanceof TimeBillingError && e.code === 'STATE_CONFLICT');
  });
});

describe('staff isolation surfaces', () => {
  it('HTTP routes enforce seat header and persist denied audit', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-access-'));
    try {
      const l = fixture();
      saveLedger(dir, l);
      const { server, url } = await startTimeBillingServer({ dataDir: dir, port: 0 });
      try {
        const own = await fetch(`${url}/api/access/time-entries`, { headers: { 'x-stb-seat-id': 'seat-alice' } });
        assert.equal(own.status, 200);
        assert.equal(((await own.json()) as { staffId: string }[]).length, 1);
        const cross = await fetch(`${url}/api/access/time-entries?staffId=bob`, { headers: { 'x-stb-seat-id': 'seat-alice', 'x-stb-workstation': 'PC-3' } });
        assert.equal(cross.status, 403);
        assert.equal(((await cross.json()) as { error: string }).error, 'ACCESS_DENIED');
        const anon = await fetch(`${url}/api/summary`);
        assert.equal(anon.status, 403);
        const ownerSum = await fetch(`${url}/api/summary`, { headers: { 'x-stb-seat-id': 'seat-owner' } });
        assert.equal(ownerSum.status, 200);
        const rev = await fetch(`${url}/api/access/staff`, { headers: { 'x-stb-seat-id': 'seat-rev' } });
        assert.ok(!(await rev.text()).includes('costRateCents'));
        const reqRes = await fetch(`${url}/api/access/elevations`, {
          method: 'POST', headers: { 'x-stb-seat-id': 'seat-alice', 'content-type': 'application/json' },
          body: JSON.stringify({ id: 'h1', scope: 'realization', reason: 'need it' }),
        });
        assert.equal(reqRes.status, 200);
        const staffApprove = await fetch(`${url}/api/access/elevations/h1/approve`, {
          method: 'POST', headers: { 'x-stb-seat-id': 'seat-bob' }, body: JSON.stringify({ grant: '24h' }),
        });
        assert.equal(staffApprove.status, 403);
        const appr = await fetch(`${url}/api/access/elevations/h1/approve`, {
          method: 'POST', headers: { 'x-stb-seat-id': 'seat-owner' }, body: JSON.stringify({ grant: 'permanent' }),
        });
        assert.equal(appr.status, 200);
        const real = await fetch(`${url}/api/access/realization`, { headers: { 'x-stb-seat-id': 'seat-alice' } });
        assert.equal(real.status, 200);
        const anomalies = await fetch(`${url}/api/access/anomalies`, { headers: { 'x-stb-seat-id': 'seat-owner' } });
        assert.equal(anomalies.status, 200);
        assert.ok(((await anomalies.json()) as unknown[]).length >= 1);
        const staffAnom = await fetch(`${url}/api/access/anomalies`, { headers: { 'x-stb-seat-id': 'seat-alice' } });
        assert.equal(staffAnom.status, 403);
        const missing = await fetch(`${url}/api/access/nope`, { headers: { 'x-stb-seat-id': 'seat-owner' } });
        assert.equal(missing.status, 404);
        const bad = await fetch(`${url}/api/access/elevations`, { method: 'POST', headers: { 'x-stb-seat-id': 'seat-alice' }, body: '{bad' });
        assert.equal(bad.status, 400);
        const deny = await fetch(`${url}/api/access/elevations`, {
          method: 'POST', headers: { 'x-stb-seat-id': 'seat-bob' }, body: JSON.stringify({ id: 'h2', scope: 'realization', reason: 'why' }),
        });
        assert.equal(deny.status, 200);
        const deniedRes = await fetch(`${url}/api/access/elevations/h2/deny`, { method: 'POST', headers: { 'x-stb-seat-id': 'seat-owner' }, body: '' });
        assert.equal(deniedRes.status, 200);
        const end = await fetch(`${url}/api/access/session-end`, { method: 'POST', headers: { 'x-stb-seat-id': 'seat-alice' }, body: '[]' });
        assert.equal(end.status, 400);
        const endOk = await fetch(`${url}/api/access/session-end`, { method: 'POST', headers: { 'x-stb-seat-id': 'seat-alice' }, body: '{}' });
        assert.equal(endOk.status, 200);
        const postMissing = await fetch(`${url}/api/access/unknown`, { method: 'POST', body: '{}' });
        assert.equal(postMissing.status, 404);
        const list = await fetch(`${url}/api/access/elevations`, { headers: { 'x-stb-seat-id': 'seat-alice' } });
        assert.equal(list.status, 200);
        const metrics = await fetch(`${url}/api/access/staff-metrics`, { headers: { 'x-stb-seat-id': 'seat-owner' } });
        assert.equal(metrics.status, 200);
        const wip = await fetch(`${url}/api/access/wip?mode=export`, { headers: { 'x-stb-seat-id': 'seat-owner' } });
        assert.equal(wip.status, 200);
      } finally {
        await new Promise((r) => server.close(r));
      }
      const reloaded = loadLedger(dir);
      assert.ok(reloaded.auditLog.some((e) => e.action === 'access:denied' && e.workstation === 'PC-3'));
      assert.equal(verifyAuditChain(reloaded), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('CLI access commands and legacy list scoping', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-cli-access-'));
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stdout: (t: string) => { out.push(t); }, stderr: (t: string) => { err.push(t); },
      facts: { env: {}, stdoutIsTty: false, stdinIsTty: false, argv: [] }, isStderrTty: false,
    };
    const run = (args: string[]) => runCli([...args, '--data-dir', dir], io);
    try {
      assert.equal(await run(['init']), 0);
      for (const id of ['owner1', 'alice', 'bob']) {
        assert.equal(await run(['staff', 'add', '--id', id, '--name', id, '--rate', '100', '--cost-rate', '40']), 0);
      }
      assert.equal(await run(['client', 'add', '--id', 'c1', '--name', 'C']), 0);
      assert.equal(await run(['engagement', 'add', '--id', 'e1', '--client', 'c1', '--name', 'E']), 0);
      assert.equal(await run(['time', 'add', '--staff', 'alice', '--engagement', 'e1', '--minutes', '60', '--desc', 'a']), 0);
      assert.equal(await run(['time', 'add', '--staff', 'bob', '--engagement', 'e1', '--minutes', '60', '--desc', 'b']), 0);
      assert.equal(await run(['time', 'list']), 0);
      assert.equal(await run(['access', 'seat-add', '--id', 'seat-owner', '--staff', 'owner1', '--role', 'owner']), 0);
      assert.equal(await run(['access', 'seat-add', '--id', 'seat-alice', '--staff', 'alice', '--role', 'staff', '--seat', 'seat-owner']), 0);
      assert.equal(await run(['access', 'seat-add', '--id', 'seat-bob', '--staff', 'bob', '--role', 'bookkeeper', '--seat', 'seat-owner']), 0);
      out.length = 0;
      assert.equal(await run(['time', 'list', '--seat', 'seat-alice']), 0);
      const listed = JSON.parse(out.join('')) as { staffId: string }[];
      assert.deepEqual(listed.map((t) => t.staffId), ['alice']);
      assert.equal(await run(['time', 'list']), 1);
      assert.equal(await run(['staff', 'list', '--seat', 'seat-alice']), 0);
      assert.equal(await run(['wip', 'staff', '--seat', 'seat-owner']), 0);
      assert.equal(await run(['access', 'time', '--seat', 'seat-alice', '--staff', 'bob']), 1);
      assert.match(err.join(''), /ACCESS_DENIED/);
      assert.equal(await run(['access', 'request', '--seat', 'seat-alice', '--id', 'q1', '--scope', 'staff_timesheets', '--target-staff', 'bob', '--reason', 'cover']), 0);
      assert.equal(await run(['access', 'approve', '--seat', 'seat-owner', '--id', 'q1', '--grant', '24h']), 0);
      assert.equal(await run(['access', 'time', '--seat', 'seat-alice', '--staff', 'bob', '--export']), 0);
      assert.equal(await run(['access', 'requests', '--seat', 'seat-owner']), 0);
      assert.equal(await run(['access', 'anomalies', '--seat', 'seat-owner']), 0);
      assert.equal(await run(['access', 'seats', '--seat', 'seat-owner']), 0);
      assert.equal(await run(['access', 'realization', '--seat', 'seat-owner']), 0);
      assert.equal(await run(['access', 'wip', '--seat', 'seat-alice']), 0);
      assert.equal(await run(['access', 'metrics', '--seat', 'seat-alice']), 0);
      assert.equal(await run(['access', 'staff', '--seat', 'seat-alice']), 0);
      assert.equal(await run(['access', 'session-end', '--seat', 'seat-alice']), 0);
      assert.equal(await run(['access', 'assign', '--seat', 'seat-owner', '--engagement', 'e1', '--staff', 'bob']), 0);
      assert.equal(await run(['access', 'request', '--seat', 'seat-bob', '--id', 'q2', '--scope', 'realization', '--reason', 'r']), 0);
      assert.equal(await run(['access', 'deny', '--seat', 'seat-owner', '--id', 'q2']), 0);
      assert.equal(await run(['access', 'bogus']), 1);
      const saved = loadLedger(join(dir, 'time-billing'));
      assert.ok(saved.auditLog.some((e) => e.action === 'access:denied'));
      assert.equal(verifyAuditChain(saved), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
