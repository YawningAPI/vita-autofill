// The only route from Vita to a click on the page. Vita fills one page; the
// user moves on. Anything that could apply, advance or submit is refused, and
// a doubtful control is refused too: a blank field is cheaper than an
// application sent by mistake.
(function () {
  if (window.vitaSafeClick) return;

  const PURPOSES = new Set(['option', 'choice', 'open-dropdown', 'add-row', 'upload', 'edit-entry']);
  const NAV_WORDS = new Set(['apply', 'next', 'continue', 'proceed', 'submit', 'send', 'finish', 'complete',
    'confirm', 'review', 'forward', 'weiter', 'suivant', 'siguiente', 'einreichen', 'postuler', 'soumettre',
    'enviar', 'absenden', 'bewerben']);
  const CONTROL_SEL = 'button, a, input, [role="button"]';
  const ANSWER_SEL = 'label, option, input[type="radio"], input[type="checkbox"], [role="option"], [role="radio"], [role="checkbox"]';
  const FIELD_SEL = 'select, textarea, input:not([type="button"]):not([type="submit"]):not([type="image"]):not([type="reset"])';
  const PICKER_SEL = '[role="combobox"], [aria-haspopup="listbox"]';

  // Web-component buttons keep the real <button> in a shadow root.
  function resolve(el) {
    let target = el;
    for (let i = 0; i < 3 && target && !/^(BUTTON|A|INPUT|LABEL|OPTION)$/.test(target.tagName); i++) {
      const inner = (target.shadowRoot && target.shadowRoot.querySelector('button, a, [role="button"]'))
        || target.querySelector(':scope > spl-button, :scope > oc-button');
      if (!inner || inner === target) break;
      target = inner;
    }
    return target;
  }

  function submits(el) {
    if (el.tagName === 'INPUT') return /^(submit|image)$/.test(el.type);
    return el.tagName === 'BUTTON' && el.type === 'submit' && !!el.form;
  }

  function leavesPage(el) {
    if (el.tagName !== 'A' || !el.hasAttribute('href')) return false;
    const href = el.getAttribute('href').trim();
    return !!href && !href.startsWith('#') && !/^javascript:/i.test(href);
  }

  function readsAsNavigation(el) {
    const text = [el.textContent, el.tagName === 'INPUT' ? el.value : '', el.getAttribute('title'), el.getAttribute('aria-label')]
      .filter(Boolean).join(' ').toLowerCase();
    return text.split(/[^\p{L}]+/u).some(w => NAV_WORDS.has(w));
  }

  const isButtonLike = el => el.matches('button, a, input[type="button"], input[type="submit"], input[type="image"], [role="button"]');

  /** True when clicking el could apply, advance, submit or leave the page. */
  function vitaIsNavigationControl(el) {
    if (!el || el.nodeType !== 1) return false;
    const target = resolve(el);
    const control = target.closest(CONTROL_SEL) || target;
    if (submits(control) || leavesPage(control)) return true;
    // Answers and pickers carry the question's own words ("Continue", "Apply").
    if (target.closest(ANSWER_SEL) || control.matches(`${PICKER_SEL}, ${FIELD_SEL}`)) return false;
    return isButtonLike(control) && readsAsNavigation(control);
  }

  function allowed(el, target, purpose, ruleNamed) {
    const control = target.closest(CONTROL_SEL) || target;
    if (leavesPage(control)) return false;
    if (submits(control)) return ruleNamed && purpose === 'add-row' && !readsAsNavigation(control);
    if (vitaIsNavigationControl(el)) return false;
    const answers = purpose === 'option' || target.closest(ANSWER_SEL) || control.matches(`${PICKER_SEL}, ${FIELD_SEL}`);
    return answers || !readsAsNavigation(control);
  }

  /** Would vitaSafeClick accept this? For events that travel another way. */
  function vitaMayClick(el, purpose) {
    return !!el && el.nodeType === 1 && vitaRun.mayWrite(el) && allowed(el, resolve(el), purpose, false);
  }

  /**
   * Click el if it is safe for the stated purpose; returns whether it was clicked.
   * opts.ruleNamed: a site rule names this exact Add button (add-row only).
   * opts.perform(target): the caller's own event sequence instead of click().
   * opts.press: send mousedown first, for lists that open or pick on it.
   */
  function vitaSafeClick(el, purpose, opts) {
    const o = opts || {};
    if (!el || el.nodeType !== 1 || !PURPOSES.has(purpose)) return false;
    const target = resolve(el);
    if (window.vitaRun && !vitaRun.mayWrite(target.control || target)) return false; // stopped, or the user's own answer
    const ruleNamed = o.ruleNamed === true;
    if (!allowed(el, target, purpose, ruleNamed)) {
      console.warn('[Vita] click refused:', purpose, (el.textContent || el.id || el.tagName).trim().slice(0, 60));
      return false;
    }
    const perform = () => { if (typeof o.perform === 'function') o.perform(target); else { if (o.press) target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); target.click(); } };
    if (ruleNamed && purpose === 'add-row') { vitaRun.permitSubmit(perform); return true; }
    const block = e => { e.preventDefault(); e.stopImmediatePropagation(); };
    window.addEventListener('submit', block, true);
    try { perform(); } finally { window.removeEventListener('submit', block, true); }
    return true;
  }

  window.vitaIsNavigationControl = vitaIsNavigationControl;
  window.vitaMayClick = vitaMayClick;
  window.vitaSafeClick = vitaSafeClick;
})();
