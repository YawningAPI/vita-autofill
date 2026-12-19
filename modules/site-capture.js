// Site template capture — snapshot a job-site form (single or multi-page) into a
// single JSON object for dev review / AI-parse into a fill rule.
// NO PII: field VALUES are never captured — only labels, structure, and
// scrubbed option texts. Runs in content-script context.

(function () {
  if (window.__vitaSiteCapture) return;
  window.__vitaSiteCapture = true;

  // ── PII scrubbing ──────────────────────────────────────────────────────────
  // Applied to every captured string. Values are never captured at all.
  function scrubPII(text) {
    let t = String(text || '');
    t = t.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]');
    t = t.replace(/\+?\d[\d\s().-]{7,}\d/g, '[phone]');
    t = t.replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[card]');
    t = t.replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[ssn]');
    return t.slice(0, 200);
  }

  function stableSelector(el) {
    try {
      if (el.id) return `#${CSS.escape(el.id)}`;
      if (el.getAttribute('data-automation-id')) return `[data-automation-id="${el.getAttribute('data-automation-id')}"]`;
      if (el.name) return `${el.tagName.toLowerCase()}[name="${CSS.escape(el.name)}"]`;
      const cls = (el.className && typeof el.className === 'string' ? el.className : '').split(/\s+/).filter(Boolean).slice(0, 2).join('.');
      if (cls) return `${el.tagName.toLowerCase()}.${cls}`;
      return el.tagName.toLowerCase();
    } catch (e) { return el.tagName.toLowerCase(); }
  }

  function fieldLabel(el) {
    let t = '';
    t += ' ' + (el.getAttribute('aria-label') || '');
    t += ' ' + (el.getAttribute('placeholder') || '');
    try {
      if (el.id) {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl) t += ' ' + lbl.textContent;
      }
    } catch (e) {}
    const wrap = el.closest ? el.closest('label') : null;
    if (wrap) t += ' ' + wrap.textContent;
    try {
      const fs = el.closest ? el.closest('fieldset') : null;
      const legend = fs ? fs.querySelector('legend') : null;
      if (legend) t += ' | group: ' + legend.textContent;
    } catch (e) {}
    return scrubPII(t.replace(/\s+/g, ' ').trim());
  }

  function describeField(el) {
    const tag = el.tagName.toLowerCase();
    const d = {
      label: fieldLabel(el),
      tag,
      type: el.type || (tag === 'select' ? 'select' : tag),
      name: scrubPII(el.getAttribute('name') || ''),
      selector: stableSelector(el),
      required: !!(el.required || el.getAttribute('aria-required') === 'true'),
    };
    if (tag === 'select') {
      d.options = [...el.options].map(o => scrubPII(o.text)).filter(Boolean).slice(0, 30);
    }
    if (el.type === 'radio' || el.type === 'checkbox') {
      d.value = scrubPII(el.value || '');
    }
    return d;
  }

  function pageSignals() {
    const html = document.documentElement.outerHTML.slice(0, 200000);
    const has = (re) => re.test(html);
    return {
      react: !!(document.querySelector('[data-reactroot], [data-reactid]') || window.__REACT_DEVTOOLS_GLOBAL_HOOK__),
      reactFiber: has(/__reactFiber\$|__reactProps/),
      jquery: typeof window.jQuery !== 'undefined' || typeof window.$ !== 'undefined',
      dijit: has(/dijit|dojo/),
      ember: has(/ember/),
      vue: has(/__vue__|data-v-/),
      angular: has(/ng-version|ng-app/),
      dataAutomationIds: has(/data-automation-id/),
      shadowHosts: document.querySelectorAll('*').length
        ? [...document.querySelectorAll('*')].filter(e => e.shadowRoot).length : 0,
      iframeHosts: [...document.querySelectorAll('iframe')].map(f => {
        try { return new URL(f.src).hostname; } catch (e) { return '(relative/empty)'; }
      }).filter((v, i, a) => a.indexOf(v) === i).slice(0, 10),
    };
  }

  function captureStepSnapshot(stepIndex) {
    const fields = [];
    document.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="image"]), textarea, select, [role="combobox"], [role="radiogroup"], [contenteditable="true"]'
    ).forEach(el => {
      if (!el.offsetParent) return;
      fields.push(describeField(el));
    });
    const buttons = [...document.querySelectorAll('button, input[type="submit"], input[type="button"], a.btn, a[role="button"]')]
      .filter(b => b.offsetParent)
      .map(b => ({
        text: scrubPII((b.textContent || b.value || '').trim().slice(0, 80)),
        kind: /submit|apply|send|finish/i.test(b.textContent || b.value || '') ? 'submit'
          : /next|continue|proceed/i.test(b.textContent || b.value || '') ? 'next'
          : /add\s+(another|more|experience|education|entry)/i.test(b.textContent || '') ? 'add-more'
          : /back|previous/i.test(b.textContent || b.value || '') ? 'back' : 'other',
      }))
      .filter((b, i, a) => b.text && a.findIndex(x => x.text === b.text && x.kind === b.kind) === i)
      .slice(0, 20);
    return {
      index: stepIndex,
      urlPath: window.location.pathname.slice(0, 200),
      fieldCount: fields.length,
      fields,
      buttons,
    };
  }

  function captureSiteTemplate(extraSteps) {
    const steps = extraSteps && extraSteps.length ? extraSteps : [captureStepSnapshot(0)];
    return {
      templateVersion: 1,
      siteName: window.location.hostname,
      capturedAt: Date.now(),
      urlPath: window.location.pathname.slice(0, 200),
      pageCount: steps.length,
      pages: steps,
      signals: pageSignals(),
      noPII: true,
      piiNote: 'Field values never captured; labels/options scrubbed of emails, phones, cards, SSNs.',
    };
  }

  // ── Multi-page capture session (floating bar) ──────────────────────────────

  let captureSteps = [];
  let captureBarEl = null;

  function startCaptureSession() {
    if (captureBarEl) captureBarEl.remove();
    captureSteps = [];
    captureBarEl = document.createElement('div');
    captureBarEl.id = 'vita-capture-bar';
    captureBarEl.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:999999;' +
      'background:#ffffff;color:#0f172a;border-top:3px solid #1e40af;border-radius:10px 10px 0 0;' +
      'box-shadow:0 -4px 24px rgba(15,23,42,.12);padding:12px 20px;display:flex;gap:10px;' +
      'align-items:center;justify-content:center;' +
      'font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:13px;';
    captureBarEl.innerHTML =
      `<span><strong>Template capture</strong> — <span id="vita-cap-count">0 steps</span>. Fill nothing; click Next on the site, then Snapshot each step.</span>` +
      `<button id="vita-cap-snap" style="padding:8px 16px;background:#1e40af;color:#fff;border:none;border-radius:10px;font-weight:700;cursor:pointer;">Snapshot this step</button>` +
      `<button id="vita-cap-done" style="padding:8px 16px;background:#0f172a;color:#fff;border:none;border-radius:10px;font-weight:700;cursor:pointer;">Finish &amp; export</button>` +
      `<button id="vita-cap-cancel" style="padding:8px 16px;background:transparent;color:inherit;border:1px solid #94a3b8;border-radius:10px;cursor:pointer;">Cancel</button>`;
    document.body.appendChild(captureBarEl);
    const update = () => {
      const c = document.getElementById('vita-cap-count');
      if (c) c.textContent = `${captureSteps.length} step${captureSteps.length === 1 ? '' : 's'}`;
    };
    document.getElementById('vita-cap-snap').addEventListener('click', () => {
      captureSteps.push(captureStepSnapshot(captureSteps.length));
      update();
    });
    document.getElementById('vita-cap-cancel').addEventListener('click', () => {
      captureBarEl.remove(); captureBarEl = null; captureSteps = [];
    });
    document.getElementById('vita-cap-done').addEventListener('click', async () => {
      if (captureSteps.length === 0) captureSteps.push(captureStepSnapshot(0));
      const tpl = captureSiteTemplate(captureSteps);
      captureBarEl.remove(); captureBarEl = null;
      await saveSiteTemplate(tpl);
      downloadTemplate(tpl);
    });
  }

  async function saveSiteTemplate(tpl) {
    const { siteTemplates = [] } = await chrome.storage.local.get(['siteTemplates']);
    tpl.id = 'tpl_' + Date.now().toString(36);
    siteTemplates.push(tpl);
    await chrome.storage.local.set({ siteTemplates });
    try {
      window.VITA_ANALYTICS?.track('template_captured', {
        site: window.location.hostname,
        pages: tpl.pageCount || 0,
        fields: (tpl.pages || []).reduce((n, p) => n + (p.fields || []).length, 0),
      });
    } catch (e) {}
    return tpl;
  }

  function downloadTemplate(tpl) {
    try {
      const blob = new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `site-template-${tpl.siteName.replace(/[^a-z0-9.-]/gi, '_')}-${tpl.pageCount}p.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {}
  }

  // ── Custom site rules (dev/AI-authored) ────────────────────────────────────
  // Stored in local.customSiteRules: [{id,name,hostSources[],fields,...}].
  // Compiled + merged ahead of detectATS at injection time.

  async function loadCustomSiteRules() {
    try {
      const { customSiteRules = [] } = await chrome.storage.local.get(['customSiteRules']);
      const compiled = [];
      for (const r of customSiteRules) {
        try {
          compiled.push({
            ...r,
            hostPatterns: (r.hostSources || []).map(s => new RegExp(s)),
            custom: true,
          });
        } catch (e) {}
      }
      window.VITA_CUSTOM_SITE_RULES = compiled;
      return compiled;
    } catch (e) { return []; }
  }

  Object.assign(window, {
    captureSiteTemplate, captureStepSnapshot, startCaptureSession, saveSiteTemplate,
    downloadTemplate, loadCustomSiteRules, scrubPII,
  });

  // Standalone trigger: popup "Capture site" injects only this file, then sends
  // {action:'capture'}. (When the full stack is injected, content-simple.js also
  // handles 'capture' — this listener is a no-conflict fallback.)
  try {
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (request && request.action === 'capture' && !window.__vitaContentScript) {
        try {
          startCaptureSession();
          sendResponse({ success: true, message: 'Capture session started' });
        } catch (e) {
          sendResponse({ success: false, error: e.message });
        }
        return true;
      }
      return undefined;
    });
  } catch (e) {}
})();
