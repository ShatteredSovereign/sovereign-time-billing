/**
 * Sovereign Flagship CSS: Dark Obsidian default + Crisp Paper-Light toggle, tabular-nums, hairline borders.
 */
import { SOVEREIGN_DARK_TOKENS, SOVEREIGN_LIGHT_TOKENS } from './brand.ts';

function renderThemeVars(): string {
  const d = SOVEREIGN_DARK_TOKENS;
  const l = SOVEREIGN_LIGHT_TOKENS;
  return [
    `:root, [data-theme="dark"] { --bg-canvas: ${d.bgCanvas}; --bg-surface: ${d.bgSurface}; --bg-subtle: ${d.bgSubtle}; --bg-nav: ${d.bgNav}; --border: ${d.border}; --border-strong: ${d.borderStrong}; --ink: ${d.inkPrimary}; --ink-2: ${d.inkSecondary}; --ink-muted: ${d.inkMuted}; --accent: ${d.accent}; --gold: ${d.gold}; --emerald: ${d.emerald}; --emerald-soft: ${d.emeraldSoft}; --danger: ${d.danger}; }`,
    `[data-theme="light"] { --bg-canvas: ${l.bgCanvas}; --bg-surface: ${l.bgSurface}; --bg-subtle: ${l.bgSubtle}; --bg-nav: ${l.bgNav}; --border: ${l.border}; --border-strong: ${l.borderStrong}; --ink: ${l.inkPrimary}; --ink-2: ${l.inkSecondary}; --ink-muted: ${l.inkMuted}; --accent: ${l.accent}; --gold: ${l.gold}; --emerald: ${l.emerald}; --emerald-soft: ${l.emeraldSoft}; --danger: ${l.danger}; }`,
  ].join('\n');
}

