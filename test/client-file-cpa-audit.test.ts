import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addClient,
  addEngagement,
  addExpense,
  addStaff,
  addTimeEntry,
  createEmptyLedger,
  approveInvoice,
  exportClientBillingArchive,
  generateEngagementInvoice,
  recordPayment,
  rolloverClientBillingYear,
  setRateOverride,
  snapshotClientBillingFile,
  snapshotClientBillingStore,
  verifyClientBillingArchive,
  type ClientBillingFile,
  type ClientBillingStore,
  type TimeBillingError,
} from '../src/index.ts';
import { maskArchiveRecord } from '../src/client/archive-mask.ts';

const OWNER = { activeSeatRole: 'owner' as const, activeSeatId: 'owner' };

function sourceFile(overrides: Partial<ClientBillingFile> = {}): ClientBillingFile {
  return {
    schemaVersion: '1.0.0',
    fileId: 'billing:c1:2026',
    year: 2026,
    clientId: 'c1',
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
    }],
    recurringFees: [],
    evergreenRetainers: [],
    timeEntries: [],
    expenses: [],
    invoices: [],
    payments: [],
    trustLedger: [{
      id: 'tr-1', clientId: 'c1', date: '2026-03-01', type: 'deposit', deltaCents: 40000,
      runningBalanceCents: 40000, invoiceId: null, reference: 'WIRE-1', memo: 'Retainer',
      approvedBySeatId: 'owner',
    }],
    trustOpeningBalanceCents: 0,
    billedWipCents: 0,
    realizationBps: 0,
    ...overrides,
  };
}

function errorCode(err: unknown): string {
  return (err as TimeBillingError).code;
}

