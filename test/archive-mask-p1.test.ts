import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  containsRawSsnOrEin,
  isSensitiveArchiveKey,
  maskArchiveRecord,
  scrubFreeTextIds,
} from '../src/client/archive-mask.ts';
import { verifyClientBillingArchive } from '../src/client/archive-verify.ts';
import {
  addClient,
  addEngagement,
  createEmptyLedger,
  exportClientBillingArchive,
  snapshotClientBillingStore,
} from '../src/index.ts';

function sealedArchive(): ReturnType<typeof exportClientBillingArchive> {
  const ledger = createEmptyLedger();
  addClient(ledger, { id: 'c1', name: 'Acme', taxId: '12-3456789' });
  addEngagement(ledger, {
    id: 'e1', clientId: 'c1', name: 'Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026, fixedFeeCents: 0,
  });
  return exportClientBillingArchive(snapshotClientBillingStore(ledger), 'c1');
}

describe('P1-4 archive masker and verifier close remaining identifier leaks', () => {
  it('normalizes bare routing/account, acctNumber, aba, and acct_no keys', () => {
    for (const key of ['routing', 'ROUTING', 'account', 'Account', 'acctNumber', 'acct_no', 'account_no', 'acct-number', 'aba', 'ABA']) {
      assert.equal(isSensitiveArchiveKey(key), true, key);
    }
    const masked = JSON.stringify(maskArchiveRecord({
      routing: '021000021',
      account: '123456789012',
      acctNumber: '9988776655',
      acct_no: '111222333',
      account_no: '444555666',
      aba: '026009593',
    }));
    for (const raw of ['021000021', '123456789012', '9988776655', '111222333', '444555666', '026009593']) {
      assert.equal(masked.includes(raw), false, raw);
    }
  });

  it('masks plural sensitive arrays and numeric identifier values', () => {
    const masked = maskArchiveRecord({
      ssns: ['123-45-6789', '111-22-3333'],
      accounts: [123456789012, '000111222'],
      eins: ['12-3456789'],
      routing: 21000021,
    }) as Record<string, unknown>;
    const json = JSON.stringify(masked);
    assert.equal(json.includes('123-45-6789'), false);
    assert.equal(json.includes('111-22-3333'), false);
    assert.equal(json.includes('123456789012'), false);
    assert.equal(json.includes('000111222'), false);
    assert.equal(json.includes('12-3456789'), false);
    assert.equal(json.includes('21000021'), false);
    assert.equal(isSensitiveArchiveKey('ssns'), true);
    assert.equal(isSensitiveArchiveKey('accounts'), true);
  });

  it('regex-scrubs SSN/EIN patterns embedded in free-text strings', () => {
    const text = 'Owner SSN 123-45-6789 and EIN 12-3456789 on file';
    const scrubbed = scrubFreeTextIds(text);
    assert.equal(scrubbed.includes('123-45-6789'), false);
    assert.equal(scrubbed.includes('12-3456789'), false);
    assert.equal(containsRawSsnOrEin(text), true);
    assert.equal(containsRawSsnOrEin(scrubbed), false);
    const masked = JSON.stringify(maskArchiveRecord({ memo: 'Call about 123-45-6789', note: 'EIN 98-7654321' }));
    assert.equal(masked.includes('123-45-6789'), false);
    assert.equal(masked.includes('98-7654321'), false);
  });

  it('fail-closed verifier rejects every previously leaked case', () => {
    const archive = sealedArchive();
    assert.equal(verifyClientBillingArchive(archive).ok, true);
    const cases: unknown[] = [
      { ...archive, billingFiles: [{ routing: '021000021' }] },
      { ...archive, billingFiles: [{ account: '123456789012' }] },
      { ...archive, billingFiles: [{ acctNumber: '9988776655' }] },
      { ...archive, billingFiles: [{ acct_no: '111222333' }] },
      { ...archive, billingFiles: [{ account_no: '444555666' }] },
      { ...archive, billingFiles: [{ aba: '026009593' }] },
      { ...archive, billingFiles: [{ ssns: ['123-45-6789'] }] },
      { ...archive, billingFiles: [{ accounts: [123456789012] }] },
      { ...archive, billingFiles: [{ memo: 'SSN 123-45-6789 attached' }] },
      { ...archive, billingFiles: [{ note: 'EIN 12-3456789 attached' }] },
      { ...archive, billingFiles: [{ Routing: 21000021 }] },
    ];
    for (const payload of cases) {
      assert.throws(() => verifyClientBillingArchive(payload), /unmasked tax identifier/);
    }
  });
});