const BASE_CSS = [
  '*{box-sizing:border-box;}',
  'body{margin:0;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg-canvas);color:var(--ink);font-variant-numeric:tabular-nums;line-height:1.5;}',
  'header.topbar{background:var(--bg-nav);border-bottom:1px solid var(--border-strong);padding:12px 24px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;position:relative;z-index:20;}',
  '.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:1.1rem;}',
  '.brand-sub{color:var(--ink-muted);font-size:.76rem;font-weight:400;}',
  '.actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}',
  'button{background:var(--bg-surface);color:var(--ink);border:1px solid var(--border);border-radius:6px;padding:6px 12px;font-size:.78rem;cursor:pointer;font-weight:500;font-family:inherit;}',
  'a{color:var(--accent);text-decoration:underline;}',
  'a:visited{color:var(--gold);}',
  'a:hover,a:focus-visible{color:var(--ink);}',
  'button:hover,button:focus-visible{border-color:var(--accent);outline:none;}',
  '.btn-accent{background:var(--accent);color:var(--bg-canvas);border-color:var(--accent);font-weight:600;}',
  '.kbd{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.7rem;padding:1px 6px;border:1px solid var(--border-strong);border-radius:4px;color:var(--ink-muted);}',
  '.badge{background:var(--bg-subtle);border:1px solid var(--border-strong);color:var(--gold);padding:4px 10px;border-radius:999px;font-size:.76rem;}',
  'main{max-width:1180px;margin:0 auto;padding:24px 20px 40px;overflow-wrap:anywhere;}',
  '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin-bottom:24px;}',
  '.card,.panel{background:var(--bg-surface);border:1px solid var(--border);border-radius:10px;padding:16px;margin-bottom:18px;}',
  '.kpi-gold{border-color:var(--border-strong);}',
  '.kpi-label{color:var(--ink-muted);font-size:.78rem;text-transform:uppercase;letter-spacing:.05em;}',
  '.kpi-val{font-size:1.6rem;font-weight:700;margin:6px 0 4px;font-variant-numeric:tabular-nums;color:var(--gold);}',
  '.kpi-sub{color:var(--ink-2);font-size:.85rem;}',
  'h2{margin:0 0 12px;font-size:.95rem;color:var(--ink);border-left:3px solid var(--accent);padding-left:10px;text-transform:uppercase;letter-spacing:.04em;}',
  'h3{margin:14px 0 8px;font-size:.82rem;color:var(--ink-2);text-transform:uppercase;letter-spacing:.04em;}',
  '.table-wrap{overflow-x:auto;}',
  'table{width:100%;border-collapse:collapse;font-size:.88rem;table-layout:fixed;}',
  'table.data-table{table-layout:fixed;width:100%;}',
  'th,td{padding:8px 10px;border-bottom:1px solid var(--border);text-align:left;vertical-align:top;overflow-wrap:break-word;}',
  'th{color:var(--ink-muted);font-weight:600;background:var(--bg-subtle);}',
  '.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;overflow-wrap:normal;}',
  'th.num{white-space:normal;}',
  'table.workbench-table{min-width:1040px;}',
  'table.workbench-table th:nth-child(3),table.workbench-table td:nth-child(3){min-width:8.5rem;}',
  'table.workbench-table th,table.workbench-table td{white-space:nowrap;overflow-wrap:normal;}',
  '.emerald{color:var(--emerald);font-weight:600;}',
  '.danger{color:var(--danger);font-weight:600;}',
  '.muted{color:var(--ink-muted);}',
  '.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.78rem;}',
  '.pill{display:inline-block;font-size:.72rem;padding:2px 8px;border-radius:999px;border:1px solid var(--border-strong);color:var(--ink-2);margin:0 4px 2px 0;font-family:ui-monospace,monospace;white-space:nowrap;}',
  '.pill-ok{background:var(--emerald-soft);border-color:var(--emerald);color:var(--emerald);}',
  '.pill-warn{border-color:var(--danger);color:var(--danger);}',
  '.pill-gold{border-color:var(--accent);color:var(--gold);}',
  '.split{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;}',
  '.hint{font-size:.8rem;color:var(--ink-muted);margin:8px 0 0;}',
  '.err{color:var(--danger);}',
  '#license-activate-form input[type="password"]{width:min(100%,520px);height:38px;min-height:38px;background:var(--bg-canvas);color:var(--ink);border:1px solid var(--border);border-radius:6px;padding:8px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.82rem;}',
  '#license-activate-form label{display:block;margin-top:10px;font-size:.82rem;color:var(--ink-2);}',
  '#invoice-generate-form,.practice-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 12px;margin:10px 0 4px;align-items:end;}',
  '#invoice-generate-form label,.practice-form label{display:flex;flex-direction:column;gap:4px;font-size:.82rem;color:var(--ink-2);min-width:0;}',
  '#invoice-generate-form select,#invoice-generate-form input,.practice-form input,.practice-form select{width:100%;height:38px;min-height:38px;background:var(--bg-canvas);color:var(--ink);border:1px solid var(--border);border-radius:6px;padding:8px 10px;font-family:inherit;font-size:.82rem;}',
  '.practice-form input[type="hidden"]{display:none;height:auto;min-height:0;padding:0;border:0;}',
  '.practice-check input{width:auto;height:auto;min-height:0;}',
  '#invoice-generate-form .actions,.practice-form .actions,.practice-check{grid-column:1/-1;}',
  '.practice-form input[inputmode="decimal"],.practice-form input[name="amount"],.practice-form input[name="rate"],.practice-form input[name="costRate"],.practice-form input[name="hours"],#invoice-generate-form input[name="discountValue"]{text-align:right;font-variant-numeric:tabular-nums;}',
  '.practice-form label.practice-check{flex-direction:row;align-items:center;justify-content:flex-start;width:auto;max-width:100%;}',
  '.idle-card{border:1px solid var(--border);border-radius:8px;padding:10px;margin:8px 0;}',
  '@media (max-width:1024px){main{padding:16px 12px 32px;}header.topbar{padding:10px 12px;}}',
  '@media (max-width:760px){main{padding:12px 10px 28px;}#invoice-generate-form,.practice-form{grid-template-columns:repeat(2,minmax(0,1fr));}.split{grid-template-columns:1fr;}}',
  '@media (max-width:520px){#invoice-generate-form,.practice-form{grid-template-columns:1fr;}}',
  '.invoice-row{cursor:pointer;}',
  '.invoice-row:hover,.invoice-row:focus{background:var(--bg-subtle);}',
  '.invoice-preview{background:#fff;color:#121118;border:1px solid var(--border);border-radius:8px;padding:16px;margin-top:10px;}',
  '.invoice-preview table{width:100%;border-collapse:collapse;}',
  '.invoice-preview th,.invoice-preview td{border-bottom:1px solid #e5e1ec;padding:8px;text-align:left;color:#121118;}',
  '.invoice-preview th{background:#f3f0f7;color:#342056;}',
  '.invoice-preview .num{text-align:right;}',
  '.invoice-preview .hdr{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #342056;padding-bottom:12px;margin-bottom:12px;}',
  '.invoice-preview .brand{display:flex;align-items:center;gap:10px;font-weight:700;color:#342056;}',
  '.invoice-preview .totals{margin-top:12px;text-align:right;}',
  '@media print{body *{visibility:hidden;}#invoice-preview,#invoice-preview *{visibility:visible;}#invoice-preview{position:absolute;left:0;top:0;width:100%;border:none;}}',
].join('\n');

