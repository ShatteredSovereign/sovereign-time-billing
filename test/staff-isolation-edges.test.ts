import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  TimeBillingError,
  addClient,
  addEngagement,
  addStaff,
  addTimeEntry,
  approveAccessElevation,
  assignEngagementReviewer,
  createEmptyLedger,
  listElevationRequests,
  loadLedger,
  queryScopedRealization,
  queryScopedStaff,
  queryScopedTimeEntries,
  queryScopedWip,
  registerAccessSeat,
  requestAccessElevation,
  saveLedger,
  startTimeBillingServer,
} from '../src/index.ts';
import { tierForRole } from '../src/domain/access-policy.ts';

function code(fn: () => unknown, expected: string): void {
  assert.throws(fn, (e: unknown) => e instanceof TimeBillingError && e.code === expected);
}

function fixture() {
  const l = createEmptyLedger();
  for (const id of ['owner1', 'partner2', 'alice', 'bob', 'senior1']) {
    addStaff(l, { id, name: id, title: 'Staff', standardRateCents: 20000, costRateCents: 8000 });
  }
  addClient(l, { id: 'c1', name: 'Client' });
  addEngagement(l, { id: 'e1', clientId: 'c1', name: 'E1', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
  addEngagement(l, { id: 'e2', clientId: 'c1', name: 'E2', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
  addTimeEntry(l, { staffId: 'alice', engagementId: 'e1', date: '2026-03-01', minutes: 60, description: 'alice e1' });
  addTimeEntry(l, { staffId: 'bob', engagementId: 'e2', date: '2026-03-03', minutes: 30, description: 'bob e2' });
  registerAccessSeat(l, { seatId: 'seat-owner', staffId: 'owner1', role: 'owner' });
  registerAccessSeat(l, { seatId: 'seat-p2', staffId: 'partner2', role: 'partner', actorSeatId: 'seat-owner' });
  registerAccessSeat(l, { seatId: 'seat-alice', staffId: 'alice', role: 'preparer', actorSeatId: 'seat-owner' });
  registerAccessSeat(l, { seatId: 'seat-senior', staffId: 'senior1', role: 'senior', actorSeatId: 'seat-owner' });
  return l;
}

describe('staff isolation edge cases', () => {
  it('unknown roles fail closed to self tier; missing engagements and targets are not-found', () => {
    assert.equal(tierForRole('__proto__'), 'self');
    assert.equal(tierForRole('payroll_admin'), 'privileged');
    const l = fixture();
    code(() => queryScopedWip(l, { seatId: 'seat-owner', engagementId: 'missing' }), 'NOT_FOUND');
    code(() => queryScopedRealization(l, { seatId: 'seat-owner', engagementId: 'missing' }), 'NOT_FOUND');
    code(() => queryScopedStaff(l, { seatId: 'seat-senior', staffId: 'bob' }), 'ACCESS_DENIED');
    code(() => requestAccessElevation(l, { seatId: 'seat-alice', id: 'x1', scope: 'staff_timesheets', reason: 'r' }), 'INVALID_INPUT');
    code(() => requestAccessElevation(l, { seatId: 'seat-alice', id: 'x2', scope: 'staff_timesheets', targetStaffId: 'ghost', reason: 'r' }), 'NOT_FOUND');
    code(() => requestAccessElevation(l, { seatId: 'seat-alice', id: 'x3', scope: 'realization', engagementId: 'ghost', reason: 'r' }), 'NOT_FOUND');
    code(() => requestAccessElevation(l, { seatId: 'seat-alice', id: 'x4', scope: 'admin', reason: 'r' }), 'INVALID_INPUT');
    code(() => assignEngagementReviewer(l, { actorSeatId: 'seat-alice', engagementId: 'e1', staffId: 'senior1' }), 'ACCESS_DENIED');
    code(() => assignEngagementReviewer(l, { actorSeatId: 'seat-owner', engagementId: 'ghost', staffId: 'senior1' }), 'NOT_FOUND');
    code(() => assignEngagementReviewer(l, { actorSeatId: 'seat-owner', engagementId: 'e1', staffId: 'ghost' }), 'NOT_FOUND');
    assignEngagementReviewer(l, { actorSeatId: 'seat-owner', engagementId: 'e2', staffId: 'senior1' });
    assignEngagementReviewer(l, { actorSeatId: 'seat-owner', engagementId: 'e2', staffId: 'senior1' });
    assert.equal(l.engagementAssignments.length, 1);
    const senior = queryScopedTimeEntries(l, { seatId: 'seat-senior', engagementId: 'e2' });
    assert.deepEqual(senior.map((t) => t.staffId), ['bob']);
    assert.equal(Object.hasOwn(senior[0]!, 'costCents'), false);
  });

  it('partner cannot approve own elevation; engagement grant scopes visibility; invalid decision time rejected', () => {
    const l = fixture();
    requestAccessElevation(l, { seatId: 'seat-p2', id: 'p1', scope: 'compensation', reason: 'mine' });
    code(() => approveAccessElevation(l, { seatId: 'seat-p2', requestId: 'p1', grant: 'permanent' }), 'ACCESS_DENIED');
    requestAccessElevation(l, { seatId: 'seat-alice', id: 'a1', scope: 'staff_timesheets', targetStaffId: 'bob', engagementId: 'e2', reason: 'cover' });
    code(() => approveAccessElevation(l, { seatId: 'seat-owner', requestId: 'a1', grant: 'forever' }), 'INVALID_INPUT');
    code(() => approveAccessElevation(l, { seatId: 'seat-owner', requestId: 'a1', grant: '24h', nowIso: 'not-a-date' }), 'INVALID_INPUT');
    approveAccessElevation(l, { seatId: 'seat-owner', requestId: 'a1', grant: 'engagement' });
    const rows = queryScopedTimeEntries(l, { seatId: 'seat-alice', staffId: 'bob' });
    assert.deepEqual(rows.map((t) => t.engagementId), ['e2']);
    requestAccessElevation(l, { seatId: 'seat-senior', id: 's1', scope: 'staff_timesheets', targetStaffId: 'alice', reason: 'no engagement' });
    code(() => approveAccessElevation(l, { seatId: 'seat-owner', requestId: 's1', grant: 'engagement' }), 'INVALID_INPUT');
    const mine = listElevationRequests(l, { seatId: 'seat-alice' });
    assert.deepEqual(mine.map((r) => r.id), ['a1']);
    assert.equal(listElevationRequests(l, { seatId: 'seat-owner' }).length, 3);
  });

  it('HTTP maps conflict and invalid input, rejects oversized and non-object bodies', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-access-edge-'));
    try {
      saveLedger(dir, fixture());
      const { server, url } = await startTimeBillingServer({ dataDir: dir, port: 0 });
      try {
        const noSeat = await fetch(`${url}/api/access/time-entries`);
        assert.equal(noSeat.status, 403);
        const nf = await fetch(`${url}/api/access/wip?engagementId=missing`, { headers: { 'x-stb-seat-id': 'seat-owner' } });
        assert.equal(nf.status, 404);
        const body = JSON.stringify({ id: 'd1', scope: 'realization', reason: 'r' });
        const first = await fetch(`${url}/api/access/elevations`, { method: 'POST', headers: { 'x-stb-seat-id': 'seat-alice' }, body });
        assert.equal(first.status, 200);
        const dup = await fetch(`${url}/api/access/elevations`, { method: 'POST', headers: { 'x-stb-seat-id': 'seat-alice' }, body });
        assert.equal(dup.status, 409);
        const badScope = await fetch(`${url}/api/access/elevations`, {
          method: 'POST', headers: { 'x-stb-seat-id': 'seat-alice' }, body: JSON.stringify({ id: 'd2', scope: 'nope', reason: 'r' }),
        });
        assert.equal(badScope.status, 400);
        const arr = await fetch(`${url}/api/access/elevations`, { method: 'POST', headers: { 'x-stb-seat-id': 'seat-alice' }, body: '[1]' });
        assert.equal(arr.status, 400);
        const big = await fetch(`${url}/api/access/elevations`, {
          method: 'POST', headers: { 'x-stb-seat-id': 'seat-alice' }, body: JSON.stringify({ reason: 'x'.repeat(20_000) }),
        });
        assert.equal(big.status, 400);
        const proto = await fetch(`${url}/api/access/elevations`, {
          method: 'POST', headers: { 'x-stb-seat-id': 'seat-alice' }, body: '{"__proto__":{"x":1}}',
        });
        assert.equal(proto.status, 400);
        const dash = await fetch(`${url}/`, { headers: { 'x-stb-seat-id': 'seat-alice' } });
        assert.equal(dash.status, 200);
        const dashHtml = await dash.text();
        assert.ok(dashHtml.includes('You can see only your own time') && dashHtml.includes('alice e1') && !dashHtml.includes('bob e2'));
        const review = await fetch(`${url}/api/review-queue`, { headers: { 'x-stb-seat-id': 'seat-p2' } });
        assert.equal(review.status, 200);
      } finally {
        await new Promise((r) => server.close(r));
      }
      const saved = loadLedger(dir);
      assert.ok(saved.auditLog.some((e) => e.action === 'access:denied' && e.seatId === ''));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
