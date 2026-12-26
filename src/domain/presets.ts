/**
 * Cross-industry business presets: CPA Firm, Bookkeeping Practice, Construction Contractor,
 * Field Service, and General Service. Changes labels, enabled dimensions, and default codes
 * without changing core engine IDs or math.
 */
import { assertIanaTimeZone, assertNonNegativeCents, assertPositiveInt, fail } from '../core/index.ts';
import { appendAuditEvent } from './store.ts';
import type {
  BillingCode,
  BusinessPresetDefinition,
  BusinessPresetId,
  TimeBillingLedger,
  TimeBillingSettings,
} from './types.ts';

const MAX_INCREMENT_MINUTES = 60;
const MAX_SESSION_LIMIT_SECONDS = 86_400;
const MAX_IDLE_SECONDS = 14_400;
const MAX_MANUAL_DAILY_MINUTES = 1440;

const OVERHEAD_CODE = {
  id: 'code-overhead',
  code: 'FIRM_OVERHEAD',
  name: 'Internal Overhead (Uncoded)',
  category: 'admin' as const,
  billable: false,
  defaultRateCentsPerHour: null,
  requireMemo: false,
  defaultWorkLocation: 'office' as const,
};

const PRESETS: ReadonlyMap<BusinessPresetId, BusinessPresetDefinition> = new Map([
  ['cpa_firm', {
    id: 'cpa_firm', displayName: 'CPA Firm',
    partyLabel: 'Client', containerLabel: 'Engagement', unitLabel: 'Service Line', itemLabel: 'Workpaper / Task',
    enableChangeOrders: false, enableCrewAndEquipment: false, enableWorkLocation: false,
    defaultCodes: [
      { id: 'code-tax', code: 'TAX-PREP', name: 'Tax Preparation', category: 'billable', billable: true, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'office' },
      { id: 'code-audit', code: 'AUDIT', name: 'Audit & Assurance', category: 'billable', billable: true, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'office' },
      { id: 'code-adv', code: 'ADVISORY', name: 'Advisory & Consulting', category: 'billable', billable: true, defaultRateCentsPerHour: null, requireMemo: true, defaultWorkLocation: 'office' },
      { id: 'code-cpe', code: 'CPE', name: 'Continuing Professional Education', category: 'cpe', billable: false, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'office' },
      OVERHEAD_CODE,
    ],
  }],
  ['bookkeeping_practice', {
    id: 'bookkeeping_practice', displayName: 'Bookkeeping Practice',
    partyLabel: 'Client', containerLabel: 'Account / Period', unitLabel: 'Workflow', itemLabel: 'Task',
    enableChangeOrders: false, enableCrewAndEquipment: false, enableWorkLocation: false,
    defaultCodes: [
      { id: 'code-rec', code: 'RECON', name: 'Bank & Card Reconciliation', category: 'billable', billable: true, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'office' },
      { id: 'code-pay', code: 'PAYROLL', name: 'Payroll Processing', category: 'billable', billable: true, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'office' },
      { id: 'code-close', code: 'MONTH-CLOSE', name: 'Month-End Close', category: 'billable', billable: true, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'office' },
      OVERHEAD_CODE,
    ],
  }],
  ['construction_contractor', {
    id: 'construction_contractor', displayName: 'Construction Contractor',
    partyLabel: 'Customer', containerLabel: 'Job / Project', unitLabel: 'Phase', itemLabel: 'Cost Code / Change Order',
    enableChangeOrders: true, enableCrewAndEquipment: true, enableWorkLocation: true,
    defaultCodes: [
      { id: 'code-field', code: 'FIELD-LABOR', name: 'Field Labor', category: 'billable', billable: true, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'field' },
      { id: 'code-shop', code: 'SHOP-FAB', name: 'Shop Fabrication', category: 'billable', billable: true, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'shop' },
      { id: 'code-travel', code: 'TRAVEL', name: 'Jobsite Travel', category: 'non_billable', billable: false, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'travel' },
      { id: 'code-co', code: 'CHANGE-ORDER', name: 'Change Order Work', category: 'billable', billable: true, defaultRateCentsPerHour: null, requireMemo: true, defaultWorkLocation: 'field' },
      { ...OVERHEAD_CODE, code: 'COMPANY_OVERHEAD', name: 'Company Overhead (Uncoded)' },
    ],
  }],
  ['field_service', {
    id: 'field_service', displayName: 'Field Service',
    partyLabel: 'Customer', containerLabel: 'Service Order', unitLabel: 'Site Visit', itemLabel: 'Task / Parts',
    enableChangeOrders: true, enableCrewAndEquipment: true, enableWorkLocation: true,
    defaultCodes: [
      { id: 'code-dispatch', code: 'DISPATCH', name: 'On-Site Service', category: 'billable', billable: true, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'field' },
      { id: 'code-travel', code: 'TRAVEL', name: 'Transit & Mobilization', category: 'non_billable', billable: false, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'travel' },
      { ...OVERHEAD_CODE, code: 'COMPANY_OVERHEAD', name: 'Company Overhead (Uncoded)' },
    ],
  }],
  ['general_service', {
    id: 'general_service', displayName: 'General Service Business',
    partyLabel: 'Customer', containerLabel: 'Project', unitLabel: 'Phase', itemLabel: 'Deliverable',
    enableChangeOrders: false, enableCrewAndEquipment: false, enableWorkLocation: true,
    defaultCodes: [
      { id: 'code-svc', code: 'SERVICE', name: 'Billable Service', category: 'billable', billable: true, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'office' },
      { id: 'code-pto', code: 'PTO', name: 'Paid Time Off', category: 'pto', billable: false, defaultRateCentsPerHour: null, requireMemo: false, defaultWorkLocation: 'office' },
      { ...OVERHEAD_CODE, code: 'COMPANY_OVERHEAD', name: 'Company Overhead (Uncoded)' },
    ],
  }],
]);

