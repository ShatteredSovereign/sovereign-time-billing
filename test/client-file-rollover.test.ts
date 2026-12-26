import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  listClientBillingFiles,
  listClientYears,
  migrateBillingClientCatalog,
  migrateBillingClientFile,
  migrateBillingLedgerAdditive,
  rolloverClientBillingFile,
  rolloverClientBillingYear,
  sha256Canonical,
  type ClientBillingFile,
  type ClientBillingStore,
} from '../src/index.ts';

function sourceFile(overrides: Partial<ClientBillingFile> = {}): ClientBillingFile {
  return {
    schemaVersion: '1.0.0',
    fileId: 'billing:c1:2026',
    year: 2026,
    clientId: 'c1',
    engagementId: 'e1',
    profile: {
      id: 'c1', name: 'Acme', email: 'a@example.test', taxId: '12-3456789',
      active: true, createdAt: '2026-01-01T00:00:00.000Z', clientId: 'c1',
    },
    rateCards: [{
      id: 'r1', staffId: 's1', clientId: 'c1', engagementId: 'e1',
      rateCentsPerHour: 25000, effectiveDate: '2026-01-01',
    }],
    engagements: [{
      id: 'e1', clientId: 'c1', name: '2026 Audit', type: 'audit', billingModel: 'hourly',
      fixedFeeCents: 0, status: 'active', taxYear: 2026, createdAt: '2026-01-02T00:00:00.000Z',
    }, {
      id: 'e0', clientId: 'c1', name: 'Closed', type: 'tax', billingModel: 'hourly',
      fixedFeeCents: 0, status: 'completed', taxYear: 2026, createdAt: '2026-01-02T00:00:00.000Z',
    }],
    recurringFees: [{
      id: 'rf1', clientId: 'c1', engagementId: 'e1', kind: 'retainer', cadence: 'monthly',
      amountCents: 50000, startDate: '2026-01-01', nextBillDate: '2026-02-01',
      status: 'active', lastBilledInvoiceId: 'inv-1',
    }],
    evergreenRetainers: [{
      id: 'eg1', clientId: 'c1', engagementId: 'e1', floorCents: 10000,
      replenishToCents: 25000, status: 'active',
    }],
    timeEntries: [],
    invoices: [{
      id: 'inv-1', invoiceNumber: 'INV-2026-0001', clientId: 'c1', engagementId: 'e1',
      issueDate: '2026-03-15', dueDate: '2026-04-14', status: 'approved', lines: [],
      subtotalCents: 12000, creditCents: 0, paidCents: 0, balanceCents: 12000,
      createdBySeatId: null, approvedBySeatId: 'owner', idempotencyKey: 'k1',
    }],
    trustLedger: [{
      id: 'tr-1', clientId: 'c1', date: '2026-03-01', type: 'deposit', deltaCents: 40000,
      runningBalanceCents: 40000, invoiceId: null, reference: 'WIRE-1', memo: 'Retainer',
      approvedBySeatId: 'owner',
    }],
    trustOpeningBalanceCents: 0,
    billedWipCents: 12000,
    realizationBps: 6316,
    ...overrides,
  };
}

function storeOf(file: ClientBillingFile = sourceFile()): ClientBillingStore {
  return { files: [file], rollovers: [] };
}

