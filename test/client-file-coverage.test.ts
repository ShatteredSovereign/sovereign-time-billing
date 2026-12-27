import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  addClient,
  addEngagement,
  canonicalize,
  computeChangelogDelta,
  computeManifestDelta,
  createEmptyClientBillingStore,
  createEmptyLedger,
  exportClientBillingArchive,
  findClientBillingFile,
  migrateBillingClientCatalog,
  migrateBillingClientFile,
  migrateBillingLedgerAdditive,
  rolloverClientBillingYear,
  snapshotClientBillingFile,
  verifyClientBillingArchive,
} from '../src/index.ts';
import { maskTaxId } from '../src/client/archive-mask.ts';
import { asRecord } from '../src/client/copy.ts';
import { assertClientYear, assertSafeClientId, optionalSafeClientId } from '../src/client/ids.ts';
import { loadClientBillingStore } from '../src/client/store.ts';
import { computeLocalUpdateDelta, formatChangelogDelta } from '../src/cli/check-update-delta.ts';
import { parseCliArgs } from '../src/cli/args.ts';
import { runCli, type CliIo } from '../src/cli/main.ts';
import { defaultWhatsNewStatePath } from '../src/support/whats-new.ts';
import { assertSafeWhatsNewPath } from '../src/support/whats-new-path.ts';
import type { ClientBillingFile, ClientBillingStore } from '../src/client/types.ts';

function ioCapture(): { io: CliIo; out: () => string } {
  let stdout = '';
  return {
    io: {
      stdout: (t) => { stdout += t; },
      stderr: () => undefined,
      facts: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv: [] },
      isStderrTty: false,
    },
    out: () => stdout,
  };
}

