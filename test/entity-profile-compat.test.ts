import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli, type CliIo } from '../src/cli/main.ts';
import { TimeBillingError } from '../src/core/errors.ts';
import { maskArchiveRecord } from '../src/client/archive-mask.ts';
import {
  ENTITY_PROFILE_SCHEMA,
  maskEntityProfile,
  parseEntityProfile,
  readEntityProfileFile,
  writeEntityProfileFile,
} from '../src/support/entity-profile.ts';
import { startTimeBillingServer } from '../src/ui/server.ts';
import { resolveModuleDataDir } from '../src/module-contract/index.ts';

const GOLDEN = {
  schemaVersion: ENTITY_PROFILE_SCHEMA,
  companyId: 'SYN-001',
  clientId: 'SYN-001',
  legalName: 'Synthetic Test Holdings LLC',
  entityType: 'smllc',
  ein: '12-3456789',
  address: {
    line1: '100 Example Street',
    city: 'Lake Charles',
    state: 'LA',
    postalCode: '70607',
    country: 'US',
  },
  stateRegistrations: [
    { state: 'LA', accountType: 'sales_tax', accountNumber: 'LA-99887766' },
    { state: 'LA', accountType: 'payroll', accountNumber: 'LA-55443322' },
  ],
  payroll: { provider: 'synthetic' },
  salesTax: { nexus: ['LA'] },
  fixedAssets: { book: 'gaap' },
};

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

function assertNoRawSecrets(text: string): void {
  for (const leak of ['12-3456789', 'LA-99887766', 'LA-55443322']) {
    assert.equal(text.includes(leak), false, leak);
  }
}