describe('CPA audit P1/P2 client-file isolation, masking, AR, and payments', () => {
  it('P1 rejects repeat-rollover fileId collisions owned by another client', () => {
    const first = rolloverClientBillingYear({ files: [sourceFile()], rollovers: [] }, { clientId: 'c1', sourceYear: 2026 });
    const hijacked: ClientBillingStore = {
      files: first.store.files.map((file) => (
        file.year === 2027 ? { ...file, clientId: 'c2', profile: { ...file.profile, id: 'c2', clientId: 'c2' } } : file
      )),
      rollovers: first.store.rollovers,
    };
    assert.throws(
      () => rolloverClientBillingYear(hijacked, { clientId: 'c1', sourceYear: 2026 }),
      (err: unknown) => errorCode(err) === 'STATE_CONFLICT',
    );
    const collisionStore: ClientBillingStore = {
      files: [
        sourceFile(),
        sourceFile({ fileId: 'billing:c1:2027', year: 2027, clientId: 'c2', profile: { ...sourceFile().profile, id: 'c2' } }),
      ],
      rollovers: [],
    };
    assert.throws(
      () => rolloverClientBillingYear(collisionStore, { clientId: 'c1', sourceYear: 2026 }),
      (err: unknown) => errorCode(err) === 'STATE_CONFLICT',
    );
  });

  it('P1 snapshots only the target client rate cards', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'c1', name: 'Acme' });
    addClient(ledger, { id: 'c2', name: 'Beta' });
    addStaff(ledger, { id: 's1', name: 'Lee', title: 'CPA', standardRateCents: 20000, costRateCents: 8000 });
    addEngagement(ledger, {
      id: 'e1', clientId: 'c1', name: '2026 Audit', type: 'audit', billingModel: 'hourly', taxYear: 2026, fixedFeeCents: 0,
    });
    addEngagement(ledger, {
      id: 'e2', clientId: 'c2', name: '2026 Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026, fixedFeeCents: 0,
    });
    setRateOverride(ledger, { id: 'r-c1', staffId: 's1', clientId: 'c1', engagementId: null, rateCentsPerHour: 25000, effectiveDate: '2026-01-01' });
    setRateOverride(ledger, { id: 'r-c2', staffId: 's1', clientId: 'c2', engagementId: null, rateCentsPerHour: 18000, effectiveDate: '2026-01-01' });
    setRateOverride(ledger, { id: 'r-untagged', staffId: 's1', clientId: null, engagementId: 'e1', rateCentsPerHour: 30000, effectiveDate: '2026-01-01' });
    setRateOverride(ledger, { id: 'r-c2-e1', staffId: 's1', clientId: 'c2', engagementId: 'e1', rateCentsPerHour: 11000, effectiveDate: '2026-01-01' });
    const file = snapshotClientBillingFile(ledger, 'c1', 2026);
    assert.equal(file.rateCards.length, 1);
    assert.equal(file.rateCards[0]?.clientId, 'c1');
    assert.equal(file.rateCards[0]?.rateCentsPerHour, 25000);
    assert.equal(file.rateCards.some((row) => row.id !== 'r-c1'), false);
  });

  it('P1 drops foreign and untagged inner records from archive and rollover trust', () => {
    const leaked = sourceFile({
      engagements: [
        ...sourceFile().engagements,
        {
          id: 'e2', clientId: 'c2', name: 'Leak', type: 'tax', billingModel: 'hourly',
          fixedFeeCents: 0, status: 'active', taxYear: 2026, createdAt: '2026-01-02T00:00:00.000Z',
        },
        {
          id: 'e-untagged', name: 'Untagged', type: 'tax', billingModel: 'hourly',
          fixedFeeCents: 0, status: 'active', taxYear: 2026, createdAt: '2026-01-02T00:00:00.000Z',
        },
      ],
      invoices: [{
        id: 'inv-c2', invoiceNumber: 'INV-C2', clientId: 'c2', engagementId: 'e2',
        issueDate: '2026-03-15', dueDate: '2026-04-14', status: 'approved', lines: [],
        subtotalCents: 9000, creditCents: 0, paidCents: 0, balanceCents: 9000,
        createdBySeatId: null, approvedBySeatId: 'owner', idempotencyKey: 'k2',
      }],
      trustLedger: [
        {
          id: 'tr-1', clientId: 'c1', date: '2026-03-01', type: 'deposit', deltaCents: 40000,
          runningBalanceCents: 40000, invoiceId: null, reference: 'WIRE-1', memo: 'Retainer',
          approvedBySeatId: 'owner',
        },
        {
          id: 'tr-c2', clientId: 'c2', date: '2026-03-02', type: 'deposit', deltaCents: 99999,
          runningBalanceCents: 99999, invoiceId: null, reference: 'WIRE-2', memo: 'Other client',
          approvedBySeatId: 'owner',
        },
        {
          id: 'tr-untagged', date: '2026-03-03', type: 'deposit', deltaCents: 5000,
          runningBalanceCents: 104999, invoiceId: null, reference: 'WIRE-3', memo: 'Untagged',
          approvedBySeatId: 'owner',
        },
      ],
    });
    const store: ClientBillingStore = { files: [leaked], rollovers: [] };
    const archive = exportClientBillingArchive(store, 'c1');
    const archivedEngagements = archive.engagements as { id?: string; clientId?: string }[];
    const archivedInvoices = archive.invoices as { id?: string; clientId?: string }[];
    const archivedTrust = archive.trustLedgers as { entries?: { id?: string; clientId?: string }[] }[];
    const archivedFiles = archive.billingFiles as { engagements?: { id?: string }[]; invoices?: { id?: string }[] }[];
    assert.deepEqual(archivedEngagements.map((row) => row.id), ['e1']);
    assert.equal(archivedEngagements.every((row) => row.clientId === 'c1'), true);
    assert.equal(archivedInvoices.some((row) => row.id === 'inv-c2' || row.clientId === 'c2'), false);
    assert.equal(archivedTrust[0]?.entries?.some((row) => row.id === 'tr-c2' || row.id === 'tr-untagged'), false);
    assert.equal(archivedFiles[0]?.engagements?.some((row) => row.id === 'e2' || row.id === 'e-untagged'), false);
    assert.equal(archivedFiles[0]?.invoices?.some((row) => row.id === 'inv-c2'), false);
    const rolled = rolloverClientBillingYear(store, { clientId: 'c1', sourceYear: 2026 });
    assert.equal(rolled.openingTrustCents, 40000);
    assert.equal(rolled.file.trustOpeningBalanceCents, 40000);
    assert.equal(rolled.file.engagements.some((row) => row.clientId === 'c2' || row.clientId === undefined), false);
    assert.equal(rolled.file.invoices.some((row) => row.clientId === 'c2'), false);
  });

  it('P1 masks nested tax and banking identifiers and rejects unmasked archives', () => {
    const nested = {
      profile: { TaxId: '12-3456789', EIN: '98-7654321' },
      bank: { routingNumber: '021000021', accountNumber: '123456789012', bankRouting: '111000025', bankAccount: '000111222' },
      nested: [{ tax_id: '123-45-6789', ssn: '111-22-3333', tin: '987654321' }],
    };
    const masked = JSON.stringify(maskArchiveRecord(nested));
    assert.equal(masked.includes('12-3456789'), false);
    assert.equal(masked.includes('98-7654321'), false);
    assert.equal(masked.includes('021000021'), false);
    assert.equal(masked.includes('123456789012'), false);
    assert.equal(masked.includes('111000025'), false);
    assert.equal(masked.includes('000111222'), false);
    assert.equal(masked.includes('123-45-6789'), false);
    assert.equal(masked.includes('111-22-3333'), false);
    assert.equal(masked.includes('987654321'), false);
    const store = snapshotClientBillingStore((() => {
      const ledger = createEmptyLedger();
      addClient(ledger, { id: 'c1', name: 'Acme', taxId: '12-3456789' });
      addEngagement(ledger, {
        id: 'e1', clientId: 'c1', name: 'Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026, fixedFeeCents: 0,
      });
      return ledger;
    })());
    const archive = exportClientBillingArchive(store, 'c1');
    assert.equal(verifyClientBillingArchive(archive).ok, true);
    const unmasked = {
      ...archive,
      billingFiles: [{
        profile: { EIN: '12-3456789' },
        bank: { routing_number: '021000021', AccountNumber: '9988776655' },
      }],
    };
    assert.throws(() => verifyClientBillingArchive(unmasked), /unmasked tax identifier/);
  });

  it('P1 carries open AR and unbilled WIP without settled duplicates', () => {
    const source = sourceFile({
      timeEntries: [{
        id: 't-open', engagementId: 'e1', clientId: 'c1', staffId: 's1', date: '2026-06-01', localDate: '2026-06-01',
        timeZone: 'America/Chicago', startedAt: null, endedAt: null, rawSeconds: 3600, minutes: 60, billedMinutes: 60,
        source: 'manual', reviewState: 'approved', needsReview: false, reviewFlagReason: null, integrityFlags: [],
        idleOverrideSeconds: 0, billingCodeId: null, workTargetId: null, workLocation: null, crewTag: null,
        equipmentTag: null, rateCentsPerHour: 25000, costRateCentsPerHour: 8000, amountCents: 25000, costCents: 8000,
        billable: true, description: 'Open WIP', invoiceId: null,
      }, {
        id: 't-billed', engagementId: 'e1', clientId: 'c1', staffId: 's1', date: '2026-05-01', localDate: '2026-05-01',
        timeZone: 'America/Chicago', startedAt: null, endedAt: null, rawSeconds: 3600, minutes: 60, billedMinutes: 60,
        source: 'manual', reviewState: 'billed', needsReview: false, reviewFlagReason: null, integrityFlags: [],
        idleOverrideSeconds: 0, billingCodeId: null, workTargetId: null, workLocation: null, crewTag: null,
        equipmentTag: null, rateCentsPerHour: 25000, costRateCentsPerHour: 8000, amountCents: 25000, costCents: 8000,
        billable: true, description: 'Billed', invoiceId: 'inv-paid',
      }],
      expenses: [{
        id: 'x-open', engagementId: 'e1', clientId: 'c1', staffId: 's1', date: '2026-06-02',
        category: 'filing', amountCents: 4500, billable: true, description: 'Open expense', invoiceId: null,
      }, {
        id: 'x-billed', engagementId: 'e1', clientId: 'c1', staffId: 's1', date: '2026-04-02',
        category: 'filing', amountCents: 1000, billable: true, description: 'Billed expense', invoiceId: 'inv-paid',
      }],
      invoices: [{
        id: 'inv-open', invoiceNumber: 'INV-OPEN', clientId: 'c1', engagementId: 'e1',
        issueDate: '2026-03-15', dueDate: '2026-04-14', status: 'approved', lines: [],
        subtotalCents: 12000, creditCents: 0, paidCents: 4000, balanceCents: 8000,
        createdBySeatId: null, approvedBySeatId: 'owner', idempotencyKey: 'k-open',
      }, {
        id: 'inv-paid', invoiceNumber: 'INV-PAID', clientId: 'c1', engagementId: 'e1',
        issueDate: '2026-02-15', dueDate: '2026-03-14', status: 'paid', lines: [],
        subtotalCents: 5000, creditCents: 0, paidCents: 5000, balanceCents: 0,
        createdBySeatId: null, approvedBySeatId: 'owner', idempotencyKey: 'k-paid',
      }],
      payments: [{
        id: 'pay-partial', invoiceId: 'inv-open', clientId: 'c1', date: '2026-03-20',
        amountCents: 4000, method: 'ach', reference: 'ACH-1',
      }, {
        id: 'pay-settled', invoiceId: 'inv-paid', clientId: 'c1', date: '2026-02-20',
        amountCents: 5000, method: 'check', reference: 'CHK-1',
      }],
    });
    const rolled = rolloverClientBillingYear({ files: [source], rollovers: [] }, { clientId: 'c1', sourceYear: 2026 });
    assert.equal(rolled.file.invoices.length, 1);
    assert.equal(rolled.file.invoices[0]?.id, 'inv-open');
    assert.equal(rolled.file.invoices[0]?.balanceCents, 8000);
    assert.equal(rolled.file.invoices[0]?.paidCents, 4000);
    assert.equal(rolled.file.timeEntries.length, 1);
    assert.equal(rolled.file.timeEntries[0]?.id, 't-open');
    assert.equal(rolled.file.expenses?.length, 1);
    assert.equal(rolled.file.expenses?.[0]?.id, 'x-open');
    assert.equal(rolled.file.payments?.length, 1);
    assert.equal(rolled.file.payments?.[0]?.id, 'pay-partial');
    const prior = rolled.store.files.find((row) => row.year === 2026);
    assert.equal(prior?.invoices.length, 2);
    assert.equal(prior?.timeEntries.length, 2);
  });

  it('P2 returns NOT_FOUND when exporting an unknown client archive', () => {
    const store: ClientBillingStore = { files: [sourceFile()], rollovers: [] };
    assert.throws(
      () => exportClientBillingArchive(store, 'ghost'),
      (err: unknown) => errorCode(err) === 'NOT_FOUND',
    );
  });

  it('P2 copies client-scoped payments into snapshot client files', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'c1', name: 'Acme' });
    addClient(ledger, { id: 'c2', name: 'Beta' });
    addStaff(ledger, { id: 's1', name: 'Lee', title: 'CPA', standardRateCents: 20000, costRateCents: 8000 });
    addEngagement(ledger, {
      id: 'e1', clientId: 'c1', name: '2026 Audit', type: 'audit', billingModel: 'hourly', taxYear: 2026, fixedFeeCents: 0,
    });
    addEngagement(ledger, {
      id: 'e2', clientId: 'c2', name: '2026 Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026, fixedFeeCents: 0,
    });
    addTimeEntry(ledger, {
      engagementId: 'e1', staffId: 's1', date: '2026-03-01', minutes: 60, description: 'Fieldwork', billable: true,
    });
    addTimeEntry(ledger, {
      engagementId: 'e2', staffId: 's1', date: '2026-03-01', minutes: 60, description: 'Other', billable: true,
    });
    addExpense(ledger, {
      engagementId: 'e1', staffId: 's1', date: '2026-03-02', category: 'filing', amountCents: 1500,
      billable: true, description: 'Fee',
    });
    const inv1 = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-15', dueDate: '2026-04-14' }, OWNER);
    approveInvoice(ledger, inv1.id, OWNER);
    const inv2 = generateEngagementInvoice(ledger, { engagementId: 'e2', issueDate: '2026-03-15', dueDate: '2026-04-14' }, OWNER);
    approveInvoice(ledger, inv2.id, OWNER);
    recordPayment(ledger, { invoiceId: inv1.id, date: '2026-03-20', amountCents: 1000, method: 'ach', reference: 'ACH-C1' }, OWNER);
    recordPayment(ledger, { invoiceId: inv2.id, date: '2026-03-20', amountCents: 1000, method: 'ach', reference: 'ACH-C2' }, OWNER);
    const file = snapshotClientBillingFile(ledger, 'c1', 2026);
    assert.equal((file.payments ?? []).length, 1);
    assert.equal(file.payments?.[0]?.clientId, 'c1');
    assert.equal(file.payments?.[0]?.reference, 'ACH-C1');
    assert.equal((file.payments ?? []).some((row) => row.clientId === 'c2'), false);
    const store = snapshotClientBillingStore(ledger);
    const archive = exportClientBillingArchive(store, 'c1');
    assert.equal(JSON.stringify(archive).includes('ACH-C1'), true);
    assert.equal(JSON.stringify(archive).includes('ACH-C2'), false);
  });
});
