/**
 * Standalone local Web UI barrel export.
 */
export { SOVEREIGN_DARK_TOKENS, escapeHtml, renderSovereignEmblemSvg } from './brand.ts';
export { renderDashboardHtml } from './render.ts';
export { renderLicensePanelHtml, type DashboardLicenseView } from './license-panel.ts';
export { assertLoopbackHost } from './loopback-host.ts';
export {
  createTimeBillingServer,
  startTimeBillingServer,
  type TimeBillingServerOptions,
} from './server.ts';
