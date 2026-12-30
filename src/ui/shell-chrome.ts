/**
 * Flagship shell chrome: top bar (crown, Quick Jump, Replay Tutorial, theme toggle, audit indicator),
 * Ctrl+K quick-jump palette, and the replayable interactive tutorial markup.
 */
import { escapeHtml, renderSovereignEmblemSvg } from './brand.ts';

export { LICENSE_CLIENT_SCRIPT, renderLicensePanelHtml, type DashboardLicenseView } from './license-panel.ts';

/** localStorage key recording that the time-billing tutorial was finished or skipped. */
export const TUTORIAL_STORAGE_KEY = 'sov-time-billing-tutorial';

const TOPBAR_EMBLEM_SIZE = 30;

interface JumpTarget {
  readonly id: string;
  readonly label: string;
  readonly keywords: string;
}

const JUMP_TARGETS: readonly JumpTarget[] = [
  { id: 'overview', label: 'Overview KPIs', keywords: 'wip ar review trust iolta capture' },
  { id: 'practice-setup', label: 'Set up the practice', keywords: 'staff client billing code engagement add' },
  { id: 'log-time', label: 'Log time', keywords: 'hours timesheet wip' },
  { id: 'license-updates', label: 'License and Updates', keywords: 'sov1 activate offline seats updates' },
  { id: 'entity-profile', label: 'Firm Entity Profile', keywords: 'legal name ein dba fiscal' },
  { id: 'timeline', label: 'Unified Timeline', keywords: 'interrupt carve-out timer passive suspended' },
  { id: 'workbench', label: 'Owner WIP Billing Workbench', keywords: 'prior year benchmark scope discount write-down realization' },
  { id: 'invoices', label: 'Invoices', keywords: 'invoice preview print pdf wip generate inv' },
  { id: 'payments', label: 'Payments', keywords: 'payment check ach issue invoice' },
  { id: 'trust-activity', label: 'Trust and IOLTA activity', keywords: 'retainer deposit refund transfer' },
  { id: 'isolation', label: 'Staff Time & Pay Isolation', keywords: 'self-only seats roles elevation snooping' },
  { id: 'audit-log', label: 'Workstation Audit Log', keywords: 'hash chain workstation seat' },
  { id: 'review-queue', label: 'Owner Review Queue', keywords: 'integrity flags approve' },
  { id: 'billing-codes', label: 'Billing Codes', keywords: 'codes presets' },
  { id: 'staff-metrics', label: 'Staff Utilization & Realization', keywords: 'utilization realization' },
  { id: 'ar-aging', label: 'AR Aging', keywords: 'receivables 30 60 90 120' },
  { id: 'trust', label: 'Client Trust / IOLTA', keywords: 'retainer trust subledger' },
];

interface TutorialStep {
  readonly target: string;
  readonly title: string;
  readonly body: string;
  readonly check?: string;
  readonly checkLabel?: string;
}

const TUTORIAL_STEPS: readonly TutorialStep[] = [
  { target: 'overview', title: 'Welcome to Sovereign Time & Billing', body: 'Everything here stays on this machine: the dashboard is served only on 127.0.0.1 with zero telemetry. The cards summarize unbilled WIP, open AR, the review queue, active capture, and segregated client trust.' },
  { target: 'timeline', title: 'Unified Timeline + 1-Click Interrupt / Carve-Out', body: 'Live timers, passive capture, and sessions suspended by an interrupt share one timeline. Interrupting work suspends the current session in one click and resumes it later; a carve-out splits a slice into another engagement without overlaps.' },
  { target: 'workbench', title: 'Owner WIP Billing Workbench', body: 'Compare each engagement against its prior-year billed amount plus the annual % bump, read the scope tag, and decide the bill. WIP write-downs and commercial client discounts are tracked separately so efficiency and pricing stay distinguishable.' },
  { target: 'isolation', title: 'Strict Self-Only Staff Isolation', body: 'Staff seats see only their own time and pay. Reviewers see assigned engagements without cost or margin. Only owner, partner, and payroll admin seats see firm-wide compensation, and snooping attempts are flagged for owner review.' },
  { target: 'audit-log', title: 'Workstation Audit Log', body: 'Every change and access check records who used the app and which computer they used. The indicator turns red if the recorded history has been altered.' },
  { target: 'overview', title: 'Make It Yours: Theme & Quick Jump', body: 'Switch between Dark Obsidian and Crisp Paper-Light; your choice is remembered on this browser. Press Ctrl+K (or Cmd+K) to jump to any panel.', check: '#theme-toggle', checkLabel: 'Click the theme toggle in the header' },
  { target: 'overview', title: 'Replay Anytime', body: 'Use the Replay Tutorial button in the header whenever you want to walk through this tour again. Use Next / Back, arrow keys, or Esc to skip.', check: '#cmd-open', checkLabel: 'Open Quick Jump with the header button or Ctrl+K' },
];

