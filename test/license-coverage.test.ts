import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runCli, type CliIo } from '../src/cli/main.ts';
import {
  activateLicenseKey,
  deactivateLicenseKey,
  embeddedLicensePublicKeySha256,
  getActiveLicenseStatus,
  issuedAtIsoDate,
  loadLicensePublicKey,
  rawEd25519PublicKeyToSpki,
  readVerifiedLicenseMeta,
  skuCoversTimeBilling,
  startTimeBillingServer,
  timeBillingGateFailure,
  updateWindowThrough,
  verifyLicenseEntitlement,
} from '../src/index.ts';
import { defaultLicenseView, renderLicensePanelHtml } from '../src/ui/license-panel.ts';
import { resolveModuleDataDir } from '../src/module-contract/index.ts';

const pair = generateKeyPairSync('ed25519');
const PUBLIC_RAW = String(pair.publicKey.export({ format: 'jwk' }).x);
const BIN = fileURLToPath(new URL('../src/cli/bin.ts', import.meta.url));

function b64u(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function makeKey(payload: Record<string, unknown>, privateKey: KeyObject = pair.privateKey): string {
  const body = `SOV1.${b64u(JSON.stringify(payload))}`;
  return `${body}.${sign(null, Buffer.from(body, 'ascii'), privateKey).toString('base64url')}`;
}

const BASE = {
  licenseId: 'lic_stb_cov',
  accountEmail: 'buyer@example.com',
  productSku: 'sovereign-time-billing',
  tier: 'standard',
  seats: 3,
  modules: ['sovereign-time-billing'],
  issuedAt: 1_766_707_200,
  expiresAt: null,
  kind: 'paid',
  note: 'coverage fixture',
  license_type: 'perpetual_snapshot',
  entitled_through: '2025-12-26',
  snapshot_branch: '0.1',
};

function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'stb-lic-cov-'));
}

async function capture(argv: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const io: CliIo = {
    stdout: (t) => { stdout += t; },
    stderr: (t) => { stderr += t; },
    facts: { stdoutIsTty: false, stdinIsTty: false, env: {}, argv: [] },
    isStderrTty: false,
  };
  const code = await runCli(argv, io);
  return { code, stdout, stderr };
}

function spawnCli(
  argv: readonly string[],
  stdinText?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, ...argv], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer | string) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk: Buffer | string) => { stderr += String(chunk); });
    child.once('error', reject);
    child.once('exit', (code) => { resolve({ code: code ?? 1, stdout, stderr }); });
    if (stdinText === undefined) child.stdin.end();
    else child.stdin.end(stdinText);
  });
}

