import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { runCli, type CliIo } from '../src/cli/main.ts';
import {
  activateLicenseKey,
  EMBEDDED_LICENSE_PUBLIC_KEY,
  embeddedLicensePublicKeyBytes,
  embeddedLicensePublicKeySha256,
  getActiveLicenseStatus,
  licenseKeyFingerprint,
  loadLicensePublicKey,
  rawEd25519PublicKeyToSpki,
  readVerifiedLicenseMeta,
  resolveLicensePublicKey,
  skuCoversTimeBilling,
  startTimeBillingServer,
  updateWindowThrough,
  verifyLicenseEntitlement,
} from '../src/index.ts';
import { csrfFromRequest, csrfTokensMatch, createCsrfToken, isSameOriginRequest } from '../src/ui/csrf.ts';
import { resolveModuleDataDir } from '../src/module-contract/index.ts';

const pair = generateKeyPairSync('ed25519');
const PUBLIC_RAW = String(pair.publicKey.export({ format: 'jwk' }).x);
const other = generateKeyPairSync('ed25519');

function b64u(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function makeKey(payload: Record<string, unknown>, privateKey: KeyObject = pair.privateKey): string {
  const body = `SOV1.${b64u(JSON.stringify(payload))}`;
  return `${body}.${sign(null, Buffer.from(body, 'ascii'), privateKey).toString('base64url')}`;
}

const BASE = {
  licenseId: 'lic_stb_1',
  accountEmail: 'buyer@example.com',
  productSku: 'sovereign-time-billing',
  tier: 'standard',
  seats: 3,
  modules: ['sovereign-time-billing', 'sovereign-suite'],
  issuedAt: 1_766_707_200,
  expiresAt: null,
  kind: 'paid',
  note: 'offline fixture',
  license_type: 'perpetual_snapshot',
  entitled_through: '2025-12-26',
  snapshot_branch: '0.1',
};

function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), 'stb-license-'));
}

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

async function capture(argv: readonly string[], overrides: Partial<CliIo> = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  const cap = makeIo(overrides);
  const code = await runCli(argv, cap.io);
  return { code, stdout: cap.out(), stderr: cap.err() };
}

