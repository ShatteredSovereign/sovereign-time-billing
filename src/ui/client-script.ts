/**
 * Zero-dependency browser script for the Flagship UI: persisted Dark Obsidian / Crisp Paper-Light toggle,
 * Ctrl+K quick-jump palette, and the replayable interactive onboarding tutorial.
 * All dynamic text is written with textContent; ledger data is never injected into script context.
 */

/** localStorage key shared across the Sovereign suite for the theme preference. */
export const THEME_STORAGE_KEY = 'sov-theme';

const STORAGE_JS = `
  function readPref(key) {
    try { return window.localStorage ? window.localStorage.getItem(key) : null; } catch (_e) { return null; }
  }
  function writePref(key, value) {
    try { if (window.localStorage) window.localStorage.setItem(key, value); } catch (_e) { /* storage blocked: preference stays in-memory */ }
  }
`;

const THEME_JS = `
  var root = document.documentElement;
  var themeBtn = document.getElementById('theme-toggle');
  function applyTheme(theme) {
    root.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
    if (themeBtn) {
      var light = root.getAttribute('data-theme') === 'light';
      themeBtn.textContent = light ? 'Dark Obsidian' : 'Paper-Light';
      themeBtn.setAttribute('aria-pressed', light ? 'true' : 'false');
    }
  }
  applyTheme(readPref('${THEME_STORAGE_KEY}'));
  if (themeBtn) themeBtn.addEventListener('click', function () {
    var next = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    applyTheme(next);
    writePref('${THEME_STORAGE_KEY}', next);
  });
`;

const PALETTE_JS = `
  var palette = document.getElementById('cmd-palette');
  var paletteInput = document.getElementById('cmd-input');
  var cmdItems = Array.prototype.slice.call(document.querySelectorAll('.cmd-item'));
  var cmdActive = 0;
  function visibleItems() { return cmdItems.filter(function (b) { return !b.hidden; }); }
  function markActive() {
    var vis = visibleItems();
    if (cmdActive >= vis.length) cmdActive = Math.max(0, vis.length - 1);
    cmdItems.forEach(function (b) { b.classList.remove('active'); });
    if (vis[cmdActive]) vis[cmdActive].classList.add('active');
  }
  function filterPalette() {
    var q = paletteInput ? paletteInput.value.trim().toLowerCase() : '';
    cmdItems.forEach(function (b) {
      var hay = (b.textContent + ' ' + (b.getAttribute('data-keywords') || '')).toLowerCase();
      b.hidden = q.length > 0 && hay.indexOf(q) === -1;
    });
    cmdActive = 0;
    markActive();
  }
  function openPalette() {
    if (!palette) return;
    palette.classList.add('open');
    if (paletteInput) { paletteInput.value = ''; paletteInput.focus(); }
    filterPalette();
  }
  function closePalette() { if (palette) palette.classList.remove('open'); }
  function jumpTo(item) {
    var target = document.getElementById(item.getAttribute('data-target') || '');
    closePalette();
    if (!target) return;
    target.scrollIntoView({ block: 'start' });
    target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  }
  cmdItems.forEach(function (b) { b.addEventListener('click', function () { jumpTo(b); }); });
  if (paletteInput) {
    paletteInput.addEventListener('input', filterPalette);
    paletteInput.addEventListener('keydown', function (e) {
      var vis = visibleItems();
      if (e.key === 'ArrowDown') { e.preventDefault(); cmdActive = Math.min(vis.length - 1, cmdActive + 1); markActive(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); cmdActive = Math.max(0, cmdActive - 1); markActive(); }
      if (e.key === 'Enter' && vis[cmdActive]) { e.preventDefault(); jumpTo(vis[cmdActive]); }
    });
  }
  var cmdBtn = document.getElementById('cmd-open');
  if (cmdBtn) cmdBtn.addEventListener('click', openPalette);
  if (palette) palette.addEventListener('click', function (e) { if (e.target === palette) closePalette(); });
`;

