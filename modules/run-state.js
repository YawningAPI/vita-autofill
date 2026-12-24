// The only owner of "is Vita filling?". The panel, the popup and storage show
// this state and never set their own. Also remembers which fields the user has
// edited, so no fill pass ever writes over them.
(function () {
  if (window.vitaRun) return;

  let runId = 0;
  let state = 'idle'; // idle | filling | watching | done | stopped
  const listeners = [];
  const edited = new WeakSet();

  function change(next) {
    if (next === state) return;
    state = next;
    listeners.forEach(fn => { try { fn(state); } catch (e) { console.warn('[Vita] run listener', e); } });
  }

  const EDITABLE = 'input, select, textarea, [contenteditable="true"], [role="combobox"]';
  const isTick = el => el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type);
  const KEYS_THAT_DONT_EDIT = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'Escape', 'CapsLock']);

  // Vita's own typing can raise trusted input/change events (execCommand), so
  // text counts as edited only on keys, paste and drop.
  function remember(e) {
    if (!e.isTrusted) return;
    if (e.type === 'keydown' && KEYS_THAT_DONT_EDIT.has(e.key)) return;
    const el = e.composedPath().find(n => n.nodeType === 1 && n.matches(EDITABLE));
    if (!el) return;
    const custom = !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.getAttribute('role') === 'combobox';
    if (e.type === 'change' && el.tagName !== 'SELECT') return;
    if (e.type === 'click' && !isTick(el)) return;
    if (e.type === 'pointerdown' && !custom) return;
    edited.add(el);
  }
  ['keydown', 'paste', 'drop', 'change', 'click', 'pointerdown'].forEach(t => window.addEventListener(t, remember, true));

  window.vitaRun = {
    get state() { return state; },
    get runId() { return runId; },
    get running() { return state === 'filling' || state === 'watching'; },
    begin() { runId++; change('filling'); return runId; },
    /** Ignored unless id is the current run and it has not been stopped. */
    set(id, next) {
      if (id !== runId || state === 'stopped') return false;
      change(next);
      return true;
    },
    stop() { runId++; change('stopped'); },
    isActive: id => id === runId && (state === 'filling' || state === 'watching'),
    onChange(fn) { listeners.push(fn); },
    isUserEdited: el => !!el && edited.has(el),
    /** Every writer asks this first. */
    mayWrite: el => state !== 'stopped' && !(el && edited.has(el)),
  };
})();
