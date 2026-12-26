/**
 * End-to-end standalone smoke test: runs built CLI (dist/cli/bin.js) against a fresh user-chosen data folder,
 * verifies sovereign.module.v1 manifest export, exercises client -> staff -> engagement -> time -> invoice -> trust -> GL sync,
 * and starts the standalone local Web UI on 127.0.0.1.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TIME_BILLING_MANIFEST, startTimeBillingServer } from '../dist/index.js';

const dir = mkdtempSync(join(tmpdir(), 'stb-smoke-'));
try {
  assert.equal(TIME_BILLING_MANIFEST.contract, 'sovereign.module.v1');
  assert.equal(TIME_BILLING_MANIFEST.moduleContractTag, 'sovereign.time-billing.v1');
  assert.equal(TIME_BILLING_MANIFEST.id, 'time-billing');

  const run = (args) => JSON.parse(execFileSync(process.execPath, ['dist/cli/bin.js', ...args, '--data-dir', dir], { encoding: 'utf8' }));
  run(['init']);
  run(['client', 'add', '--id', 'c1', '--name', 'Gulf Coast Manufacturing']);
  run(['staff', 'add', '--id', 's1', '--name', 'Alex CPA', '--rate', '250.00', '--cost-rate', '95.00']);
  run(['engagement', 'add', '--id', 'e1', '--client', 'c1', '--name', '2026 Audit', '--type', 'audit', '--year', '2026']);
  run(['time', 'add', '--staff', 's1', '--engagement', 'e1', '--date', '2026-03-01', '--minutes', '120', '--desc', 'Fieldwork']);
  run(['trust', 'deposit', '--client', 'c1', '--date', '2026-03-01', '--amount', '1000.00', '--ref', 'WIRE-1']);
  const inv = run(['invoice', 'create', '--engagement', 'e1', '--date', '2026-03-15', '--due', '2026-04-14']);
  run(['invoice', 'approve', '--id', inv.id]);
  run(['trust', 'transfer', '--client', 'c1', '--invoice', inv.id, '--date', '2026-03-16', '--amount', '500.00', '--ref', 'TR-1']);
  const gl = run(['gl-export']);
  assert.ok(gl.length >= 3);
  for (const je of gl) assert.equal(je.totalDebitsCents, je.totalCreditsCents);

  const { server, url } = await startTimeBillingServer({ dataDir: join(dir, 'time-billing'), port: 0 });
  try {
    const htmlRes = await fetch(url);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('Sovereign Time &amp; Billing'));
    const sumRes = await fetch(`${url}/api/summary`);
    const summary = await sumRes.json();
    assert.equal(summary.trustInvariants.ok, true);
    assert.equal(summary.auditChainValid, true);
  } finally {
    await new Promise((r) => server.close(r));
  }
  console.log('smoke: PASS (standalone CLI + local Web UI + sovereign.time-billing.v1)');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