describe('license coverage: public key, SKU, and update window', () => {
  it('pins the production key digest and rejects a short SPKI input', () => {
    assert.equal(embeddedLicensePublicKeySha256(), '74d65266fa2161c48c1772d89241ca4c1fa374d7a24eb7806839d21573742965');
    assert.throws(() => rawEd25519PublicKeyToSpki(Buffer.alloc(16)));
    assert.equal(loadLicensePublicKey(pair.publicKey)?.asymmetricKeyType, 'ed25519');
  });

  it('covers payload metadata, SKU gates, and subscription or unbounded windows', () => {
    assert.equal(readVerifiedLicenseMeta('SOV1.@@@.sig'), null);
    assert.equal(readVerifiedLicenseMeta(`SOV1.${b64u('[1,2]')}.sig`), null);
    assert.equal(readVerifiedLicenseMeta(`SOV1.${b64u(JSON.stringify({ productSku: '  ' }))}.sig`), null);
    const sparse = readVerifiedLicenseMeta(`SOV1.${b64u(JSON.stringify({
      productSku: 'Sovereign-Time-Billing',
      issuedAt: 'nope',
      seats: 0,
      modules: ['', 'SOVEREIGN-TIME-BILLING', 9, 'x'.repeat(80)],
      updatesThrough: 'not-a-date',
    }))}.sig`);
    assert.equal(sparse?.productSku, 'sovereign-time-billing');
    assert.equal(sparse?.issuedAt, 0);
    assert.equal(sparse?.seats, null);
    assert.deepEqual(sparse?.modules, ['sovereign-time-billing']);
    assert.equal(sparse?.updatesThrough, null);
    const emptyModules = readVerifiedLicenseMeta(`SOV1.${b64u(JSON.stringify({
      productSku: 'sovereign-time-billing',
      modules: [],
    }))}.sig`);
    assert.deepEqual(emptyModules?.modules, ['sovereign-time-billing']);
    const noModules = readVerifiedLicenseMeta(`SOV1.${b64u(JSON.stringify({ productSku: 'sovereign-time-billing' }))}.sig`);
    assert.deepEqual(noModules?.modules, ['sovereign-time-billing']);
    assert.equal(skuCoversTimeBilling('sovereign-suite-firm'), true);
    assert.equal(skuCoversTimeBilling('  SOVEREIGN-SUITE-STANDARD  '), true);
    const key = makeKey(BASE);
    const meta = readVerifiedLicenseMeta(key);
    const verified = verifyLicenseEntitlement(key, PUBLIC_RAW);
    assert.equal(verified.ok, true);
    if (!verified.ok || meta === null) return;
    assert.equal(timeBillingGateFailure(meta, { ...verified.entitlement, tier: 'free' }), 'tier_not_entitled');
    assert.equal(timeBillingGateFailure({ ...meta, productSku: 'sovereign-payroll' }, verified.entitlement), 'sku_not_entitled');
    assert.equal(issuedAtIsoDate(BASE.issuedAt), '2025-12-26');
    const subKey = makeKey({ ...BASE, license_type: 'subscription', entitled_through: '2026-06-01' });
    const subMeta = readVerifiedLicenseMeta(subKey);
    const subVerified = verifyLicenseEntitlement(subKey, PUBLIC_RAW);
    assert.equal(subVerified.ok, true);
    if (!subVerified.ok || subMeta === null) return;
    assert.equal(updateWindowThrough(subVerified.entitlement, subMeta), '2026-06-01');
    const openPayload: Record<string, unknown> = { ...BASE };
    delete openPayload['entitled_through'];
    const openKey = makeKey(openPayload);
    const openMeta = readVerifiedLicenseMeta(openKey);
    const openVerified = verifyLicenseEntitlement(openKey, PUBLIC_RAW);
    assert.equal(openVerified.ok, true);
    if (!openVerified.ok || openMeta === null) return;
    assert.equal(updateWindowThrough(openVerified.entitlement, openMeta), null);
    const laterKey = makeKey({ ...BASE, updatesThrough: '2028-01-01' });
    const laterMeta = readVerifiedLicenseMeta(laterKey);
    const laterVerified = verifyLicenseEntitlement(laterKey, PUBLIC_RAW);
    assert.equal(laterVerified.ok, true);
    if (!laterVerified.ok || laterMeta === null) return;
    assert.equal(updateWindowThrough(laterVerified.entitlement, laterMeta), '2028-01-01');
    const leapIssued = Math.floor(Date.UTC(2024, 1, 29) / 1000);
    const leapKey = makeKey({ ...BASE, issuedAt: leapIssued, entitled_through: '2024-03-01' });
    const leapMeta = readVerifiedLicenseMeta(leapKey);
    const leapVerified = verifyLicenseEntitlement(leapKey, PUBLIC_RAW);
    assert.equal(leapVerified.ok, true);
    if (!leapVerified.ok || leapMeta === null) return;
    assert.equal(updateWindowThrough(leapVerified.entitlement, leapMeta), '2026-02-28');
  });
});

