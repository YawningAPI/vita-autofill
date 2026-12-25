// Field scanner + label pass (Plan A).
// Site rules are a speed-up; this pass reads EVERY field by its label and
// fills whatever is still empty: profile fields, yes/no questions and saved
// answers. Anything it can't answer is handed to the AI (or listed for the
// user when AI is off). Plain script; runs after ats-patterns.js,
// field-prefs.js and answer-bank.js, before content-simple.js.

(function () {
  if (window.__vitaFieldScanner) return;
  window.__vitaFieldScanner = true;

  // ── DOM helpers ────────────────────────────────────────────────────────────
  const NOISE_SEL = '[aria-live], .loading, .spinner, [role="status"], .dropdown-menu, .dropdown-results, ' +
    '.dropdown-location, [aria-hidden="true"], svg, button, input, select, textarea, script, style, ' +
    '[role="listbox"], [role="option"], .sr-only:empty';
  const CONTROL_SEL = 'input:not([type="hidden"]), select, textarea, [role="combobox"], [role="radiogroup"], ' +
    'button[aria-haspopup="listbox"], [contenteditable="true"], [contenteditable=""]';
  const HELP_RE = /(^|[\s_-])(help|hint|description|instructions?|helper|sub-?text|assistive|caption|note)([\s_-]|$)/i;
  const SKIP_INPUT_TYPES = new Set(['hidden', 'file', 'submit', 'button', 'reset', 'image', 'search', 'password', 'range', 'color']);

  function clean(t) {
    return String(t || '').replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').replace(/^\s*\*\s*/, '').trim();
  }

  function textOf(node) {
    if (!node) return '';
    try {
      const clone = node.cloneNode(true);
      clone.querySelectorAll(NOISE_SEL).forEach(n => n.remove());
      return clean(clone.textContent);
    } catch (e) { return clean(node.textContent); }
  }

  function treeOf(el) {
    const r = el && el.getRootNode ? el.getRootNode() : null;
    return r && r.querySelector ? r : (el && el.ownerDocument) || document;
  }

  function byId(el, id) {
    if (!id) return null;
    const tree = treeOf(el);
    try { return (tree.getElementById ? tree.getElementById(id) : tree.querySelector('#' + CSS.escape(id))) || document.getElementById(id); }
    catch (e) { return null; }
  }

  function isShown(el) {
    if (!el || !el.getClientRects) return false;
    if (typeof isRendered === 'function') return isRendered(el);
    return el.getClientRects().length > 0;
  }

  function hasControl(node) {
    try { return !!(node.matches && node.matches(CONTROL_SEL)) || !!node.querySelector(CONTROL_SEL); } catch (e) { return false; }
  }

  function looksLikeHelp(node) {
    const cls = `${node.className && node.className.baseVal !== undefined ? node.className.baseVal : node.className || ''} ${node.id || ''}`;
    return HELP_RE.test(cls);
  }

  function humanize(s) {
    return clean(String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.[\]]+/g, ' ').replace(/\d+/g, ' '));
  }

  const GENERIC_ARIA = /^(text|input|select|field|textbox|combobox|search|answer|response|enter text|type here)$/i;

  // Nearest preceding question text inside the field's own container: walk up
  // a few ancestors and look at earlier siblings, stopping at any sibling that
  // holds another control (that text belongs to the previous field).
  function precedingQuestionText(el, out) {
    let child = el;
    let node = el.parentElement;
    let lastLevel = false;
    for (let depth = 0; depth < 5 && node && node !== document.body; depth++) {
      for (let sib = child.previousElementSibling; sib; sib = sib.previousElementSibling) {
        if (hasControl(sib)) return '';
        const t = textOf(sib);
        if (!t) continue;
        if (looksLikeHelp(sib)) { if (out && !out.help) out.help = t.slice(0, 300); continue; }
        if (t.length >= 2 && t.length <= 500) return t;
      }
      // Bare text nodes before the field in the same container ("Question? <input>").
      let txt = '';
      for (let n = child.previousSibling; n; n = n.previousSibling) {
        if (n.nodeType === 3) txt = n.textContent + ' ' + txt;
        else break;
      }
      txt = clean(txt);
      if (txt.length >= 2 && txt.length <= 500) return txt;
      if (lastLevel) break;
      child = node;
      node = node.parentElement;
      // Don't climb past a container that holds several unrelated fields:
      // look at its direct siblings once, then stop.
      if (node && node.querySelectorAll && node.querySelectorAll('input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]), select, textarea').length > 3) {
        lastLevel = true;
      }
    }
    return '';
  }

  function helpTextFor(el) {
    const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    const t = ids.map(id => textOf(byId(el, id))).filter(Boolean).join(' ');
    return t.slice(0, 300);
  }

  /**
   * The label for one control, in this order: aria-labelledby, label[for],
   * wrapping <label>, aria-label, web-component host label, the nearest
   * preceding question text in its container, legend (groups, or a fieldset
   * with one control), placeholder, then name/id.
   * opts.group: the control stands for a radio/checkbox group — option labels
   * (label[for] / wrapping label) are skipped in favour of the question.
   */
  function readLabel(el, opts) {
    const group = !!(opts && opts.group);
    const out = { label: '', help: helpTextFor(el), source: '' };
    if (!el) return out;
    const set = (t, src) => { out.label = clean(t).slice(0, 500); out.source = src; return out; };

    const container = group ? (el.closest('fieldset, [role="radiogroup"], [role="group"]') || null) : null;
    const lbSrc = container && container.getAttribute('aria-labelledby') ? container : el;
    const lb = (lbSrc.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    if (lb.length) {
      const t = lb.filter(id => id !== el.id).map(id => textOf(byId(el, id))).filter(Boolean).join(' ');
      if (t) return set(t, 'aria-labelledby');
    }
    if (group && container) {
      const al = container.getAttribute('aria-label');
      if (al && !GENERIC_ARIA.test(al.trim())) return set(al, 'aria-label');
      const legend = container.querySelector('legend');
      if (legend && textOf(legend)) return set(textOf(legend), 'legend');
    }
    if (!group) {
      if (el.id) {
        try {
          const lbl = treeOf(el).querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (lbl && textOf(lbl)) return set(textOf(lbl), 'label-for');
        } catch (e) {}
      }
      const wrap = el.closest && el.closest('label');
      if (wrap && textOf(wrap)) return set(textOf(wrap), 'label-wrap');
      const al = el.getAttribute('aria-label');
      if (al && al.trim().length > 1 && !GENERIC_ARIA.test(al.trim())) return set(al, 'aria-label');
      const tree = treeOf(el);
      if (tree !== document && tree.host) {
        const hl = tree.host.getAttribute('label') || tree.host.getAttribute('aria-label');
        if (hl) return set(hl, 'host-label');
      }
    }
    const anchor = group ? (container || el.closest('ul, ol, .radio-group, .checkbox-group, [class*="options"]') || el) : el;
    const q = precedingQuestionText(anchor, out);
    if (q) return set(q, 'question-text');
    // Class-named label blocks in the field's wrapper (Lever .application-label).
    let wrapNode = anchor.parentElement;
    for (let i = 0; i < 4 && wrapNode; i++, wrapNode = wrapNode.parentElement) {
      const lblNode = wrapNode.querySelector('.application-label, [class*="label" i]:not(input):not(select), [class*="question" i]:not(input), [class*="title" i]:not(input)');
      if (lblNode && !lblNode.contains(anchor) && !hasControl(lblNode)) {
        // Only if it comes before the field.
        if (lblNode.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING) {
          const t = textOf(lblNode);
          if (t) return set(t, 'label-block');
        }
      }
    }
    const fs = el.closest && el.closest('fieldset');
    if (fs) {
      const legend = fs.querySelector('legend');
      const controls = fs.querySelectorAll('input:not([type="hidden"]), select, textarea').length;
      if (legend && textOf(legend) && (group || controls === 1)) return set(textOf(legend), 'legend');
    }
    if (group) {
      const al = el.getAttribute('aria-label');
      if (al) return set(al, 'aria-label');
    }
    const ph = el.getAttribute && el.getAttribute('placeholder');
    if (ph && ph.trim()) return set(ph, 'placeholder');
    const nm = humanize(el.name || el.id || '');
    if (nm) return set(nm, 'name');
    return out;
  }

  // ── Scanner ────────────────────────────────────────────────────────────────
  function deepAll(selector, root) {
    if (typeof deepQueryAll === 'function') return deepQueryAll(selector, root);
    return [...(root || document).querySelectorAll(selector)];
  }

  // Page document + same-origin iframes (cross-origin ones throw and are skipped).
  function scanRoots() {
    const roots = [document];
    try {
      document.querySelectorAll('iframe').forEach(f => {
        try {
          const d = f.contentDocument;
          if (d && d.body && isShown(f)) roots.push(d);
        } catch (e) {}
      });
    } catch (e) {}
    return roots;
  }

  function optionLabelFor(input) {
    const tree = treeOf(input);
    let lbl = null;
    if (input.id) { try { lbl = tree.querySelector(`label[for="${CSS.escape(input.id)}"]`); } catch (e) {} }
    if (!lbl) lbl = input.closest('label');
    const t = lbl ? textOf(lbl) : '';
    return t || clean(input.getAttribute('aria-label') || input.value || '');
  }

  function sectionFor(el) {
    try { if (typeof findSectionLabel === 'function') return String(findSectionLabel(el, '') || '').slice(0, 80); } catch (e) {}
    return '';
  }

  // clean() drops the asterisk from labels, so look at the page's own text.
  const STAR = /^\s*\*|\*\s*:?\s*$|\(\s*required\s*\)/i;
  function isRequired(el, group) {
    if (el.required || el.getAttribute('aria-required') === 'true') return true;
    const box = el.closest('fieldset, [role="radiogroup"], [role="group"], li, .field, .form-group, [class*="question"]');
    const names = group ? [] : [...(el.labels || [])].map(l => l.textContent);
    if (!group) names.push(el.getAttribute('aria-label'), el.getAttribute('placeholder'));
    if (box && (group || box.querySelectorAll('input:not([type="hidden"]), select, textarea').length === 1)) {
      if (box.getAttribute('aria-required') === 'true') return true;
      const head = box.querySelector('legend, .application-label, [class*="label"], label');
      if (head && !(group && head.querySelector('input'))) names.push(head.textContent);
    }
    return names.some(t => t && STAR.test(t));
  }

  function groupKey(input) {
    const form = input.form || input.closest('form') || treeOf(input);
    const wrap = input.closest('fieldset, [role="radiogroup"], [role="group"]');
    // Radios share a name; checkbox sets often don't ("skills[python]"), so
    // their wrapper groups them.
    if (input.type === 'checkbox' && wrap) return { form, key: wrap };
    if (input.name) return { form, key: 'n:' + input.name.replace(/\[[^\]]*\]$/, input.type === 'checkbox' ? '[]' : '$&') };
    return { form, key: wrap || input.closest('ul, ol, .form-group, .field, li') || input.parentElement };
  }

  function hasValue(field) {
    const el = field.el;
    switch (field.type) {
      case 'radio': return field.els.some(r => r.checked);
      case 'checkbox-group': return field.els.some(c => c.checked);
      case 'checkbox': return el.checked;
      case 'select': return el.selectedIndex > 0 || (el.selectedIndex === 0 && !!el.value && !/^(select|choose|--|please)/i.test((el.options[0] && el.options[0].text) || ''));
      case 'contenteditable': return !!clean(el.textContent);
      case 'combobox': {
        if (el.tagName === 'INPUT') return !!(el.value && el.value.trim());
        const t = clean(el.textContent).toLowerCase();
        return !!t && !/^(select|choose|--|please select|none|select\.\.\.)/.test(t);
      }
      default: return !!(el.value && String(el.value).trim());
    }
  }

  /**
   * Every visible field on the page (and same-origin iframes / open shadow
   * roots), one entry per control or per radio/checkbox group:
   * { el, els, type, label, help, options, required, section, filled, labelSource }
   * Fields are de-duplicated by element, never by label text.
   */
  function scanFields(opts) {
    const o = opts || {};
    const fields = [];
    const seen = new Set();
    for (const root of scanRoots()) {
      const groups = new Map();
      const sel = 'input, textarea, select, [role="combobox"], button[aria-haspopup="listbox"], [contenteditable="true"], [contenteditable=""]';
      for (const el of deepAll(sel, root)) {
        if (seen.has(el)) continue;
        seen.add(el);
        const tag = el.tagName;
        const type = (el.getAttribute('type') || '').toLowerCase();
        if (tag === 'INPUT' && SKIP_INPUT_TYPES.has(type)) continue;
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
        if (tag === 'INPUT' && (type === 'radio' || type === 'checkbox')) {
          // Custom radios hide the real input; the label is what's shown.
          const shown = isShown(el) || (el.closest('label') && isShown(el.closest('label'))) ||
            (el.id && (() => { try { const l = treeOf(el).querySelector(`label[for="${CSS.escape(el.id)}"]`); return l && isShown(l); } catch (e) { return false; } })());
          if (!shown) continue;
          const { form, key } = groupKey(el);
          let byForm = groups.get(form);
          if (!byForm) { byForm = new Map(); groups.set(form, byForm); }
          const gk = (type === 'radio' ? 'r|' : 'c|') + (typeof key === 'string' ? key : '');
          const mapKey = typeof key === 'string' ? gk : key;
          let g = byForm.get(mapKey);
          if (!g) { g = { type, els: [] }; byForm.set(mapKey, g); }
          g.els.push(el);
          continue;
        }
        if (!isShown(el)) continue;
        if (el.readOnly && !(typeof isDropdownField === 'function' && isDropdownField(el))) continue;
        let ftype;
        if (tag === 'SELECT') ftype = 'select';
        else if (tag === 'TEXTAREA') ftype = 'textarea';
        else if (tag !== 'INPUT' && /^(true|)$/i.test(el.getAttribute('contenteditable') ?? 'x')) {
          if (el.parentElement && el.parentElement.closest('[contenteditable="true"], [contenteditable=""]')) continue;
          ftype = 'contenteditable';
        } else if (tag !== 'INPUT') {
          // Wrapper combobox whose inner input is collected separately.
          if (el.querySelector && el.querySelector('input, select')) continue;
          ftype = 'combobox';
        } else if (typeof isDropdownField === 'function' && isDropdownField(el)) ftype = 'combobox';
        else ftype = ['email', 'tel', 'url', 'number', 'date', 'month', 'week', 'time', 'datetime-local'].includes(type) ? type : 'text';
        const { label, help, source } = readLabel(el);
        const f = { el, els: [el], type: ftype, label, help, labelSource: source, required: false, section: '', options: undefined };
        if (ftype === 'select') f.options = [...el.options].map(x => clean(x.text)).filter(t => t && !/^(select|choose|--|please select)/i.test(t)).slice(0, 300);
        else if (ftype === 'combobox' && typeof collectDropdownOptions === 'function') {
          try { const opts2 = collectDropdownOptions(el); if (opts2 && opts2.length) f.options = opts2.slice(0, 120); } catch (e) {}
        }
        f.required = isRequired(el);
        fields.push(f);
      }
      for (const byForm of groups.values()) {
        for (const g of byForm.values()) {
          const first = g.els[0];
          let ftype = g.type === 'radio' ? 'radio' : (g.els.length > 1 ? 'checkbox-group' : 'checkbox');
          const { label, help, source } = ftype === 'checkbox' ? readLabel(first) : readLabel(first, { group: true });
          const f = {
            el: first, els: g.els, type: ftype, label, help, labelSource: source,
            options: ftype === 'checkbox' ? undefined : g.els.map(optionLabelFor),
            required: g.els.some(x => x.required) || isRequired(first, g.els.length > 1), section: '',
          };
          // A single checkbox's own label IS the statement ("I agree to…").
          if (ftype === 'checkbox') f.statement = optionLabelFor(first);
          fields.push(f);
        }
      }
    }
    const occMap = new Map();
    for (const f of fields) {
      f.filled = hasValue(f);
      f.section = o.withSection === false ? '' : sectionFor(f.el);
      const nk = `${clean(f.label || '').toLowerCase()}|${String(f.section || '').toLowerCase()}`;
      const n = (occMap.get(nk) || 0) + 1;
      occMap.set(nk, n);
      f.occurrence = n;
    }
    return fields;
  }

  // ── Education matching (highest degree first; asked level wins) ───────────
  const DEGREE_RANK = [
    [/ph\.?d|doctor|dphil/i, 4],
    [/master|m\.?sc|\bms\b|\bma\b|m\.?eng|mba|m\.?tech|postgrad|graduate\s+degree/i, 3],
    [/bachelor|b\.?sc|\bbs\b|\bba\b|b\.?eng|b\.?tech|undergrad/i, 2],
    [/associate|diploma|certificate/i, 1],
  ];
  function degreeRank(text) {
    for (const [re, r] of DEGREE_RANK) if (re.test(text || '')) return r;
    return 0;
  }
  function educationSorted(edu) {
    return [...(edu || [])].sort((a, b) =>
      degreeRank(b && b.degree) - degreeRank(a && a.degree) ||
      (Number(b && (b.year || b.gradYear)) || 0) - (Number(a && (a.year || a.gradYear)) || 0));
  }
  // "#2" / trailing "2" in a section heading → block index 1 (0-based).
  function blockIndex(section) {
    const last = String(section || '').split('>').pop().trim();
    const m = last.match(/#\s*(\d+)\s*$/) || last.match(/(?:^|\s)(\d+)\s*$/);
    const n = m ? parseInt(m[1], 10) : 0;
    return n > 0 ? n - 1 : 0;
  }
  // field: { label, section, help, occurrence } — repeated block / asked degree.
  function educationEntryFor(field, edu) {
    const sorted = educationSorted(edu);
    if (!sorted.length) return null;
    const f = field || {};
    const ctx = `${f.label || ''} ${f.section || ''} ${f.help || ''}`;
    const want = degreeRank(ctx);
    if (want) return sorted.find(e => degreeRank(e && e.degree) === want) || null;
    const idx = blockIndex(f.section);
    return sorted[idx] || null;
  }

  // ── Classifier: label → profile key / question kind ────────────────────────
  // Open questions ("Why do you…", "Describe a role where…") are never
  // profile fields, however many profile words they contain.
  const CUSTOM_Q_RE = /^(why|describe|tell\s+us|explain|please\s+(describe|explain|share|tell|provide\s+(a|an|some)\s)|share|what\s+(motivates|interests|excites|attracts|makes|would|is\s+your\s+(greatest|biggest|favorite|favourite))|how\s+(would|do|have|did)\s+you(?!\s+(hear|find|learn))|in\s+(a\s+)?(few|\d+)\s+(words|sentences)|give\s+(an?\s+)?example|provide\s+(an?\s+)?example|briefly|summari[sz]e|walk\s+us)/i;

  function isOpenQuestion(label) {
    const t = clean(label);
    if (!t) return false;
    if (CUSTOM_Q_RE.test(t)) return true;
    const words = t.split(/\s+/).length;
    if (words > 12) return true;
    if (/\?$/.test(t) && words > 8 && !/^(are|do|will|have|can|would|is|did)\b/i.test(t)) return true;
    return false;
  }

  // Weighted keyword table: anchored patterns that must explain most of a
  // short label. neg: label must NOT match. Order: specific → general.
  const PROFILE_TABLE = [
    { key: 'email', re: /^(e-?mail|email\s+address|your\s+email|work\s+email|personal\s+email)$/i, alt: /\be-?mail\b/i, neg: /confirm|re-?enter|repeat|verify|referr|manager|reference/i },
    { key: 'emailConfirm', re: /^(confirm|re-?enter|repeat|verify)\s+(your\s+)?e-?mail(\s+address)?$/i },
    { key: 'phone', re: /^((mobile|cell|home|primary|contact|your)\s+)?(phone|telephone|mobile|cell)(\s+(number|no\.?|#))?$/i, alt: /\b(phone|telephone|mobile number|cell number)\b/i, neg: /type|extension|\bext\b|country\s*code|device|referr|reference|manager|emergency/i },
    { key: 'firstName', re: /^((legal|preferred|your)\s+)?(first|given|fore)\s*name$|^forename$|^fname$/i, alt: /\bfirst\s+name\b|\bgiven\s+name\b/i, neg: /referr|reference|manager|emergency|contact\s+person|parent|spouse/i },
    { key: 'lastName', re: /^((legal|your)\s+)?(last|family|sur)\s*name$|^surname$|^lname$/i, alt: /\blast\s+name\b|\bfamily\s+name\b|\bsurname\b/i, neg: /referr|reference|manager|emergency|contact\s+person|maiden|previous|former/i },
    { key: 'fullName', re: /^((your\s+)?(full|legal|complete)\s+name|name|your\s+name|full\s+legal\s+name|applicant\s+name|candidate\s+name)$/i, neg: /referr|reference|referee|manager|supervisor|emergency|company|employer|school|university|college|preferred|signature|nick|middle|maiden|institution|business|organi[sz]ation|contact|guardian|spouse|parent|father|mother/i, transform: 'fullName' },
    { key: 'linkedIn', re: /linked\s*in/i, neg: /how\s+did|hear|source/i },
    { key: 'github', re: /git\s*hub/i },
    { key: 'website', re: /^((personal\s+)?(website|web\s*site|portfolio|homepage|blog)(\s+(url|link|address))?|(personal|portfolio|other)\s+(url|link|site)|url)$/i },
    { key: 'addressLine2', re: /^(address\s*(line)?\s*2|apt|apartment|suite|unit|flat)(\b.*)?$/i, maxWords: 6 },
    { key: 'addressLine1', re: /^((your|current)\s+)*((street|home|mailing|postal|residential)\s+)?address(\s*(line)?\s*1)?$|^street(\s+address)?$/i, neg: /e-?mail|web|ip\b|url/i },
    { key: 'city', re: /^(((your|current)\s+)*(city|town)(\s*(\/|or|,)\s*(city|town|state|country|region))?|location\s*\(\s*(city|town)\s*\)|locality|city\s+of\s+residence|current\s+location|location)$/i, neg: /preferred|desired|work\s+location|job\s+location|willing/i },
    { key: 'county', re: /^county$/i, transform: 'county' },
    { key: 'state', re: /^((state|province|region|county|territory)(\s*(\/|,|or|and)\s*(state|province|region|county|territory))*)$/i, transform: 'stateOrCounty' },
    { key: 'zipCode', re: /^(zip|zip\s*code|postal\s*code|post\s*code|postcode|zip\s*\/\s*postal\s*code|(postal|post\s*code|postcode)\s*\/\s*zip(\s*code)?|zip\s*\/\s*(postal|post\s*code|postcode)|zip\s*or\s*postal\s*code|eircode|pin\s*code)$/i },
    { key: 'country', re: /^((which|what)\s+country\s+(do|are)\s+you\s+(currently\s+)?(live|living|reside|residing|based|located)(\s+in)?\s*\??|country\s+(where\s+)?you\s+(currently\s+)?(live|reside)(\s+in)?|country(\s+of\s+residence)?|current\s+country|country\s*\/\s*region|nation)$/i, neg: /code|phone|citizenship|birth/i },
    { key: 'currentTitle', re: /^(current\s+(job\s+)?title|(current\s+)?job\s+title|current\s+(position|role)|title|your\s+title|most\s+recent\s+(job\s+)?title)$/i, neg: /applied|applying|desired|interested|prefix|salutation/i },
    { key: 'currentCompany', re: /^(current\s+(company|employer|organi[sz]ation)|(most\s+recent\s+)?employer|company(\s+name)?)$/i, neg: /referr|previous|former/i },
    { key: 'yearsOfExperience', re: /^((total\s+)?years\s+of\s+(professional\s+|relevant\s+|work\s+)?experience|experience\s*\(years\)|how\s+many\s+years\s+of\s+(professional\s+|relevant\s+|work\s+)?experience(\s+do\s+you\s+have)?\??)$/i },
    { key: 'expectedSalary', re: /(desired|expected|target)\s+(salary|compensation|pay)|salary\s+(expectation|requirement)s?|compensation\s+expectations?|^salary$/i, maxWords: 10 },
    { key: 'referralSource', re: /how\s+did\s+you\s+(hear|find|learn)|where\s+did\s+you\s+(hear|find)|referral\s+source|^source$/i, maxWords: 14 },
    { key: 'school', re: /^(institution(\s+name)?|(name\s+of\s+)?(school|university|college|academy)(\s+name)?|alma\s+mater|educational\s+institution|(master'?s|bachelor'?s|ph\.?d|doctorate|undergraduate|graduate|postgraduate)\s+(institution|school|university|college)(\s+name)?)$/i, neg: /company|employer|organi[sz]ation|business|reference|referee|emergency|manager|supervisor|contact/i },
    { key: 'degree', re: /^(degree(\s+(type|level|earned|obtained|name))?|qualification|diploma|degree\s+received|(master'?s|bachelor'?s|ph\.?d|doctorate)\s+degree)$/i, neg: /field|major|subject|discipline|date|year|class|grade|gpa/i },
    { key: 'fieldOfStudy', re: /^(field\s+of\s+study|major|speciali[sz]ation|area\s+of\s+study|subject|discipline|course(\s+of\s+study)?|study\s+field)$/i },
    { key: 'gradYear', re: /^(year\s+(of\s+)?graduation|graduation\s+(year|date)|grad\s+year|graduated\s+(year|in)|completion\s+(date|year)|year\s+(completed|graduated)|date\s+(of\s+)?graduation)$/i },
  ];

  const OTHER_PERSON_RE = /referr(al|er|ee)s?\b.*\b(name|phone|email|contact)|\breferees?\b|\breferences?\b|emergency|next\s+of\s+kin|manager|supervisor|recruiter|hiring\s+contact|contact\s+person|parent|guardian|spouse|partner|dependant|dependent/i;
  // A label that explicitly says it is about the applicant overrides a
  // third-party section ("Your email" under References is still yours).
  const SELF_RE = /\b(your|applicant|candidate|my)\b/i;
  const IDENTITY_KEYS = new Set(['email', 'phone', 'firstName', 'lastName', 'fullName', 'middleName',
    'address', 'addressLine1', 'addressLine2', 'city', 'state', 'zipCode', 'country', 'linkedIn', 'github',
    'website', 'portfolio', 'currentTitle', 'currentCompany', 'county', 'school', 'degree', 'fieldOfStudy', 'gradYear']);
  function isThirdPartyContext(label, section) {
    if (SELF_RE.test(label || '')) return false;
    return OTHER_PERSON_RE.test(label || '') || OTHER_PERSON_RE.test(section || '');
  }

  function profileKeyFor(label, section) {
    const t = clean(label).replace(/[:?]+$/, '').replace(/\(required\)|\(optional\)/ig, '').trim();
    if (!t) return null;
    if (!SELF_RE.test(t) && OTHER_PERSON_RE.test(t)) return null;
    if (isThirdPartyContext(t, section)) return null;
    const words = t.split(/\s+/).length;
    for (const row of PROFILE_TABLE) {
      if (row.neg && row.neg.test(t)) continue;
      if (row.re.test(t) && words <= (row.maxWords || 8)) return row;
    }
    if (words <= 5) {
      for (const row of PROFILE_TABLE) {
        if (row.alt && row.alt.test(t) && !(row.neg && row.neg.test(t))) return row;
      }
    }
    // The user's own aliases (Fields page). Built-in synonyms are single words
    // ("role", "title") that turn up in unrelated labels.
    if (words <= 5 && typeof vitaFieldForLabel === 'function' && vitaCanonicalLabel(t) !== t) {
      const id = vitaFieldForLabel(t);
      const map = { address: 'addressLine1' };
      const k = map[id] || id;
      const row = PROFILE_TABLE.find(r => r.key === k);
      if (row && !(row.neg && row.neg.test(t))) return row;
    }
    return null;
  }

  /**
   * What a field asks for:
   *  { kind: 'profile', key, transform }  a profile value
   *  { kind: 'yesno', qtype }             a yes/no eligibility question
   *  { kind: 'eeo' }                      voluntary disclosure (decline pass)
   *  { kind: 'rtw' }                      free-text right-to-work details
   *  { kind: 'place', key }               nationality or birth country
   *  { kind: 'phoneCode' }                the dial code, not a country
   *  { kind: 'standard', id }             a question from the Questions page
   *  { kind: 'custom' }                   an open question (AI / user)
   *  { kind: 'unknown' }
   */
  const PHONE_CODE_RE = /^(phone\s+|mobile\s+)?(country|dial(l?ing)?|calling|isd|area\s*\/\s*country)\s*(phone\s*)?(code|prefix)(\s*\(.*\))?$|^phone\s+country(\s+code)?$/i;

  /** nationality | nationality2 | birth | '' — never taken from residence. */
  function personalPlace(label) {
    const t = clean(label).replace(/[:?]+$/, '');
    if (t.split(/\s+/).length > 12) return '';
    if (/\b(country|place|city|town|nation|state|region|county)\b.*\bbirth\b|\bbirth\s*(place|country)\b|\bborn\b/i.test(t)) return 'birth';
    if (/\bstatus\b|\btype\b/i.test(t)) return '';
    if (/\bnationalit(y|ies)\b|\bcitizenships?\b|\bcountry\b.*\b(passport|citizen)|\bpassport\b.*\bcountry\b/i.test(t)) {
      return /\b(second|dual|other|additional|another|previous|former)\b/i.test(t) ? 'nationality2' : 'nationality';
    }
    return '';
  }

  // When the label isn't understood (another language, say), the field's own
  // name may still be exact. Contact details only.
  const NAMED_KEYS = new Set(['firstName', 'lastName', 'email', 'phone', 'city', 'zipCode', 'addressLine1', 'addressLine2', 'linkedIn', 'github']);
  function keyFromName(field) {
    const el = field.el;
    if (!el || clean(field.label).split(/\s+/).length > 4) return null;
    for (const raw of [el.getAttribute('autocomplete'), el.name, el.id]) {
      const t = String(raw || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^A-Za-z0-9]+/g, ' ').replace(/\b(job|application|applicant|candidate|user|form|input|field)\b/gi, ' ').trim();
      const row = t && PROFILE_TABLE.find(r => NAMED_KEYS.has(r.key) && r.re.test(t) && !(r.neg && r.neg.test(t)));
      if (row) return row;
    }
    return null;
  }

  function classifyField(field) {
    const label = field.label || '';
    const section = field.section || '';
    try {
      if (typeof VITA_TAXONOMY !== 'undefined' && VITA_TAXONOMY.isEEOQuestion && VITA_TAXONOMY.isEEOQuestion(label)) return { kind: 'eeo' };
    } catch (e) {}
    // Middle name only comes from a real middleName value (if the profile has one).
    if (/\bmiddle\s*(name|initial)s?\b/i.test(label)) return { kind: 'unknown' };
    const third = isThirdPartyContext(label, section);
    if (third) return { kind: 'unknown' };
    const choice = ['radio', 'select', 'combobox', 'checkbox'].includes(field.type);
    const bare = clean(label).replace(/[:?]+$/, '');
    if (PHONE_CODE_RE.test(bare)) return { kind: 'phoneCode' };
    const place = personalPlace(label);
    const listed = field.options || [];
    if (place && !(listed.length && !vitaIsCountryList(listed) && listed.some(o => /settled|citizen|visa|resident|permit/i.test(o)))) return { kind: 'place', key: place };
    const qtype = typeof detectQuestionType === 'function' ? detectQuestionType(label) : null;
    if (qtype && (choice || field.type === 'text')) {
      if (choice) return { kind: 'yesno', qtype };
    }
    if ((field.type === 'text' || field.type === 'textarea') && typeof isRightToWorkTextQuestion === 'function' && isRightToWorkTextQuestion(label)) {
      return { kind: 'rtw' };
    }
    if (/^where\s+are\s+you\s+(currently\s+)?(based|located|living)$/i.test(bare) && vitaIsCountryList(listed)) return { kind: 'profile', key: 'country' };
    if (vitaIsAdverseQuestion(label)) return { kind: 'refused' }; // only the user can say
    const standard = field.type === 'checkbox-group' ? '' : vitaStandardQuestion(field.statement || label);
    if (standard) return { kind: 'standard', id: standard };
    if (isOpenQuestion(label)) return { kind: 'custom' };
    if (field.type === 'checkbox' || field.type === 'checkbox-group') return { kind: 'unknown' };
    const row = profileKeyFor(label, section);
    if (row) {
      // "Title" with Mr / Ms options is a salutation, not a job title.
      if (row.key === 'currentTitle' && (field.options || []).some(o => /^(mr|mrs|ms|miss|dr|mx)\.?$/i.test(o))) return { kind: 'unknown' };
      return { kind: 'profile', key: row.key, transform: row.transform };
    }
    // Someone else's details (referee, emergency contact, manager) are never the applicant's.
    if (OTHER_PERSON_RE.test(label)) return { kind: 'unknown' };
    if (field.type === 'tel' || (typeof vitaIsPhoneField === 'function' && vitaIsPhoneField(field.el, label))) return { kind: 'profile', key: 'phone' };
    if (field.type === 'email') return { kind: 'profile', key: 'email' };
    if (qtype) return { kind: 'yesno', qtype };
    const named = keyFromName(field);
    if (named) return { kind: 'profile', key: named.key, transform: named.transform };
    return { kind: 'unknown' };
  }

  // ── Saved answers (answer bank) ────────────────────────────────────────────
  const STOP = new Set(('a an the and or of to in for on at by with your you are is do does did be have has will would ' +
    'can could this that what which please our us we if any as from it its there their them i me my yes no').split(' '));
  function tokens(s) {
    return new Set(String(s || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
      .filter(w => w.length >= 3 && !STOP.has(w)).map(w => w.replace(/(ing|ed|es|s)$/, '')));
  }

  // Words that don't change what is being asked. Any other word found on one
  // side only ("Java" / "Python", "now" / "future") makes it another question.
  const FILLER = tokens('current currently role position job company employer work working professional relevant please select choose enter many much ' +
    'total any country apply applying application applicant legally team here there tell provide give state specify describe need would like best level using');
  const sameQuestion = (a, b) => [...a].every(w => b.has(w) || FILLER.has(w)) && [...b].every(w => a.has(w) || FILLER.has(w));

  /** Best saved answer for a question label, or null. Dice ≥ 0.6 on content words. */
  function matchBankAnswer(label, bank) {
    const a = tokens(label);
    if (a.size < 1) return null;
    let best = null, bestScore = 0;
    for (const q of bank || []) {
      if (!q || !q.answer || !String(q.answer).trim() || q.eeo || q.category === 'eeo') continue;
      const b = tokens(q.question);
      if (!b.size || !sameQuestion(a, b) || [...vitaCountriesIn(q.question)].sort().join() !== [...vitaCountriesIn(label)].sort().join()) continue;
      let shared = 0;
      a.forEach(w => { if (b.has(w)) shared++; });
      if (shared < Math.min(2, a.size)) continue;
      // Dice, or every content word of the shorter question present (≥2 words).
      const dice = (2 * shared) / (a.size + b.size);
      const cover = shared >= 2 && shared === Math.min(a.size, b.size) ? 0.6 + 0.1 * Math.min(shared, 3) / 3 : 0;
      const score = Math.max(dice, cover);
      if (score > bestScore) { bestScore = score; best = q; }
    }
    return bestScore >= 0.6 ? { answer: String(best.answer), id: best.id, score: Math.round(bestScore * 100) / 100 } : null;
  }

  // ── Option matching ────────────────────────────────────────────────────────
  function normOpt(s) { return String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9+%\s]/g, ' ').replace(/\s+/g, ' ').trim(); }

  /** Index of the option that says the same as value, or -1. Whole words only. */
  function pickOption(optionTexts, value, optionValues) {
    const w = normOpt(value);
    if (!w) return -1;
    const home = vitaCountry(value, { people: true, codes: true });
    if (home && vitaIsCountryList(optionTexts, optionValues)) return vitaCountryOption(optionTexts, optionValues, home.country, home.nation);
    if (/^(yes|no)$/.test(w) && typeof matchYesNoOption === 'function') {
      const i = optionTexts.findIndex(t => matchYesNoOption(t, w));
      if (i >= 0) return i;
    }
    const opts = optionTexts.map(normOpt);
    const within = (long, short) => ` ${long} `.includes(` ${short} `);
    let i = opts.findIndex(t => t === w);
    if (i < 0 && optionValues) i = optionValues.findIndex(v => normOpt(v) === w);
    if (i < 0) i = opts.findIndex(t => `${t} `.startsWith(`${w} `));
    if (i < 0 && w.length >= 3) i = opts.findIndex(t => within(t, w));
    if (i < 0) i = opts.findIndex(t => t.length >= 3 && !/^(yes|no|other|none)$/.test(t) && within(w, t));
    if (i < 0) {
      const wt = tokens(w);
      let best = -1, bestScore = 0;
      opts.forEach((t, k) => {
        const ot = tokens(t);
        const shared = [...ot].filter(x => wt.has(x)).length;
        const score = ot.size ? shared / Math.max(ot.size, wt.size) : 0;
        if (score > bestScore) { bestScore = score; best = k; }
      });
      if (bestScore >= 0.6) i = best;
    }
    return i;
  }

  const PLACE_KINDS = { country: 'country', county: 'county', state: 'state', nationality: 'nationality', nationality2: 'nationality', birth: 'birth' };
  const placeProfile = (key, p) => (key === 'nationality2' ? { ...p, nationality: p.nationality2 } : p);
  const savedAnswer = (id, bank) => String(((bank || []).find(q => q && q.id === id) || {}).answer || '').trim();

  /** (texts, values) → option index, for answers with an exact meaning; else null. */
  function optionChooser(cls, profile, bank) {
    const p = profile || {};
    if ((cls.kind === 'place' || cls.kind === 'profile') && PLACE_KINDS[cls.key]) {
      return (texts, values) => vitaPlaceOption(PLACE_KINDS[cls.key], texts, values, placeProfile(cls.key, p));
    }
    if (cls.kind === 'standard') {
      const answer = savedAnswer(cls.id, bank || p.answerBank);
      return texts => (answer ? vitaStandardOption(cls.id, answer, texts) : -1);
    }
    return null;
  }

  /** The user's answer for a classified field as text, or ''. */
  function answerFor(cls, field, profile, bank) {
    const p = profile || {};
    if (cls.kind === 'profile') return profileValue(cls, field, p);
    if (cls.kind === 'place') return vitaPlaceText(PLACE_KINDS[cls.key], placeProfile(cls.key, p), field.label);
    if (cls.kind === 'phoneCode') { const cc = vitaPhoneParts(p).cc; return cc ? `+${cc}` : ''; }
    if (cls.kind === 'yesno') {
      const a = resolveYesNoAnswer(cls.qtype, p, field.label) || '';
      return a && /^(text|textarea)$/.test(field.type) ? a[0].toUpperCase() + a.slice(1) : a;
    }
    if (cls.kind === 'rtw') return vitaLegalCountryMismatch(field.label, p) ? '' : p.rightToWorkText || '';
    if (cls.kind === 'standard') {
      const a = savedAnswer(cls.id, bank);
      return /^(text|textarea|number|date|month|week)$/.test(field.type) ? vitaStandardText(cls.id, a, field.el, field.label) : a;
    }
    return '';
  }

  /** A fact only the user can give, and they haven't: never sent to the AI. */
  function isUnansweredFact(field, profile, bank) {
    const cls = classifyField(field);
    if (!['place', 'yesno', 'standard', 'rtw', 'refused'].includes(cls.kind)) return false;
    return !answerFor(cls, field, profile, bank) && !matchBankAnswer(field.label, bank);
  }

  // ── Fill + verify ──────────────────────────────────────────────────────────
  function setNativeValue(el, value) {
    if (!vitaRun.mayWrite(el)) return false;
    const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
    const proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype
      : el.tagName === 'SELECT' ? win.HTMLSelectElement.prototype : win.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value');
    if (setter && setter.set) setter.set.call(el, value); else el.value = value;
  }

  function fire(el, names) {
    for (const n of names) {
      try { el.dispatchEvent(new Event(n, { bubbles: true, composed: true })); } catch (e) {}
    }
  }

  function bumpTries(el) {
    const tries = (parseInt(el.dataset.vitaTries || '0', 10) || 0) + 1;
    el.dataset.vitaTries = String(tries);
    if (tries >= 3) el.dataset.vitaSkipped = '1';
  }

  function markFilled(el) {
    el.dataset.vitaFilled = '1';
    try { if (typeof vitaFlashFilled === 'function') vitaFlashFilled(el); } catch (e) {}
  }

  // Did the value stick? Masked inputs reformat ("(555) 123-4567"), so a
  // digits-equal or contained value also counts.
  function valueStuck(el, value) {
    const got = String(el.value || '');
    if (!got.trim()) return false;
    const want = String(value);
    if (got === want || got.trim() === want.trim()) return true;
    const gd = got.replace(/\D/g, ''), wd = want.replace(/\D/g, '');
    if (wd.length >= 4 && (gd === wd || gd.endsWith(wd) || wd.endsWith(gd))) return true;
    const gl = got.toLowerCase().replace(/\s+/g, ' ').trim(), wl = want.toLowerCase().replace(/\s+/g, ' ').trim();
    return gl.includes(wl) || (wl.includes(gl) && gl.length >= Math.min(8, wl.length));
  }

  /**
   * Fill one text-like control and confirm the value stuck. Sets vitaFilled
   * only on success; a failure bumps vitaTries (3 strikes → skipped).
   */
  function fillTextAndVerify(el, value) {
    if (!vitaRun.mayWrite(el)) return false;
    if (!el || value === undefined || value === null || value === '') return false;
    if (el.dataset.vitaSkipped === '1') return false;
    const v = String(value);
    try {
      if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && /^(true|)$/i.test(el.getAttribute('contenteditable') ?? 'x')) {
        el.focus();
        let ok = false;
        try { ok = el.ownerDocument.execCommand('insertText', false, v); } catch (e) {}
        if (!ok || !clean(el.textContent)) el.textContent = v;
        fire(el, ['input', 'change']);
        try { el.blur(); } catch (e) {}
        if (clean(el.textContent)) { markFilled(el); return true; }
        bumpTries(el);
        return false;
      }
      setNativeValue(el, v);
      fire(el, ['input', 'change', 'blur']);
      if (typeof vitaCheckPhoneValidity === 'function') vitaCheckPhoneValidity(el);
      if (valueStuck(el, el.dataset.vitaPhone === '1' ? el.value || v : v)) { markFilled(el); return true; }
      // React sometimes needs a second pass after its own state update.
      setNativeValue(el, v);
      fire(el, ['input', 'change']);
      if (valueStuck(el, v)) { markFilled(el); return true; }
    } catch (e) {}
    bumpTries(el);
    return false;
  }

  function clickChoice(input) {
    const tree = treeOf(input);
    let lbl = null;
    if (input.id) { try { lbl = tree.querySelector(`label[for="${CSS.escape(input.id)}"]`); } catch (e) {} }
    if (!lbl) lbl = input.closest('label');
    vitaSafeClick(lbl || input, 'choice');
    if (!input.checked && input.type === 'radio') vitaSafeClick(input, 'choice');
  }

  /**
   * Fill a scanned field with a value and confirm it took. Handles text,
   * textarea, contenteditable, select, combobox, radio groups, checkbox
   * groups (comma/semicolon separated values) and single checkboxes
   * (yes/true/checked → tick). Returns Promise<boolean>.
   */
  async function fillField(field, value, ctx) {
    const el = field.el;
    if (value === undefined || value === null || String(value).trim() === '') return false;
    const v = String(value).trim();
    const choose = ctx && ctx.cls ? optionChooser(ctx.cls, ctx.profile, ctx.bank) : null;
    try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
    switch (field.type) {
      case 'select': {
        const opts = [...el.options];
        const texts = opts.map(o => o.text);
        let i = choose ? choose(texts, opts.map(o => o.value)) : pickOption(texts, v, opts.map(o => o.value));
        if (i < 0 && /prefer not|decline|wish not/i.test(v) && typeof VITA_TAXONOMY !== 'undefined') i = VITA_TAXONOMY.matchDeclineOption(texts);
        if (i < 0 || (i === 0 && /^(select|choose|--|please)/i.test(texts[0] || ''))) { bumpTries(el); return false; }
        setNativeValue(el, opts[i].value);
        fire(el, ['input', 'change']);
        if (el.selectedIndex === i || el.value === opts[i].value) { markFilled(el); return true; }
        bumpTries(el);
        return false;
      }
      case 'combobox': {
        if (typeof selectCustomDropdownOption !== 'function') return false;
        const ok = await selectCustomDropdownOption(el, { value: v, label: field.label, profile: ctx && ctx.profile, pick: choose });
        if (!ok) { delete el.dataset.vitaFilled; bumpTries(el); return false; }
        return true;
      }
      case 'radio': {
        const texts = field.options || field.els.map(optionLabelFor);
        const i = choose ? choose(texts) : pickOption(texts, v);
        if (i < 0) { bumpTries(el); return false; }
        clickChoice(field.els[i]);
        await new Promise(r => setTimeout(r, 30));
        if (field.els[i].checked) { field.els.forEach(markFilled); return true; }
        bumpTries(el);
        return false;
      }
      case 'checkbox-group': {
        const wants = v.split(/\s*[;,|]\s*|\n/).filter(Boolean);
        let any = false;
        for (const w of wants) {
          const i = pickOption(field.options || field.els.map(optionLabelFor), w);
          if (i < 0) continue;
          if (!field.els[i].checked) clickChoice(field.els[i]);
          if (field.els[i].checked) any = true;
        }
        if (any) { field.els.forEach(markFilled); return true; }
        bumpTries(el);
        return false;
      }
      case 'checkbox': {
        const want = /^(yes|true|checked|agree|i agree|1|on|y)$/i.test(v);
        if (!want) { markFilled(el); return true; }
        if (!el.checked) clickChoice(el);
        if (el.checked) { markFilled(el); return true; }
        bumpTries(el);
        return false;
      }
      default:
        return fillTextAndVerify(el, v);
    }
  }

  // ── Label pass ─────────────────────────────────────────────────────────────
  function profileValue(cls, field, profile) {
    const p = profile || {};
    const eduEntry = () => educationEntryFor({ label: field.label, section: field.section, help: field.help, occurrence: field.occurrence }, p.education);
    switch (cls.key) {
      case 'fullName': return [p.firstName, p.lastName].filter(Boolean).join(' ');
      case 'middleName': return p.middleName || '';
      case 'school': { const e = eduEntry(); return e ? (e.school || '') : ''; }
      case 'degree': { const e = eduEntry(); return e ? (e.degree || '') : ''; }
      case 'fieldOfStudy': { const e = eduEntry(); return e ? (e.field || e.major || '') : ''; }
      case 'gradYear': { const e = eduEntry(); return e ? String(e.gradYear || e.year || '') : ''; }
      case 'phone': return typeof pickPhoneFormat === 'function' ? pickPhoneFormat(field.el, p) : p.phone;
      case 'emailConfirm': return p.email;
      case 'country': case 'county': case 'state': return vitaPlaceText(cls.key, p, field.label);
      // The second "Company" on a page belongs to the second job.
      case 'currentCompany': case 'currentTitle': {
        const row = Number((String(field.section || '').match(/#(\d+)\s*$/) || [])[1]) || field.occurrence || 1;
        const job = row > 1 ? (p.workHistory || [])[row - 1] || {} : null;
        if (job) return (cls.key === 'currentCompany' ? job.company : job.title) || '';
        return p[cls.key] || '';
      }
      case 'addressLine1': return p.addressLine1 || '';
      case 'city': {
        // "Location" text fields usually want "City, Country".
        if (/location(?!\s*\(\s*(city|town))/i.test(field.label || '') && field.type === 'text' && p.city && p.country) return `${p.city}, ${p.country}`;
        return p.city || '';
      }
      default: return p[cls.key] !== undefined && p[cls.key] !== null ? String(p[cls.key]) : '';
    }
  }

  // Per-field outcome log for the debug view (Plan A7) — bounded.
  const report = [];
  function record(field, entry) {
    const row = Object.assign({ label: (field.label || '').slice(0, 120), type: field.type, ts: Date.now() }, entry);
    const prev = report.findIndex(r => r.el === field.el);
    row.el = field.el;
    if (prev >= 0) report[prev] = Object.assign(report[prev], row); else report.push(row);
    if (report.length > 300) report.splice(0, report.length - 300);
  }
  function getReport() { return report.map(r => { const o = Object.assign({}, r); delete o.el; return o; }); }
  function clearReport() { report.length = 0; }

  /**
   * Fill every still-empty field this pass can answer without AI:
   * profile fields, yes/no eligibility questions, right-to-work text and
   * saved answers. Returns { filled, pending } — pending are the fields left
   * for the AI (or the user), each with .cls and .reason.
   * ctx: { profile, bank, pause, log, fields }
   */
  async function labelPass(ctx) {
    const c = ctx || {};
    const profile = c.profile || {};
    const fields = c.fields || scanFields();
    const pending = [];
    let filled = 0;
    for (const f of fields) {
      if (f.filled) continue;
      const el = f.el;
      if (el.dataset.vitaSkipped === '1') { record(f, { status: 'skipped', reason: 'gave up after 3 tries' }); continue; }
      if (el.dataset.vitaFilled && f.type !== 'checkbox') { continue; }
      if (typeof vitaIsLabelDisabled === 'function' && vitaIsLabelDisabled(f.label)) { record(f, { status: 'skipped', reason: 'field switched off' }); continue; }
      const cls = classifyField(f);
      f.cls = cls;
      let value = '', source = '', key = cls.key || cls.qtype || cls.id || cls.kind;
      if (cls.kind === 'eeo') { record(f, { key: 'eeo', status: 'left', reason: 'voluntary disclosure — decline pass handles it' }); continue; }
      if (cls.kind === 'profile') {
        if (typeof vitaIsFieldEnabled === 'function' && !vitaIsFieldEnabled(cls.key === 'addressLine1' || cls.key === 'addressLine2' ? 'address' : cls.key === 'emailConfirm' ? 'email' : cls.key)) {
          record(f, { key, status: 'skipped', reason: 'field switched off' });
          continue;
        }
        source = 'profile';
      }
      value = answerFor(cls, f, profile, c.bank);
      if (cls.kind !== 'profile') source = cls.kind === 'standard' ? 'bank' : 'profile';
      if (cls.kind === 'phoneCode' && value) {
        const set = await vitaSetPhoneCountryControl(el, vitaPhoneParts(profile));
        if (set) { markFilled(el); filled++; record(f, { key, status: 'filled', source, value }); } else { bumpTries(el); f.reason = 'no option for this code'; pending.push(f); }
        continue;
      }
      if (!value) {
        const hit = matchBankAnswer(f.label, c.bank);
        if (hit) { value = hit.answer; source = 'bank'; key = key === 'unknown' || key === 'custom' ? `bank:${hit.id}` : key; }
      }
      if (!value) {
        f.reason = cls.kind === 'profile' ? `no ${cls.key} in profile` : cls.kind === 'custom' ? 'open question' : 'no match';
        record(f, { key, status: 'pending', source: '', reason: f.reason });
        pending.push(f);
        continue;
      }
      const ok = await fillField(f, value, { profile, bank: c.bank, cls: source === 'bank' && cls.kind !== 'standard' ? null : cls });
      if (ok) {
        filled++;
        record(f, { key, status: 'filled', source, value: String(value).slice(0, 80) });
        if (c.log) c.log(` Label pass: "${(f.label || '').slice(0, 40)}" ← ${source}`);
        if (c.pause) await c.pause();
      } else {
        f.reason = (f.type === 'select' || f.type === 'radio' || f.type === 'combobox') ? `no option matched "${String(value).slice(0, 30)}"` : 'value did not stick';
        record(f, { key, status: 'failed', source, reason: f.reason });
        pending.push(f);
      }
    }
    return { filled, pending };
  }

  // ── Conditional fields ─────────────────────────────────────────────────────
  /**
   * Resolve true once new form controls appear (or become visible) on the
   * page, false after timeoutMs with none.
   */
  function waitForNewFields(timeoutMs) {
    const before = new Set(scanFields({ withSection: false }).map(f => f.el));
    return new Promise(resolve => {
      let done = false;
      let timer = null;
      const finish = (v) => { if (done) return; done = true; try { obs.disconnect(); } catch (e) {} clearTimeout(timer); clearTimeout(settle); resolve(v); };
      let settle = null;
      const check = () => {
        const now = scanFields({ withSection: false });
        if (now.some(f => !before.has(f.el) && !f.filled)) finish(true);
      };
      const obs = new MutationObserver(() => { clearTimeout(settle); settle = setTimeout(check, 250); });
      try { obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden', 'aria-hidden'] }); } catch (e) { finish(false); return; }
      timer = setTimeout(() => { check(); finish(false); }, timeoutMs || 1500);
    });
  }

  Object.assign(window, {
    vitaReadLabel: readLabel,
    vitaScanFields: scanFields,
    vitaClassifyField: classifyField,
    vitaIsOpenQuestion: isOpenQuestion,
    vitaProfileKeyFor: profileKeyFor,
    vitaMatchBankAnswer: matchBankAnswer,
    vitaPickOption: pickOption,
    vitaOptionChooser: optionChooser,
    vitaAnswerFor: answerFor,
    vitaIsUnansweredFact: isUnansweredFact,
    vitaFillField: fillField,
    vitaFillTextAndVerify: fillTextAndVerify,
    vitaLabelPass: labelPass,
    vitaWaitForNewFields: waitForNewFields,
    vitaFillReport: getReport,
    vitaClearFillReport: clearReport,
    vitaRecordField: record,
    vitaIsThirdPartyContext: isThirdPartyContext,
    vitaSectionFor: sectionFor,
    vitaEducationEntryFor: educationEntryFor,
    vitaEducationSorted: educationSorted,
    vitaDegreeRank: degreeRank,
  });
})();
