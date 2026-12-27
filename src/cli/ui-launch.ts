/**
 * Hardened `stb ui` launch: loopback-only bind, optional detached browser open.
 */
import { spawn } from 'node:child_process';
import { resolveModuleDataDir } from '../module-contract/index.ts';
import { importFirmEntityProfile } from '../support/entity-profile-apply.ts';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import { assertLoopbackHost, assertLoopbackUiUrl, loopbackUiUrl, resolveUiBind } from '../ui/loopback-host.ts';
import { startTimeBillingServer } from '../ui/server.ts';
import type { ParsedCliArgs } from './args.ts';

const BROWSER_LAUNCH_TIMEOUT_MS = 15_000;
/** Injectable browser opener for tests. */
export interface UiLaunchHooks {
  readonly openUrl?: (url: string) => void | Promise<void>;
}

let activeServer: { close: (cb?: (err?: Error) => void) => void } | null = null;

export { assertLoopbackHost };

function wantsOpen(args: ParsedCliArgs): boolean {
  if (args.bools.has('no-open')) return false;
  return args.bools.has('open');
}

/** Platform browser helper argv; always spawned with shell:false. */
export function browserLaunchCommand(platform: NodeJS.Platform, url: string): { file: string; args: string[] } {
  if (platform === 'darwin') return { file: 'open', args: [url] };
  if (platform === 'win32') return { file: 'cmd.exe', args: ['/d', '/c', 'start', '', url] };
  return { file: 'xdg-open', args: [url] };
}

/** Open the UI URL with a detached, unref'd OS helper (no shell). */
export function spawnBrowser(url: string, platform: NodeJS.Platform = process.platform): void {
  assertLoopbackUiUrl(url);
  const cmd = browserLaunchCommand(platform, url);
  const child = spawn(cmd.file, cmd.args, {
    detached: true,
    stdio: 'ignore',
    shell: false,
    signal: AbortSignal.timeout(BROWSER_LAUNCH_TIMEOUT_MS),
  });
  child.on('error', () => {
    // intentional-fallback: headless environments may lack a browser helper.
  });
  child.unref();
}

async function openUi(url: string, hooks: UiLaunchHooks): Promise<void> {
  if (hooks.openUrl !== undefined) {
    await hooks.openUrl(url);
    return;
  }
  spawnBrowser(url);
}

function maybeImportProfile(args: ParsedCliArgs, dataDir: string): void {
  const path = args.flags.get('entity-profile');
  if (path === undefined || path.trim() === '') return;
  importFirmEntityProfile(dataDir, path);
}

/** Start the local UI from parsed CLI args and optionally open a browser. */
export async function launchTimeBillingUi(args: ParsedCliArgs, hooks: UiLaunchHooks = {}): Promise<string> {
  const baseDir = args.flags.get('data-dir') ?? '.sovereign-time-billing';
  const dataDir = resolveModuleDataDir(baseDir);
  maybeImportProfile(args, dataDir);
  const bind = resolveUiBind(args.flags.get('host'), args.flags.get('port'));
  const started = await startTimeBillingServer({
    dataDir,
    port: bind.port,
    host: bind.host,
    licensePublicKey: resolveLicensePublicKey(undefined, process.env['SOVEREIGN_LICENSE_PUBLIC_KEY']),
  });
  activeServer = started.server;
  const url = loopbackUiUrl(bind.host, started.port);
  if (wantsOpen(args)) await openUi(url, hooks);
  return `Sovereign Time & Billing UI listening on ${url}`;
}

/** Close the UI server started by the CLI, if one is running. */
export async function closeActiveTimeBillingUi(): Promise<void> {
  if (activeServer === null) return;
  const server = activeServer;
  activeServer = null;
  await new Promise<void>((resolveClose) => {
    server.close(() => { resolveClose(); });
  });
}