const TUTORIAL_JS = `
  var tourKey = '__TUTORIAL_KEY__';
  var steps = Array.prototype.slice.call(document.querySelectorAll('#tour-steps > li'));
  var card = document.getElementById('tour-card');
  var tourIndex = 0;
  var tourCleanup = null;
  function tourOpen() { return card !== null && !card.hidden; }
  function clearSpot() {
    var prev = document.querySelector('.tour-spot');
    if (prev) prev.classList.remove('tour-spot');
    if (tourCleanup) { tourCleanup(); tourCleanup = null; }
  }
  function setText(id, text) { var el = document.getElementById(id); if (el) el.textContent = text; }
  function bindCheck(step) {
    var box = document.getElementById('tour-check');
    var label = document.getElementById('tour-check-label');
    var sel = step.getAttribute('data-check');
    if (!box || !label) return;
    if (!sel) { box.hidden = true; return; }
    box.hidden = false;
    box.classList.remove('done');
    label.textContent = step.getAttribute('data-check-label') || 'Try it now';
    var trigger = document.querySelector(sel);
    if (!trigger) return;
    var onTry = function () { box.classList.add('done'); label.textContent = 'Done: ' + (step.getAttribute('data-check-label') || 'Try it now'); };
    trigger.addEventListener('click', onTry);
    tourCleanup = function () { trigger.removeEventListener('click', onTry); };
  }
  function showStep(i) {
    if (!card || steps.length === 0) return;
    clearSpot();
    tourIndex = Math.max(0, Math.min(steps.length - 1, i));
    var step = steps[tourIndex];
    var target = document.getElementById(step.getAttribute('data-target') || '');
    if (target) {
      target.classList.add('tour-spot');
      // Leave the whole header visible on the opening step.
      if (tourIndex === 0) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      else target.scrollIntoView({ block: 'center' });
    }
    setText('tour-step-count', 'Step ' + (tourIndex + 1) + ' of ' + steps.length);
    setText('tour-title', step.getAttribute('data-title') || '');
    setText('tour-body', step.textContent || '');
    var bar = document.getElementById('tour-bar');
    if (bar) bar.style.width = Math.round(((tourIndex + 1) / steps.length) * 100) + '%';
    var back = document.getElementById('tour-back');
    if (back) back.disabled = tourIndex === 0;
    setText('tour-next', tourIndex === steps.length - 1 ? 'Finish' : 'Next');
    bindCheck(step);
  }
  function startTutorial() {
    if (!card || steps.length === 0) return;
    closePalette();
    card.hidden = false;
    showStep(0);
    var next = document.getElementById('tour-next');
    if (next) next.focus({ preventScroll: true });
  }
  function endTutorial() {
    if (!card) return;
    clearSpot();
    card.hidden = true;
    writePref(tourKey, 'done');
    var btn = document.getElementById('replay-tutorial');
    if (btn) btn.focus({ preventScroll: true });
  }
  function tourNext() { if (tourIndex >= steps.length - 1) endTutorial(); else showStep(tourIndex + 1); }
  function on(id, fn) { var el = document.getElementById(id); if (el) el.addEventListener('click', fn); }
  on('replay-tutorial', startTutorial);
  on('tour-next', tourNext);
  on('tour-back', function () { showStep(tourIndex - 1); });
  on('tour-skip', endTutorial);
  if (card && readPref(tourKey) !== 'done') startTutorial();
`;

const KEYS_JS = `
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
    if (e.key === 'Escape') { closePalette(); if (tourOpen()) endTutorial(); return; }
    var typing = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');
    if (!tourOpen() || typing) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); tourNext(); }
    if (e.key === 'ArrowLeft' && tourIndex > 0) { e.preventDefault(); showStep(tourIndex - 1); }
  });
`;

const SAFE_KEY = /^[a-z0-9-]{1,64}$/;

/** Render the inline client script; tutorialKey namespaces the "tutorial completed" preference per module. */
export function renderClientScript(tutorialKey: string): string {
  if (!SAFE_KEY.test(tutorialKey)) throw new Error('Invalid tutorial storage key');
  return [
    '(function () {',
    "  'use strict';",
    STORAGE_JS,
    THEME_JS,
    PALETTE_JS,
    TUTORIAL_JS.replaceAll('__TUTORIAL_KEY__', tutorialKey),
    KEYS_JS,
    '})();',
  ].join('\n');
}

/** Early <head> snippet that applies the saved theme before first paint (prevents a dark/light flash). */
export const THEME_BOOT_SCRIPT = `(function(){try{var t=window.localStorage&&window.localStorage.getItem('${THEME_STORAGE_KEY}');if(t==='light'){document.documentElement.setAttribute('data-theme','light');}}catch(_e){/* storage blocked: keep default dark */}})();`;