/** Render the sticky Flagship top bar. */
export function renderTopbar(companyBadge: string, auditIndicator: string): string {
  return [
    '<header class="topbar"><div class="brand">',
    renderSovereignEmblemSvg(TOPBAR_EMBLEM_SIZE),
    '<div><div>Sovereign Time &amp; Billing</div><div class="brand-sub">Works privately offline</div></div></div>',
    '<div class="actions">',
    auditIndicator,
    `<span class="badge">${escapeHtml(companyBadge)}</span>`,
    '<button id="cmd-open" type="button" aria-haspopup="dialog">Quick Jump <span class="kbd">Ctrl+K</span></button>',
    '<button id="replay-tutorial" type="button">Replay Tutorial</button>',
    '<button id="theme-toggle" type="button" aria-pressed="false">Paper-Light</button>',
    '</div></header>',
  ].join('');
}

function renderPalette(): string {
  const items = JUMP_TARGETS.map((t) => `<button type="button" class="cmd-item" data-target="${t.id}" data-keywords="${escapeHtml(t.keywords)}"><span>${escapeHtml(t.label)}</span><span class="muted mono">#${t.id}</span></button>`).join('');
  return `<div id="cmd-palette" class="modal-backdrop" role="dialog" aria-modal="true" aria-label="Quick Jump"><div class="modal"><input id="cmd-input" type="search" placeholder="Jump to a panel… (↑↓ to move, Enter to jump, Esc to close)" aria-label="Filter panels" autocomplete="off" /><div id="cmd-list">${items}</div></div></div>`;
}

function renderTutorial(): string {
  const steps = TUTORIAL_STEPS.map((s) => {
    const check = s.check !== undefined ? ` data-check="${escapeHtml(s.check)}" data-check-label="${escapeHtml(s.checkLabel ?? 'Try it now')}"` : '';
    return `<li data-target="${s.target}" data-title="${escapeHtml(s.title)}"${check}>${escapeHtml(s.body)}</li>`;
  }).join('');
  return [
    `<ol id="tour-steps" hidden>${steps}</ol>`,
    '<div id="tour-card" class="tour-card" role="dialog" aria-live="polite" aria-label="Onboarding tutorial" hidden>',
    '<div class="tour-progress"><span id="tour-bar"></span></div>',
    '<div class="muted mono" id="tour-step-count"></div>',
    '<h2 id="tour-title"></h2><p id="tour-body"></p>',
    '<div class="tour-check" id="tour-check" hidden><span aria-hidden="true">▸</span><span id="tour-check-label"></span></div>',
    '<div class="tour-actions"><button id="tour-skip" type="button">Skip</button><span class="spacer"></span>',
    '<button id="tour-back" type="button">Back</button><button id="tour-next" type="button" class="btn-accent">Next</button></div>',
    '</div>',
  ].join('');
}

/** Render the quick-jump palette and tutorial markup placed at the end of <body>. */
export function renderOverlays(): string {
  return renderPalette() + renderTutorial();
}

export { injectBillingPanel, withSupportInfoPanel } from './support-info-panel.ts';