/** Retrieve one business preset definition by ID. */
export function getBusinessPreset(presetId: BusinessPresetId): BusinessPresetDefinition {
  const found = PRESETS.get(presetId);
  if (found === undefined) fail('INVALID_INPUT', `Unknown business preset: "${presetId}"`);
  return found;
}

/** List all available business presets. */
export function listBusinessPresets(): readonly BusinessPresetDefinition[] {
  return [...PRESETS.values()];
}

/** Apply a business preset to the ledger and idempotently seed its default billing codes. */
export function applyBusinessPreset(
  ledger: TimeBillingLedger,
  presetId: BusinessPresetId,
  seatId?: string | null,
): BusinessPresetDefinition {
  const preset = getBusinessPreset(presetId);
  (ledger as { settings: TimeBillingSettings }).settings = { ...ledger.settings, preset: preset.id };
  const existingIds = new Set(ledger.billingCodes.map((c) => c.id));
  for (const seed of preset.defaultCodes) {
    if (existingIds.has(seed.id)) continue;
    const code: BillingCode = { ...seed, active: true, archivedAt: null };
    ledger.billingCodes.push(code);
  }
  appendAuditEvent(ledger, 'preset:apply', seatId ?? null, preset.id);
  return preset;
}

/** Data contract for UpdateSettingsInput. */
export interface UpdateSettingsInput {
  readonly timeZone?: string;
  readonly firmDefaultRateCents?: number;
  readonly billingIncrementMinutes?: number;
  readonly minCaptureSeconds?: number;
  readonly maxSessionSeconds?: number;
  readonly idleThresholdSeconds?: number;
  readonly maxDailyManualMinutes?: number;
  readonly largeAdjustmentThresholdMinutes?: number;
  readonly seatId?: string | null;
}

/** Update firm-level hybrid time & billing settings with strict numeric/IANA guards (FM-029). */
function pickInt(val: number | undefined, fallback: number, label: string, max: number): number {
  return val !== undefined ? assertPositiveInt(val, label, max) : fallback;
}

/** Update firm-level hybrid time & billing settings with strict numeric/IANA guards (FM-029). */
export function updateSettings(
  ledger: TimeBillingLedger,
  input: UpdateSettingsInput,
): TimeBillingSettings {
  const cur = ledger.settings;
  const next: TimeBillingSettings = {
    ...cur,
    timeZone: input.timeZone !== undefined ? assertIanaTimeZone(input.timeZone) : cur.timeZone,
    firmDefaultRateCents: input.firmDefaultRateCents !== undefined
      ? assertNonNegativeCents(input.firmDefaultRateCents, 'firmDefaultRateCents')
      : cur.firmDefaultRateCents,
    minCaptureSeconds: input.minCaptureSeconds !== undefined
      ? assertNonNegativeCents(input.minCaptureSeconds, 'minCaptureSeconds')
      : cur.minCaptureSeconds,
    billingIncrementMinutes: pickInt(input.billingIncrementMinutes, cur.billingIncrementMinutes, 'billingIncrementMinutes', MAX_INCREMENT_MINUTES),
    maxSessionSeconds: pickInt(input.maxSessionSeconds, cur.maxSessionSeconds, 'maxSessionSeconds', MAX_SESSION_LIMIT_SECONDS),
    idleThresholdSeconds: pickInt(input.idleThresholdSeconds, cur.idleThresholdSeconds, 'idleThresholdSeconds', MAX_IDLE_SECONDS),
    maxDailyManualMinutes: pickInt(input.maxDailyManualMinutes, cur.maxDailyManualMinutes, 'maxDailyManualMinutes', MAX_MANUAL_DAILY_MINUTES),
    largeAdjustmentThresholdMinutes: pickInt(input.largeAdjustmentThresholdMinutes, cur.largeAdjustmentThresholdMinutes, 'largeAdjustmentThresholdMinutes', MAX_MANUAL_DAILY_MINUTES),
  };
  (ledger as { settings: TimeBillingSettings }).settings = next;
  appendAuditEvent(ledger, 'settings:update', input.seatId ?? null, next.timeZone);
  return next;
}
