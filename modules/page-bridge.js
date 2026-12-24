// Page-world bridge: runs in the page's MAIN world (injected with
// chrome.scripting world: 'MAIN') so it can reach framework internals that the
// isolated content-script world can't — React props/fibers and jQuery.
// The content script tags the target with data-vita-bridge="<id>" and posts
// { vitaBridge: 'req', id, method, value, optionValue, eventOptions };
// we answer { vitaBridge: 'res', id, ok, error }.
// Methods mirror Simplify's page script: react, reactClick, reactSetValue, jQuery.

(function () {
  if (window.__vitaPageBridge) return;
  window.__vitaPageBridge = true;

  // While Vita fills, a page whose own code calls form.submit() on a change
  // must not send the application (see run-state.js for when this is lifted).
  const submit = HTMLFormElement.prototype.submit;
  HTMLFormElement.prototype.submit = function () {
    if (document.documentElement.hasAttribute('data-vita-hold-submit')) {
      console.warn('[Vita] stopped the page from submitting itself during a fill');
      return undefined;
    }
    return submit.apply(this, arguments);
  };

  function findTagged(id) {
    const sel = `[data-vita-bridge="${id}"]`;
    const walk = root => {
      const hit = root.querySelector(sel);
      if (hit) return hit;
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) {
          const h = walk(el.shadowRoot);
          if (h) return h;
        }
      }
      return null;
    };
    return walk(document);
  }

  function reactPropsKey(el) {
    return Object.keys(el).find(k => /^(__reactProps|__reactEventHandlers)/.test(k));
  }

  function setNativeValue(el, value) {
    const own = Object.getOwnPropertyDescriptor(el, 'value')?.set;
    const proto = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
    if (own && proto && own !== proto) proto.call(el, value);
    else if (own) own.call(el, value);
    else el.value = value;
    el.setAttribute('value', value);
  }

  function isCheck(el) {
    return !!el && (['checkbox', 'radio'].includes(el.type) || ['checkbox', 'radio'].includes(el.getAttribute && el.getAttribute('role')));
  }

  const METHODS = {
    react(el, { value, optionValue, eventOptions }) {
      const key = reactPropsKey(el);
      if (!key) throw new Error('No React event handlers');
      const opts = eventOptions || { bubbles: true, cancelable: true };
      const fire = (Ctor, type, handler) => {
        try {
          const ev = new Ctor(type, opts);
          Object.defineProperty(ev, 'target', { writable: false, value: el });
          Object.defineProperty(ev, 'currentTarget', { writable: false, value: el });
          el.dispatchEvent(ev);
          if (el[key] && el[key][handler]) { ev.nativeEvent = ev; el[key][handler](ev); }
        } catch (e) {}
      };
      if (el instanceof HTMLSelectElement) {
        fire(FocusEvent, 'focus', 'onFocus'); fire(MouseEvent, 'click', 'onClick');
        setNativeValue(el, optionValue != null ? optionValue : value);
        fire(InputEvent, 'input', 'onInput'); fire(Event, 'change', 'onChange'); fire(FocusEvent, 'blur', 'onBlur');
        return true;
      }
      if (el instanceof HTMLButtonElement || el.getAttribute('role') === 'button') {
        fire(FocusEvent, 'focus', 'onFocus'); fire(MouseEvent, 'mousedown', 'onMouseDown');
        fire(MouseEvent, 'mouseup', 'onMouseUp'); fire(MouseEvent, 'click', 'onClick'); fire(FocusEvent, 'blur', 'onBlur');
        return true;
      }
      if (isCheck(el)) {
        const want = value === undefined ? true : !!value;
        if (el instanceof HTMLInputElement) {
          if (el.checked !== want) {
            fire(FocusEvent, 'focus', 'onFocus');
            el.click();
            if (el.checked !== want) { el.checked = want; fire(InputEvent, 'input', 'onInput'); fire(Event, 'change', 'onChange'); }
            fire(FocusEvent, 'blur', 'onBlur');
          }
        } else if (want) {
          fire(FocusEvent, 'focus', 'onFocus'); fire(MouseEvent, 'click', 'onClick'); fire(Event, 'change', 'onChange'); fire(FocusEvent, 'blur', 'onBlur');
        }
        return true;
      }
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        fire(FocusEvent, 'focus', 'onFocus');
        el.dispatchEvent(new FocusEvent('focusin', opts));
        fire(MouseEvent, 'click', 'onClick');
        fire(KeyboardEvent, 'keydown', 'onKeyDown'); fire(KeyboardEvent, 'keypress', 'onKeyPress');
        setNativeValue(el, String(value ?? ''));
        fire(InputEvent, 'input', 'onInput'); fire(KeyboardEvent, 'keyup', 'onKeyUp'); fire(Event, 'change', 'onChange');
        if (!(opts && opts.skipBlur)) { fire(FocusEvent, 'blur', 'onBlur'); el.dispatchEvent(new FocusEvent('focusout', opts)); }
        return true;
      }
      throw new Error('Unknown input type');
    },

    reactClick(el, { eventOptions }) {
      try {
        const key = reactPropsKey(el);
        if (!key || !el[key].onClick) throw new Error('no handler');
        const ev = new MouseEvent('click', eventOptions || { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'target', { writable: false, value: el });
        Object.defineProperty(ev, 'currentTarget', { writable: false, value: el });
        el[key].onClick(ev);
      } catch (e) { el.click(); }
      return true;
    },

    // React-Select: walk the fiber to the Select instance and call setValue
    // with the best-matching option (exact → startsWith → includes).
    reactSetValue(el, { value }) {
      const fk = Object.keys(el).find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      if (!fk) throw new Error('React select instance not found');
      let fiber = el[fk], inst = null;
      for (let i = 0; fiber && i < 30; i++) {
        const sn = fiber.stateNode;
        if (sn && typeof sn === 'object') {
          const s = typeof sn.select === 'object' && sn.select ? sn.select : sn;
          if (typeof s.setValue === 'function' && s.props && typeof s.props === 'object') { inst = s; break; }
        }
        fiber = fiber.return;
      }
      if (!inst) throw new Error('React select instance not found');
      const options = (inst.props.options || []).flatMap(o => (o && Array.isArray(o.options)) ? o.options : [o]);
      const want = String(value ?? '').toLowerCase();
      const label = o => String((o && (o.label ?? o.name ?? o.value)) ?? '').toLowerCase();
      const pick = options.find(o => label(o) === want) || options.find(o => label(o).startsWith(want)) || options.find(o => label(o).includes(want));
      if (!pick) throw new Error('Option not found');
      inst.setValue(pick, 'select-option');
      return true;
    },

    jQuery(el, { value, optionValue }) {
      const $ = window.jQuery;
      if (!$) throw new Error('No jQuery');
      if (el instanceof HTMLSelectElement || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        $(el).val(optionValue != null ? optionValue : value).trigger('input').trigger('change');
      } else {
        $(el).trigger('click');
      }
      return true;
    },
  };

  window.addEventListener('message', e => {
    const d = e.data;
    if (e.source !== window || !d || d.vitaBridge !== 'req') return;
    let ok = false, error = '';
    try {
      const el = findTagged(d.id);
      if (!el) throw new Error('Element not found');
      const fn = METHODS[d.method];
      if (!fn) throw new Error('Unknown method ' + d.method);
      ok = !!fn(el, d);
    } catch (err) { error = String((err && err.message) || err); }
    window.postMessage({ vitaBridge: 'res', id: d.id, ok, error }, '*');
  });
})();
