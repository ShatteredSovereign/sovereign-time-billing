import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli, type CliIo } from '../src/cli/main.ts';
import { TimeBillingError } from '../src/core/errors.ts';
import { maskEinTin, redactEinTinText } from '../src/support/ein-mask.ts';
import {
  ENTITY_PROFILE_SCHEMA,
  parseEntityProfile,
  readEntityProfileFile,
} from '../src/support/entity-profile.ts';
import { startTimeBillingServer } from '../src/ui/server.ts';
import { loadLedger } from '../src/domain/store.ts';
import { resolveModuleDataDir } from '../src/module-contract/index.ts';

function sampleProfile(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: ENTITY_PROFILE_SCHEMA,
    legalName: 'Bayou Tools LLC',
    dbaName: 'Bayou Tools',
    ein: '12-3456789',
    entityType: 'llc',
    fiscalYearEnd: '12-31',
    accountingMethod: 'accrual',
    address: { line1: '100 Main', line2: 'Suite 2', city: 'Lafayette', state: 'LA', postalCode: '70501' },
    phone: '337-555-0100',
    email: 'books@example.test',
    ...extra,
  };
}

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

describe('shared entity-profile.json reader and importer', () => {
  it('parses a valid v1 profile and masks EIN as **-***XXXX', () => {
    const parsed = parseEntityProfile(sampleProfile());
    assert.equal(parsed.legalName, 'Bayou Tools LLC');
    assert.equal(parsed.address.city, 'Lafayette');
    assert.equal(maskEinTin(parsed.ein), '**-***6789');
    assert.equal(redactEinTinText('bad ein 12-3456789'), 'bad ein **-***6789');
    assert.equal(parseEntityProfile(sampleProfile({ schema: undefined, schemaVersion: ENTITY_PROFILE_SCHEMA })).schemaVersion, ENTITY_PROFILE_SCHEMA);
  });

  it('fails closed on unknown schema, invalid JSON, pollution, symlink, directory, and oversized files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-profile-'));
    try {
      assert.throws(() => parseEntityProfile({ schema: 'other', legalName: 'X' }), TimeBillingError);
      assert.throws(() => parseEntityProfile(['nope']), TimeBillingError);
      assert.throws(() => parseEntityProfile({ schema: ENTITY_PROFILE_SCHEMA }), /legalName/);
      assert.equal(parseEntityProfile(sampleProfile({ accountingMethod: 'hybrid' })).accountingMethod, 'hybrid');
      assert.throws(() => parseEntityProfile(sampleProfile({ accountingMethod: 'other' })), TimeBillingError);
      assert.throws(() => parseEntityProfile(sampleProfile({ schema: ENTITY_PROFILE_SCHEMA, schemaVersion: 'other' })), TimeBillingError);

      const badJson = join(dir, 'bad.json');
      writeFileSync(badJson, '{not json');
      assert.throws(() => readEntityProfileFile(badJson), (e: unknown) => e instanceof TimeBillingError && e.code === 'STORAGE_CORRUPT');

      const polluted = join(dir, 'polluted.json');
      writeFileSync(polluted, '{"schema":"sovereign.entity-profile.v1","legalName":"X","__proto__":{"polluted":true}}');
      assert.throws(() => readEntityProfileFile(polluted), TimeBillingError);

      const target = join(dir, 'entity-profile.json');
      writeFileSync(target, JSON.stringify(sampleProfile()));
      const link = join(dir, 'link.json');
      symlinkSync(target, link);
      assert.throws(() => readEntityProfileFile(link), (e: unknown) => e instanceof TimeBillingError && e.code === 'FS_SECURITY');

      const asDir = join(dir, 'not-a-file');
      mkdirSync(asDir);
      assert.throws(() => readEntityProfileFile(asDir), (e: unknown) => e instanceof TimeBillingError && e.code === 'FS_SECURITY');

      const huge = join(dir, 'huge.json');
      writeFileSync(huge, `{"schema":"${ENTITY_PROFILE_SCHEMA}","legalName":"${'A'.repeat(70_000)}"}`);
      assert.throws(() => readEntityProfileFile(huge), (e: unknown) => e instanceof TimeBillingError && e.code === 'FS_SECURITY');

      assert.throws(() => readEntityProfileFile(join(dir, 'missing.json')), TimeBillingError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never echoes a raw EIN in error output', () => {
    try {
      parseEntityProfile(sampleProfile({ ein: '12-3456789-EXTRA' }));
      assert.fail('expected invalid ein');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      assert.equal(message.includes('12-3456789'), false);
      assert.ok(message.includes('**-***6789') || message.includes('ein'));
    }
  });

  it('imports via CLI profile/init/client flags and serves masked metadata in the UI', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-profile-cli-'));
    const profilePath = join(dir, 'entity-profile.json');
    writeFileSync(profilePath, JSON.stringify(sampleProfile()));
    try {
      const exec = async (argv: string[]) => {
        const cap = makeIo();
        const code = await runCli([...argv, '--data-dir', dir], cap.io);
        return { code, out: cap.out(), err: cap.err() };
      };
      assert.equal((await exec(['init', '--entity-profile', profilePath])).code, 0);
      const imported = await exec(['profile', 'import', profilePath]);
      assert.equal(imported.code, 0);
      assert.equal(imported.out.includes('12-3456789'), false);
      assert.ok(imported.out.includes('**-***6789'));
      const shown = await exec(['profile', 'show']);
      assert.equal(shown.out.includes('12-3456789'), false);
      assert.ok(shown.out.includes('Bayou Tools LLC'));

      const added = await exec(['client', 'add', '--id', 'c1', '--entity-profile', profilePath]);
      assert.equal(added.code, 0);
      const client = JSON.parse(added.out) as { name: string; email: string; taxId: string };
      assert.equal(client.name, 'Bayou Tools');
      assert.equal(client.email, 'books@example.test');
      assert.equal(client.taxId, '**-***6789');

      const dataDir = resolveModuleDataDir(dir);
      assert.equal(loadLedger(dataDir).firmProfile?.legalName, 'Bayou Tools LLC');
      const { server, url } = await startTimeBillingServer({ dataDir, port: 0 });
      try {
        const html = await (await fetch(url)).text();
        assert.ok(html.includes('Bayou Tools LLC'));
        assert.ok(html.includes('**-***6789'));
        assert.equal(html.includes('12-3456789'), false);
        const api = await (await fetch(`${url}/api/entity-profile`)).json() as { ein: string; legalName: string };
        assert.equal(api.ein, '**-***6789');
        assert.equal(api.legalName, 'Bayou Tools LLC');
      } finally {
        await new Promise((r) => server.close(r));
      }

      const bad = await exec(['profile', 'import', join(dir, 'missing.json')]);
      assert.equal(bad.code, 1);
      assert.equal(bad.err.includes('12-3456789'), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
