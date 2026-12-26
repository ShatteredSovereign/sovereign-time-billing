/**
 * Shared print-ready HTML shell for practice analytics and trust reconciliation reports.
 */
import { escapeHtml, renderSovereignEmblemSvg } from '../ui/brand.ts';

const REPORT_CSS = [
  'body{font-family:system-ui,sans-serif;color:#121118;background:#fff;max-width:920px;margin:24px auto;padding:24px;}',
  '.hdr{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #342056;padding-bottom:12px;margin-bottom:20px;}',
  '.brand{display:flex;align-items:center;gap:10px;font-size:1.25rem;font-weight:700;color:#342056;}',
  'table{width:100%;border-collapse:collapse;margin-top:16px;}th,td{border-bottom:1px solid #e5e1ec;padding:8px;text-align:left;}',
  'th{background:#f3f0f7;color:#342056;}.num{text-align:right;font-variant-numeric:tabular-nums;}',
  '.ok{color:#157A4B;font-weight:700;}.bad{color:#C23442;font-weight:700;}',
  '@media print{body{margin:0;padding:12px;}}',
].join('');

/** Wrap report body HTML in a print-ready document with the Sovereign emblem. */
export function renderReportHtml(title: string, body: string, firmName = 'Sovereign Practice'): string {
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"/>',
    `<title>${escapeHtml(title)} — ${escapeHtml(firmName)}</title>`,
    `<style>${REPORT_CSS}</style></head><body>`,
    `<div class="hdr"><div class="brand">${renderSovereignEmblemSvg()}<span>${escapeHtml(firmName)}</span></div>`,
    `<div><strong>${escapeHtml(title)}</strong></div></div>`,
    body,
    '</body></html>',
  ].join('');
}

/** Render a simple HTML table from headers and already-escaped cell rows. */
export function renderHtmlTable(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const head = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}
