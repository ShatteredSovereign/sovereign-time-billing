/**
 * Hybrid timeline, idle-return prompts, integrity flags, billing codes, and cross-industry presets.
 */

export type TimeEntrySource = 'manual' | 'timer' | 'passive';
export type TimeReviewState =
  | 'suggested'
  | 'confirmed'
  | 'approved'
  | 'billed'
  | 'written_off'
  | 'dismissed';

export type BillingCodeCategory = 'billable' | 'non_billable' | 'admin' | 'pto' | 'cpe';

export type BusinessPresetId =
  | 'cpa_firm'
  | 'bookkeeping_practice'
  | 'construction_contractor'
  | 'field_service'
  | 'general_service';

export type WorkLocation = 'office' | 'field' | 'shop' | 'travel';
export type RunawayResolutionAction = 'keep' | 'trim' | 'reassign' | 'discard';
export type IdleResolutionAction = 'keep' | 'reassign' | 'move_to_overhead' | 'trim_discard';
export type WorkTargetKind = 'phase' | 'cost_code' | 'change_order';
export type WorkTargetStatus = 'active' | 'pending_authorization' | 'approved' | 'archived';
export type ScopeStatus = 'same_scope' | 'scope_expanded' | 'scope_reduced' | 'new_engagement';

export type IntegrityFlag =
  | 'idle_overridden'
  | 'overnight_cap_hit'
  | 'large_manual_adjustment'
  | 'crash_recovered'
  | 'sub_threshold_noise';

export type TimeAdjustmentAction =
  | 'edit'
  | 'carve_out'
  | 'reassign'
  | 'review_transition'
  | 'write_adjustment'
  | 'runaway_resolve'
  | 'idle_resolve'
  | 'crash_recover'
  | 'timeline_trim'
  | 'wip_hold'
  | 'wip_release'
  | 'owner_billing_action';

/** Owner-managed billing code with soft-archive lifecycle. */
export interface BillingCode {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly category: BillingCodeCategory;
  readonly billable: boolean;
  readonly defaultRateCentsPerHour: number | null;
  readonly requireMemo: boolean;
  readonly active: boolean;
  readonly archivedAt: string | null;
  readonly defaultWorkLocation: WorkLocation | null;
}

/** Neutral cross-industry hierarchy node under an engagement/job. */
export interface WorkTargetNode {
  readonly id: string;
  readonly engagementId: string;
  readonly parentId: string | null;
  readonly kind: WorkTargetKind;
  readonly code: string;
  readonly name: string;
  readonly status: WorkTargetStatus;
  readonly billable: boolean;
}

/** Append-only immutable audit record for any time adjustment, split, or review transition. */
export interface TimeAdjustmentRecord {
  readonly id: string;
  readonly seq: number;
  readonly timestamp: string;
  readonly actorSeatId: string | null;
  readonly entryId: string;
  readonly action: TimeAdjustmentAction;
  readonly reason: string;
  readonly before: Readonly<Record<string, unknown>>;
  readonly after: Readonly<Record<string, unknown>>;
}

/** Active passive client-file focus session with silent in-app heartbeat. */
export interface PassiveSession {
  readonly id: string;
  readonly staffId: string;
  readonly engagementId: string;
  readonly billingCodeId: string | null;
  readonly description: string;
  readonly startedAt: string;
  readonly lastHeartbeatAt: string;
  readonly timeZone: string;
  readonly paused: boolean;
  readonly workTargetId: string | null;
  readonly workLocation: WorkLocation | null;
  readonly idleOverrideSeconds: number;
}

/** Return-only idle prompt recorded silently when in-app activity resumes after an idle gap. */
export interface IdleGapPrompt {
  readonly id: string;
  readonly staffId: string;
  readonly sessionKind: 'timer' | 'passive';
  readonly engagementId: string;
  readonly idleStartedAt: string;
  readonly returnedAt: string;
  readonly idleSeconds: number;
  readonly timeZone: string;
  readonly status: 'pending' | 'resolved';
  readonly resolution: IdleResolutionAction | null;
}

/** Saved work context for 1-click Interrupt / Switch + Resume. */
export interface InterruptedSession {
  readonly staffId: string;
  readonly kind: 'timer' | 'passive';
  readonly engagementId: string;
  readonly billingCodeId: string | null;
  readonly description: string;
  readonly billable: boolean;
  readonly timeZone: string;
  readonly interruptedAt: string;
  readonly workTargetId: string | null;
  readonly workLocation: WorkLocation | null;
  readonly crewTag: string | null;
  readonly equipmentTag: string | null;
}

/** Firm-level hybrid time & billing configuration. */
export interface TimeBillingSettings {
  readonly timeZone: string;
  readonly preset: BusinessPresetId;
  readonly firmDefaultRateCents: number;
  readonly billingIncrementMinutes: number;
  readonly minCaptureSeconds: number;
  readonly maxSessionSeconds: number;
  readonly idleThresholdSeconds: number;
  readonly maxDailyManualMinutes: number;
  readonly largeAdjustmentThresholdMinutes: number;
}

/** Business-type preset definition (labels, enabled dimensions, and default codes). */
export interface BusinessPresetDefinition {
  readonly id: BusinessPresetId;
  readonly displayName: string;
  readonly partyLabel: string;
  readonly containerLabel: string;
  readonly unitLabel: string;
  readonly itemLabel: string;
  readonly enableChangeOrders: boolean;
  readonly enableCrewAndEquipment: boolean;
  readonly enableWorkLocation: boolean;
  readonly defaultCodes: readonly {
    readonly id: string;
    readonly code: string;
    readonly name: string;
    readonly category: BillingCodeCategory;
    readonly billable: boolean;
    readonly defaultRateCentsPerHour: number | null;
    readonly requireMemo: boolean;
    readonly defaultWorkLocation: WorkLocation | null;
  }[];
}

/** Prior-year benchmark and scope status for the Owner WIP Billing Workbench. */
export interface EngagementBenchmark {
  readonly priorYearMinutes: number;
  readonly priorYearBilledCents: number;
  readonly annualAdjustmentBps: number;
  readonly scopeStatus: ScopeStatus;
  readonly scopeChangeNote: string;
}
