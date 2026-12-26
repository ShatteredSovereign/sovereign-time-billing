import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  TimeBillingError,
  addClient,
  addEngagement,
  addExpense,
  addMilestone,
  addStaff,
  addTimeEntry,
  approveInvoice,
  buildClientStatement,
  createEmptyLedger,
  createStandaloneContext,
  decideWipAdjustment,
  generateEngagementInvoice,
  generateGlJournalEntries,
  getEngagementWip,
  issueCreditMemo,
  proposeWipAdjustment,
  recordPayment,
  recordTrustDeposit,
  recordTrustDisbursement,
  renderDashboardHtml,
  renderSovereignEmblemSvg,
  resolveBillingRateCents,
  setRateOverride,
  startTimer,
  stopTimer,
  transferTrustToOperating,
  verifyTrustInvariants,
} from '../src/index.ts';
import { parseCliArgs } from '../src/cli/args.ts';
import { checkNpmUpdate, compareSemverCore } from '../src/cli/check-update.ts';
import { runCli, type CliIo } from '../src/cli/main.ts';

const ownerCtx = createStandaloneContext('Edge Firm', 2026);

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

describe('comprehensive error-path, edge-case, and fault-injection coverage', () => {
  it('covers not-found and validation branches across engagements, rates, time-expense, and wip', () => {
    const ledger = createEmptyLedger();
    assert.throws(() => setRateOverride(ledger, { id: 'r1', staffId: 'missing', clientId: 'c1', rateCentsPerHour: 100, effectiveDate: '2026-01-01' }), TimeBillingError);
    assert.throws(() => addEngagement(ledger, { id: 'e1', clientId: 'missing', name: 'X', type: 'tax', billingModel: 'hourly', taxYear: 2026 }), TimeBillingError);
    assert.throws(() => addMilestone(ledger, { id: 'm1', engagementId: 'missing', title: 'M', amountCents: 100, dueDate: '2026-01-01' }), TimeBillingError);
    assert.throws(() => resolveBillingRateCents(ledger, 'missing', 'e1', '2026-01-01'), TimeBillingError);

    addClient(ledger, { id: 'c1', name: 'Client 1' });
    addStaff(ledger, { id: 's1', name: 'Staff 1', title: 'CPA', standardRateCents: 20000, costRateCents: 8000 });
    assert.throws(() => resolveBillingRateCents(ledger, 's1', 'missing', '2026-01-01'), TimeBillingError);

    assert.throws(() => startTimer(ledger, { staffId: 'missing', engagementId: 'e1', description: 'X' }), TimeBillingError);
    assert.throws(() => startTimer(ledger, { staffId: 's1', engagementId: 'missing', description: 'X' }), TimeBillingError);
    assert.throws(() => stopTimer(ledger, 's1'), TimeBillingError);
    assert.throws(() => addTimeEntry(ledger, { staffId: 'missing', engagementId: 'e1', date: '2026-01-01', minutes: 30, description: 'X' }), TimeBillingError);
    assert.throws(() => addTimeEntry(ledger, { staffId: 's1', engagementId: 'missing', date: '2026-01-01', minutes: 30, description: 'X' }), TimeBillingError);
    assert.throws(() => addExpense(ledger, { staffId: 'missing', engagementId: 'e1', date: '2026-01-01', category: 'c', amountCents: 100, description: 'X' }), TimeBillingError);
    assert.throws(() => addExpense(ledger, { staffId: 's1', engagementId: 'missing', date: '2026-01-01', category: 'c', amountCents: 100, description: 'X' }), TimeBillingError);

    addEngagement(ledger, { id: 'e1', clientId: 'c1', name: 'Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
    assert.throws(() => proposeWipAdjustment(ledger, { engagementId: 'missing', date: '2026-01-01', deltaCents: 100, reason: 'efficiency', memo: 'm' }, ownerCtx), TimeBillingError);
    assert.throws(() => proposeWipAdjustment(ledger, { engagementId: 'e1', date: '2026-01-01', deltaCents: 0, reason: 'efficiency', memo: 'm' }, ownerCtx), TimeBillingError);
    assert.throws(() => decideWipAdjustment(ledger, 'missing', 'approved', ownerCtx), TimeBillingError);
    assert.throws(() => getEngagementWip(ledger, 'missing'), TimeBillingError);
  });

  it('covers invoicing, credit-memo, trust, GL write-down, and UI empty-state branches', () => {
    const ledger = createEmptyLedger();
    // Empty ledger dashboard + NaN emblem size clamp
    assert.ok(renderDashboardHtml(ledger, '2026-03-01').includes('No staff members yet'));
    assert.ok(renderSovereignEmblemSvg(Number.NaN).includes('width="28"'));

    addClient(ledger, { id: 'c1', name: 'Client 1' });
    addStaff(ledger, { id: 's1', name: 'Staff 1', title: 'CPA', standardRateCents: 10000, costRateCents: 4000 });
    addEngagement(ledger, { id: 'e1', clientId: 'c1', name: 'Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });

    assert.throws(() => generateEngagementInvoice(ledger, { engagementId: 'missing', issueDate: '2026-03-01', dueDate: '2026-03-31' }, ownerCtx), TimeBillingError);
    assert.throws(() => generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-10', dueDate: '2026-03-01' }, ownerCtx), TimeBillingError);
    assert.throws(() => generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-01', dueDate: '2026-03-31' }, ownerCtx), TimeBillingError);

    // Negative WIP adjustment resulting in positive subtotal -> exercises GL write-down debit branch
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-01', minutes: 60, description: 'Work' });
    const wd = proposeWipAdjustment(ledger, { engagementId: 'e1', date: '2026-03-02', deltaCents: -2000, reason: 'client-goodwill', memo: 'Discount' }, ownerCtx);
    decideWipAdjustment(ledger, wd.id, 'approved', ownerCtx);
    const inv = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-05', dueDate: '2026-04-04' }, ownerCtx);
    assert.throws(() => approveInvoice(ledger, 'missing', ownerCtx), TimeBillingError);
    assert.throws(() => recordPayment(ledger, { invoiceId: 'missing', date: '2026-03-06', amountCents: 100, method: 'ach', reference: 'R' }, ownerCtx), TimeBillingError);
    assert.throws(() => recordPayment(ledger, { invoiceId: inv.id, date: '2026-03-06', amountCents: 100, method: 'ach', reference: 'R' }, ownerCtx), TimeBillingError);
    assert.throws(() => issueCreditMemo(ledger, { invoiceId: 'missing', date: '2026-03-06', amountCents: 100, reason: 'r' }, ownerCtx), TimeBillingError);
    assert.throws(() => issueCreditMemo(ledger, { invoiceId: inv.id, date: '2026-03-06', amountCents: 100, reason: 'r' }, ownerCtx), TimeBillingError);

    approveInvoice(ledger, inv.id, ownerCtx);
    assert.throws(() => approveInvoice(ledger, inv.id, ownerCtx), TimeBillingError);
    assert.throws(() => issueCreditMemo(ledger, { invoiceId: inv.id, date: '2026-03-06', amountCents: 99999, reason: 'r' }, ownerCtx), TimeBillingError);

    // GL sync with write-down debit on account 4900
    const gl = generateGlJournalEntries(ledger);
    assert.equal(gl[0]?.totalDebitsCents, gl[0]?.totalCreditsCents);
    assert.ok(gl[0]?.lines.some((l) => l.accountCode === '4900' && l.debitCents === 2000));

    // Pay off invoice completely -> status becomes 'paid'
    recordPayment(ledger, { invoiceId: inv.id, date: '2026-03-07', amountCents: 8000, method: 'check', reference: 'CHK-1' }, ownerCtx);
    assert.equal(ledger.invoices[0]?.status, 'paid');
    assert.throws(() => buildClientStatement(ledger, 'missing', '2026-03-10'), TimeBillingError);

    // Trust missing client/invoice + corrupted running balance detection
    assert.throws(() => recordTrustDeposit(ledger, { clientId: 'missing', date: '2026-03-01', amountCents: 100, reference: 'R', memo: 'M' }, ownerCtx), TimeBillingError);
    assert.throws(() => recordTrustDisbursement(ledger, { clientId: 'missing', date: '2026-03-01', amountCents: 100, type: 'refund', reference: 'R', memo: 'M' }, ownerCtx), TimeBillingError);
    assert.throws(() => transferTrustToOperating(ledger, { clientId: 'c1', invoiceId: 'missing', date: '2026-03-01', amountCents: 100, reference: 'R' }, ownerCtx), TimeBillingError);

    recordTrustDeposit(ledger, { clientId: 'c1', date: '2026-03-01', amountCents: 1000, reference: 'D1', memo: 'M' }, ownerCtx);
    (ledger.trustTransactions[0] as { runningBalanceCents: number }).runningBalanceCents = 9999;
    assert.equal(verifyTrustInvariants(ledger).ok, false);
  });

  it('covers CLI arg parsing, subcommand errors, batch invoice, interactive TTY Star links, and check-update edge cases', async () => {
    const parsed = parseCliArgs(['-h', '-v', '--data-dir=/tmp/x']);
    assert.equal(parsed.bools.has('help'), true);
    assert.equal(parsed.bools.has('version'), true);
    assert.equal(parsed.flags.get('data-dir'), '/tmp/x');
    assert.throws(() => parseCliArgs(['--id', '--other']), TimeBillingError);

    assert.equal(compareSemverCore('invalid', '1.0.0'), 0);
    const badJsonFetch = () => Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('{}') });
    assert.equal((await checkNpmUpdate('pkg', '0.1.0', badJsonFetch)).status, 'error');

    // Interactive TTY --help, feedback, and >90-day age hint
    const ttyCap = makeIo({
      facts: { stdoutIsTty: true, stdinIsTty: true, env: {}, argv: ['--help'] },
      isStderrTty: true,
      now: new Date('2027-06-01T00:00:00Z'),
    });
    assert.equal(await runCli(['--help'], ttyCap.io), 0);
    assert.ok(ttyCap.out().includes('Star it on GitHub'));
    assert.ok(ttyCap.err().includes('stb check-update'));

    const fbCap = makeIo({ facts: { stdoutIsTty: true, stdinIsTty: true, env: {}, argv: ['feedback'] } });
    assert.equal(await runCli(['feedback'], fbCap.io), 0);
    assert.ok(fbCap.out().includes('a star helps others find it'));

    const errUpdateCap = makeIo({ fetchImpl: () => Promise.resolve({ ok: false, status: 503, text: () => Promise.resolve('') }) });
    assert.equal(await runCli(['check-update'], errUpdateCap.io), 2);

    const dir = mkdtempSync(join(tmpdir(), 'stb-cli-edge-'));
    try {
      const exec = async (argv: string[]) => {
        const cap = makeIo();
        return await runCli([...argv, '--data-dir', dir], cap.io);
      };
      assert.equal(await exec(['staff', 'bad']), 1);
      assert.equal(await exec(['engagement', 'bad']), 1);
      assert.equal(await exec(['time', 'bad']), 1);
      assert.equal(await exec(['expense', 'bad']), 1);
      assert.equal(await exec(['timer', 'bad']), 1);
      assert.equal(await exec(['wip', 'bad']), 1);
      assert.equal(await exec(['invoice', 'bad']), 1);
      assert.equal(await exec(['payment', 'bad']), 1);
      assert.equal(await exec(['trust', 'bad']), 1);
      assert.equal(await exec(['invoice', 'batch']), 0);
      assert.equal(await exec(['gl-export']), 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
