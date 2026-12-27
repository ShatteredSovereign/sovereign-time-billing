import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { parseCliArgs } from '../src/cli/args.ts';
import { runCli, type CliIo } from '../src/cli/main.ts';
import {
  assertLoopbackHost,
  browserLaunchCommand,
  closeActiveTimeBillingUi,
  launchTimeBillingUi,
  spawnBrowser,
} from '../src/cli/ui-launch.ts';
import { TimeBillingError } from '../src/core/errors.ts';
import { startTimeBillingServer } from '../src/ui/server.ts';

function makeIo(openUrl?: (url: string) => void): { io: CliIo; out: () => string; err: () => string } {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      stdout: (t) => { stdout += t; },
      stderr: (t) => { stderr += t; },
      facts: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv: [] },
      isStderrTty: false,
      ...(openUrl !== undefined ? { openUrl } : {}),
    },
    out: () => stdout,
    err: () => stderr,
  };
}

describe('loopback UI launch hardening', () => {
  it('accepts loopback hosts and fails closed on public binds', async () => {
    assert.equal(assertLoopbackHost('127.0.0.1'), '127.0.0.1');
    assert.equal(assertLoopbackHost('localhost'), '127.0.0.1');
    assert.equal(assertLoopbackHost('::1'), '::1');
    assert.throws(() => assertLoopbackHost('0.0.0.0'), TimeBillingError);
    assert.throws(() => assertLoopbackHost('192.168.1.10'), TimeBillingError);
    assert.deepEqual(browserLaunchCommand('linux', 'http://127.0.0.1:9'), { file: 'xdg-open', args: ['http://127.0.0.1:9'] });
    assert.deepEqual(browserLaunchCommand('darwin', 'http://127.0.0.1:9'), { file: 'open', args: ['http://127.0.0.1:9'] });
    assert.deepEqual(browserLaunchCommand('win32', 'http://127.0.0.1:9'), { file: 'cmd.exe', args: ['/d', '/c', 'start', '', 'http://127.0.0.1:9'] });
    assert.throws(() => spawnBrowser('http://example.com'), TimeBillingError);
    spawnBrowser('http://127.0.0.1:9');

    const dir = mkdtempSync(join(tmpdir(), 'stb-ui-host-'));
    try {
      const ui = await startTimeBillingServer({ dataDir: dir, port: 0, host: '127.0.0.1' });
      try {
        assert.ok(ui.url.startsWith('http://127.0.0.1:'));
        assert.equal((await fetch(ui.url)).status, 200);
      } finally {
        await new Promise((r) => ui.server.close(r));
      }
      await assert.rejects(() => startTimeBillingServer({ dataDir: dir, port: 0, host: '0.0.0.0' }), TimeBillingError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('honors --host/--port/--open/--no-open through the CLI', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-ui-open-'));
    const opened: string[] = [];
    try {
      const cap = makeIo((url) => { opened.push(url); });
      const code = await runCli(['ui', '--data-dir', dir, '--host', '127.0.0.1', '--port', '0', '--open'], cap.io);
      assert.equal(code, 0);
      assert.equal(opened.length, 1);
      assert.ok(opened[0]?.startsWith('http://127.0.0.1:'));
      assert.ok(cap.out().includes('listening on http://127.0.0.1:'));
      assert.equal((await fetch(opened[0] ?? '')).status, 200);
      await closeActiveTimeBillingUi();

      const noOpen = makeIo((url) => { opened.push(url); });
      const noOpenCode = await runCli(['ui', '--data-dir', dir, '--host', 'localhost', '--port', '0', '--no-open'], noOpen.io);
      assert.equal(noOpenCode, 0);
      assert.equal(opened.length, 1);
      await closeActiveTimeBillingUi();

      const bad = makeIo();
      assert.equal(await runCli(['ui', '--host', '0.0.0.0', '--port', '0'], bad.io), 1);
      assert.ok(bad.err().includes('loopback-only'));
      assert.equal(await runCli(['ui', '--port', '99999'], makeIo().io), 1);
    } finally {
      await closeActiveTimeBillingUi();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses --open as a boolean flag and launches without opening by default', async () => {
    const parsed = parseCliArgs(['ui', '--open', '--port', '0']);
    assert.equal(parsed.bools.has('open'), true);
    const dir = mkdtempSync(join(tmpdir(), 'stb-ui-default-'));
    try {
      const msg = await launchTimeBillingUi(parseCliArgs(['ui', '--data-dir', dir, '--port', '0']));
      assert.ok(msg.includes('http://127.0.0.1:'));
    } finally {
      await closeActiveTimeBillingUi();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
