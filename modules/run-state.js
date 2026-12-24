// The only owner of "is Vita filling?". The panel, the popup and storage show
// this state and never set their own. Also remembers which fields the user has
// edited, so no fill pass ever writes over them.
(function () {
  if (window.vitaRun) return;

  let runId = 0;
  let state = 'idle'; // idle | filling | watching | done | stopped
  const listeners = [];
  const USER_SUBMIT_MS = 10000; // sites often validate for a while first
  let userSubmitAt = -Infinity;
  const edited = new WeakSet();

  // page-bridge.js reads this mark: form.submit() raises no event to stop here.
  let holdTimer = null;
  function markHold() {
    clearTimeout(holdTimer);
    const left = userSubmitAt + USER_SUBMIT_MS - Date.now();
    const hold = (state === 'filling' || state === 'watching') && left <= 0;
    document.documentElement.toggleAttribute('data-vita-hold-submit', hold);
    if (left > 0) holdTimer = setTimeout(markHold, left + 10);
  }

  function change(next) {
    if (next === state) return;
    state = next;
    markHold();
    listeners.forEach(fn => { try { fn(state); } catch (e) { console.warn('[Vita] run listener', e); } });
  }

  const WIDGET = '[role="combobox"], [role="radio"], [role="checkbox"], [role="switch"], [aria-haspopup="listbox"]';
  const EDITABLE = `input, select, textarea, [contenteditable="true"], ${WIDGET}`;
  const isTick = el => el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type);
  const KEYS_THAT_DONT_EDIT = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'Escape', 'CapsLock']);

  // Vita's own typing can raise trusted input/change events (execCommand), so
  // text counts as edited only on keys, paste and drop.
  function remember(e) {
    if (!e.isTrusted) return;
    if (e.type === 'keydown' && KEYS_THAT_DONT_EDIT.has(e.key)) return;
    const el = e.composedPath().find(n => n.nodeType === 1 && n.matches(EDITABLE));
    if (!el) return;
    const custom = !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.matches(WIDGET);
    if (e.type === 'change' && el.tagName !== 'SELECT') return;
    if (e.type === 'click' && !isTick(el)) return;
    if (e.type === 'pointerdown' && !custom) return;
    edited.add(el);
  }
  ['keydown', 'paste', 'drop', 'change', 'click', 'pointerdown'].forEach(t => window.addEventListener(t, remember, true));

  // One pick answers the whole group, so its siblings are the user's as well.
  function isEdited(el) {
    if (!el) return false;
    if (edited.has(el)) return true;
    if (el.tagName === 'INPUT' && el.type === 'radio' && el.name) {
      return [...el.getRootNode().querySelectorAll('input[type="radio"]')].some(r => r.name === el.name && r.form === el.form && edited.has(r));
    }
    const group = el.getAttribute && el.getAttribute('role') === 'radio' && el.closest('[role="radiogroup"]');
    return !!group && [...group.querySelectorAll('[role="radio"]')].some(r => edited.has(r));
  }

  // Setting a value can make the page submit itself (onchange="form.submit...").
  // While Vita is at work, only a submit the user has just asked for goes through.
  let permitted = false;
  const noteUserSubmit = e => {
    if (!e.isTrusted || (e.type === 'keydown' && e.key !== 'Enter')) return;
    const el = e.composedPath()[0];
    const ctl = el && el.closest && el.closest('button, a, input, [role="button"]');
    if (e.type === 'keydown' || (ctl && window.vitaIsNavigationControl && vitaIsNavigationControl(ctl))) { userSubmitAt = Date.now(); markHold(); }
  };
  window.addEventListener('click', noteUserSubmit, true);
  window.addEventListener('keydown', noteUserSubmit, true);
  window.addEventListener('submit', e => {
    const working = state === 'filling' || state === 'watching';
    if (!working || permitted || Date.now() - userSubmitAt < USER_SUBMIT_MS) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    console.warn('[Vita] stopped the page from submitting itself during a fill');
  }, true);

  // Writing is off from the moment a run is cut short until the next one is
  // released, so a pass still winding down cannot touch the page.
  let halted = false;
  const enders = new Set();
  const endRun = () => { runId++; enders.forEach(fn => fn()); enders.clear(); };

  window.vitaRun = {
    get state() { return state; },
    get runId() { return runId; },
    get running() { return state === 'filling' || state === 'watching'; },
    begin() { halted = true; endRun(); change('filling'); return runId; },
    /** The earlier pass has finished: let this run write. */
    release(id) { if (id === runId && state === 'filling') halted = false; },
    /** Ignored unless id is the current run and it has not been stopped. */
    set(id, next) {
      if (id !== runId || state === 'stopped') return false;
      change(next);
      return true;
    },
    stop() { halted = true; endRun(); change('stopped'); },
    /** The page moved on mid-fill: end this run without marking it stopped. */
    interrupt() { halted = true; endRun(); change('done'); return runId; },
    /** Resolves when the current run is over, so slow waits can be abandoned. */
    ended: () => new Promise(resolve => enders.add(resolve)),
    /** For an Add button that a site rule names although it submits. */
    permitSubmit(fn) { permitted = true; document.documentElement.removeAttribute('data-vita-hold-submit'); try { fn(); } finally { permitted = false; markHold(); } },
    isActive: id => id === runId && (state === 'filling' || state === 'watching'),
    onChange(fn) { listeners.push(fn); },
    isUserEdited: isEdited,
    /** Every writer asks this first. */
    mayWrite: el => !halted && !isEdited(el),
  };
})();
