/**
 * Balanced double-entry GL Journal-Entry Sync for sovereign-accounting (sovereign.gl-sync.v1).
 */
import { createHash } from 'node:crypto';
import { encodeCsv, fail, formatCents, sumCents } from '../core/index.ts';
import type { Invoice, PaymentRecord, TimeBillingLedger, TrustTransaction } from './types.ts';

export const GL_SYNC_CONTRACT = 'sovereign.gl-sync.v1';

/** Data contract for GlJournalLine. */
export interface GlJournalLine {
  readonly accountCode: string;
  readonly accountName: string;
  readonly debitCents: number;
  readonly creditCents: number;
}

/** Data contract for GlJournalEntry. */
export interface GlJournalEntry {
  readonly contract: typeof GL_SYNC_CONTRACT;
  readonly idempotencyKey: string;
  readonly sourceType:
    | 'invoice'
    | 'payment'
    | 'credit-memo'
    | 'trust-deposit'
    | 'trust-disbursement'
    | 'trust-transfer'
    | 'trust-bank-fee';
  readonly sourceId: string;
  readonly date: string;
  readonly memo: string;
  readonly lines: readonly GlJournalLine[];
  readonly totalDebitsCents: number;
  readonly totalCreditsCents: number;
}

interface JournalSpec {
  readonly sourceType: GlJournalEntry['sourceType'];
  readonly sourceId: string;
  readonly date: string;
  readonly memo: string;
  readonly lines: readonly GlJournalLine[];
}

function buildBalancedEntry(spec: JournalSpec): GlJournalEntry {
  const totalDebitsCents = sumCents(spec.lines.map((l) => l.debitCents));
  const totalCreditsCents = sumCents(spec.lines.map((l) => l.creditCents));
  if (totalDebitsCents <= 0 || totalDebitsCents !== totalCreditsCents) {
    fail('GL_UNBALANCED', `Unbalanced GL entry for ${spec.sourceType}:${spec.sourceId} (DR=${totalDebitsCents}, CR=${totalCreditsCents})`);
  }
  const idempotencyKey = createHash('sha256')
    .update(`${GL_SYNC_CONTRACT}|${spec.sourceType}|${spec.sourceId}|${spec.date}|${totalDebitsCents}`)
    .digest('hex');
  return {
    contract: GL_SYNC_CONTRACT,
    idempotencyKey,
    sourceType: spec.sourceType,
    sourceId: spec.sourceId,
    date: spec.date,
    memo: spec.memo,
    lines: spec.lines,
    totalDebitsCents,
    totalCreditsCents,
  };
}

const FEE_LINE_KINDS: ReadonlySet<Invoice['lines'][number]['kind']> = new Set(['time', 'milestone', 'retainer', 'subscription']);

function buildInvoiceJournal(inv: Invoice): GlJournalEntry {
  const feeCents = sumCents(inv.lines.filter((l) => FEE_LINE_KINDS.has(l.kind)).map((l) => l.amountCents));
  const expCents = sumCents(inv.lines.filter((l) => l.kind === 'expense').map((l) => l.amountCents));
  const adjCents = sumCents(inv.lines.filter((l) => l.kind === 'wip-adjustment').map((l) => l.amountCents));

  const lines: GlJournalLine[] = [
    { accountCode: '1200', accountName: 'Accounts Receivable', debitCents: inv.subtotalCents, creditCents: 0 },
  ];
  if (feeCents > 0) lines.push({ accountCode: '4000', accountName: 'Professional Fees Revenue', debitCents: 0, creditCents: feeCents });
  if (expCents > 0) lines.push({ accountCode: '4100', accountName: 'Expense Reimbursements', debitCents: 0, creditCents: expCents });
  if (adjCents > 0) lines.push({ accountCode: '4900', accountName: 'WIP Write-Up / Write-Down', debitCents: 0, creditCents: adjCents });
  if (adjCents < 0) lines.push({ accountCode: '4900', accountName: 'WIP Write-Up / Write-Down', debitCents: -adjCents, creditCents: 0 });
  return buildBalancedEntry({ sourceType: 'invoice', sourceId: inv.id, date: inv.issueDate, memo: `Invoice ${inv.invoiceNumber}`, lines });
}

function buildPaymentJournal(pay: PaymentRecord): GlJournalEntry | null {
  if (pay.method === 'trust-transfer') return null;
  return buildBalancedEntry({
    sourceType: 'payment',
    sourceId: pay.id,
    date: pay.date,
    memo: `Payment ${pay.reference} (${pay.method})`,
    lines: [
      { accountCode: '1000', accountName: 'Operating Cash', debitCents: pay.amountCents, creditCents: 0 },
      { accountCode: '1200', accountName: 'Accounts Receivable', debitCents: 0, creditCents: pay.amountCents },
    ],
  });
}

interface TrustLiabilityLeg {
  readonly amt: number;
  readonly code: string;
  readonly name: string;
  readonly deposit: boolean;
}