describe('license coverage: store tamper paths', () => {
  it('fails closed on fingerprint, metadata, SKU, public-key, and JSON corruption', () => {
    const dir = tmpDir();
    try {
      assert.equal(deactivateLicenseKey(dir).status, 'community');
      const key = makeKey(BASE);
      activateLicenseKey(dir, key, PUBLIC_RAW);
      const path = join(dir, 'license-activation.json');
      const stored = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      writeFileSync(path, JSON.stringify({ ...stored, keyFingerprint: 'deadbeefdeadbeef' }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(path, JSON.stringify({ ...stored, tier: 'core' }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(path, JSON.stringify({ ...stored, licenseType: 'subscription' }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(path, JSON.stringify({ ...stored, updatesUntil: '1999-01-01' }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(path, JSON.stringify({ ...stored, snapshotBranch: '9.9' }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(path, JSON.stringify({ licenseKey: key }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW, 'not-a-date').status, 'active');
      assert.equal(getActiveLicenseStatus(dir, null).status, 'tampered');
      writeFileSync(path, JSON.stringify({ licenseKey: makeKey({ ...BASE, productSku: 'sovereign-payroll' }) }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(path, JSON.stringify({ licenseKey: makeKey({ ...BASE, productSku: '   ' }) }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(path, JSON.stringify({ licenseKey: makeKey({ ...BASE, tier: 'free' }) }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(path, '[]');
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(path, JSON.stringify({ licenseKey: 12 }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(path, '{"licenseKey":"SOV1.x.y","__proto__":{"x":1}}');
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(path, 'x'.repeat(20_000));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      assert.throws(() => activateLicenseKey(dir, makeKey({ ...BASE, productSku: '   ' }), PUBLIC_RAW));
      assert.throws(() => activateLicenseKey(dir, makeKey({ ...BASE, tier: 'free' }), PUBLIC_RAW));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('license coverage: CLI input paths', () => {
  it('accepts positional files, --license-file, stdin, and rejects missing input', async () => {
    const root = tmpDir();
    const pub = join(root, 'pub.txt');
    writeFileSync(pub, PUBLIC_RAW);
    const key = makeKey(BASE);
    const keyFile = join(root, 'license.key');
    writeFileSync(keyFile, `${key}\n`);
    try {
      const bare = await capture(['license', '--data-dir', root, '--public-key-file', pub]);
      assert.equal(bare.code, 0);
      assert.equal((JSON.parse(bare.stdout) as { status: string }).status, 'community');
      const positional = await capture(['license', 'activate', keyFile, '--data-dir', root, '--public-key-file', pub]);
      assert.equal(positional.code, 0);
      const viaLicenseFile = await capture(['license', 'activate', '--license-file', keyFile, '--data-dir', root, '--public-key-file', pub]);
      assert.equal(viaLicenseFile.code, 0);
      const missing = await capture(['license', 'activate', '--data-dir', root, '--public-key-file', pub]);
      assert.equal(missing.code, 1);
      const missingFile = await capture(['license', 'activate', '--file', join(root, 'nope.key'), '--data-dir', root, '--public-key-file', pub]);
      assert.equal(missingFile.code, 1);
      const unknown = await capture(['license', 'revoke', '--data-dir', root]);
      assert.equal(unknown.code, 1);
      const asOf = await capture(['license', 'status', '--data-dir', root, '--public-key-file', pub, '--as-of', '2027-12-27']);
      assert.equal(asOf.code, 0);
      const stdinOk = await spawnCli(['license', 'activate', '--stdin', '--data-dir', root, '--public-key-file', pub], `${key}\n`);
      assert.equal(stdinOk.code, 0);
      const stdinEmpty = await spawnCli(['license', 'activate', '--stdin', '--data-dir', root, '--public-key-file', pub], '   \n');
      assert.equal(stdinEmpty.code, 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('license coverage: UI routes and panel labels', () => {
  it('renders default, perpetual, and tampered panel copy without em dashes', () => {
    const html = renderLicensePanelHtml();
    assert.match(html, /Community \/ Free/);
    assert.equal(html.includes('\u2014'), false);
    assert.equal(defaultLicenseView().status.status, 'community');
    const perpetual = renderLicensePanelHtml({
      csrf: 'abc',
      status: {
        ...defaultLicenseView().status,
        status: 'perpetual-fallback',
        tier: 'standard',
        licenseType: 'perpetual_snapshot',
        updatesUntil: '2025-12-26',
        seats: 2,
        keyFingerprint: 'abcd',
      },
    });
    assert.match(perpetual, /perpetual fallback/);
    const tampered = renderLicensePanelHtml({
      csrf: 'abc',
      status: { ...defaultLicenseView().status, status: 'tampered', notice: 'tampered' },
    });
    assert.match(tampered, /Tampered activation record/);
  });

  it('rejects oversized, empty, and unconfigured license mutations', async () => {
    const root = tmpDir();
    const dataDir = resolveModuleDataDir(root);
    const server = await startTimeBillingServer({ dataDir, port: 0, licensePublicKey: PUBLIC_RAW });
    const origin = new URL(server.url).origin;
    try {
      const bodyCsrf = await fetch(`${server.url}/api/license`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ licenseKey: makeKey(BASE), csrf: server.csrfToken }),
      });
      assert.equal(bodyCsrf.status, 200);
      const empty = await fetch(`${server.url}/api/license`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, 'x-sovereign-csrf': server.csrfToken },
        body: '',
      });
      assert.equal(empty.status, 400);
      const arrayBody = await fetch(`${server.url}/api/license`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, 'x-sovereign-csrf': server.csrfToken },
        body: '[]',
      });
      assert.equal(arrayBody.status, 400);
      const huge = await fetch(`${server.url}/api/license`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, 'x-sovereign-csrf': server.csrfToken },
        body: JSON.stringify({ licenseKey: `SOV1.${'a'.repeat(20_000)}` }),
      });
      assert.equal(huge.status, 400);
      const noCsrfDelete = await fetch(`${server.url}/api/license`, {
        method: 'DELETE',
        headers: { origin },
      });
      assert.equal(noCsrfDelete.status, 403);
      const put = await fetch(`${server.url}/api/license`, { method: 'PUT', headers: { origin } });
      assert.equal(put.status, 405);
    } finally {
      await new Promise<void>((resolveClose) => { server.server.close(() => { resolveClose(); }); });
    }
    const locked = await startTimeBillingServer({ dataDir, port: 0, licensePublicKey: null });
    try {
      const denied = await fetch(`${locked.url}/api/license`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: new URL(locked.url).origin,
          'x-sovereign-csrf': locked.csrfToken,
        },
        body: JSON.stringify({ licenseKey: makeKey(BASE) }),
      });
      assert.equal(denied.status, 400);
      const status = await (await fetch(`${locked.url}/api/license`)).json() as { status: string };
      assert.equal(status.status, 'tampered');
    } finally {
      await new Promise<void>((resolveClose) => { locked.server.close(() => { resolveClose(); }); });
      rmSync(root, { recursive: true, force: true });
    }
  });
});