const OVERLAY_CSS = [
  '.modal-backdrop{position:fixed;inset:0;background:rgba(6,6,10,.72);display:none;align-items:flex-start;justify-content:center;padding-top:10vh;z-index:50;}',
  '.modal-backdrop.open{display:flex;}',
  '.modal{background:var(--bg-surface);border:1px solid var(--border-strong);border-radius:10px;padding:16px;width:min(560px,92vw);max-height:76vh;overflow:auto;}',
  '.modal input{width:100%;background:var(--bg-canvas);color:var(--ink);border:1px solid var(--border);border-radius:6px;padding:9px 11px;font-size:.9rem;font-family:inherit;}',
  '.cmd-item{display:flex;justify-content:space-between;width:100%;text-align:left;margin-top:6px;padding:8px 10px;}',
  '.cmd-item.active{border-color:var(--accent);background:var(--bg-subtle);}',
  '.cmd-item[hidden]{display:none;}',
  '.tour-spot{position:relative;outline:2px solid var(--accent);outline-offset:4px;border-radius:10px;box-shadow:0 0 0 9999px rgba(6,6,10,.45);z-index:40;}',
  '.tour-card{position:fixed;right:20px;bottom:20px;width:min(420px,92vw);background:var(--bg-surface);border:1px solid var(--accent);border-radius:12px;padding:16px 18px;z-index:60;box-shadow:0 12px 40px rgba(0,0,0,.45);}',
  '.tour-card[hidden]{display:none;}',
  '.tour-card h2{border-left:none;padding-left:0;color:var(--accent);margin-bottom:6px;}',
  '.tour-card p{margin:0 0 10px;color:var(--ink-2);font-size:.9rem;}',
  '.tour-progress{height:4px;background:var(--bg-subtle);border-radius:4px;overflow:hidden;margin-bottom:10px;}',
  '.tour-progress span{display:block;height:100%;background:var(--accent);}',
  '.tour-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}',
  '.tour-actions .spacer{flex:1;}',
  '.tour-check{display:flex;gap:8px;align-items:flex-start;background:var(--bg-subtle);border:1px dashed var(--border-strong);border-radius:8px;padding:8px 10px;margin:0 0 10px;font-size:.84rem;}',
  '.tour-check[hidden]{display:none;}',
  '.tour-check.done{border-style:solid;border-color:var(--emerald);color:var(--emerald);}',
  '@media (prefers-reduced-motion:no-preference){html{scroll-behavior:smooth;}}',
].join('\n');

/** Build the complete inline stylesheet for the local Web UI. */
export function renderStylesheet(): string {
  return `${renderThemeVars()}\n${BASE_CSS}\n${OVERLAY_CSS}`;
}
