// Custom autofill formats — AI-generated field mappings saved per hostname.
// Runs in content script context (injected by popup.js on Start).

(function () {
  if (window.__vitaCustomFormats) return;
  window.__vitaCustomFormats = true;

  const FORMATS_KEY = 'customFormats';

  async function getCustomFormats() {
    const { customFormats = [] } = await chrome.storage.local.get([FORMATS_KEY]);
    return customFormats;
  }

  async function saveCustomFormats(formats) {
    await chrome.storage.local.set({ customFormats: formats });
  }

  // Find best format for the current page hostname
  // pageKey: "host" or, on multi-company job boards, "host/company"
  // (formatKeyForPage). A board's company page only ever gets its own format,
  // so company A's mapping on boards.greenhouse.io never fills company B.
  function findFormatForPage(formats, pageKey) {
    if (!formats?.length || !pageKey) return null;
    let match = formats.find(f => f.hostname === pageKey);
    if (match) return match;
    if (pageKey.includes('/')) return null;
    const host = pageKey;
    match = formats.find(f => f.hostname && !f.hostname.includes('/') &&
      (host.endsWith('.' + f.hostname) || f.hostname.endsWith('.' + host)));
    return match || null;
  }

  // Key for this page's saved format: host, plus the company path segment on
  // boards that host many companies under one domain.
  const MULTI_COMPANY_HOSTS = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|jobvite\.com|recruitee\.com|pinpointhq\.com|rippling\.com|dover\.com|wellfound\.com|breezy\.hr|teamtailor\.com|bamboohr\.com|applytojob\.com|jobs\.personio\.(de|com))$/;
  function formatKeyForPage(loc) {
    const l = loc || window.location;
    const host = String(l.hostname || '').toLowerCase();
    if (!MULTI_COMPANY_HOSTS.test(host)) return host;
    const seg = String(l.pathname || '').split('/').filter(x => x && !/^(embed|job[-_]?app|jobs?|o|apply|application|en(-[a-z]{2})?|careers?)$/i.test(x))[0] || '';
    return seg ? `${host}/${seg.toLowerCase()}` : host;
  }

  // Merge newly learned mappings into the page's saved format (or save a new
  // one). A mapping is new when no saved one targets the same selector/label.
  async function mergeCustomFormat(pageKey, format) {
    if (!format || !Array.isArray(format.fieldMappings) || !format.fieldMappings.length) return { added: 0, created: false };
    const formats = await getCustomFormats();
    const keyOf = m => `${m.selector || ''}|${String(m.label || '').toLowerCase().trim()}`;
    const existing = formats.find(f => f.hostname === pageKey);
    if (!existing) {
      formats.push({ ...format, id: format.id || `fmt_${Date.now().toString(36)}`, hostname: pageKey, createdAt: Date.now(), lastUsed: Date.now(), useCount: 1 });
      await saveCustomFormats(formats);
      return { added: format.fieldMappings.length, created: true };
    }
    const have = new Set((existing.fieldMappings || []).map(keyOf));
    const fresh = format.fieldMappings.filter(m => !have.has(keyOf(m)));
    existing.fieldMappings = (existing.fieldMappings || []).concat(fresh);
    existing.lastUsed = Date.now();
    await saveCustomFormats(formats);
    return { added: fresh.length, created: false };
  }

  // Apply a saved format to a container element; returns count filled
  async function applyCustomFormat(format, container, userProfile) {
    if (!format?.fieldMappings?.length) return 0;
    let filled = 0;

    for (const mapping of format.fieldMappings) {
      let value = resolveValue(mapping, userProfile);
      if (!value) continue;

      let el = null;
      if (mapping.selector) {
        try { el = container.querySelector(mapping.selector); } catch (e) {}
      }
      if (!el && mapping.label) {
        el = findFieldByLabel(container, mapping.label);
      }
      if (!el || !el.offsetParent) continue;
      // Answers the AI once gave to an employer's own question are not replayed.
      if (mapping.customValue && typeof vitaIsScreeningQuestion === 'function') {
        const type = el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : el.type || 'text';
        if (vitaIsScreeningQuestion({ el, type, label: (typeof vitaReadLabel === 'function' && vitaReadLabel(el).label) || mapping.label || '', section: vitaSectionFor(el), options: [] })) continue;
      }
      // Never overwrite what's there (the user's own answer or an earlier pass).
      if (el.dataset.vitaFilled || el.dataset.vitaSkipped === '1') continue;
      if (el.tagName === 'SELECT' ? el.selectedIndex > 0 : String(el.value || '').trim()) continue;
      // Phone: same picker as every other path (code control → national digits).
      if (el.tagName !== 'SELECT' && typeof pickPhoneFormat === 'function' &&
        (mapping.profileKey === 'phone' || (typeof vitaIsPhoneField === 'function' && vitaIsPhoneField(el, mapping.label)))) {
        value = pickPhoneFormat(el, userProfile) || value;
      }

      if (fillElement(el, String(value))) filled++;
    }
    return filled;
  }

  function resolveValue(mapping, profile) {
    if (mapping.customValue) return mapping.customValue;
    if (mapping.profileKey && profile) return profile[mapping.profileKey] || '';
    return '';
  }

  function findFieldByLabel(container, labelText) {
    const lower = labelText.toLowerCase();
    const inputs = container.querySelectorAll(
      'input[type="text"], input[type="email"], input[type="tel"], input[type="number"], textarea, select'
    );
    for (const input of inputs) {
      const label = getInputLabel(input, container);
      if (label.toLowerCase().includes(lower)) return input;
    }
    return null;
  }

  function getInputLabel(el, container) {
    let text = '';
    text += el.getAttribute('aria-label') || '';
    text += el.getAttribute('placeholder') || '';
    const id = el.id;
    if (id) {
      const labelEl = container.querySelector(`label[for="${id}"]`);
      if (labelEl) text += labelEl.textContent;
    }
    const parentLabel = el.closest('label');
    if (parentLabel) text += parentLabel.textContent;
    return text;
  }

  // Returns true when the value stuck (read back), marking the field filled.
  function fillElement(el, value) {
    if (!vitaRun.mayWrite(el)) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'select') {
      const opt = Array.from(el.options).find(o =>
        o.value.toLowerCase() === value.toLowerCase() ||
        o.text.toLowerCase().includes(value.toLowerCase())
      );
      if (!opt) return false;
      el.value = opt.value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      if (el.value !== opt.value) return false;
      el.dataset.vitaFilled = '1';
      return true;
    }
    if (typeof vitaFillTextAndVerify === 'function') return vitaFillTextAndVerify(el, value);
    const proto = tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value); else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    if (!String(el.value || '').trim()) return false;
    el.dataset.vitaFilled = '1';
    return true;
  }

  async function upsertCustomFormat(format) {
    const formats = await getCustomFormats();
    const idx = formats.findIndex(f => f.id === format.id);
    if (idx >= 0) {
      formats[idx] = { ...formats[idx], ...format, lastUsed: Date.now() };
    } else {
      formats.push({ ...format, createdAt: Date.now(), lastUsed: Date.now(), useCount: 0 });
    }
    await saveCustomFormats(formats);
  }

  async function deleteCustomFormat(id) {
    const formats = await getCustomFormats();
    await saveCustomFormats(formats.filter(f => f.id !== id));
  }

  async function incrementFormatUseCount(id) {
    const formats = await getCustomFormats();
    const f = formats.find(f => f.id === id);
    if (f) {
      f.useCount = (f.useCount || 0) + 1;
      f.lastUsed = Date.now();
      await saveCustomFormats(formats);
    }
  }

  // Expose to content script scope
  Object.assign(window, {
    getCustomFormats,
    saveCustomFormats,
    findFormatForPage,
    formatKeyForPage,
    mergeCustomFormat,
    applyCustomFormat,
    upsertCustomFormat,
    deleteCustomFormat,
    incrementFormatUseCount,
  });
})();
