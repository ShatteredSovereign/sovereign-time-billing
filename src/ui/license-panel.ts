/**
 * Local License & Updates panel. The raw SOV1 key is never echoed back into HTML.
 * Copy uses periods and commas only; no em dashes.
 */
import type { ActiveLicenseStatus } from '../support/license-store.ts';
import { escapeHtml } from './brand.ts';

export const LICENSE_PANEL_ID = 'license-updates';

function communityStatus(): ActiveLicenseStatus {
  return {
    status: 'community',
    tier: 'free',
    seats: null,
    modules: [],
    licenseType: 'community',
    entitledThrough: null,
    updatesUntil: null,
    snapshotBranch: null,
    productSku: null,
    issuedAt: null,
    keyFingerprint: null,
    activatedAt: null,
    perpetualFallbackGuaranteed: true,
    notice: 'This app never phones home. After the update window, the perpetual offline fallback stays active.',
  };
}

function display(value: string | number | null): string {
  return value === null ? 'none' : String(value);
}

function statusLabel(status: ActiveLicenseStatus): string {
  if (status.status === 'community') return 'Community / Free';
  if (status.status === 'perpetual-fallback') return `Activated ${status.tier} (perpetual fallback)`;
  if (status.status === 'tampered') return 'Tampered activation record';
  return `Activated ${status.tier}`;
}

function row(label: string, value: string): string {
  return `<div class="mono">${escapeHtml(label)}: ${escapeHtml(value)}</div>`;
}

/** Dashboard license view: current PII-free status plus the CSRF token for activation. */
export interface DashboardLicenseView {
  readonly status: ActiveLicenseStatus;
  readonly csrf: string;
}

/** Default community view used when the dashboard is rendered without a live server. */
export function defaultLicenseView(): DashboardLicenseView {
  return { status: communityStatus(), csrf: '' };
}

/** Renders PII-free license status plus a CSRF-protected activation form. */
export function renderLicensePanelHtml(view: DashboardLicenseView = defaultLicenseView()): string {
  const status = view.status;
  return [
    `<section class="panel" id="${LICENSE_PANEL_ID}" data-testid="license-updates">`,
    '<h2>License &amp; Updates</h2>',
    '<p class="hint">Offline Ed25519 SOV1 activation. This panel never phones home and never prints the raw key or email.</p>',
    '<div id="license-status">',
    row('Status', statusLabel(status)),
    row('Tier', status.status === 'community' ? 'Community / Free' : status.tier),
    row('Seats', display(status.seats)),
    row('Updates until', display(status.updatesUntil)),
    row('License type', status.licenseType),
    row('Key fingerprint', display(status.keyFingerprint)),
    `<p class="hint" data-testid="license-notice">${escapeHtml(status.notice)}</p>`,
    '</div>',
    '<form id="license-activate-form">',
    `<input type="hidden" name="csrf" id="license-csrf" value="${escapeHtml(view.csrf)}" />`,
    '<label for="license-key">SOV1 license key<br>',
    '<input id="license-key" name="licenseKey" type="password" autocomplete="off" maxlength="4096" /></label>',
    '<div class="actions" style="margin-top:10px">',
    '<button type="submit" class="btn-accent">Activate Offline</button>',
    '<button type="button" id="license-deactivate">Clear activation</button>',
    '</div></form>',
    '<p class="hint" id="license-out">Paste a SOV1 key and click Activate Offline. Verification stays on this computer.</p>',
    '</section>',
  ].join('');
}

/** Browser script that posts activation to `/api/license` with the CSRF header. */
export const LICENSE_CLIENT_SCRIPT = `(function () {
  function csrf() {
    var el = document.getElementById('license-csrf');
    return el && el.value ? el.value : '';
  }
  function show(text, isErr) {
    var out = document.getElementById('license-out');
    if (!out) return;
    out.textContent = text;
    out.className = isErr ? 'hint err' : 'hint';
  }
  function renderStatus(status) {
    var box = document.getElementById('license-status');
    if (!box || !status) return;
    var label = status.status === 'community' ? 'Community / Free' : ('Activated ' + (status.tier || ''));
    if (status.status === 'perpetual-fallback') label = 'Activated ' + (status.tier || '') + ' (perpetual fallback)';
    if (status.status === 'tampered') label = 'Tampered activation record';
    box.innerHTML = '<div class="mono">Status: ' + esc(label) + '</div>'
      + '<div class="mono">Tier: ' + esc(status.status === 'community' ? 'Community / Free' : (status.tier || 'free')) + '</div>'
      + '<div class="mono">Seats: ' + esc(status.seats == null ? 'none' : String(status.seats)) + '</div>'
      + '<div class="mono">Updates until: ' + esc(status.updatesUntil == null ? 'none' : status.updatesUntil) + '</div>'
      + '<div class="mono">License type: ' + esc(status.licenseType || 'community') + '</div>'
      + '<div class="mono">Key fingerprint: ' + esc(status.keyFingerprint == null ? 'none' : status.keyFingerprint) + '</div>'
      + '<p class="hint">' + esc(status.notice || '') + '</p>';
  }
  function esc(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  var form = document.getElementById('license-activate-form');
  if (form) {
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var input = document.getElementById('license-key');
      var key = input && input.value ? input.value : '';
      fetch('/api/license', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': csrf() },
        body: JSON.stringify({ licenseKey: key, csrf: csrf() })
      }).then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
        .then(function (out) {
          if (input) input.value = '';
          if (!out.ok) { show(out.body && out.body.error ? String(out.body.error) : 'License activation failed.', true); return; }
          renderStatus(out.body);
          show('License activated. Fingerprint ' + (out.body.keyFingerprint || ''), false);
        }).catch(function () { show('License activation failed.', true); });
    });
  }
  var clearBtn = document.getElementById('license-deactivate');
  if (clearBtn) {
    clearBtn.addEventListener('click', function () {
      fetch('/api/license', {
        method: 'DELETE',
        headers: { 'x-sovereign-csrf': csrf() }
      }).then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
        .then(function (out) {
          if (!out.ok) { show(out.body && out.body.error ? String(out.body.error) : 'Could not clear activation.', true); return; }
          renderStatus(out.body);
          show('Activation cleared. This install is back on Community / Free.', false);
        }).catch(function () { show('Could not clear activation.', true); });
    });
  }
})();`;
