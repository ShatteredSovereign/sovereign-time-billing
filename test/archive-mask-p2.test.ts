import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  containsRawSensitiveValue,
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

function assertMaskedJson(payload: unknown, leaks: readonly string[]): string {
  const json = JSON.stringify(maskArchiveRecord(payload));
  for (const leak of leaks) assert.equal(json.includes(leak), false, leak);
  return json;
}

describe('Wave 10 archive masker and verifier P2 identifier leaks', () => {
  it('recursively masks nested objects and arrays of objects under sensitive keys', () => {
    const nested = {
      ssn: { value: '123-45-6789', extra: { note: 'secret-ssn-leaf' } },
      account: [{ number: '123456789012', bank: { label: 'operating-acct' } }],
      taxId: [{ inner: ['98-7654321', { deep: '111223333' }] }],
    };
    const json = assertMaskedJson(nested, [
      '123-45-6789', 'secret-ssn-leaf', '123456789012', 'operating-acct', '98-7654321', '111223333',
    ]);
    assert.equal(json.includes('*'), true);
  });

  it('scrubs spaced and dotted SSNs plus 12-digit free-text account numbers', () => {
    const spaced = 'Owner SSN 123 45 6789 on file';
    const dotted = 'Owner SSN 123.45.6789 on file';
    const account = 'Account # 123456789012 wired today';
    const bare = 'Ref 123456789012 posted';
    for (const text of [spaced, dotted, account, bare]) {
      assert.equal(containsRawSsnOrEin(text), true, text);
      const scrubbed = scrubFreeTextIds(text);
      assert.equal(containsRawSsnOrEin(scrubbed), false, scrubbed);
    }
    assert.equal(scrubFreeTextIds(spaced).includes('123 45 6789'), false);
    assert.equal(scrubFreeTextIds(dotted).includes('123.45.6789'), false);
    assert.equal(scrubFreeTextIds(account).includes('123456789012'), false);
    const masked = JSON.stringify(maskArchiveRecord({
      memo: spaced, note: dotted, detail: account, ref: bare,
    }));
    for (const leak of ['123 45 6789', '123.45.6789', '123456789012']) {
      assert.equal(masked.includes(leak), false, leak);
    }
  });

  it('treats IBAN and state registration keys as sensitive after normalization', () => {
    const keys = [
      'iban', 'IBAN', 'ibanNumber', 'stateTaxId', 'state_tax_id', 'state-tax-id',
      'stateRegistrationId', 'stateRegNo', 'state_reg_no', 'stateRegistrationNumber',
      'salesTaxId', 'sales_tax_id', 'sutaAccountNumber', 'suta_account_number', 'stateTaxIds',
    ];
    for (const key of keys) assert.equal(isSensitiveArchiveKey(key), true, key);
    const json = assertMaskedJson({
      iban: 'GB82WEST12345698765432',
      stateTaxId: 'LA-99887766',
      stateRegistrationId: 'REG-44556677',
      stateRegNo: 'SRN123456',
      stateRegistrationNumber: 'REGNUM-100200',
      salesTaxId: 'ST-555666777',
      sutaAccountNumber: 'SUTA-888999000',
      stateTaxIds: { LA: 'LA-11223344' },
    }, [
      'GB82WEST12345698765432', 'LA-99887766', 'REG-44556677', 'SRN123456',
      'REGNUM-100200', 'ST-555666777', 'SUTA-888999000', 'LA-11223344',
    ]);
    assert.equal(containsRawSensitiveValue('GB82WEST12345698765432'), true);
    assert.equal(containsRawSensitiveValue(123456789012), true);
    assert.equal(containsRawSensitiveValue(true), false);
    assert.equal(json.includes('WEST'), false);
  });

  it('fail-closed verifier rejects every Wave 10 P2 leak with masker parity', () => {
    const archive = sealedArchive();
    assert.equal(verifyClientBillingArchive(archive).ok, true);
    const cases: unknown[] = [
      { ...archive, billingFiles: [{ ssn: { value: '123-45-6789' } }] },
      { ...archive, billingFiles: [{ account: [{ number: '123456789012' }] }] },
      { ...archive, billingFiles: [{ taxId: [{ inner: { deep: '98-7654321' } }] }] },
      { ...archive, billingFiles: [{ memo: 'SSN 123 45 6789 attached' }] },
      { ...archive, billingFiles: [{ note: 'SSN 123.45.6789 attached' }] },
      { ...archive, billingFiles: [{ detail: 'Account # 123456789012 attached' }] },
      { ...archive, billingFiles: [{ ref: 'posted 123456789012 today' }] },
      { ...archive, billingFiles: [{ iban: 'GB82WEST12345698765432' }] },
      { ...archive, billingFiles: [{ stateTaxId: 'LA-99887766' }] },
      { ...archive, billingFiles: [{ stateRegistrationId: 'REG-44556677' }] },
      { ...archive, billingFiles: [{ stateRegNo: 'SRN123456' }] },
      { ...archive, billingFiles: [{ stateRegistrationNumber: 'REGNUM-100200' }] },
      { ...archive, billingFiles: [{ salesTaxId: 'ST-555666777' }] },
      { ...archive, billingFiles: [{ sutaAccountNumber: 'SUTA-888999000' }] },
      { ...archive, billingFiles: [{ stateTaxIds: { LA: 'LA-11223344' } }] },
      { ...archive, billingFiles: [{ ssn: { nested: 123456789 } }] },
      { ...archive, billingFiles: [{ iban: 998877665544 }] },
    ];
    for (const payload of cases) {
      assert.throws(() => verifyClientBillingArchive(payload), /unmasked tax identifier/);
    }
  });
});
