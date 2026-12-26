import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { buildAgeHintLine, buildAgeDays, parseIsoDateUtc } from '../src/cli/update-notice.ts';
import { checkNpmUpdate, compareSemverCore, type FetchLike } from '../src/cli/check-update.ts';
import { showStarLinks } from '../src/cli/cli-star-links.ts';
import { runCli, type CliIo } from '../src/cli/main.ts';

function makeIo(overrides: Partial<CliIo> = {}): { io: CliIo; out: () => string; err: () => string } {
  let stdout = '';
  let stderr = '';
  const io: CliIo = {
    stdout: (t) => { stdout += t; },
    stderr: (t) => { stderr += t; },
    facts: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv: [] },
    isStderrTty: false,
    ...overrides,
  };
  return { io, out: () => stdout, err: () => stderr };
}

describe('CLI commands, zero-telemetry update hint, manual check-update, and Star/Feedback links', () => {
  it('runs full standalone CLI workflow against a user-chosen --data-dir', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-cli-'));
    try {
      const exec = async (argv: string[]) => {
        const cap = makeIo();
        const code = await runCli([...argv, '--data-dir', dir], cap.io);
        return { code, out: cap.out(), err: cap.err() };
      };

      assert.equal((await exec(['--version'])).code, 0);
      assert.equal((await exec(['--help'])).code, 0);
      assert.equal((await exec(['feedback'])).code, 0);
      assert.equal((await exec(['manifest'])).code, 0);
      assert.equal((await exec(['init'])).code, 0);
      assert.equal((await exec(['client', 'add', '--id', 'c1', '--name', 'Acme'])).code, 0);
      assert.equal((await exec(['client', 'list'])).code, 0);
      assert.equal((await exec(['staff', 'add', '--id', 's1', '--name', 'Lee CPA', '--rate', '200'])).code, 0);
      assert.equal((await exec(['staff', 'list'])).code, 0);
      assert.equal((await exec(['engagement', 'add', '--id', 'e1', '--client', 'c1', '--name', 'Tax', '--type', 'tax', '--year', '2026'])).code, 0);
      assert.equal((await exec(['engagement', 'list'])).code, 0);
      assert.equal((await exec(['timer', 'start', '--staff', 's1', '--engagement', 'e1', '--desc', 'Call'])).code, 0);
      assert.equal((await exec(['timer', 'stop', '--staff', 's1'])).code, 0);
      assert.equal((await exec(['time', 'add', '--staff', 's1', '--engagement', 'e1', '--date', '2026-03-01', '--minutes', '60', '--desc', 'Prep'])).code, 0);
      assert.equal((await exec(['time', 'list'])).code, 0);
      assert.equal((await exec(['expense', 'add', '--staff', 's1', '--engagement', 'e1', '--date', '2026-03-01', '--amount', '25.00', '--desc', 'Fee'])).code, 0);
      assert.equal((await exec(['expense', 'list'])).code, 0);
      assert.equal((await exec(['wip', 'summary'])).code, 0);
      assert.equal((await exec(['wip', 'staff'])).code, 0);
      assert.equal((await exec(['trust', 'deposit', '--client', 'c1', '--date', '2026-03-01', '--amount', '500', '--ref', 'DEP1'])).code, 0);
      assert.equal((await exec(['trust', 'balance', '--client', 'c1'])).code, 0);

      const invRes = await exec(['invoice', 'create', '--engagement', 'e1', '--date', '2026-03-10', '--due', '2026-04-09']);
      assert.equal(invRes.code, 0);
      const inv = JSON.parse(invRes.out) as { id: string };
      assert.equal((await exec(['invoice', 'approve', '--id', inv.id])).code, 0);
      assert.equal((await exec(['invoice', 'list'])).code, 0);
      assert.equal((await exec(['trust', 'transfer', '--client', 'c1', '--invoice', inv.id, '--date', '2026-03-11', '--amount', '100', '--ref', 'TR1'])).code, 0);
      assert.equal((await exec(['payment', 'record', '--invoice', inv.id, '--date', '2026-03-12', '--amount', '50', '--ref', 'ACH1'])).code, 0);
      assert.equal((await exec(['aging', '--as-of', '2026-05-01'])).code, 0);
      assert.equal((await exec(['gl-export', '--csv'])).code, 0);

      // Error and unknown command handling
      assert.equal((await exec(['unknown-cmd'])).code, 2);
      assert.equal((await exec(['client', 'bad-sub'])).code, 1);
      assert.equal((await exec(['client', 'add'])).code, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces offline >90-day build-age hint on TTY only and manual check-update statuses', async () => {
    assert.equal(parseIsoDateUtc('2026-02-30'), null);
    assert.equal(buildAgeDays('2026-01-01', new Date('2026-04-15T00:00:00Z')), 104);

    // Interactive TTY + >90 days -> emits hint
    const hint = buildAgeHintLine({
      toolName: 'stb', version: '0.1.0', releaseDate: '2026-01-01',
      now: new Date('2026-05-01T00:00:00Z'), isStderrTty: true, argv: ['--help'], env: {},
    });
    assert.ok(hint !== null && hint.includes('stb check-update'));

    // Suppressed in CI, non-TTY, --json, or <=90 days
    assert.equal(buildAgeHintLine({ toolName: 'stb', version: '0.1.0', releaseDate: '2026-01-01', now: new Date('2026-05-01T00:00:00Z'), isStderrTty: false, argv: [], env: {} }), null);
    assert.equal(buildAgeHintLine({ toolName: 'stb', version: '0.1.0', releaseDate: '2026-01-01', now: new Date('2026-05-01T00:00:00Z'), isStderrTty: true, argv: [], env: { CI: 'true' } }), null);
    assert.equal(buildAgeHintLine({ toolName: 'stb', version: '0.1.0', releaseDate: '2026-01-01', now: new Date('2026-05-01T00:00:00Z'), isStderrTty: true, argv: ['--json'], env: {} }), null);
    assert.equal(buildAgeHintLine({ toolName: 'stb', version: '0.1.0', releaseDate: '2026-01-01', now: new Date('2026-02-01T00:00:00Z'), isStderrTty: true, argv: [], env: {} }), null);

    // Star links shown only on interactive TTY outside CI without --json
    assert.equal(showStarLinks({ stdoutIsTty: true, stdinIsTty: true, env: {}, argv: ['--help'] }), true);
    assert.equal(showStarLinks({ stdoutIsTty: true, stdinIsTty: true, env: { CI: '1' }, argv: ['--help'] }), false);
    assert.equal(showStarLinks({ stdoutIsTty: true, stdinIsTty: true, env: {}, argv: ['--json'] }), false);

    // Manual check-update mocked responses
    assert.equal(compareSemverCore('0.1.0', '0.2.0') > 0, true);
    const mockFetch = (status: number, body: string): FetchLike => () => Promise.resolve({ ok: status >= 200 && status < 300, status, text: () => Promise.resolve(body) });
    assert.equal((await checkNpmUpdate('sovereign-time-billing', '0.1.0', mockFetch(200, '{"version":"0.2.0"}'))).status, 'update-available');
    assert.equal((await checkNpmUpdate('sovereign-time-billing', '0.1.0', mockFetch(200, '{"version":"0.1.0"}'))).status, 'up-to-date');
    assert.equal((await checkNpmUpdate('sovereign-time-billing', '0.1.0', mockFetch(404, '{}'))).status, 'unpublished');
    assert.equal((await checkNpmUpdate('sovereign-time-billing', '0.1.0', mockFetch(500, '{}'))).status, 'error');
    assert.equal((await checkNpmUpdate('sovereign-time-billing', '0.1.0', () => Promise.reject(new Error('offline')))).status, 'error');

    const cap = makeIo({ fetchImpl: mockFetch(200, '{"version":"0.2.0"}') });
    assert.equal(await runCli(['check-update', '--json'], cap.io), 0);
    assert.equal(JSON.parse(cap.out()).status, 'update-available');
  });
});
