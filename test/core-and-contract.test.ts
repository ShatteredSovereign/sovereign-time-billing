import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  SOVEREIGN_MODULE_CONTRACT,
  TIME_BILLING_CONTRACT_TAG,
  TIME_BILLING_MANIFEST,
  TimeBillingError,
  assertCents,
  assertInSet,
  assertInsideRoot,
  assertIsoDate,
  assertNonEmptyText,
  assertNonNegativeCents,
  assertPositiveCents,
  assertPositiveInt,
  assertSafeId,
  assertSeatPermission,
  assertSegregationOfDuties,
  canPerformAction,
  computePercentBps,
  computeTimeAmountCents,
  createStandaloneContext,
  daysBetweenIsoDates,
  encodeCsv,
  ensureSafeDir,
  formatCents,
  formatPercentBps,
  neutralizeCsvCell,
  parseJsonSafe,
  parseMoneyToCents,
  readBoundedUtf8,
  resolveModuleDataDir,
  sumCents,
  writeJsonAtomic,
} from '../src/index.ts';

describe('core money, validation, CSV, and fs-atomic security', () => {
  it('parses, formats, and computes exact integer cents without floats', () => {
    assert.equal(parseMoneyToCents('125.50'), 12550);
    assert.equal(parseMoneyToCents('$1,234.5'), 123450);
    assert.equal(parseMoneyToCents('-42'), -4200);
    assert.equal(formatCents(123450), '$1,234.50');
    assert.equal(formatCents(-1205), '-$12.05');
    assert.equal(computeTimeAmountCents(90, 25000), 37500);
    assert.equal(computeTimeAmountCents(1, 10000), 167); // 10000/60 = 166.67 -> 167 half-up
    assert.equal(sumCents([100, 250, -50]), 300);
    assert.equal(computePercentBps(925, 1000), 9250);
    assert.equal(computePercentBps(-50, 200), -2500);
    assert.equal(computePercentBps(100, 0), 0);
    assert.equal(formatPercentBps(9250), '92.50%');
    assert.equal(formatPercentBps(-2500), '-25.00%');

    assert.throws(() => assertCents(Number.NaN), TimeBillingError);
    assert.throws(() => assertCents(12.34), TimeBillingError);
    assert.throws(() => assertPositiveCents(0), TimeBillingError);
    assert.throws(() => assertNonNegativeCents(-1), TimeBillingError);
    assert.throws(() => parseMoneyToCents('abc'), TimeBillingError);
    assert.throws(() => computeTimeAmountCents(-5, 10000), TimeBillingError);
  });

  it('validates strings, IDs, ISO dates, and enums fail-closed', () => {
    assert.equal(assertNonEmptyText('  hello  ', 't'), 'hello');
    assert.throws(() => assertNonEmptyText('   ', 't'), TimeBillingError);
    assert.throws(() => assertNonEmptyText('abcdef', 't', 3), TimeBillingError);
    assert.equal(assertSafeId('acme_01-a.b', 'id'), 'acme_01-a.b');
    assert.throws(() => assertSafeId('../etc', 'id'), TimeBillingError);
    assert.equal(assertIsoDate('2026-02-28'), '2026-02-28');
    assert.throws(() => assertIsoDate('2026-02-30'), TimeBillingError);
    assert.throws(() => assertIsoDate('not-a-date'), TimeBillingError);
    assert.equal(daysBetweenIsoDates('2026-01-01', '2026-01-31'), 30);
    assert.equal(assertPositiveInt(10, 'n', 20), 10);
    assert.throws(() => assertPositiveInt(0, 'n'), TimeBillingError);
    assert.throws(() => assertPositiveInt(25, 'n', 20), TimeBillingError);
    assert.equal(assertInSet('a', new Set(['a', 'b'] as const), 'x'), 'a');
    assert.throws(() => assertInSet('z', new Set(['a', 'b'] as const), 'x'), TimeBillingError);
  });

  it('neutralizes spreadsheet formula injection in CSV exports (FM-016)', () => {
    assert.equal(neutralizeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(neutralizeCsvCell('  +cmd'), "'  +cmd");
    assert.equal(neutralizeCsvCell('-1+1'), "'-1+1");
    assert.equal(neutralizeCsvCell('@alert'), "'@alert");
    const csv = encodeCsv(['Name', 'Memo'], [['Acme, "Inc."', '=1+1']]);
    assert.ok(csv.includes('"Acme, ""Inc."""'));
    assert.ok(csv.includes("'=1+1"));
  });

  it('enforces symlink rejection, path containment, bounded reads, and prototype-pollution blocking', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-fs-'));
    try {
      const safe = ensureSafeDir(dir);
      const target = assertInsideRoot(safe, 'sub.json');
      writeJsonAtomic(target, { ok: true });
      assert.equal((parseJsonSafe(readBoundedUtf8(target)) as { ok: boolean }).ok, true);

      // Path traversal blocked (FM-008)
      assert.throws(() => assertInsideRoot(safe, '../escape.json'), (e: unknown) => e instanceof TimeBillingError && e.code === 'FS_SECURITY');

      // Symlink blocked (FM-031)
      const linkPath = join(safe, 'evil-link.json');
      symlinkSync(target, linkPath);
      assert.throws(() => readBoundedUtf8(linkPath), (e: unknown) => e instanceof TimeBillingError && e.code === 'FS_SECURITY');

      // Oversized file blocked
      const bigPath = join(safe, 'big.txt');
      writeFileSync(bigPath, 'x'.repeat(200));
      assert.throws(() => readBoundedUtf8(bigPath, 100), (e: unknown) => e instanceof TimeBillingError && e.code === 'FS_SECURITY');
      assert.throws(() => readBoundedUtf8(bigPath, 0), TimeBillingError);

      // Prototype pollution blocked (FM-014)
      assert.throws(() => parseJsonSafe('{"__proto__":{"polluted":true}}'), (e: unknown) => e instanceof TimeBillingError && e.code === 'STORAGE_CORRUPT');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('sovereign.module.v1 contract, non-destructive storage, and RBAC/SoD', () => {
  it('exports exact sovereign.module.v1 manifest and resolves non-destructive time-billing/ paths', () => {
    assert.equal(TIME_BILLING_MANIFEST.contract, SOVEREIGN_MODULE_CONTRACT);
    assert.equal(TIME_BILLING_MANIFEST.moduleContractTag, TIME_BILLING_CONTRACT_TAG);
    assert.equal(TIME_BILLING_MANIFEST.id, 'time-billing');
    assert.equal(TIME_BILLING_MANIFEST.required, false);

    const base = mkdtempSync(join(tmpdir(), 'stb-mod-'));
    try {
      const standaloneDir = resolveModuleDataDir(base);
      assert.ok(standaloneDir.endsWith('time-billing'));

      const companyDir = resolveModuleDataDir(base, { activeCompanyId: 'acme-llc', activeBooksPath: null });
      assert.ok(companyDir.includes('acme-llc') && companyDir.endsWith('time-billing'));

      const booksDir = resolveModuleDataDir(base, { activeCompanyId: 'ignored', activeBooksPath: join(base, 'books.sqlite') });
      assert.ok(booksDir.endsWith('time-billing'));

      const ctx = createStandaloneContext('Solo CPA', 2026);
      assert.equal(ctx.activeSeatRole, 'owner');
      assert.equal(ctx.taxYear, 2026);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('enforces Firm Server RBAC permissions and segregation of duties', () => {
    assert.equal(canPerformAction('partner', 'trust:transfer'), true);
    assert.equal(canPerformAction('read-only', 'time:write'), false);
    assert.throws(
      () => assertSeatPermission({ activeSeatRole: 'preparer', activeSeatId: 'u1' }, 'wip:approve'),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'RBAC_DENIED',
    );
    // Partner cannot approve their own WIP adjustment under SoD
    assert.throws(
      () => assertSegregationOfDuties({ activeSeatRole: 'partner', activeSeatId: 'p1' }, 'p1', 'WIP adjustment'),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'SEGREGATION_OF_DUTIES',
    );
    // Different partner can approve
    assert.doesNotThrow(() => assertSegregationOfDuties({ activeSeatRole: 'partner', activeSeatId: 'p2' }, 'p1', 'WIP adjustment'));
    // Solo owner mode bypasses SoD
    assert.doesNotThrow(() => assertSegregationOfDuties({ activeSeatRole: 'owner', activeSeatId: 'own1' }, 'own1', 'invoice'));
  });
});