function trustCashLiabilityLines(leg: TrustLiabilityLeg): GlJournalLine[] {
  if (leg.deposit) {
    return [
      { accountCode: '1050', accountName: 'Client Trust Cash (IOLTA)', debitCents: leg.amt, creditCents: 0 },
      { accountCode: leg.code, accountName: leg.name, debitCents: 0, creditCents: leg.amt },
    ];
  }
  return [
    { accountCode: leg.code, accountName: leg.name, debitCents: leg.amt, creditCents: 0 },
    { accountCode: '1050', accountName: 'Client Trust Cash (IOLTA)', debitCents: 0, creditCents: leg.amt },
  ];
}

function buildTrustJournal(tx: TrustTransaction): GlJournalEntry {
  const amt = Math.abs(tx.deltaCents);
  if (tx.type === 'deposit' || tx.type === 'firm-buffer-deposit') {
    const firm = tx.type === 'firm-buffer-deposit';
    return buildBalancedEntry({
      sourceType: 'trust-deposit', sourceId: tx.id, date: tx.date, memo: `Trust deposit ${tx.reference}`,
      lines: trustCashLiabilityLines({
        amt, code: firm ? '2110' : '2100', name: firm ? 'Firm IOLTA Buffer' : 'Client Trust Liability', deposit: true,
      }),
    });
  }
  if (tx.type === 'bank-fee') {
    return buildBalancedEntry({
      sourceType: 'trust-bank-fee', sourceId: tx.id, date: tx.date, memo: `Trust bank fee ${tx.reference}`,
      lines: trustCashLiabilityLines({ amt, code: '2110', name: 'Firm IOLTA Buffer', deposit: false }),
    });
  }
  if (tx.type === 'transfer-to-operating') {
    return buildBalancedEntry({
      sourceType: 'trust-transfer', sourceId: tx.id, date: tx.date, memo: tx.memo,
      lines: [
        { accountCode: '2100', accountName: 'Client Trust Liability', debitCents: amt, creditCents: 0 },
        { accountCode: '1050', accountName: 'Client Trust Cash (IOLTA)', debitCents: 0, creditCents: amt },
        { accountCode: '1000', accountName: 'Operating Cash', debitCents: amt, creditCents: 0 },
        { accountCode: '1200', accountName: 'Accounts Receivable', debitCents: 0, creditCents: amt },
      ],
    });
  }
  return buildBalancedEntry({
    sourceType: 'trust-disbursement', sourceId: tx.id, date: tx.date, memo: `Trust ${tx.type} ${tx.reference}`,
    lines: trustCashLiabilityLines({ amt, code: '2100', name: 'Client Trust Liability', deposit: false }),
  });
}

function buildCreditMemoJournal(id: string, date: string, amountCents: number, reason: string): GlJournalEntry {
  return buildBalancedEntry({
    sourceType: 'credit-memo',
    sourceId: id,
    date,
    memo: `Credit Memo: ${reason}`,
    lines: [
      { accountCode: '4000', accountName: 'Professional Fees Revenue', debitCents: amountCents, creditCents: 0 },
      { accountCode: '1200', accountName: 'Accounts Receivable', debitCents: 0, creditCents: amountCents },
    ],
  });
}

/** Generate all balanced double-entry GL journal entries for sovereign-accounting import. */
export function generateGlJournalEntries(ledger: TimeBillingLedger): readonly GlJournalEntry[] {
  const invEntries = ledger.invoices
    .filter((i) => (i.status === 'approved' || i.status === 'paid') && i.purpose !== 'trust-replenishment')
    .map((i) => buildInvoiceJournal(i));
  const replenishmentInvoiceIds = new Set(
    ledger.invoices.filter((i) => i.purpose === 'trust-replenishment').map((i) => i.id),
  );
  const payEntries = ledger.payments
    .filter((p) => !replenishmentInvoiceIds.has(p.invoiceId))
    .map((p) => buildPaymentJournal(p))
    .filter((je): je is GlJournalEntry => je !== null);
  const cmEntries = ledger.creditMemos.map((cm) => buildCreditMemoJournal(cm.id, cm.date, cm.amountCents, cm.reason));
  const trustEntries = ledger.trustTransactions.map((tx) => buildTrustJournal(tx));
  return [...invEntries, ...payEntries, ...cmEntries, ...trustEntries];
}

/** Export GL journal entries as formula-injection-safe CSV for accounting import. */
export function exportGlJournalCsv(entries: readonly GlJournalEntry[]): string {
  const headers = ['Date', 'IdempotencyKey', 'SourceType', 'SourceId', 'AccountCode', 'AccountName', 'Debit', 'Credit', 'Memo'];
  const rows: (readonly (string | number | boolean)[])[] = [];
  for (const je of entries) {
    for (const line of je.lines) {
      rows.push([
        je.date, je.idempotencyKey, je.sourceType, je.sourceId,
        line.accountCode, line.accountName, formatCents(line.debitCents), formatCents(line.creditCents), je.memo,
      ]);
    }
  }
  return encodeCsv(headers, rows);
}