describe('client-file YoY linking, queries, and idempotent rollover', () => {
  it('lists client billing files and years deterministically', () => {
    const store: ClientBillingStore = {
      files: [
        sourceFile({ fileId: 'billing:c1:2027', year: 2027 }),
        sourceFile(),
        sourceFile({ fileId: 'billing:c2:2026', clientId: 'c2', profile: { ...sourceFile().profile, id: 'c2' } }),
      ],
      rollovers: [],
    };
    const files = listClientBillingFiles(store, 'c1');
    assert.deepEqual(files.map((row) => row.year), [2026, 2027]);
    assert.deepEqual(listClientYears(store, 'c1'), [2026, 2027]);
    assert.equal(listClientBillingFiles(store, 'c2').length, 1);
  });

  it('rolls over profile, rates, active engagements, and trust opening balance', () => {
    const source = sourceFile();
    const before = sha256Canonical(source);
    const result = rolloverClientBillingYear(storeOf(source), { clientId: 'c1', sourceYear: 2026 });
    assert.equal(result.alreadyRolledOver, false);
    assert.equal(result.file.year, 2027);
    assert.equal(result.file.clientId, 'c1');
    assert.equal(result.file.profile.name, 'Acme');
    assert.equal(result.file.rateCards.length, 1);
    assert.equal(result.file.engagements.length, 1);
    assert.equal(result.file.engagements[0]?.id, 'e1:y2027');
    assert.equal(result.file.engagements[0]?.taxYear, 2027);
    assert.equal(result.file.recurringFees[0]?.id, 'rf1:y2027');
    assert.equal(result.file.trustOpeningBalanceCents, 40000);
    assert.equal(result.file.trustLedger.length, 1);
    assert.equal(result.file.trustLedger[0]?.id, 'tr-open:c1:2027');
    assert.equal(result.file.trustLedger[0]?.deltaCents, 40000);
    assert.equal(result.file.rolloverAudit?.[0]?.action, 'yoy-rollover');
    assert.equal(result.file.billedWipCents, 0);
    assert.equal(result.file.realizationBps, 0);
    assert.equal(BigInt(result.file.billedWipCents), 0n);
    assert.equal(BigInt(result.file.realizationBps), 0n);
    assert.equal(result.file.invoices.length, 1);
    assert.equal(result.file.invoices[0]?.id, 'inv-1');
    assert.equal(result.file.invoices[0]?.balanceCents, 12000);
    assert.equal(result.file.invoices[0]?.engagementId, 'e1:y2027');
    assert.equal(result.file.timeEntries.length, 0);
    const prior = result.store.files.find((row) => row.year === 2026);
    assert.equal(sha256Canonical(prior), before);
    assert.equal(prior?.invoices.length, 1);
    assert.equal(prior?.trustLedger[0]?.id, 'tr-1');
    assert.equal(prior?.billedWipCents, 12000);
  });

  it('is idempotent for the same client/source/target triple', () => {
    const first = rolloverClientBillingFile(storeOf(), { clientId: 'c1', sourceYear: 2026, targetYear: 2027 });
    const second = rolloverClientBillingYear(first.store, { clientId: 'c1', sourceYear: 2026, targetYear: 2027 });
    assert.equal(second.alreadyRolledOver, true);
    assert.equal(second.file.fileId, first.file.fileId);
    assert.equal(second.link.hash, first.link.hash);
    assert.equal(second.store.files.length, 2);
    assert.equal(second.file.trustLedger.length, 1);
    assert.equal(second.file.engagements.length, 1);
    assert.equal(sha256Canonical(second.file), sha256Canonical(first.file));
  });

  it('fails closed when sourceYear is missing or targetYear is not after sourceYear', () => {
    assert.throws(() => rolloverClientBillingYear(storeOf(), { clientId: 'c1', sourceYear: 2025 }), /No billing client file/);
    assert.throws(() => rolloverClientBillingYear(storeOf(), { clientId: 'c1', sourceYear: 2026, targetYear: 2026 }), /must be after/);
    assert.throws(() => rolloverClientBillingYear(storeOf(), { clientId: 'c1', sourceYear: 2026, targetYear: 2025 }), /must be after/);
  });
});

describe('lossless additive schema migration', () => {
  it('preserves unknown fields and omitted clientId/engagementId', () => {
    const migrated = migrateBillingClientFile({
      year: 2026,
      customHandoffNote: 'keep-me',
      profile: { id: 'c1', name: 'Acme', email: '', taxId: '', active: true, createdAt: '' },
      engagements: [{ id: 'e1', name: 'Audit', extraMatterCode: 'X1' }],
      invoices: [{ id: 'inv-1', invoiceNumber: 'INV-1' }],
      trustLedger: [{ id: 'tr-1', deltaCents: 100, runningBalanceCents: 100 }],
      rateCards: [{ id: 'r1', staffId: 's1', rateCentsPerHour: 1000, effectiveDate: '2026-01-01' }],
      timeEntries: [{ id: 't1', staffId: 's1' }],
      recurringFees: [{ id: 'rf1', amountCents: 1 }],
    });
    assert.equal(migrated['customHandoffNote'], 'keep-me');
    assert.equal(migrated.clientId, undefined);
    assert.equal(migrated.engagements[0]?.clientId, undefined);
    assert.equal((migrated.engagements[0] as { extraMatterCode?: string } | undefined)?.extraMatterCode, 'X1');
    assert.equal(migrated.invoices[0]?.engagementId, undefined);
    const catalog = migrateBillingClientCatalog({
      files: [migrated],
      rollovers: [],
      catalogNote: 'also-keep',
    });
    assert.equal(catalog['catalogNote'], 'also-keep');
    assert.equal(catalog.files[0]?.['customHandoffNote'], 'keep-me');
  });

  it('migrates a stored ledger without dropping unknown fields', () => {
    const migrated = migrateBillingLedgerAdditive({
      schemaVersion: '1.0.0',
      clients: [{ id: 'c1', name: 'Acme', email: '', taxId: '', active: true, createdAt: '' }],
      engagements: [{ id: 'e1', name: 'Audit', customFlag: true }],
      firmCustom: { region: 'gulf' },
    });
    assert.deepEqual(migrated['firmCustom'], { region: 'gulf' });
    const engagements = migrated['engagements'] as { customFlag?: boolean; clientId?: string }[];
    assert.equal(engagements[0]?.customFlag, true);
    assert.equal(engagements[0]?.clientId, undefined);
  });
});