describe('canonical sovereign.entity-profile.v1 compatibility', () => {
  it('round-trips the golden fixture and preserves unknown module blocks', () => {
    const parsed = parseEntityProfile(GOLDEN);
    assert.equal(parsed.schemaVersion, ENTITY_PROFILE_SCHEMA);
    assert.equal(parsed.legalName, 'Synthetic Test Holdings LLC');
    assert.equal(parsed.entityType, 'smllc');
    assert.equal(parsed.ein, '12-3456789');
    assert.equal(parsed.companyId, 'SYN-001');
    assert.equal(parsed.clientId, 'SYN-001');
    const extras = parsed as unknown as Record<string, unknown>;
    assert.deepEqual(extras['payroll'], { provider: 'synthetic' });
    assert.deepEqual(extras['salesTax'], { nexus: ['LA'] });
    assert.deepEqual(extras['fixedAssets'], { book: 'gaap' });
    const dir = mkdtempSync(join(tmpdir(), 'stb-golden-'));
    try {
      const path = join(dir, 'entity-profile.json');
      writeFileSync(path, JSON.stringify(GOLDEN));
      writeEntityProfileFile(path, parsed);
      const written = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      assert.equal(written['schemaVersion'], ENTITY_PROFILE_SCHEMA);
      assert.equal(written['entityType'], 'smllc');
      assert.deepEqual(written['payroll'], { provider: 'synthetic' });
      const reread = readEntityProfileFile(path);
      assert.equal(reread.legalName, GOLDEN.legalName);
      assert.deepEqual((reread as unknown as Record<string, unknown>)['fixedAssets'], { book: 'gaap' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('normalizes canonical entityType aliases in memory only', () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['llc', 'smllc'],
      ['llc-single', 'smllc'],
      ['llc_single', 'smllc'],
      ['single_member_llc', 'smllc'],
      ['s-corp', 's_corp'],
      ['ccorp', 'c_corp'],
      ['sole_proprietor', 'sole_prop'],
    ];
    for (const [input, expected] of cases) {
      assert.equal(parseEntityProfile({ ...GOLDEN, entityType: input }).entityType, expected, input);
    }
    assert.throws(() => parseEntityProfile({ ...GOLDEN, entityType: 'benefit-corp' }), /benefit-corp/);
    const dir = mkdtempSync(join(tmpdir(), 'stb-etype-'));
    try {
      const path = join(dir, 'entity-profile.json');
      writeFileSync(path, JSON.stringify({ ...GOLDEN, entityType: 'llc' }));
      const parsed = readEntityProfileFile(path);
      assert.equal(parsed.entityType, 'smllc');
      writeEntityProfileFile(path, parsed);
      const written = JSON.parse(readFileSync(path, 'utf8')) as { entityType: string };
      assert.equal(written.entityType, 'llc');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts a plain string address and preserves the text', () => {
    const parsed = parseEntityProfile({
      ...GOLDEN,
      address: '100 Example Street, Lake Charles, LA 70607',
    });
    assert.equal(parsed.address.line1, '100 Example Street, Lake Charles, LA 70607');
  });

  it('accepts unknown additive keys and preserves them after round-trip', () => {
    const parsed = parseEntityProfile({ ...GOLDEN, workpapers: { binder: 'A' } });
    assert.deepEqual((parsed as unknown as Record<string, unknown>)['workpapers'], { binder: 'A' });
    const roundTrip = parseEntityProfile(JSON.parse(JSON.stringify(parsed)) as unknown);
    assert.deepEqual((roundTrip as unknown as Record<string, unknown>)['workpapers'], { binder: 'A' });
  });

  it('rejects invalid EIN values without echoing the raw identifier', () => {
    for (const ein of ['12-34567', 'AB-3456789']) {
      try {
        parseEntityProfile({ ...GOLDEN, ein });
        assert.fail(`expected invalid ein ${ein}`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        assert.equal(message.includes(ein), false);
        assert.equal(message.includes('12-34567'), false);
        assert.equal(message.includes('AB-3456789'), false);
      }
    }
  });

  it('rejects a missing legalName when entityName is also absent', () => {
    const raw = { ...GOLDEN, legalName: undefined };
    assert.throws(() => parseEntityProfile(raw), /legalName/);
  });

  it('rejects a null root, wrong schemaVersion, and missing version', () => {
    assert.throws(() => parseEntityProfile(null), TimeBillingError);
    assert.throws(() => parseEntityProfile({ ...GOLDEN, schemaVersion: 'sovereign.entity-profile.v2' }), TimeBillingError);
    const missing = { ...GOLDEN, schemaVersion: undefined };
    assert.throws(() => parseEntityProfile(missing), TimeBillingError);
  });

  it('masks EIN and state accounts on CLI, JSON, UI, and archive surfaces', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-mask-'));
    const profilePath = join(dir, 'entity-profile.json');
    writeFileSync(profilePath, JSON.stringify(GOLDEN));
    try {
      const masked = maskEntityProfile(parseEntityProfile(GOLDEN));
      assert.equal(masked.ein, '**-***6789');
      assert.equal(masked.stateRegistrations[0]?.accountNumber, '****7766');
      assert.equal(masked.stateRegistrations[1]?.accountNumber, '****3322');
      const archive = JSON.stringify(maskArchiveRecord(GOLDEN));
      assertNoRawSecrets(archive);
      assert.ok(archive.includes('****7766'));
      assert.ok(archive.includes('****3322'));

      const exec = async (argv: string[]) => {
        const cap = makeIo();
        const code = await runCli([...argv, '--data-dir', dir], cap.io);
        return { code, out: cap.out(), err: cap.err() };
      };
      assert.equal((await exec(['init', '--entity-profile', profilePath])).code, 0);
      const imported = await exec(['profile', 'import', profilePath]);
      assert.equal(imported.code, 0);
      assertNoRawSecrets(imported.out);
      assert.ok(imported.out.includes('**-***6789'));
      assert.ok(imported.out.includes('****7766'));
      assert.ok(imported.out.includes('****3322'));
      const shown = await exec(['profile', 'show']);
      assertNoRawSecrets(shown.out);
      const jsonShown = await exec(['profile', 'show', '--json']);
      assert.equal(jsonShown.code, 0);
      assertNoRawSecrets(jsonShown.out);
      assert.ok(jsonShown.out.includes('**-***6789'));
      assert.ok(jsonShown.out.includes('****7766'));
      assert.ok(jsonShown.out.includes('****3322'));

      const added = await exec(['client', 'add', '--id', 'c1', '--entity-profile', profilePath]);
      assert.equal(added.code, 0);
      assertNoRawSecrets(added.out);
      assert.ok(added.out.includes('**-***6789'));

      const { server, url } = await startTimeBillingServer({ dataDir: resolveModuleDataDir(dir), port: 0 });
      try {
        const html = await (await fetch(url)).text();
        assertNoRawSecrets(html);
        assert.ok(html.includes('**-***6789'));
        assert.ok(html.includes('****7766'));
        const api = JSON.stringify(await (await fetch(`${url}/api/entity-profile`)).json());
        assertNoRawSecrets(api);
        assert.ok(api.includes('**-***6789'));
        assert.ok(api.includes('****3322'));
      } finally {
        await new Promise((r) => server.close(r));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts legacy producer aliases for fiscal year, basis, DBA, address, and tax maps', () => {
    const parsed = parseEntityProfile({
      schema: ENTITY_PROFILE_SCHEMA,
      entityName: 'Legacy Holdings LLC',
      dba: 'Legacy DBA',
      tin: '123456789',
      entityType: 'llc',
      fiscalYearStart: '01-01',
      accountingBasis: 'hybrid',
      address: { street: '9 Pine', city: 'Lafayette', state: 'LA', zip: '70501' },
      filingState: 'LA',
      stateTaxIds: { LA: 'LA-99887766' },
      payrollAccountIds: { LA: 'LA-55443322' },
    });
    assert.equal(parsed.legalName, 'Legacy Holdings LLC');
    assert.equal(parsed.dbaName, 'Legacy DBA');
    assert.equal(parsed.ein, '12-3456789');
    assert.equal(parsed.entityType, 'smllc');
    assert.equal(parsed.fiscalYearEnd, '12-31');
    assert.equal(parsed.accountingMethod, 'hybrid');
    assert.equal(parsed.address.line1, '9 Pine');
    assert.equal(parsed.address.postalCode, '70501');
    assert.equal(parsed.state, 'LA');
    assert.equal(parsed.stateRegistrations.some((row) => row.accountNumber === 'LA-99887766'), true);
    assert.equal(parsed.stateRegistrations.some((row) => row.accountNumber === 'LA-55443322'), true);
    const extras = parsed as unknown as Record<string, unknown>;
    assert.equal(extras['fiscalYearStart'], '01-01');
    const masked = maskEntityProfile(parsed);
    assert.equal(masked.ein, '**-***6789');
    assert.equal(JSON.stringify(masked).includes('LA-99887766'), false);
    assert.equal(JSON.stringify(masked).includes('****7766'), true);
  });

  it('covers fail-closed registration, fiscal, state, taxYear, and writer edges', () => {
    assert.throws(() => parseEntityProfile({ ...GOLDEN, ein: '12-3456789', tin: '98-7654321' }), /disagree/);
    assert.throws(() => parseEntityProfile({ ...GOLDEN, fiscalYearEnd: '13-01' }), /valid month\/day/);
    assert.throws(() => parseEntityProfile({ ...GOLDEN, fiscalYearEnd: 'nope' }), /MM-DD/);
    assert.throws(() => parseEntityProfile({ ...GOLDEN, state: 'Louisiana' }), /2-letter/);
    assert.throws(() => parseEntityProfile({ ...GOLDEN, taxYear: 1800 }), /1900 and 2100/);
    assert.throws(() => parseEntityProfile({ ...GOLDEN, taxYear: 2026.5 }), /integer/);
    assert.equal(parseEntityProfile({ ...GOLDEN, taxYear: 2026 }).taxYear, 2026);
    assert.equal(parseEntityProfile({ ...GOLDEN, fiscalYearEnd: '2026-06-30' }).fiscalYearEnd, '06-30');
    assert.throws(() => parseEntityProfile({ ...GOLDEN, address: 12 }), /string or object/);
    assert.throws(() => parseEntityProfile({ ...GOLDEN, address: 'A'.repeat(401) }), /exceeds 400/);
    assert.equal(parseEntityProfile({
      ...GOLDEN,
      stateRegistrations: [{ state: 'LA', accountType: 'sales_tax', registrationId: 'LA-99887766' }],
    }).stateRegistrations[0]?.accountNumber, 'LA-99887766');
    assert.equal(parseEntityProfile({
      ...GOLDEN,
      stateRegistrations: [{ state: 'LA', accountType: 'sales_tax', registrationId: 'LA-11112222', effectiveDate: '2026-01-01' }],
    }).stateRegistrations[0]?.effectiveDate, '2026-01-01');
    assert.throws(() => parseEntityProfile({ ...GOLDEN, stateRegistrations: {} }), /must be an array/);
    assert.throws(() => parseEntityProfile({ ...GOLDEN, stateRegistrations: ['nope'] }), /must be objects/);
    assert.throws(() => parseEntityProfile({ ...GOLDEN, stateRegistrations: [{ state: 'LA', accountType: 'sales_tax' }] }), /required/);
    assert.throws(() => parseEntityProfile({
      ...GOLDEN,
      stateRegistrations: [{ state: 'LA', accountType: 'sales_tax', accountNumber: 'X', effectiveDate: '01-01-2026' }],
    }), /YYYY-MM-DD/);
    assert.throws(() => parseEntityProfile({ ...GOLDEN, stateTaxIds: ['LA'] }), /maps must be objects/);
    assert.throws(() => parseEntityProfile({ ...GOLDEN, payrollAccountIds: { LA: 12 } }), /invalid/);
    const dir = mkdtempSync(join(tmpdir(), 'stb-write-'));
    try {
      const path = join(dir, 'new-profile.json');
      const parsed = parseEntityProfile({ ...GOLDEN, workpapers: { binder: 'A' }, entityType: '' });
      writeEntityProfileFile(path, parsed);
      const written = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      assert.deepEqual(written['workpapers'], { binder: 'A' });
      writeFileSync(path, '[]');
      assert.throws(() => writeEntityProfileFile(path, parsed), TimeBillingError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
