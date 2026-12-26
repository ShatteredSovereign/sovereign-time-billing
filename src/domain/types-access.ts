/**
 * Staff isolation, seat registry, and access-elevation types.
 */

/** Roles understood by the staff time/compensation isolation policy. */
export type AccessRole =
  | 'owner'
  | 'partner'
  | 'payroll_admin'
  | 'manager'
  | 'senior'
  | 'reviewer'
  | 'preparer'
  | 'staff'
  | 'bookkeeper'
  | 'read-only';

/** A registered seat binding a seat id to one staff member and one access role. */
export interface AccessSeat {
  readonly seatId: string;
  readonly staffId: string;
  readonly role: AccessRole;
  readonly active: boolean;
  readonly createdAt: string;
}

/** Reviewer/senior assignment to an engagement (the "shared engagement" scope). */
export interface EngagementAssignment {
  readonly engagementId: string;
  readonly staffId: string;
}

/** Capability a staffer can ask an owner/partner to elevate. */
export type ElevationScope = 'staff_timesheets' | 'compensation' | 'realization';

/** Approval duration choices for a 1-click elevation approval. */
export type ElevationGrant = 'session' | '24h' | 'engagement' | 'permanent';

/** Data contract or operation for ElevationStatus. */
export type ElevationStatus = 'pending' | 'approved' | 'denied' | 'ended';

/** Scoped access elevation request with its decision trail. */
export interface AccessElevationRequest {
  readonly id: string;
  readonly requesterSeatId: string;
  readonly requesterStaffId: string;
  readonly scope: ElevationScope;
  readonly targetStaffId: string | null;
  readonly engagementId: string | null;
  readonly reason: string;
  readonly status: ElevationStatus;
  readonly grant: ElevationGrant | null;
  readonly decidedBySeatId: string | null;
  readonly decidedAt: string | null;
  readonly expiresAt: string | null;
  readonly createdAt: string;
}
