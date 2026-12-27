import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  computeChangelogDelta,
  computeManifestDelta,
  dismissWhatsNew,
  loadWhatsNewState,
  markWhatsNewSeen,
  parseChangelog,
  shouldShowWhatsNew,
} from '../src/index.ts';
import { assertSafeWhatsNewPath } from '../src/support/whats-new-path.ts';
import { runCli, type CliIo } from '../src/cli/main.ts';

const CHANGELOG = [
  '# Changelog',
  '',
  '## [Unreleased]',
  '',
  '### Features',
  '- Client-file YoY rollover',
  '',
  '### Bug fixes',
  '- Keep prior-year invoices immutable',
  '',
  '### Tax-law updates',
  '- None in this release',
  '',
  '## [0.2.0] - 2026-12-26',
  '',
  '### Features',
  '- SHA-256 client-binder archive',
  '',
  '### Bug fixes',
  '- Fail closed on invalid rollover years',
  '',
  '## [0.1.0] - 2026-12-25',
  '',
  '### Added',
  '- Initial engine',
  '',
].join('\r\n');

describe('check-update multi-version delta and What\'s New state', () => {
  it('aggregates Features, Bug fixes, and Tax-law updates across versions', () => {
    const blocks = parseChangelog(CHANGELOG);
    assert.equal(blocks[0]?.version, 'Unreleased');
    const delta = computeChangelogDelta('0.1.0', CHANGELOG, '0.2.0');
    assert.equal(delta.targetVersion, '0.2.0');
    assert.deepEqual(delta.features, ['SHA-256 client-binder archive']);
    assert.deepEqual(delta.bugFixes, ['Fail closed on invalid rollover years']);
    const full = computeChangelogDelta('0.1.0', CHANGELOG);
    assert.equal(full.targetVersion, 'Unreleased');
    assert.ok(full.features.includes('Client-file YoY rollover'));
    assert.ok(full.features.includes('SHA-256 client-binder archive'));
    assert.ok(full.taxLawUpdates.includes('None in this release'));
    const manifest = computeManifestDelta('0.1.0', {
      versions: [{
        version: '0.2.0',
        features: ['Archive export'],
        bugFixes: ['Path guard'],
        taxLawUpdates: ['None'],
      }],
    });
    assert.deepEqual(manifest.features, ['Archive export']);
  });

  it('stores dismissible What\'s New state and refuses vault/secret paths', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-whats-new-'));
    try {
      const statePath = join(dir, 'whats-new-state.json');
      assert.equal(shouldShowWhatsNew(loadWhatsNewState(statePath), '0.1.0'), true);
      markWhatsNewSeen(statePath, '0.1.0');
      assert.equal(shouldShowWhatsNew(loadWhatsNewState(statePath), '0.1.0'), false);
      dismissWhatsNew(statePath, '0.2.0');
      assert.equal(loadWhatsNewState(statePath).dismissedVersion, '0.2.0');
      assert.equal(shouldShowWhatsNew(loadWhatsNewState(statePath), '0.2.0'), false);
      assert.throws(() => assertSafeWhatsNewPath(join(dir, '.sovereign', 'vault', 'state.json')), /refuses vault/);
      assert.throws(() => assertSafeWhatsNewPath(join(dir, '.vault', 'state.json')), /refuses vault/);
      assert.throws(() => assertSafeWhatsNewPath(join(dir, '.env')), /refuses vault/);
      assert.throws(() => assertSafeWhatsNewPath('C:\\firm\\.sovereign\\vault\\whats-new.json'), /refuses vault/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs offline check-update from a local changelog without network access', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-delta-'));
    try {
      const changelogPath = join(dir, 'CHANGELOG.md');
      writeFileSync(changelogPath, ['## [0.3.0] - 2026-12-27', '', '### Features', '- SHA-256 client-binder archive', '', ...CHANGELOG.split('\n')].join('\n'));
      let stdout = '';
      let fetched = false;
      const io: CliIo = {
        stdout: (t) => { stdout += t; },
        stderr: () => undefined,
        facts: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv: [] },
        isStderrTty: false,
        fetchImpl: () => {
          fetched = true;
          return Promise.reject(new Error('network should not run'));
        },
      };
      const code = await runCli(['check-update', '--changelog', changelogPath, '--to', '0.3.0', '--json'], io);
      assert.equal(code, 0);
      assert.equal(fetched, false);
      const delta = JSON.parse(stdout) as { features: string[]; currentVersion: string };
      assert.equal(delta.currentVersion, '0.2.0');
      assert.deepEqual(delta.features, ['SHA-256 client-binder archive']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