describe('client-file, archive, changelog, and CLI coverage edges', () => {
  it('covers identifier, year, copy, mask, and catalog migration edges', () => {
    assert.throws(() => assertSafeClientId('__proto__', 'clientId'), /1-64 characters/);
    assert.throws(() => assertSafeClientId('!bad', 'clientId'), /1-64 characters/);
    assert.equal(optionalSafeClientId(undefined, 'clientId'), undefined);
    assert.equal(optionalSafeClientId('  ', 'clientId'), undefined);
    assert.throws(() => assertClientYear(1999, 'year'), /integer year/);
    assert.throws(() => asRecord([], 'obj'), /JSON object/);
    assert.equal(maskTaxId(''), '');
    assert.equal(maskTaxId('12'), '**');
    assert.deepEqual(canonicalize({ b: 1, a: undefined }), { b: 1 });
    const fromArray = migrateBillingClientCatalog([{ taxYear: 2026, profile: { id: 'c1', name: 'A', email: '', taxId: '', active: true, createdAt: '' } }]);
    assert.equal(fromArray.files[0]?.year, 2026);
    const single = migrateBillingClientCatalog({ year: 2026, clientId: '  ', engagementId: 12 });
    assert.equal(single.files[0]?.clientId, undefined);
    assert.throws(() => migrateBillingClientFile({}), /year is required/);
    const rolled = migrateBillingClientFile({ year: 2027, rolledFromYear: 2026, billedWipCents: 1.5 });
    assert.equal(rolled.rolledFromYear, 2026);
    assert.equal(rolled.billedWipCents, 0);
    const ledger = migrateBillingLedgerAdditive({ clients: [], nextInvoiceSeq: 'x' });
    assert.equal(ledger['schemaVersion'], '1.0.0');
    assert.equal(ledger['nextInvoiceSeq'], 1);
    const delta = computeChangelogDelta('draft', '## [notes]\n### Limits\n- skip\n### Features\n- Keep\n', 'notes');
    assert.deepEqual(delta.features, ['Keep']);
    assert.equal(computeManifestDelta('0.1.0', null).versions.length, 0);
    assert.equal(computeChangelogDelta('0.1.0', '## [Unreleased]\n### Features\n- Next\n', 'Unreleased').features[0], 'Next');
  });

  it('covers snapshot, store, rollover fail-closed, and archive verifier edges', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'c1', name: 'Acme', taxId: '9999' });
    addEngagement(ledger, {
      id: 'e1', clientId: 'c1', name: 'Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026, fixedFeeCents: 0,
    });
    const missing = snapshotClientBillingFile(ledger, 'ghost', 2026);
    assert.equal(missing.profile.name, 'ghost');
    const billed = snapshotClientBillingFile(ledger, 'c1', 2026);
    assert.equal(billed.engagements.length, 1);
    const store = createEmptyClientBillingStore();
    assert.equal(store.files.length, 0);
    const file: ClientBillingFile = {
      ...missing,
      clientId: 'c1',
      fileId: 'billing:c1:2026',
      year: 2026,
      trustLedger: [{
        id: 'tr-neg', clientId: 'c1', date: '2026-01-01', type: 'disbursement', deltaCents: -10,
        runningBalanceCents: -10, invoiceId: null, reference: 'X', memo: 'neg', approvedBySeatId: null,
      }],
    };
    assert.throws(() => rolloverClientBillingYear({ files: [file], rollovers: [] }, { clientId: 'c1', sourceYear: 2026 }), /negative trust/);
    const okFile = { ...file, trustLedger: [], trustOpeningBalanceCents: 0 };
    const paused = rolloverClientBillingYear({
      files: [{
        ...okFile,
        engagements: [
          { id: 'e-a', clientId: 'c1', name: 'A', type: 'tax', billingModel: 'hourly', fixedFeeCents: 0, status: 'active', taxYear: 2026, createdAt: '' },
          { id: 'e-p', clientId: 'c1', name: 'P', type: 'tax', billingModel: 'hourly', fixedFeeCents: 0, status: 'on-hold', taxYear: 2026, createdAt: '' },
        ],
        rateCards: [{ id: 'r0', staffId: 's1', clientId: 'c1', engagementId: null, rateCentsPerHour: 1000, effectiveDate: '2026-01-01' }],
        recurringFees: [{ id: 'rf-p', clientId: 'c1', engagementId: 'e-a', kind: 'retainer', cadence: 'monthly', amountCents: 1, startDate: '2026-01-01', nextBillDate: '2026-02-01', status: 'paused', lastBilledInvoiceId: null }],
        evergreenRetainers: [{ id: 'eg-p', clientId: 'c1', engagementId: 'e-a', floorCents: 1, replenishToCents: 2, status: 'paused' }],
        trustOpeningBalanceCents: 2500,
      }],
      rollovers: [],
    }, { clientId: 'c1', sourceYear: 2026 });
    assert.equal(paused.file.trustOpeningBalanceCents, 2500);
    assert.equal(paused.file.engagements.length, 1);
    const twoStep = rolloverClientBillingYear(paused.store, { clientId: 'c1', sourceYear: 2027, targetYear: 2028 });
    assert.equal(verifyClientBillingArchive(exportClientBillingArchive(twoStep.store, 'c1')).ok, true);
    const first = rolloverClientBillingYear({ files: [okFile], rollovers: [] }, { clientId: 'c1', sourceYear: 2026 });
    const orphanTarget: ClientBillingStore = { files: [okFile, first.file], rollovers: [] };
    assert.throws(() => rolloverClientBillingYear(orphanTarget, { clientId: 'c1', sourceYear: 2026 }), /already exists/);
    const dangling = { ...first.store, files: [okFile] };
    assert.throws(() => rolloverClientBillingYear(dangling, { clientId: 'c1', sourceYear: 2026 }), /missing/);
    assert.equal(findClientBillingFile(first.store, 'c1', 2027)?.year, 2027);
    const archive = exportClientBillingArchive(first.store, 'c1');
    assert.throws(() => verifyClientBillingArchive({ ...archive, clientId: 1 }), /clientId is required/);
    assert.throws(() => verifyClientBillingArchive({ ...archive, manifestSha256: 'short' }), /missing or malformed/);
    assert.throws(() => verifyClientBillingArchive({ ...archive, artifacts: [] }), /artifact count mismatch/);
    const unmasked = {
      ...archive,
      billingFiles: [{ profile: { taxId: '123456789' } }],
    };
    assert.throws(() => verifyClientBillingArchive(unmasked), /unmasked tax identifier|artifact/);
    const dir = mkdtempSync(join(tmpdir(), 'stb-cov-store-'));
    try {
      writeFileSync(join(dir, 'client-files.json'), 'null');
      assert.throws(() => loadClientBillingStore(dir), /Invalid client billing catalog/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('covers offline check-update formatting, manifest CLI, and whats-new CLI', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-cov-cli-'));
    try {
      const changelog = join(dir, 'CHANGELOG.md');
      const manifest = join(dir, 'manifest.json');
      writeFileSync(changelog, '## [0.9.0]\n### Added\n- One\n### Fixed\n- Two\n### Tax law updates\n- Three\n');
      writeFileSync(manifest, JSON.stringify({ version: '0.9.0', features: ['Feat'], bug_fixes: ['Fix'], tax_law_updates: ['Tax'] }));
      const delta = computeLocalUpdateDelta(parseCliArgs(['--changelog', changelog]), '0.1.0');
      assert.match(formatChangelogDelta(delta), /Features: 1/);
      assert.throws(() => computeLocalUpdateDelta(parseCliArgs([]), '0.1.0'), /requires --changelog/);
      assert.throws(() => computeLocalUpdateDelta(parseCliArgs(['--changelog', join(dir, 'missing.md')]), '0.1.0'), /Unable to read/);
      const cap = ioCapture();
      assert.equal(await runCli(['check-update', '--changelog', changelog], cap.io), 0);
      assert.match(cap.out(), /Update delta/);
      const man = ioCapture();
      assert.equal(await runCli(['check-update', '--manifest', manifest, '--json'], man.io), 0);
      assert.equal(JSON.parse(man.out()).features[0], 'Feat');
      const shown = ioCapture();
      assert.equal(await runCli(['whats-new', '--data-dir', dir, '--changelog', changelog, '--json'], shown.io), 0);
      assert.equal(JSON.parse(shown.out()).show, true);
      const dismissed = ioCapture();
      assert.equal(await runCli(['whats-new', '--data-dir', dir, '--dismiss', '--json'], dismissed.io), 0);
      assert.equal(JSON.parse(dismissed.out()).dismissed, true);
      assert.equal(defaultWhatsNewStatePath(dir).endsWith('whats-new-state.json'), true);
      assert.throws(() => assertSafeWhatsNewPath(''), /must not be empty/);
      const customState = join(dir, 'custom-whats-new.json');
      assert.equal(await runCli(['whats-new', '--data-dir', dir, '--state', customState, '--changelog', changelog, '--json'], ioCapture().io), 0);
      assert.equal(await runCli(['whats-new', '--data-dir', dir, '--changelog', join(dir, 'missing.md')], ioCapture().io), 1);
      assert.equal(await runCli(['client', 'add', '--data-dir', dir], ioCapture().io), 1);
      const init = ioCapture();
      assert.equal(await runCli(['init', '--data-dir', dir], init.io), 0);
      assert.equal(await runCli(['client', 'add', '--id', 'c1', '--name', 'Acme', '--data-dir', dir], ioCapture().io), 0);
      assert.equal(await runCli(['engagement', 'add', '--id', 'e1', '--client', 'c1', '--name', 'Tax', '--type', 'tax', '--year', '2026', '--data-dir', dir], ioCapture().io), 0);
      const files = ioCapture();
      assert.equal(await runCli(['client', 'files', '--id', 'c1', '--data-dir', dir], files.io), 0);
      assert.equal(JSON.parse(files.out()).length, 1);
      assert.equal(await runCli(['client', 'rollover', '--id', 'c1', '--source-year', 'nope', '--data-dir', dir], ioCapture().io), 1);
      assert.equal(await runCli(['client', 'rollover', '--id', 'c1', '--source-year', '2026', '--target-year', '2028', '--data-dir', dir], ioCapture().io), 0);
      assert.equal(await runCli(['client', 'rollover', '--id', 'c1', '--source-year', '2026', '--target-year', 'xx', '--data-dir', dir], ioCapture().io), 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
