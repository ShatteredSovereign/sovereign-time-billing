import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  CLIENT_ARCHIVE_SCHEMA,
  addClient,
  addEngagement,
  addStaff,
  createEmptyLedger,
  exportClientBillingArchive,
  recordTrustDeposit,
  rolloverClientBillingYear,
  saveLedger,
  snapshotClientBillingStore,
  verifyClientBillingArchive,
  type ClientBillingStore,
} from '../src/index.ts';
import { loadClientBillingStore, saveClientBillingStore } from '../src/client/store.ts';
import { runCli, type CliIo } from '../src/cli/main.ts';

function seededStore(): ClientBillingStore {
  const ledger = createEmptyLedger();
  addClient(ledger, { id: 'c1', name: 'Acme', email: 'a@example.test', taxId: '12-3456789' });
  addStaff(ledger, { id: 's1', name: 'Lee', title: 'CPA', standardRateCents: 20000, costRateCents: 8000 });
  addEngagement(ledger, {
    id: 'e1', clientId: 'c1', name: '2026 Audit', type: 'audit', billingModel: 'hourly',
    taxYear: 2026, fixedFeeCents: 0,
  });
  recordTrustDeposit(ledger, {
    clientId: 'c1', date: '2026-03-01', amountCents: 25000, reference: 'WIRE-1', memo: 'Retainer',
  }, { activeSeatRole: 'owner', activeSeatId: 'owner' });
  const store = snapshotClientBillingStore(ledger);
  return rolloverClientBillingYear(store, { clientId: 'c1', sourceYear: 2026 }).store;
}

describe('SHA-256 client-binder archive export and fail-closed verification', () => {
  it('exports a deterministic archive and verifies canonical digests', () => {
    const store = seededStore();
    const archive = exportClientBillingArchive(store, 'c1');
    const again = exportClientBillingArchive(store, 'c1');
    assert.equal(archive.schemaVersion, CLIENT_ARCHIVE_SCHEMA);
    assert.equal(archive.schemaVersion, 'sovereign.time-billing.client-archive.v1');
    assert.equal(archive.clientId, 'c1');
    assert.deepEqual(archive.years, [2026, 2027]);
    assert.equal(archive.billingFiles.length, 2);
    assert.ok(archive.engagements.length >= 1);
    assert.equal(archive.trustLedgers.length, 2);
    assert.equal(archive.rolloverLinks.length, 1);
    assert.equal(archive.manifestSha256, again.manifestSha256);
    assert.equal(archive.artifacts.length > 0, true);
    const verified = verifyClientBillingArchive(archive);
    assert.equal(verified.ok, true);
    assert.equal(verified.manifestSha256, archive.manifestSha256);
    const masked = JSON.stringify(archive);
    assert.equal(masked.includes('12-3456789'), false);
  });

  it('rejects tampered digests, altered payloads, and schema mismatches', () => {
    const archive = exportClientBillingArchive(seededStore(), 'c1');
    assert.throws(() => verifyClientBillingArchive({ ...archive, schemaVersion: 'nope' }), /schemaVersion mismatch/);
    assert.throws(() => verifyClientBillingArchive({ ...archive, manifestSha256: '0'.repeat(64) }), /manifest checksum mismatch/);
    const tamperedArtifact = {
      ...archive,
      artifacts: archive.artifacts.map((row, idx) => (idx === 0 ? { ...row, sha256: 'a'.repeat(64) } : row)),
    };
    assert.throws(() => verifyClientBillingArchive(tamperedArtifact), /artifact digest mismatch/);
    const altered = {
      ...archive,
      billingFiles: archive.billingFiles.map((file, idx) => (idx === 0 ? { ...(file as object), year: 1999 } : file)),
    };
    assert.throws(() => verifyClientBillingArchive(altered), /artifact digest mismatch|manifest checksum mismatch/);
  });

  it('round-trips the catalog through disk without mutating ledger trust', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-client-files-'));
    try {
      const ledger = createEmptyLedger();
      addClient(ledger, { id: 'c1', name: 'Acme' });
      addEngagement(ledger, {
        id: 'e1', clientId: 'c1', name: '2026 Audit', type: 'audit', billingModel: 'hourly',
        taxYear: 2026, fixedFeeCents: 0,
      });
      saveLedger(dir, ledger);
      const loaded = loadClientBillingStore(dir);
      assert.equal(loaded.files.length, 1);
      const rolled = rolloverClientBillingYear(loaded, { clientId: 'c1', sourceYear: 2026 });
      saveClientBillingStore(dir, rolled.store);
      const again = loadClientBillingStore(dir);
      assert.deepEqual(again.files.map((row) => row.year), [2026, 2027]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('client-file CLI commands', () => {
  it('lists years, rolls over, exports, and verifies an archive', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-client-cli-'));
    try {
      const exec = async (argv: string[]) => {
        let stdout = '';
        const io: CliIo = {
          stdout: (t) => { stdout += t; },
          stderr: () => undefined,
          facts: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv: [] },
          isStderrTty: false,
        };
        const code = await runCli([...argv, '--data-dir', dir], io);
        return { code, out: stdout };
      };
      assert.equal((await exec(['init'])).code, 0);
      assert.equal((await exec(['client', 'add', '--id', 'c1', '--name', 'Acme', '--tax-id', '12-3456789'])).code, 0);
      assert.equal((await exec(['engagement', 'add', '--id', 'e1', '--client', 'c1', '--name', 'Tax', '--type', 'tax', '--year', '2026'])).code, 0);
      const years = await exec(['client', 'years', '--id', 'c1']);
      assert.equal(years.code, 0);
      assert.deepEqual(JSON.parse(years.out), [2026]);
      const rolled = await exec(['client', 'rollover', '--id', 'c1', '--source-year', '2026']);
      assert.equal(rolled.code, 0);
      const archive = await exec(['client', 'archive', '--id', 'c1']);
      assert.equal(archive.code, 0);
      const archivePath = join(dir, 'archive.json');
      writeFileSync(archivePath, archive.out);
      const verified = await exec(['client', 'verify-archive', '--file', archivePath]);
      assert.equal(verified.code, 0);
      assert.equal(JSON.parse(verified.out).ok, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
