// Simplify-format rule engine. Executes a platform's full inputSelectors
// (rules/simplify/<id>.json, loaded by background.js) the way Simplify Copilot
// does:
//   - paths: XPath templates (incl. /shadow-root/ steps), first match wins
//   - values: profile value → option-text alternatives (named maps supported)
//   - valuePath / valuePathMap: templated paths to the option to pick
//   - actions: ordered steps (wait for element, wait until removed, condition,
//     delay, click / fill / event), each optionally allowFailure
//   - methods: default, defaultWithoutBlur, click, selectCheckboxOrRadio,
//     react*, jQuery (page world via page-bridge.js), upload*, ...
//   - groups: array sections (experience/education/...) with add/confirm/
//     remove-extra buttons and per-entry containers
// Typing uses execCommand('insertText') like a real keystroke, falling back to
// the native value setter + input/change events.
// Plain script; depends on nothing at load time.

(function () {
  if (window.__vitaSimplifyEngine) return;
  window.__vitaSimplifyEngine = true;

  const F = v => (Array.isArray(v) ? v : v !== undefined ? [v] : []);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const DEFAULT_TIME = 4000;

  // Pacing: a short random pause between fields, actions and repeated rows,
  // on top of each rule's own delay/time waits. Simplify itself uses a fixed
  // 40 ms between fields (per-site overrides via fillInputInterval /
  // fillInputGroupInterval); "fast" matches that, the others slow down.
  const PACES = {
    fast:    { field: [40, 40],   action: [0, 0],     row: [150, 150] },
    natural: { field: [120, 320], action: [60, 180],  row: [300, 600] },
    careful: { field: [350, 800], action: [150, 400], row: [600, 1200] },
  };
  const between = ([lo, hi]) => lo + Math.round(Math.random() * (hi - lo));
  const TEXT_TYPES = ['text', 'email', 'tel', 'url', 'search', 'password', ''];

  // ── Element finding ───────────────────────────────────────────────────────
  // Evaluate an XPath relative to a context node; "/shadow-root/" steps hop
  // into open shadow roots (run from each top-level child of the root, since
  // Chrome rejects a ShadowRoot as XPath context).
  function snapshot(expr, ctx) {
    const doc = ctx.ownerDocument || ctx;
    const out = [];
    try {
      const r = doc.evaluate(expr, ctx, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      for (let i = 0; i < r.snapshotLength; i++) out.push(r.snapshotItem(i));
    } catch (e) {}
    return out;
  }

  function findAll(path, container) {
    const parts = String(path).split(/\/shadow-root(?=\/|$)/);
    let ctxs = [container || document];
    for (let i = 0; i < parts.length; i++) {
      let seg = parts[i];
      if (i > 0) {
        const rest = seg.replace(/^\/+/, '');
        seg = seg === '' ? 'self::node()'
          : /^[a-z-]+::/.test(rest) ? rest
          : seg.startsWith('//') ? 'descendant-or-self::' + rest
          : 'self::' + rest;
        const kids = [];
        ctxs.forEach(sr => { for (const c of sr.children) kids.push(c); });
        ctxs = kids;
      }
      const next = [];
      const last = i === parts.length - 1;
      for (const c of ctxs) {
        for (const n of snapshot(seg, c)) {
          if (last) next.push(n);
          else if (n && n.shadowRoot) next.push(n.shadowRoot);
        }
      }
      ctxs = next;
      if (!ctxs.length) return [];
    }
    // Text/attribute nodes resolve to their element (Simplify does the same).
    return ctxs.map(n => (n.nodeType === 1 ? n : n.ownerElement || n.parentElement)).filter(Boolean);
  }

  const isVisible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const isCheckLike = el => !!el && (['checkbox', 'radio'].includes(el.type) || ['checkbox', 'radio'].includes(el.getAttribute && el.getAttribute('role')));

  // ── Templates + value alternatives ────────────────────────────────────────
  function fillTemplate(t, c) {
    if (!t) return t || '';
    for (let i = 0; i < c.indexes.length; i++) {
      t = t.replace(new RegExp(`%INDEX${i}%`, 'g'), String(c.indexes[i]))
        .replace(new RegExp(`%NUMBER${i}%`, 'g'), String(c.indexes[i] + 1));
    }
    for (let i = 0; i < c.lengths.length; i++) {
      t = t.replace(new RegExp(`%LENGTH${i}%`, 'g'), String(c.lengths[i]))
        .replace(new RegExp(`%LENGTHPLUSONE${i}%`, 'g'), String(c.lengths[i] + 1));
    }
    t = t.replace(/%INDEX[0-9]+%/g, '0').replace(/%NUMBER[0-9]+%/g, '1')
      .replace(/%LENGTH[0-9]+%/g, '0').replace(/%LENGTHPLUSONE[0-9]+%/g, '1');
    const v = c.value == null ? '' : c.value;
    const u = c.unmapped == null ? '' : c.unmapped;
    t = t.replace(/%(UPPER|LOWER)?VALUE\.([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)%/g, (m, kase, key) => {
      let r = c.rawValue;
      for (const k of key.split('.')) { r = r && typeof r === 'object' && !Array.isArray(r) ? r[k] : ''; }
      if (Array.isArray(r)) r = r.find(x => x != null && typeof x !== 'object');
      r = r == null || typeof r === 'object' ? '' : String(r);
      return kase === 'UPPER' ? r.toUpperCase() : kase === 'LOWER' ? r.toLowerCase() : r;
    });
    return t.replace(/%VALUE%/g, String(v)).replace(/%UNMAPPEDVALUE%/g, String(u))
      .replace(/%UPPERVALUE%/g, String(v).toUpperCase()).replace(/%UPPERUNMAPPEDVALUE%/g, String(u).toUpperCase())
      .replace(/%LOWERVALUE%/g, String(v).toLowerCase()).replace(/%LOWERUNMAPPEDVALUE%/g, String(u).toLowerCase())
      .replace(/%INPUTPATH%/g, c.inputPath || '');
  }

  // value → [{ value, unmapped }] through the `values` map ('' = fallback).
  function alternatives(value, values, maps) {
    let vals = F(value);
    if (!vals.length) vals = [value];
    let unm = vals;
    if (values) {
      if (typeof values === 'string' && maps[values]) values = maps[values];
      else if (typeof values === 'object' && typeof values.valueMap === 'string' && maps[values.valueMap]) values = { ...maps[values.valueMap], ...values };
      const t = [], o = [];
      for (const v of vals) {
        if (values[String(v)] !== undefined) F(values[String(v)]).forEach(x => { t.push(x); o.push(v); });
        else if (!v && values[''] !== undefined) F(values['']).forEach(x => { t.push(x); o.push(''); });
      }
      if (!t.length && values[''] !== undefined) F(values['']).forEach(x => { t.push(x); o.push(''); });
      if (t.length) { vals = t; unm = o; }
    }
    return vals.map((v, i) => ({ value: v, unmapped: unm[i] }));
  }

  function expandPaths(templates, value, values, ctx, maps) {
    const out = [];
    for (const alt of alternatives(value, values, maps)) {
      for (const t of F(templates)) {
        const p = fillTemplate(t, { ...ctx, value: alt.value, unmapped: alt.unmapped, rawValue: value });
        if (p && !out.includes(p)) out.push(p);
      }
    }
    return out;
  }

  // XPath to re-find the main input from action templates (%INPUTPATH%).
  function inputPathOf(found) {
    const el = found.el;
    if (el && el.id && !/["\\\r\n]/.test(el.id) && el.ownerDocument && el.ownerDocument.getElementById(el.id) === el) return `//*[@id="${el.id}"]`;
    return found.path;
  }

  // ── Primitive interactions (Simplify's M / ge / me / pe) ─────────────────
  function evOpts(o) { return o || { bubbles: true, cancelable: true }; }

  function setNative(el, v) {
    if (!vitaRun.mayWrite(el)) return false;
    const own = Object.getOwnPropertyDescriptor(el, 'value')?.set;
    const proto = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
    if (own && proto && own !== proto) proto.call(el, v);
    else if (proto) proto.call(el, v);
    else el.value = v;
    try { el.setAttribute('value', v); } catch (e) {}
    try { if (typeof window.vitaFlashFilled === 'function') window.vitaFlashFilled(el); } catch (e) {}
  }

  async function clickEl(el, o, purpose) {
    if (!el) return false;
    if (!vitaMayClick(el, purpose)) return 'skip'; // advancing or submitting is the user's step
    const opts = evOpts(o);
    return vitaSafeClick(el, purpose, { perform: t => {
      const press = () => (t.click ? t.click() : t.dispatchEvent(new MouseEvent('click', opts)));
      if (opts.clickOnly) { press(); return; }
      t.dispatchEvent(new FocusEvent('focus', opts));
      t.dispatchEvent(new MouseEvent('mousedown', opts));
      t.dispatchEvent(new MouseEvent('mouseup', opts));
      press();
      if (!opts.noBlur) t.dispatchEvent(new FocusEvent('blur', opts));
    } });
  }

  async function typeInto(el, value, o) {
    if (!vitaRun.mayWrite(el)) return false;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
    const opts = evOpts(o);
    const v = String(value ?? '');
    try { el.focus(); el.click(); } catch (e) {}
    const textLike = el instanceof HTMLTextAreaElement || TEXT_TYPES.includes(el.type || '');
    const root = el.getRootNode ? el.getRootNode() : document;
    if (textLike && (root.activeElement === el || document.activeElement === el)) {
      try {
        el.select();
        // Real typing: frameworks see a trusted input event.
        if (document.execCommand('insertText', false, v) && el.value === v) return true;
      } catch (e) {}
    }
    el.dispatchEvent(new KeyboardEvent('keydown', opts));
    el.dispatchEvent(new KeyboardEvent('keypress', opts));
    setNative(el, v);
    el.dispatchEvent(new CustomEvent('textInput', opts));
    el.dispatchEvent(new InputEvent('input', { ...opts, composed: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', opts));
    el.dispatchEvent(new Event('change', { ...opts, composed: true }));
    return true;
  }

  // Option matching mirrors Simplify's Om: exact → case-insensitive → word
  // prefix → contains.
  function matchOption(options, wanted) {
    const norm = s => String(s).toLowerCase().replace(/['’]/g, '').trim();
    const ws = F(wanted).map(String);
    const texts = options.map(x => x.text), values = options.map(x => x.value);
    const home = ws.map(w => vitaCountry(w, { codes: true })).find(Boolean);
    if (home && vitaIsCountryList(texts, values)) return options[vitaCountryOption(texts, values, home.country, home.nation)] || null;
    for (const w of ws) { const o = options.find(x => x.text.trim() === w || x.value === w); if (o) return o; }
    for (const w of ws) { const o = options.find(x => norm(x.text) === norm(w)); if (o) return o; }
    for (const w of ws) {
      const n = norm(w); if (!n) continue;
      const o = options.find(x => { const t = norm(x.text); return t.startsWith(n) && (t.length === n.length || !/[a-z0-9]/.test(t.charAt(n.length))); });
      if (o) return o;
    }
    for (const w of ws) { const n = norm(w); if (!n) continue; const o = options.find(x => new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(norm(x.text))); if (o) return o; }
    return null;
  }

  async function selectIn(el, value, o, optionEl) {
    if (!vitaRun.mayWrite(el)) return false;
    if (!(el instanceof HTMLSelectElement)) return false;
    const opts = evOpts(o);
    const opt = optionEl instanceof HTMLOptionElement ? optionEl : matchOption([...el.options].filter(x => x.value !== '' || x.text.trim()), value);
    if (!opt) return false;
    el.dispatchEvent(new FocusEvent('focus', opts));
    el.dispatchEvent(new MouseEvent('click', opts));
    setNative(el, opt.value);
    if (el.value !== opt.value) return false;
    el.dispatchEvent(new CustomEvent('textInput', opts));
    el.dispatchEvent(new InputEvent('input', { ...opts, composed: true }));
    el.dispatchEvent(new Event('change', { ...opts, composed: true }));
    el.dispatchEvent(new MouseEvent('click', opts));
    el.dispatchEvent(new FocusEvent('blur', opts));
    return true;
  }

  async function check(el, value, o) {
    if (!vitaRun.mayWrite(el)) return false;
    if (!el) return false;
    const opts = evOpts(o);
    const want = value === undefined ? true : !!value;
    if (!(el instanceof HTMLInputElement)) {
      if (!isCheckLike(el)) return false;
      if (want) {
        return vitaSafeClick(el, 'choice', { perform: t => {
          t.dispatchEvent(new FocusEvent('focus', opts));
          t.dispatchEvent(new MouseEvent('click', opts));
          t.dispatchEvent(new Event('change', opts));
          t.dispatchEvent(new FocusEvent('blur', opts));
        } });
      }
      return true;
    }
    if (el.checked === want) return true;
    el.dispatchEvent(new FocusEvent('focus', opts));
    if (el.type === 'checkbox') vitaSafeClick(el, 'choice');
    else { vitaSafeClick(el, 'choice', { perform: t => t.dispatchEvent(new MouseEvent('click', opts)) }); el.checked = want; }
    el.dispatchEvent(new CustomEvent('textInput', opts));
    el.dispatchEvent(new InputEvent('input', { ...opts, composed: true }));
    el.dispatchEvent(new Event('change', { ...opts, composed: true }));
    el.dispatchEvent(new FocusEvent('blur', opts));
    return true;
  }

  // ── Page-world bridge (React / jQuery) ────────────────────────────────────
  let bridgeSeq = 0;
  function bridge(method, el, payload) {
    // The bridge runs in the page's own world, past vitaSafeClick.
    if (!vitaMayClick(el, 'choice')) return Promise.resolve({ ok: false, error: 'not allowed' });
    return new Promise(resolve => {
      const id = 'b' + Date.now().toString(36) + (bridgeSeq++);
      el.setAttribute('data-vita-bridge', id);
      const done = res => {
        window.removeEventListener('message', onMsg);
        clearTimeout(timer);
        el.removeAttribute('data-vita-bridge');
        resolve(res);
      };
      const onMsg = e => {
        if (e.source === window && e.data && e.data.vitaBridge === 'res' && e.data.id === id) done({ ok: e.data.ok, error: e.data.error });
      };
      const timer = setTimeout(() => done({ ok: false, error: 'bridge timeout' }), 1500);
      window.addEventListener('message', onMsg);
      window.postMessage({ vitaBridge: 'req', id, method, ...payload }, '*');
    });
  }

  // ── Methods (Simplify's Xm) ───────────────────────────────────────────────
  // Each returns true (filled), false (failed) or 'skip'.
  async function defaultWithoutBlur(a) {
    const { el, valueEl } = a;
    if (!el) return false;
    if (el instanceof HTMLSelectElement) return selectIn(el, a.value, a.eventOptions, valueEl);
    if (el instanceof HTMLButtonElement || el.getAttribute('role') === 'button') return clickEl(el, a.eventOptions, 'choice');
    if (isCheckLike(el) || isCheckLike(valueEl)) return selectCheckboxOrRadio(a);
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (a.value === undefined) return 'skip';
      return typeInto(el, a.value, a.eventOptions);
    }
    // Custom widget with an option path (combobox list item etc.).
    if (valueEl) return clickEl(valueEl, a.eventOptions, 'option');
    return clickEl(el, a.eventOptions, 'choice');
  }

  async function selectCheckboxOrRadio(a) {
    let el = a.el, v = a.value === undefined ? true : a.value;
    if (a.valueEl && isCheckLike(a.valueEl)) { el = a.valueEl; v = true; }
    else if ((a.spec.valuePath || a.spec.valuePathMap) && !isCheckLike(el) && !(el instanceof HTMLInputElement)) {
      return a.valueEl ? clickEl(a.valueEl, a.eventOptions, 'option') : false;
    }
    if (typeof v === 'string') v = v !== '' && v !== 'false';
    return check(el, v, a.eventOptions);
  }

  async function upload(a, kind) {
    const doc = kind === 'coverLetter' ? a.env.docs().coverLetter : a.env.docs().resume;
    if (!doc || !doc.fileBase64) return 'skip';
    const input = a.el instanceof HTMLInputElement && a.el.type === 'file' ? a.el
      : (a.el.querySelector && a.el.querySelector('input[type="file"]')) || (a.el.shadowRoot && a.el.shadowRoot.querySelector('input[type="file"]'));
    if (!input) return false;
    if (typeof hasAttachedFile === 'function' && hasAttachedFile(input)) return 'skip'; // keep the user's file
    if (typeof uploadFileToInput === 'function') return uploadFileToInput(input, doc.fileBase64, doc.name, doc.mimeType);
    return false;
  }

  const METHODS = {
    default: async a => {
      if (a.event) return dispatchNamed(a);
      const r = await defaultWithoutBlur(a);
      if (r === true) { await sleep(10); try { a.el.blur(); } catch (e) {} }
      return r;
    },
    defaultWithoutBlur,
    click: a => clickEl(a.valueEl || a.el, a.eventOptions, a.valueEl ? 'option' : 'choice'),
    selectCheckboxOrRadio,
    selectOption: a => selectIn(a.el, a.value, a.eventOptions, a.valueEl),
    setValue: a => (a.value === undefined ? 'skip' : typeInto(a.el, a.value, a.eventOptions)),
    setValueOnly: a => { if (a.value === undefined) return 'skip'; setNative(a.el, String(a.value)); return true; },
    clearValue: a => typeInto(a.el, '', a.eventOptions),
    blur: a => { try { a.el.blur(); } catch (e) {} return true; },
    uploadResume: a => upload(a, 'resume'),
    uploadCoverLetter: a => upload(a, 'coverLetter'),
    interceptFilePicker: a => upload(a, a.field === 'coverLetter' ? 'coverLetter' : 'resume'),
    writeCoverLetter: () => 'skip', // Vita doesn't generate cover-letter files here
    tptEnableResume: () => true,
    react: async a => {
      if (a.event) return dispatchNamed(a);
      if (a.el instanceof HTMLInputElement && a.el.type === 'file') return upload(a, a.field === 'coverLetter' ? 'coverLetter' : 'resume');
      const optionValue = a.valueEl instanceof HTMLOptionElement ? a.valueEl.value : null;
      const target = a.valueEl && isCheckLike(a.valueEl) ? a.valueEl : a.el;
      const r = await bridge('react', target, { value: a.value, optionValue, eventOptions: a.eventOptions });
      if (r.ok) return true;
      return METHODS.default(a); // no React handlers / bridge missing
    },
    reactClick: async a => ((await bridge('reactClick', a.valueEl || a.el, { eventOptions: a.eventOptions })).ok || clickEl(a.valueEl || a.el, a.eventOptions, a.valueEl ? 'option' : 'choice')),
    reactSetValue: async a => ((await bridge('reactSetValue', a.el, { value: a.value })).ok || defaultWithoutBlur(a)),
    reactDatePickerMonth: a => typeInto(a.el, a.value, a.eventOptions),
    jQuery: async a => ((await bridge('jQuery', a.el, { value: a.value })).ok || METHODS.default(a)),
    dijit: a => (a.event ? dispatchNamed(a) : METHODS.default(a)),
    pageScript: a => METHODS.default(a),
    scrollListboxToOption: async a => {
      const box = a.el;
      const wants = F(a.value).filter(x => typeof x === 'string').map(x => x.trim().toLowerCase()).filter(Boolean);
      if (!wants.length) return 'skip';
      let lastTop = -1;
      for (let i = 0; i < 16; i++) {
        const items = [...box.querySelectorAll('[data-automation-label]')];
        for (const test of [(e, t) => e === t, (e, t) => e.startsWith(t), (e, t) => e.includes(t)]) {
          for (const w of wants) {
            const hit = items.find(n => {
              const l = (n.getAttribute('data-automation-label') || '').trim().toLowerCase();
              const leaf = n.closest('[data-automation-id="promptLeafNode"]');
              return l && test(l, w) && leaf && leaf.getAttribute('data-automation-checked') !== 'Checked';
            });
            if (hit) { const t = hit.closest('[data-automation-id="promptLeafNode"]') || hit; try { t.scrollIntoView({ block: 'center' }); } catch (e) {} return clickEl(t, a.eventOptions, 'option'); }
          }
        }
        if (box.scrollTop === lastTop) break;
        lastTop = box.scrollTop;
        box.scrollTop += Math.max(box.clientHeight, 1);
        await sleep(140);
      }
      return 'skip';
    },
    scrollToBottom: async a => { const n = a.el; for (let i = 0; i < 10; i++) { n.scrollTop = n.scrollHeight; await sleep(200); } return true; },
  };

  function dispatchNamed(a) {
    if (!vitaMayClick(a.el, 'choice')) return 'skip';
    if (a.event === 'click') return clickEl(a.el, { ...evOpts(a.eventOptions), clickOnly: true }, 'choice');
    const o = evOpts(a.eventOptions);
    const ev = (o.key !== undefined || o.keyCode !== undefined) ? new KeyboardEvent(a.event, o) : new Event(a.event, o);
    a.el.dispatchEvent(ev);
    return true;
  }

  // ── Fill one found input (Simplify's tg, non-action branch) ──────────────
  async function fillFound(found, spec, value, env, extra) {
    const method = (extra && extra.method) || spec.method || env.rule.defaultMethod || 'default';
    const fn = METHODS[method] || METHODS.default;
    const eventOptions = (extra && extra.eventOptions) || env.rule.defaultEventOptions || { bubbles: true, cancelable: true };
    const event = extra && extra.event;
    const withEls = [], without = [];
    for (const raw of F(value).length ? F(value) : [value]) {
      for (const alt of alternatives(raw, spec.values, env.maps)) {
        const tpl = F((spec.valuePathMap && (spec.valuePathMap[String(alt.unmapped)] || (!alt.unmapped && spec.valuePathMap['']))) || spec.valuePath);
        const paths = tpl.map(t => fillTemplate(t, { ...found.ctx, value: alt.value, unmapped: alt.unmapped, rawValue: raw, inputPath: inputPathOf(found) })).filter(Boolean);
        const els = [];
        paths.forEach(p => findAll(p, found.container).forEach(e => { if (!els.includes(e)) els.push(e); }));
        (els.length ? withEls : without).push([alt.value, els]);
      }
    }
    const tried = new Set();
    let last = false;
    for (const [v, els] of [...withEls, ...without]) {
      if (tried.has(String(v))) continue;
      for (const valueEl of (els.length ? els : [null])) {
        try {
          const r = await fn({ el: found.el, valueEl, value: v, spec, field: found.field, eventOptions, event, env });
          if (r === true) { tried.add(String(v)); if (!spec.everyValue) return true; last = true; break; }
          if (r === 'skip') return 'skip';
        } catch (e) {}
      }
    }
    return last;
  }

  const MAX_FIELD_TRIES = 3;
  const EEO_FIELDS = /^(gender|ethnicity|hispanic|veteran|disability|lgbt)/i;
  const EEO_DECLINE_RE = /prefer\s*not|wish\s*not|not\s*wish|decline|do\s*not\s*(?:wish|want)|don'?t\s*(?:wish|want)|choose\s*not|rather\s*not|not\s*to\s*(?:say|answer|disclose|identify|provide)|opt\s*out/i;

  function fieldTries(el) {
    return el && el.dataset ? (parseInt(el.dataset.vitaTries || '0', 10) || 0) : 0;
  }
  function isSkippedEl(el, env) {
    if (!el) return true;
    if (el.dataset && el.dataset.vitaSkipped === '1') return true;
    if (fieldTries(el) >= MAX_FIELD_TRIES) return true;
    if (env && env.skipped && env.skipped.has(el)) return true;
    return false;
  }
  function markFieldSkipped(el, env, reason) {
    if (!el) return;
    try { el.dataset.vitaSkipped = '1'; } catch (e) {}
    if (env && env.skipped) env.skipped.add(el);
    if (env && env.done) env.done.add(el);
    if (env && env.onSkipField) {
      const lbl = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.name || el.id || '').trim();
      env.onSkipField(lbl || reason || 'Skipped field');
    }
  }
  function bumpFieldTries(el, env, fieldName) {
    if (!el || !el.dataset) return 1;
    const next = fieldTries(el) + 1;
    el.dataset.vitaTries = String(next);
    if (next >= MAX_FIELD_TRIES) {
      markFieldSkipped(el, env, fieldName);
    }
    return next;
  }

  function isEEOField(field, el) {
    if (EEO_FIELDS.test(String(field || ''))) return true;
    const lbl = (el && (el.getAttribute('aria-label') || el.name || el.id)) || '';
    if (typeof window.VITA_TAXONOMY !== 'undefined' && window.VITA_TAXONOMY.isEEOQuestion) {
      return !!window.VITA_TAXONOMY.isEEOQuestion(lbl);
    }
    return /disabil|equality\s*act|gender|ethnic|race|veteran/i.test(lbl);
  }

  function isOptionActionSpec(spec, el) {
    if (!spec) return false;
    if (el && (el instanceof HTMLSelectElement || el.getAttribute('role') === 'combobox' || el.getAttribute('aria-autocomplete') || el.getAttribute('aria-haspopup'))) return true;
    const acts = spec.actions || [];
    return acts.some(a => {
      const p = String(a.path || '');
      return /option|menuitem|select-option|listbox|MenuOption|select__option|select-item-option/i.test(p);
    });
  }

  // Collect option elements across light DOM and open shadow roots within scope
  const OPTION_SEL = 'spl-select-option, [role="option"], [role="menuitem"], option, li[data-selectable], .fab-MenuOption, .react-select__option, .select2-results__option, .ant-select-item-option, [data-automation-label]';

  function queryDeepOptions(root, out, seen) {
    if (!root || !root.querySelectorAll) return;
    try {
      for (const el of root.querySelectorAll(OPTION_SEL)) {
        if (!seen.has(el)) { seen.add(el); out.push(el); }
      }
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) queryDeepOptions(el.shadowRoot, out, seen);
      }
    } catch (e) {}
  }

  function collectListedOptions(el) {
    const out = [];
    const seen = new Set();
    if (!el) return out;
    if (el instanceof HTMLSelectElement) {
      return [...el.options].filter(o => o.value !== '' || o.text.trim());
    }
    // 1. aria-controls / aria-owns targets
    for (const attr of ['aria-controls', 'aria-owns']) {
      const ids = (el.getAttribute(attr) || '').split(/\s+/).filter(Boolean);
      for (const id of ids) {
        const target = (el.ownerDocument || document).getElementById(id);
        if (target) queryDeepOptions(target, out, seen);
      }
    }
    // 2. Walk up shadow roots / widget wrappers (up to 3 host hops)
    let cur = el;
    for (let hop = 0; hop < 4 && cur; hop++) {
      const hostWrap = cur.closest ? cur.closest('spl-autocomplete, spl-dropdown, spl-multiselect-autocomplete, [role="combobox"], .fab-Select, .select2-container, .ant-select, .react-select__control') : null;
      if (hostWrap) {
        queryDeepOptions(hostWrap, out, seen);
        if (hostWrap.shadowRoot) queryDeepOptions(hostWrap.shadowRoot, out, seen);
      }
      const rootNode = cur.getRootNode ? cur.getRootNode() : null;
      if (rootNode && rootNode.host) {
        queryDeepOptions(rootNode, out, seen);
        cur = rootNode.host;
      } else {
        break;
      }
    }
    // 3. Open global dropdown popups / listboxes
    const doc = el.ownerDocument || document;
    for (const box of doc.querySelectorAll('[role="listbox"], .select2-results, .fab-Menu, .ant-select-dropdown:not(.ant-select-dropdown-hidden), .react-select__menu, [data-automation-activepopup="true"]')) {
      if (isVisible(box)) queryDeepOptions(box, out, seen);
    }
    return out;
  }

  function optionText(o) {
    return (o.getAttribute('label') || o.getAttribute('data-automation-label') || o.textContent || o.getAttribute('aria-label') || o.value || '').replace(/\s+/g, ' ').trim();
  }

  function pickOptionFromList(optEls, candidates, eeo) {
    const items = optEls.map(el => ({ el, text: optionText(el), value: el.value || '' }))
      .filter(x => x.text && !/^(select|choose|--|please select|none selected)/i.test(x.text));
    if (!items.length) return null;

    // 1. EEO decline matching against actual listed options first
    if (eeo) {
      const texts = items.map(x => x.text);
      if (typeof window.VITA_TAXONOMY !== 'undefined' && window.VITA_TAXONOMY.matchDeclineOption) {
        const idx = window.VITA_TAXONOMY.matchDeclineOption(texts);
        if (idx >= 0) return items[idx];
      }
      const hit = items.find(x => EEO_DECLINE_RE.test(x.text));
      if (hit) return hit;
    }

    // 2. Standard candidate matching (exact -> case-insensitive -> word prefix -> includes)
    if (candidates && candidates.length) {
      const fakeOpts = items.map(x => ({ text: x.text, value: x.value || x.text, _item: x }));
      const matched = matchOption(fakeOpts, candidates);
      if (matched && matched._item) return matched._item;
    }
    return null;
  }

  async function tryListedOptionsFirst(found, spec, value, env, shouldSkip) {
    const eeo = isEEOField(found.field, found.el);
    let opts = collectListedOptions(found.el);
    if (!opts.length) {
      // Open/focus control WITHOUT typing any search string to reveal listed options
      try { await clickEl(found.el, { bubbles: true, cancelable: true, noBlur: true }, 'open-dropdown'); } catch (e) {}
      await sleep(180);
      if (shouldSkip && shouldSkip()) return 'skipped';
      opts = collectListedOptions(found.el);
    }
    if (!opts.length) return null; // No pre-listed options yet; let normal actions run

    const candidates = alternatives(value, spec.values, env.maps)
      .map(a => String(a.value || '').trim())
      .filter(Boolean);
    const hit = pickOptionFromList(opts, candidates, eeo);
    if (hit) {
      if (found.el instanceof HTMLSelectElement && hit.el instanceof HTMLOptionElement) {
        const ok = await selectIn(found.el, hit.text, spec.eventOptions, hit.el);
        return ok ? true : false;
      }
      try { hit.el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
      await clickEl(hit.el, spec.eventOptions, 'option');
      await sleep(80);
      try {
        found.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
        found.el.blur();
      } catch (e) {}
      return true;
    }
    // Options WERE listed (non-empty dropdown) and none matched EEO decline/candidates:
    // do not fall through to type invalid text like "Wish not " into the box.
    if (eeo && opts.some(o => optionText(o))) {
      return 'no_match_in_listed';
    }
    return null;
  }

  // ── Actions (Simplify's Um) ───────────────────────────────────────────────
  async function waitFor(fn, time, untilGone, shouldAbort) {
    const deadline = performance.now() + (time || DEFAULT_TIME);
    let res = fn();
    while ((untilGone ? res : !res) && performance.now() < deadline) {
      if (shouldAbort && shouldAbort()) return null;
      await sleep(100);
      if (shouldAbort && shouldAbort()) return null;
      res = fn();
    }
    return res;
  }

  function mergedSpec(action, spec) {
    const pick = k => (k in action ? action[k] : spec[k]);
    return {
      path: action.path, values: action.values || spec.values, valuePath: pick('valuePath'), valuePathMap: pick('valuePathMap'),
      everyValue: action.everyValue ?? spec.everyValue, method: action.method || spec.method,
    };
  }

  async function runActions(found, spec, value, env, startAt, shouldSkip) {
    const actions = spec.actions || [];
    let acted = false;
    for (let i = startAt || 0; i < actions.length; i++) {
      if (env.stopped() || (shouldSkip && shouldSkip())) return 'skipped';
      const a = actions[i];
      let v = a.value !== undefined ? a.value
        : a.valueKey ? env.lookup(found.data, a.valueKey)
        : (value ?? env.lookup(found.data, spec.valueKey || found.field));
      const every = a.everyValue ?? spec.everyValue;
      if (!every && !Array.isArray(v) && (v || v === 0) && (a.values || spec.values)) {
        const alts = alternatives(v, a.values || spec.values, env.maps).map(x => x.value);
        if (alts.length && alts.some(x => String(x) !== String(v))) v = alts.some(x => String(x) === String(v)) ? alts : [...alts, v];
      }
      // Several candidate values: try the rest of the sequence with each.
      if (Array.isArray(v) && v.length > 1 && !every) {
        for (const alt of v) {
          if (env.stopped() || (shouldSkip && shouldSkip())) return 'skipped';
          const r = await runActions(found, { ...spec, actions: actions.map((x, k) => (k === i ? { ...x, value: alt, values: undefined } : x)) }, alt, env, i, shouldSkip);
          if (r === true || r === 'skipped') return r;
        }
        if (!actions.slice(i).every(x => x.allowFailure)) return false;
        break;
      }
      const one = Array.isArray(v) ? v[0] : v;
      if (a.valueRequired && one == null) return false;
      if (a.skipOnEmptyValue && one === '') continue;
      const tctx = { ...found.ctx, value: one, unmapped: one, rawValue: one, inputPath: inputPathOf(found) };
      const condOk = () => !a.condition || F(a.condition).some(c => findAll(fillTemplate(c, tctx), found.container).length > 0);
      if (!condOk()) continue;
      if (a.delay) {
        await sleep(a.delay);
        if (env.stopped() || (shouldSkip && shouldSkip())) return 'skipped';
        if (!condOk()) continue;
      }

      const ms = mergedSpec(a, spec);
      let target = found;
      if (a.path) {
        const locate = () => {
          for (const p of expandPaths(a.path, one, ms.values, tctx, env.maps)) {
            const el = findAll(p, found.container)[0];
            if (el) return { ...found, el, path: p };
          }
          return null;
        };
        target = a.removed ? locate() : await waitFor(locate, a.time, false, () => env.stopped() || (shouldSkip && shouldSkip()));
        if (env.stopped() || (shouldSkip && shouldSkip())) return 'skipped';
        if (!target && !a.removed) { if (a.allowFailure) continue; return false; }
        if (a.removed) {
          if (target) {
            const still = await waitFor(locate, a.removedTime || DEFAULT_TIME, true, () => env.stopped() || (shouldSkip && shouldSkip()));
            if (env.stopped() || (shouldSkip && shouldSkip())) return 'skipped';
            if (still && !a.allowFailure) return false;
          }
          if (!a.event && !a.method) continue;
          target = target || found;
        }
      }
      if (a.event || a.method) {
        await env.pause('action');
        if (env.stopped() || (shouldSkip && shouldSkip())) return 'skipped';
        const ok = await fillFound(target, { ...spec, ...ms, actions: undefined }, v, env, { method: a.method || env.rule.defaultMethod, event: a.event, eventOptions: a.eventOptions });
        // Skipping a closing "Next" doesn't undo the field this rule just filled.
        if (ok === 'skip' && acted && !vitaMayClick(target.el, 'choice')) continue;
        if (ok === true) acted = true;
        if (ok !== true && !a.allowFailure) return ok === 'skip' ? 'skip' : false;
      }
    }
    return true;
  }

  // ── Find + fill a field (Simplify's xm + fb) ──────────────────────────────
  function findInput(spec, value, ctx, env) {
    const fileOk = /^upload|interceptFilePicker/.test(spec.method || '') || (spec.actions || []).some(a => /^upload/.test(a.method || '')) || ['resume', 'coverLetter'].includes(ctx.field);
    for (const p of expandPaths(spec.path, value, spec.values, ctx, env.maps)) {
      for (const el of findAll(p, ctx.container)) {
        if (!fileOk && el instanceof HTMLInputElement && el.type === 'file') continue;
        if (spec.visible && !isVisible(el)) continue;
        if (env.used.has(el) && !(spec.allowReuse ?? ctx.allowReuse)) continue;
        return { el, path: p, container: ctx.container, ctx, field: ctx.field, data: ctx.data };
      }
    }
    return null;
  }

  // Resume/cover-letter anchor shows an attached file: a filled file input, or
  // the rule matched the widget's Remove/Delete control (only shown once attached).
  function docAlreadyAttached(el) {
    if (el instanceof HTMLInputElement && el.type === 'file') {
      return typeof hasAttachedFile === 'function' ? hasAttachedFile(el) : !!(el.files && el.files.length);
    }
    const label = [el.getAttribute('aria-label'), el.getAttribute('title'), el.textContent].filter(Boolean).join(' ');
    return /remove|delete|cancel|replace/i.test(label);
  }

  // Don't overwrite what's already there (the user's own answers).
  function alreadyAnswered(el) {
    if (!el) return false;
    if (el.dataset && el.dataset.vitaFilled) return true;
    if ((el instanceof HTMLInputElement && TEXT_TYPES.concat(['number', 'date', 'month']).includes(el.type || '')) || el instanceof HTMLTextAreaElement) return !!(el.value && el.value.trim());
    if (el instanceof HTMLSelectElement) return el.selectedIndex > 0 && !!el.value;
    return false;
  }

  async function fillGroup(field, group, data, ctx, env, stats) {
    const entries = F(data);
    const n = Math.min(group.limit || entries.length, entries.length);
    if (!n) return;
    const list = group.reverse ? entries.slice(0, n).reverse() : entries;
    const interval = env.rule.fillInputGroupInterval || 150;
    // Simplify treats a section as present only if one of its controls is.
    const probe = { ...ctx, indexes: [...ctx.indexes, 0], lengths: [...ctx.lengths, n] };
    const present = [group.containerPath, group.addButtonPath, group.confirmAddedPath, group.removeExtraButtonPath]
      .some(t => t && expandPaths(t, list[0], undefined, probe, env.maps).some(p => findAll(p, ctx.container).length));
    if (!present) return;
    for (let i = 0; i < n; i++) {
      const gctx = { ...ctx, indexes: [...ctx.indexes, i], lengths: [...ctx.lengths, n] };
      const find = tpl => {
        for (const p of expandPaths(tpl, list[i], undefined, gctx, env.maps)) {
          const el = findAll(p, ctx.container).find(e => !group.visible || isVisible(e));
          if (el) return el;
        }
        return null;
      };
      // Remove rows beyond what we have, then add rows until this one exists.
      if (group.removeExtraButtonPath) {
        for (let k = 0; k < 10; k++) { const b = find(group.removeExtraButtonPath); if (!b || !vitaSafeClick(b, 'edit-entry')) break; await sleep(interval); }
      }
      const ready = () => (!group.confirmAddedPath || find(group.confirmAddedPath)) && (!group.containerPath || find(group.containerPath));
      const deadline = performance.now() + (group.time || 5000);
      let lastClick = 0;
      while (!ready() && performance.now() < deadline) {
        const add = group.addButtonPath && find(group.addButtonPath);
        if (add && performance.now() - lastClick > 1500) { vitaSafeClick(add, 'add-row', { ruleNamed: true }); lastClick = performance.now(); }
        await sleep(interval);
      }
      if (!ready()) { stats.failed.push(`${field} ${i + 1}`); break; }
      const container = (group.containerPath && find(group.containerPath)) || ctx.container;
      if (i > 0) await env.pause('row');
      await runSelectors(group.inputSelectors, list[i], { ...gctx, container, allowReuse: group.allowReuse ?? ctx.allowReuse, keyPath: `${field}[${i}]` }, env, stats);
    }
  }

  async function runSelectors(selectors, data, ctx, env, stats) {
    for (const [field, specs] of selectors || []) {
      if (env.stopped()) return;
      if (field === 'begin') continue; // "start apply" steps are the user's
      if (!env.enabled(field, ctx.keyPath)) continue;
      for (let spec of specs) {
        if (typeof spec === 'string') spec = { path: spec };
        if (!spec || typeof spec !== 'object') continue;
        if (spec.inputSelectors) {
          const groupData = data ? data[field] : undefined;
          if (groupData === undefined) break;
          if (spec.array || Array.isArray(groupData)) await fillGroup(field, spec, groupData, { ...ctx, field }, env, stats);
          else {
            // Some rules nest a scalar (Workday experience.company → name).
            const sub = groupData !== null && typeof groupData === 'object' ? groupData : { name: groupData, value: groupData, text: groupData };
            await runSelectors(spec.inputSelectors, sub, { ...ctx, keyPath: ctx.keyPath ? `${ctx.keyPath}.${field}` : field }, env, stats);
          }
          break;
        }
        if (!spec.path) continue;
        let value = spec.value !== undefined ? spec.value : (data ? data[spec.valueKey || field] : undefined);
        if (Array.isArray(value) && !value.some(x => x != null)) value = undefined;
        const fctx = { ...ctx, field, data };
        const found = findInput(spec, value, fctx, env);
        if (!found) continue;
        if (env.refuses && env.refuses(found.el)) continue;
        // Plain "phone" goes through the shared phone picker: national digits
        // when the input has its own country-code control, else +CC number.
        // (phone_stripped / phone_country are already site-specific.)
        if ((spec.valueKey || field) === 'phone' && value !== undefined && typeof env.phoneFor === 'function'
          && found.el instanceof HTMLInputElement && !spec.actions) {
          try { const v = env.phoneFor(found.el); if (v) value = v; } catch (e) {}
        }
        env.used.add(found.el);
        // Documents: a file the user already attached always stays. Simplify
        // rules often start with "Remove file" — never run that over theirs.
        if ((field === 'resume' || field === 'coverLetter') && docAlreadyAttached(found.el)) {
          const fileInput = found.el.type === 'file' ? found.el
            : (found.el.closest('[aria-labelledby], .field, fieldset, div') || document).querySelector('input[type="file"]');
          if (fileInput) fileInput.dataset.vitaKept = '1'; // later upload passes stay quiet
          stats.kept.push(field);
          break;
        }
        if (value === undefined && !spec.actions) break; // nothing to fill (e.g. switched off)
        if (isSkippedEl(found.el, env) || env.done.has(found.el) || (!spec.actions && alreadyAnswered(found.el))) break;
        const startSkip = env.skipToken();
        const fieldSkipped = () => env.skipToken() !== startSkip;
        const limit = Math.max(/upload/i.test(spec.method || '') ? 30000 : 0, spec.time || 0,
          (spec.actions || []).reduce((t, a) => t + (a.delay || 0) + ((a.time || 0) + (a.removedTime || 0) || DEFAULT_TIME), 0)) || DEFAULT_TIME;
        try { found.el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}

        let res = false;
        const prevVal = (found.el instanceof HTMLInputElement || found.el instanceof HTMLTextAreaElement) ? found.el.value : null;
        const optAware = isOptionActionSpec(spec, found.el) || isEEOField(field, found.el);

        // See listed options first before typing hardcoded filter strings (e.g. "Wish not ")
        if (optAware) {
          try {
            const pre = await tryListedOptionsFirst(found, spec, value, env, fieldSkipped);
            if (pre === true) res = true;
            else if (pre === 'skipped') res = 'skipped';
            else if (pre === 'no_match_in_listed') res = false;
          } catch (e) {}
        }

        // Run standard actions / fill if listed-options-first didn't already resolve or block invalid typing
        if (res === false && !fieldSkipped() && !isSkippedEl(found.el, env)) {
          const skipPreBlocked = optAware && isEEOField(field, found.el) && collectListedOptions(found.el).length > 0;
          if (!skipPreBlocked) {
            try {
              const abortWait = new Promise(resolve => {
                const iv = setInterval(() => {
                  if (env.stopped() || fieldSkipped()) { clearInterval(iv); resolve(fieldSkipped() ? 'skipped' : false); }
                }, 100);
                setTimeout(() => { clearInterval(iv); resolve(false); }, limit);
              });
              res = await Promise.race([
                spec.actions ? runActions(found, spec, value, env, 0, fieldSkipped) : fillFound(found, spec, value, env),
                abortWait,
              ]);
            } catch (e) { res = false; }
          }
        }

        // If typing/actions failed on a combobox/autocomplete (e.g. stuck on "Wish not "),
        // clear the unconfirmed text and check listed options one more time unfiltered.
        if (res === false && !fieldSkipped() && optAware && (found.el instanceof HTMLInputElement || found.el instanceof HTMLTextAreaElement)) {
          const curVal = found.el.value || '';
          if (curVal && curVal !== prevVal) {
            try {
              await typeInto(found.el, prevVal || '');
              found.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
            } catch (e) {}
            try {
              const post = await tryListedOptionsFirst(found, spec, value, env, fieldSkipped);
              if (post === true) res = true;
            } catch (e) {}
          }
        }

        if (res === 'skipped' || fieldSkipped()) {
          if (found.el instanceof HTMLInputElement && found.el.value && found.el.value !== prevVal) {
            try { setNative(found.el, prevVal || ''); found.el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
          }
          markFieldSkipped(found.el, env, field);
          stats.skipped.push(field);
        } else if (res === true) {
          env.done.add(found.el);
          try { found.el.dataset.vitaFilled = '1'; } catch (e) {}
          stats.filled.push(ctx.keyPath ? `${ctx.keyPath}.${field}` : field);
        } else if (res !== 'skip') {
          const tries = bumpFieldTries(found.el, env, field);
          if (tries >= MAX_FIELD_TRIES) stats.skipped.push(field);
          stats.failed.push(field);
        }
        await env.pause('field');
        break; // first spec that found an element owns the field
      }
    }
  }

  // Resolve the form container: containerPath, then same-origin embedded
  // frames (embeddedPaths), else the document.
  function resolveContainer(rule) {
    for (const p of F(rule.containerPath)) {
      const el = findAll(p, document)[0];
      if (el) return el;
    }
    for (const p of F(rule.embeddedPaths)) {
      const fr = findAll(p, document).find(e => e.tagName === 'IFRAME');
      try { if (fr && fr.contentDocument) return fr.contentDocument; } catch (e) {}
    }
    return rule.containerRequired ? null : document;
  }

  /**
   * Run one platform's rule against the current page.
   * opts: { rule, spec (inputSelectors), maps, profile, docs(), enabled(field), stopped(), state,
 *         pace: 'fast' | 'natural' | 'careful' }
   * `state` persists across steps of one run so filled inputs aren't redone.
   */
  async function run(opts) {
    const container = resolveContainer(opts.rule);
    const stats = { filled: [], failed: [], kept: [], skipped: [] };
    if (!container) return stats;
    const state = opts.state || {};
    state.done = state.done || new WeakSet();
    state.skipped = state.skipped || new WeakSet();
    const env = {
      rule: opts.rule,
      maps: opts.maps || {},
      docs: opts.docs || (() => ({})),
      enabled: opts.enabled || (() => true),
      stopped: opts.stopped || (() => false),
      refuses: typeof opts.refuses === 'function' ? opts.refuses : null,
      phoneFor: typeof opts.phoneFor === 'function' ? opts.phoneFor : null,
      skipToken: opts.skipToken || (() => 0),
      onSkipField: opts.onSkipField || null,
      used: new WeakSet(),
      done: state.done,
      skipped: state.skipped,
      pause: kind => {
        const p = PACES[opts.pace] || PACES.natural;
        // A rule's own interval is the floor (some sites need it to keep up).
        const floor = kind === 'field' ? (opts.rule.fillInputInterval || 0)
          : kind === 'row' ? (opts.rule.fillInputGroupInterval || 0) : 0;
        const ms = Math.max(floor, between(p[kind] || [0, 0]));
        return ms ? sleep(ms) : Promise.resolve();
      },
      lookup: (data, key) => {
        let r = data || opts.profile;
        for (const k of String(key).replace(/\[(\d+)\]/g, '.$1').split('.')) r = r == null ? undefined : r[k];
        if (r === undefined && data !== opts.profile) {
          r = opts.profile;
          for (const k of String(key).split('.')) r = r == null ? undefined : r[k];
        }
        return r;
      },
    };
    await runSelectors(opts.spec, opts.profile, { container, indexes: [], lengths: [], allowReuse: false, keyPath: '' }, env, stats);
    return stats;
  }

  window.VitaSimplifyEngine = { run, findAll, alternatives, fillTemplate, matchOption, typeInto };
})();
