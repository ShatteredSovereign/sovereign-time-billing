import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli, type CliIo } from '../src/cli/main.ts';

function makeIo(): { io: CliIo; out: () => string; err: () => string } {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      stdout: (t) => { stdout += t; },
      stderr: (t) => { stderr += t; },
      facts: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv: [] },
      isStderrTty: false,
    },
    out: () => stdout,
    err: () => stderr,
  };
}

describe('practice CLI: retainers, analytics exports, and three-way trust recon', () => {
  it('runs retainer, evergreen, progress, analytics, and balanced trust reconcile commands', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-practice-'));
    try {
      const exec = async (argv: string[]) => {
        const cap = makeIo();
        const code = await runCli([...argv, '--data-dir', dir], cap.io);
        return { code, out: cap.out(), err: cap.err() };
      };
      assert.equal((await exec(['init'])).code, 0);
      assert.equal((await exec(['client', 'add', '--id', 'c1', '--name', 'Acme'])).code, 0);
      assert.equal((await exec(['staff', 'add', '--id', 's1', '--name', 'Lee', '--rate', '200', '--cost-rate', '80'])).code, 0);
      assert.equal((await exec(['engagement', 'add', '--id', 'e1', '--client', 'c1', '--name', 'Books', '--type', 'bookkeeping', '--model', 'fixed-fee', '--fixed-fee', '1200', '--year', '2026'])).code, 0);
      assert.equal((await exec(['retainer', 'add', '--id', 'r1', '--client', 'c1', '--engagement', 'e1', '--kind', 'retainer', '--cadence', 'monthly', '--amount', '500', '--date', '2026-03-01'])).code, 0);
      assert.equal((await exec(['retainer', 'list'])).code, 0);
      const billed = await exec(['retainer', 'bill', '--as-of', '2026-03-01', '--due', '2026-03-15']);
      assert.equal(billed.code, 0);
      assert.equal((await exec(['retainer', 'status', '--id', 'r1', '--status', 'paused'])).code, 0);
      assert.equal((await exec(['progress', 'budget', '--engagement', 'e1', '--budget', '1200', '--minutes', '400'])).code, 0);
      assert.equal((await exec(['progress', 'status', '--engagement', 'e1'])).code, 0);
      assert.equal((await exec(['evergreen', 'add', '--id', 'eg1', '--client', 'c1', '--engagement', 'e1', '--floor', '800', '--replenish-to', '1500'])).code, 0);
      assert.equal((await exec(['trust', 'deposit', '--client', 'c1', '--date', '2026-03-01', '--amount', '100', '--ref', 'SEED'])).code, 0);
      const scanned = await exec(['evergreen', 'scan', '--as-of', '2026-03-02']);
      assert.equal(scanned.code, 0);
      const requests = JSON.parse(scanned.out) as { id: string }[];
      assert.equal(requests.length, 1);
      assert.equal((await exec(['evergreen', 'invoice', '--id', requests[0]!.id, '--date', '2026-03-02', '--due', '2026-03-16'])).code, 0);
      assert.equal((await exec(['evergreen', 'fulfill', '--id', requests[0]!.id, '--date', '2026-03-03', '--ref', 'RP1'])).code, 0);
      assert.equal((await exec(['evergreen', 'list'])).code, 0);
      assert.equal((await exec(['evergreen', 'requests'])).code, 0);
      assert.equal((await exec(['time', 'add', '--staff', 's1', '--engagement', 'e1', '--date', '2026-03-03', '--minutes', '60', '--desc', 'Close'])).code, 0);
      const analytics = await exec(['analytics', '--as-of', '2026-03-31']);
      assert.equal(analytics.code, 0);
      assert.ok(analytics.out.includes('firmUtilizationBps'));
      const csv = await exec(['analytics', '--as-of', '2026-03-31', '--csv']);
      assert.equal(csv.code, 0);
      assert.ok(csv.out.includes('wip-aging'));
      const html = await exec(['analytics', '--as-of', '2026-03-31', '--html']);
      assert.equal(html.code, 0);
      assert.ok(html.out.includes('Firm Utilization'));
      const bal = await exec(['trust', 'balance', '--client', 'c1']);
      const balanceCents = (JSON.parse(bal.out) as { balanceCents: number }).balanceCents;
      const dollars = `${Math.floor(balanceCents / 100)}.${String(balanceCents % 100).padStart(2, '0')}`;
      assert.equal((await exec(['trust', 'statement', '--id', 'st1', '--date', '2026-03-31', '--balance', dollars])).code, 0);
      const recon = await exec(['trust', 'reconcile', '--id', 'st1']);
      assert.equal(recon.code, 0);
      assert.ok(recon.out.includes('"balanced": true'));
      const reconCsv = await exec(['trust', 'reconcile', '--id', 'st1', '--csv']);
      assert.equal(reconCsv.code, 0);
      const reconHtml = await exec(['trust', 'reconcile', '--id', 'st1', '--html']);
      assert.equal(reconHtml.code, 0);
      assert.ok(reconHtml.out.includes('IN BALANCE'));
      assert.equal((await exec(['trust', 'statement', '--id', 'st-bad', '--date', '2026-03-31', '--balance', '1'])).code, 0);
      const bad = await exec(['trust', 'reconcile', '--id', 'st-bad']);
      assert.equal(bad.code, 1);
      assert.ok(bad.err.includes('TRUST_OUT_OF_BALANCE'));
      assert.equal((await exec(['retainer', 'bad'])).code, 1);
      assert.equal((await exec(['evergreen', 'bad'])).code, 1);
      assert.equal((await exec(['progress', 'bad'])).code, 1);
      assert.equal((await exec(['analytics', '--as-of', 'not-a-date'])).code, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps firm analytics and trust reconcile behind privileged seats once isolation is enabled', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-practice-acl-'));
    try {
      const exec = async (argv: string[]) => {
        const cap = makeIo();
        const code = await runCli([...argv, '--data-dir', dir], cap.io);
        return { code, out: cap.out(), err: cap.err() };
      };
      assert.equal((await exec(['init'])).code, 0);
      assert.equal((await exec(['staff', 'add', '--id', 'own', '--name', 'Owner', '--rate', '300'])).code, 0);
      assert.equal((await exec(['staff', 'add', '--id', 'stf', '--name', 'Staff', '--rate', '150'])).code, 0);
      assert.equal((await exec(['client', 'add', '--id', 'c1', '--name', 'Acme'])).code, 0);
      assert.equal((await exec(['access', 'seat-add', '--id', 'seat-owner', '--staff', 'own', '--role', 'owner'])).code, 0);
      assert.equal((await exec(['access', 'seat-add', '--id', 'seat-staff', '--staff', 'stf', '--role', 'staff', '--seat', 'seat-owner'])).code, 0);
      assert.equal((await exec(['trust', 'deposit', '--client', 'c1', '--date', '2026-03-01', '--amount', '100', '--ref', 'D'])).code, 0);
      assert.equal((await exec(['trust', 'statement', '--id', 'st1', '--date', '2026-03-31', '--balance', '100'])).code, 0);
      assert.equal((await exec(['analytics', '--as-of', '2026-03-31'])).code, 1);
      assert.equal((await exec(['analytics', '--as-of', '2026-03-31', '--seat', 'seat-staff'])).code, 1);
      assert.equal((await exec(['analytics', '--as-of', '2026-03-31', '--seat', 'seat-owner'])).code, 0);
      assert.equal((await exec(['trust', 'reconcile', '--id', 'st1', '--seat', 'seat-staff'])).code, 1);
      assert.equal((await exec(['trust', 'reconcile', '--id', 'st1', '--seat', 'seat-owner'])).code, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