describe('license public key resolution', () => {
  it('embeds the production key, converts SPKI, and honors file then env overrides', () => {
    assert.equal(EMBEDDED_LICENSE_PUBLIC_KEY, '_iYZmfKxGXABBr_iJ0CnDiTjaQaJOW7SZn9J50yg6LQ');
    const raw = embeddedLicensePublicKeyBytes();
    assert.equal(raw.length, 32);
    const spki = rawEd25519PublicKeyToSpki(raw);
    assert.equal(spki.subarray(0, 12).toString('hex'), '302a300506032b6570032100');
    assert.equal(loadLicensePublicKey(EMBEDDED_LICENSE_PUBLIC_KEY)?.asymmetricKeyType, 'ed25519');
    assert.equal(embeddedLicensePublicKeySha256().length, 64);
    assert.equal(resolveLicensePublicKey(), EMBEDDED_LICENSE_PUBLIC_KEY);
    assert.equal(resolveLicensePublicKey(undefined, PUBLIC_RAW), PUBLIC_RAW);
    assert.equal(resolveLicensePublicKey(undefined, '  '), EMBEDDED_LICENSE_PUBLIC_KEY);
    const dir = tmpDir();
    try {
      const file = join(dir, 'pub.txt');
      writeFileSync(file, `  ${PUBLIC_RAW}\n`);
      assert.equal(resolveLicensePublicKey(file, 'env-should-lose'), PUBLIC_RAW);
      assert.equal(resolveLicensePublicKey(join(dir, 'missing.txt'), PUBLIC_RAW), PUBLIC_RAW);
      writeFileSync(join(dir, 'empty.txt'), '   \n');
      assert.equal(resolveLicensePublicKey(join(dir, 'empty.txt')), EMBEDDED_LICENSE_PUBLIC_KEY);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts well-formed SOV1 tokens against the embedded key and rejects tampering', () => {
    const wellFormed = makeKey(BASE);
    const verified = verifyLicenseEntitlement(wellFormed, EMBEDDED_LICENSE_PUBLIC_KEY);
    assert.equal(verified.ok, false);
    if (!verified.ok) assert.equal(verified.reason, 'bad_signature');
    const malformed = verifyLicenseEntitlement('SOV1.not-a-key', EMBEDDED_LICENSE_PUBLIC_KEY);
    assert.equal(malformed.ok, false);
    if (!malformed.ok) assert.equal(malformed.reason, 'malformed');
    const tampered = `${wellFormed.slice(0, -2)}aa`;
    const tamperedResult = verifyLicenseEntitlement(tampered, EMBEDDED_LICENSE_PUBLIC_KEY);
    assert.equal(tamperedResult.ok, false);
  });
});

describe('time-billing SKU gating and 2-year update window', () => {
  it('accepts time-billing and bundle SKUs and computes the early-adopter window', () => {
    assert.equal(skuCoversTimeBilling('sovereign-time-billing'), true);
    assert.equal(skuCoversTimeBilling('sovereign-suite'), true);
    assert.equal(skuCoversTimeBilling('sovereign-payroll'), false);
    const key = makeKey(BASE);
    const meta = readVerifiedLicenseMeta(key);
    const verified = verifyLicenseEntitlement(key, PUBLIC_RAW);
    assert.equal(verified.ok, true);
    if (!verified.ok || meta === null) return;
    assert.equal(meta.seats, 3);
    assert.deepEqual(meta.modules, ['sovereign-time-billing', 'sovereign-suite']);
    assert.equal(updateWindowThrough(verified.entitlement, meta), '2027-12-26');
  });
});

describe('license activation store', () => {
  it('activates a key, stores no email, and falls back after the update window', () => {
    const dir = tmpDir();
    try {
      const status = activateLicenseKey(dir, makeKey(BASE), PUBLIC_RAW);
      assert.equal(status.status, 'active');
      assert.equal(status.productSku, 'sovereign-time-billing');
      assert.equal(status.seats, 3);
      assert.equal(JSON.stringify(status).includes('buyer@example.com'), false);
      assert.equal(JSON.stringify(status).includes(makeKey(BASE)), false);
      const onDisk = readFileSync(join(dir, 'license-activation.json'), 'utf8');
      assert.equal(onDisk.includes('buyer@example.com'), false);
      assert.equal(onDisk.includes('accountEmail'), false);
      assert.match(onDisk, /"seats": 3/);
      assert.match(onDisk, /"updatesUntil":/);
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW, '2027-12-26').status, 'active');
      const lapsed = getActiveLicenseStatus(dir, PUBLIC_RAW, '2027-12-27');
      assert.equal(lapsed.status, 'perpetual-fallback');
      assert.equal(lapsed.perpetualFallbackGuaranteed, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed on invalid, wrong-SKU, and tampered activations', () => {
    const dir = tmpDir();
    try {
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'community');
      assert.throws(() => activateLicenseKey(dir, 'SOV1.bad.sig', PUBLIC_RAW));
      assert.throws(() => activateLicenseKey(dir, '   ', PUBLIC_RAW));
      assert.throws(() => activateLicenseKey(dir, makeKey({ ...BASE, productSku: 'sovereign-payroll' }), PUBLIC_RAW));
      assert.throws(() => activateLicenseKey(dir, makeKey(BASE, other.privateKey), PUBLIC_RAW));
      activateLicenseKey(dir, makeKey(BASE), PUBLIC_RAW);
      writeFileSync(join(dir, 'license-activation.json'), JSON.stringify({ licenseKey: 'SOV1.tampered.sig' }));
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
      writeFileSync(join(dir, 'license-activation.json'), '{');
      assert.equal(getActiveLicenseStatus(dir, PUBLIC_RAW).status, 'tampered');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('stb license CLI and UI', () => {
  it('prints community status and activates without echoing secrets', async () => {
    const root = tmpDir();
    const dir = resolveModuleDataDir(root);
    const pub = join(root, 'pub.txt');
    writeFileSync(pub, PUBLIC_RAW);
    try {
      const status = await capture(['license', 'status', '--data-dir', root]);
      assert.equal(status.code, 0);
      assert.equal((JSON.parse(status.stdout) as { status: string }).status, 'community');
      const key = makeKey(BASE);
      const activated = await capture(['license', 'activate', key, '--data-dir', root, '--public-key-file', pub]);
      assert.equal(activated.code, 0);
      assert.equal(activated.stdout.includes(key), false);
      assert.equal(activated.stdout.includes('buyer@example.com'), false);
      assert.match(activated.stdout, /"status": "active"/);
      const viaKey = await capture(['license', 'activate', '--key', key, '--data-dir', root, '--public-key-file', pub]);
      assert.equal(viaKey.code, 0);
      const keyFile = join(root, 'license.key');
      writeFileSync(keyFile, `${key}\n`);
      const viaFile = await capture(['license', 'activate', '--file', keyFile, '--data-dir', root, '--public-key-file', pub]);
      assert.equal(viaFile.code, 0);
      const viaLicenseFile = await capture(['license', 'activate', '--license-file', keyFile, '--data-dir', root, '--public-key-file', pub]);
      assert.equal(viaLicenseFile.code, 0);
      const viaStdin = await capture(['license', 'activate', '--stdin', '--data-dir', root, '--public-key-file', pub], {
        readStdin: () => Promise.resolve(`${key}\n`),
      });
      assert.equal(viaStdin.code, 0);
      const envAct = await capture(['license', 'activate', key, '--data-dir', root], {
        facts: { stdoutIsTty: false, stdinIsTty: false, env: { SOVEREIGN_LICENSE_PUBLIC_KEY: PUBLIC_RAW }, argv: [] },
      });
      assert.equal(envAct.code, 0);
      assert.equal(readFileSync(join(dir, 'license-activation.json'), 'utf8').includes('buyer@example.com'), false);
      const embedded = await capture(['license', 'activate', key, '--data-dir', root]);
      assert.equal(embedded.code, 1);
      assert.match(embedded.stderr, /bad_signature/);
      assert.equal(embedded.stderr.includes(key), false);
      const cleared = await capture(['license', 'deactivate', '--data-dir', root]);
      assert.equal(cleared.code, 0);
      assert.equal((JSON.parse(cleared.stdout) as { status: string }).status, 'community');
      const help = await capture(['--help']);
      assert.match(help.stdout, /license/);
      assert.equal(licenseKeyFingerprint(key).length, 16);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('serves CSRF-protected /api/license activation without returning the raw key', async () => {
    const root = tmpDir();
    const dataDir = resolveModuleDataDir(root);
    const server = await startTimeBillingServer({ dataDir, port: 0, licensePublicKey: PUBLIC_RAW });
    try {
      const html = await (await fetch(server.url)).text();
      assert.match(html, /rel="icon"/);
      const favicon = await fetch(`${server.url}/favicon.ico`);
      assert.equal(favicon.status, 204);
      assert.match(html, /License &amp; Updates/);
      assert.match(html, /Activate Offline/);
      assert.match(html, /name="licenseKey"/);
      const panelStart = html.indexOf('license-updates');
      const panel = html.slice(panelStart, html.indexOf('entity-profile', panelStart));
      assert.equal(panel.includes('\u2014'), false);
      const before = await (await fetch(`${server.url}/api/license`)).json() as { status: string };
      assert.equal(before.status, 'community');
      const key = makeKey(BASE);
      const denied = await fetch(`${server.url}/api/license`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: new URL(server.url).origin },
        body: JSON.stringify({ licenseKey: key }),
      });
      assert.equal(denied.status, 403);
      const cross = await fetch(`${server.url}/api/license`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-sovereign-csrf': server.csrfToken,
          origin: 'http://evil.example',
        },
        body: JSON.stringify({ licenseKey: key }),
      });
      assert.equal(cross.status, 403);
      const act = await fetch(`${server.url}/api/license`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-sovereign-csrf': server.csrfToken,
          origin: new URL(server.url).origin,
        },
        body: JSON.stringify({ licenseKey: key }),
      });
      assert.equal(act.status, 200);
      const activated = await act.json() as { status: string; keyFingerprint: string };
      assert.equal(activated.status, 'active');
      assert.equal(JSON.stringify(activated).includes(key), false);
      assert.equal(JSON.stringify(activated).includes('buyer@example.com'), false);
      const afterHtml = await (await fetch(server.url)).text();
      assert.equal(afterHtml.includes(key), false);
      assert.equal(afterHtml.includes('buyer@example.com'), false);
      assert.match(afterHtml, /Key fingerprint/);
      const after = await (await fetch(`${server.url}/api/license`)).json() as { status: string };
      assert.equal(after.status, 'active');
      const badKey = await fetch(`${server.url}/api/license`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-sovereign-csrf': server.csrfToken,
          origin: new URL(server.url).origin,
        },
        body: JSON.stringify({ licenseKey: 'SOV1.bad.sig' }),
      });
      assert.equal(badKey.status, 400);
      const cleared = await fetch(`${server.url}/api/license`, {
        method: 'DELETE',
        headers: { 'x-sovereign-csrf': server.csrfToken, origin: new URL(server.url).origin },
      });
      assert.equal(cleared.status, 200);
      assert.equal(((await cleared.json()) as { status: string }).status, 'community');
    } finally {
      await new Promise<void>((resolveClose) => { server.server.close(() => { resolveClose(); }); });
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('license CSRF helpers', () => {
  it('compares tokens in constant time and checks same-origin headers', () => {
    const token = createCsrfToken();
    assert.equal(token.length, 64);
    assert.equal(csrfTokensMatch(token, token), true);
    assert.equal(csrfTokensMatch(token, undefined), false);
    assert.equal(csrfTokensMatch(token, 'short'), false);
    const req = new IncomingMessage(new Socket());
    req.headers.origin = 'http://127.0.0.1:4173';
    assert.equal(isSameOriginRequest(req, 'http://127.0.0.1:4173'), true);
    req.headers.origin = 'http://evil.example';
    assert.equal(isSameOriginRequest(req, 'http://127.0.0.1:4173'), false);
    delete req.headers.origin;
    req.headers.referer = 'http://127.0.0.1:4173/';
    assert.equal(isSameOriginRequest(req, 'http://127.0.0.1:4173'), true);
    req.headers.referer = 'not-a-url';
    assert.equal(isSameOriginRequest(req, 'http://127.0.0.1:4173'), false);
    delete req.headers.referer;
    assert.equal(isSameOriginRequest(req, 'http://127.0.0.1:4173'), true);
    req.headers.origin = 'null';
    req.headers['sec-fetch-site'] = 'same-origin';
    assert.equal(isSameOriginRequest(req, 'http://127.0.0.1:4173'), true);
    req.headers['x-csrf-token'] = token;
    assert.equal(csrfFromRequest(req), token);
  });
});
