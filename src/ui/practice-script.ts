/**
 * Browser script for practice setup, time, payment, and trust forms.
 * Dynamic text is written with textContent; the page reloads after a successful save.
 */
export const PRACTICE_CLIENT_SCRIPT = `(function () {
  function csrf() {
    var meta = document.querySelector('meta[name="csrf-token"]');
    return meta && meta.content ? meta.content : '';
  }
  function statusEl() { return document.getElementById('practice-status'); }
  function show(text, isErr) {
    var out = statusEl();
    if (!out) return;
    out.textContent = text;
    out.className = isErr ? 'hint err' : 'hint';
  }
  function fieldValue(form, name) {
    var el = form.elements.namedItem(name);
    if (!el) return '';
    if (el.type === 'checkbox') return el.checked;
    return el.value;
  }
  function payload(form) {
    var action = form.getAttribute('data-practice-action') || '';
    var body = { action: action, csrf: csrf() };
    ['name','title','rate','costRate','email','code','category','clientId','type','year','staffId','engagementId','billingCodeId','date','hours','description','invoiceId','amount','method','reference','kind','memo'].forEach(function (key) {
      if (form.elements.namedItem(key)) body[key] = fieldValue(form, key);
    });
    if (form.elements.namedItem('billable')) body.billable = fieldValue(form, 'billable');
    return body;
  }
  function bindForm(form) {
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      fetch('/api/practice', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sovereign-csrf': csrf() },
        body: JSON.stringify(payload(form))
      }).then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
        .then(function (out) {
          if (!out.ok) { show(out.body && out.body.error ? String(out.body.error) : 'Could not save.', true); return; }
          window.location.reload();
        }).catch(function () { show('Could not save. Check your entries and try again.', true); });
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('form.practice-form'), bindForm);
})();`;
