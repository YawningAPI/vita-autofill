// On-page side panel (Simplify-style): status, progress, chosen documents,
// questions that need you, recent activity, and the Submit review step.
// Plain script, no imports; loaded before content-simple.js. Renders inside a
// shadow root so page CSS can't touch it. Docks right; docks left when the
// Simplify Jobs panel is on the page so the two never overlap.

(function () {
  if (window.__vitaPanel) return;
  window.__vitaPanel = true;

  const HOST_ID = 'vita-panel-host';
  const WIDTH = 320;
  const GAP = 16;

  let host = null, root = null, els = {};
  let side = 'right';
  let collapsed = false;
  let stopHandler = null;
  let skipHandler = null;
  let reviewResolve = null;
  let docPickHandler = null;
  const docPickers = {};
  let simplifyObserver = null;
  const state = { status: 'Starting…', kind: 'info', filled: 0, total: 0, remaining: 0, docs: null, choices: null, needs: [], activity: [], report: [], showDetails: false };

  function palette() {
    const s = typeof surface === 'function' ? surface() : { bg: '#ffffff', text: '#0f172a', sub: '#475569', border: '#e2e8f0' };
    const c = k => (typeof statusColor === 'function' ? statusColor(k) : { ok: '#1e40af', warn: '#b45309', err: '#dc2626', info: '#1e3a8a', muted: '#64748b' }[k]);
    const dark = typeof getTheme === 'function' && getTheme() === 'dark';
    return { ...s, ok: c('ok'), warn: c('warn'), err: c('err'), info: c('info'), muted: c('muted'), soft: dark ? '#1e293b' : '#f8fafc' };
  }

  // Simplify mounts `.simplify-jobs-shadow-root` and reserves page space on
  // the right; either signal moves Vita to the left edge.
  function simplifyPresent() {
    return !!document.querySelector('.simplify-jobs-shadow-root, #simplify-jobs-page-space, .simplify-jobs-page-space, [id^="simplify-jobs"]');
  }

  function placeSide() {
    const next = simplifyPresent() ? 'left' : 'right';
    if (next === side && host) return;
    side = next;
    if (host) applyPosition();
  }

  function applyPosition() {
    host.style.left = side === 'left' ? GAP + 'px' : '';
    host.style.right = side === 'right' ? GAP + 'px' : '';
  }

  function css(p) {
    return `
      :host { all: initial; }
      * { box-sizing: border-box; }
      .panel {
        width: ${WIDTH}px; max-height: calc(100vh - ${GAP * 2}px); display: flex; flex-direction: column;
        background: ${p.bg}; color: ${p.text}; border: 1px solid ${p.border}; border-radius: 14px;
        box-shadow: 0 12px 32px rgba(15, 23, 42, .18), 0 2px 6px rgba(15, 23, 42, .08);
        font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; overflow: hidden;
      }
      .head { display: flex; align-items: center; gap: 8px; padding: 12px 12px 12px 14px; border-bottom: 1px solid ${p.border}; }
      .brand { font-weight: 700; font-size: 14px; letter-spacing: -.01em; }
      .pill { margin-left: auto; font-size: 11px; font-weight: 600; padding: 3px 8px; border-radius: 999px; background: ${p.soft}; color: ${p.sub}; }
      .pill.ok { color: ${p.ok}; } .pill.warn { color: ${p.warn}; } .pill.err { color: ${p.err}; }
      .pill.info, .pill.running { background: rgba(34, 197, 94, 0.14); color: #16a34a; border: 1px solid rgba(34, 197, 94, 0.28); }
      .icon-btn { border: none; background: transparent; color: ${p.sub}; cursor: pointer; width: 26px; height: 26px; border-radius: 6px; font-size: 16px; line-height: 1; }
      .icon-btn:hover { background: ${p.soft}; color: ${p.text}; }
      .body { padding: 12px 14px; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; }
      .eyebrow { font-size: 10.5px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: ${p.sub}; margin: 0 0 6px; }
      .status { font-weight: 600; }
      .bar { height: 6px; border-radius: 4px; background: ${p.border}; overflow: hidden; margin: 8px 0 6px; }
      .bar > i { display: block; height: 100%; background: ${p.ok}; width: 0; transition: width .35s; }
      .counts { font-size: 12px; color: ${p.sub}; }
      .doc { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 8px 10px; border: 1px solid ${p.border}; border-radius: 10px; margin-bottom: 6px; }
      .doc > div { min-width: 0; flex: 1; }
      .doc-kind { font-size: 11px; color: ${p.sub}; }
      .doc-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .doc-tag { font-size: 11px; font-weight: 600; white-space: nowrap; flex-shrink: 0; }
      .doc-tag.ok { color: ${p.ok}; } .doc-tag.warn { color: ${p.warn}; } .doc-tag.muted { color: ${p.muted}; }
      .needs li { margin: 0 0 4px; font-size: 12px; }
      ul { margin: 0; padding-left: 16px; }
      .activity { font-size: 11.5px; color: ${p.sub}; display: flex; flex-direction: column; gap: 3px; }
      .activity div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .foot { display: flex; gap: 8px; padding: 12px 14px; border-top: 1px solid ${p.border}; }
      .btn { flex: 1; border-radius: 8px; padding: 8px 10px; font: 600 12.5px/1 inherit; font-family: inherit; cursor: pointer; border: 1px solid ${p.border}; background: transparent; color: ${p.text}; }
      .btn.primary { background: ${p.ok}; border-color: ${p.ok}; color: #fff; }
      .btn:hover { filter: brightness(.96); }
      .tab {
        display: flex; align-items: center; gap: 8px; padding: 8px 12px; cursor: pointer;
        background: ${p.bg}; color: ${p.text}; border: 1px solid ${p.border}; border-radius: 999px;
        box-shadow: 0 6px 18px rgba(15, 23, 42, .16); font: 600 12.5px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: ${p.ok}; }
      .hidden { display: none !important; }
      .doc-change { border: 0; background: transparent; color: ${p.ok}; font: 600 11px/1 inherit; font-family: inherit; cursor: pointer; padding: 2px 0 0; }
      .doc-pick { margin: -2px 0 8px; }
      .vcp { --vcp-bg: ${p.bg}; --vcp-text: ${p.text}; --vcp-border: ${p.border}; --vcp-sub: ${p.sub}; --vcp-soft: ${p.soft}; --vcp-accent: ${p.ok}; --vcp-hover: ${p.soft}; }
      .det-toggle { border: 0; background: transparent; color: ${p.sub}; font: 600 11px/1 inherit; font-family: inherit; cursor: pointer; padding: 0; }
      .det { width: 100%; border-collapse: collapse; font-size: 11px; margin-top: 6px; table-layout: fixed; }
      .det td { padding: 3px 4px; border-top: 1px solid ${p.border}; vertical-align: top; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .det td:first-child { width: 46%; }
      .det .st-filled { color: ${p.ok}; } .det .st-failed, .det .st-pending { color: ${p.warn}; } .det .st-skipped, .det .st-left { color: ${p.muted}; }
    `;
  }

  const LOGO = `<svg width="20" height="20" viewBox="0 0 128 128" aria-hidden="true"><rect width="128" height="128" rx="28" fill="#0f172a"/><path d="M34 36 L64 92 L94 36" fill="none" stroke="#fff" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/><circle cx="94" cy="36" r="7" fill="#93c5fd"/></svg>`;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function mount() {
    if (host && document.documentElement.contains(host)) return;
    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = `position:fixed;top:${GAP}px;z-index:2147483646;`;
    root = host.attachShadow({ mode: 'open' });
    placeSide();
    applyPosition();
    root.innerHTML = `<style>${css(palette())}</style>
      <div class="tab hidden" data-el="tab">${LOGO}<span data-el="tabText">Vita</span><span class="dot"></span></div>
      <section class="panel" data-el="panel" role="complementary" aria-label="Vita autofill">
        <div class="head">${LOGO}<span class="brand">Vita</span>
          <span class="pill" data-el="pill">Autofill</span>
          <button class="icon-btn" data-act="collapse" title="Minimize" aria-label="Minimize">–</button>
          <button class="icon-btn" data-act="close" title="Close" aria-label="Close">×</button>
        </div>
        <div class="body">
          <div>
            <div class="status" data-el="status"></div>
            <div class="bar"><i data-el="bar"></i></div>
            <div class="counts" data-el="counts"></div>
          </div>
          <div data-el="docsWrap"><p class="eyebrow">Documents</p><div data-el="docs"></div></div>
          <div data-el="needsWrap" class="hidden"><p class="eyebrow">Needs your input</p><ul class="needs" data-el="needs"></ul></div>
          <div data-el="detWrap" class="hidden"><button class="det-toggle" data-act="details" aria-expanded="false" data-el="detBtn">Details ▸</button><div data-el="det" class="hidden"></div></div>
          <div data-el="actWrap" class="hidden"><p class="eyebrow">Activity</p><div class="activity" data-el="activity"></div></div>
        </div>
        <div class="foot" data-el="foot"></div>
      </section>`;
    root.querySelectorAll('[data-el]').forEach(e => { els[e.dataset.el] = e; });
    root.addEventListener('click', onClick);
    document.documentElement.appendChild(host);
    // Simplify may mount after us: keep checking briefly.
    try {
      simplifyObserver?.disconnect();
      simplifyObserver = new MutationObserver(placeSide);
      simplifyObserver.observe(document.documentElement, { childList: true, subtree: false, attributes: true, attributeFilter: ['class', 'style'] });
      document.body && simplifyObserver.observe(document.body, { childList: true, attributes: true, attributeFilter: ['class', 'style'] });
      setTimeout(() => simplifyObserver?.disconnect(), 20000);
    } catch (e) {}
  }

  function onClick(e) {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (e.target.closest('[data-el="tab"]')) { setCollapsed(false); return; }
    if (act === 'collapse') setCollapsed(true);
    else if (act === 'close') { if (reviewResolve) finishReview(false); close(); }
    else if (act === 'stop') { if (typeof stopHandler === 'function') stopHandler(); }
    else if (act === 'skip') { if (reviewResolve) finishReview('skip'); else if (typeof skipHandler === 'function') skipHandler(); }
    else if (act === 'submit') finishReview(true);
    else if (act === 'change') toggleDocPicker(e.target.closest('[data-kind]').dataset.kind);
    else if (act === 'details') { state.showDetails = !state.showDetails; renderReport(); }
    else if (act === 'manual') finishReview(false);
  }

  function setCollapsed(v) {
    collapsed = v;
    els.panel.classList.toggle('hidden', v);
    els.tab.classList.toggle('hidden', !v);
    renderTab();
  }

  function renderTab() {
    if (!els.tabText) return;
    els.tabText.textContent = state.total ? `Vita · ${state.filled}/${state.total}` : 'Vita';
  }

  function renderStatus() {
    if (!root) return;
    els.status.textContent = state.status;
    els.pill.textContent = { ok: 'Done', warn: 'Review', err: 'Stopped', info: 'Filling' }[state.kind] || 'Filling';
    els.pill.className = 'pill ' + (state.kind || 'info');
    const pct = state.total ? Math.min(100, Math.round((state.filled / state.total) * 100)) : 0;
    els.bar.style.width = pct + '%';
    els.counts.textContent = state.total
      ? `${state.filled} filled · ${state.remaining} left · ${state.total} fields`
      : (state.filled ? `${state.filled} filled` : '');
    renderTab();
  }

  function docRow(kind, label, d) {
    if (!d) return '';
    const tagClass = d.tone || 'muted';
    const canChange = !!(state.choices && state.choices[kind] && state.choices[kind].items.length && window.VitaCvPicker);
    return `<div class="doc" data-kind="${kind}"><div><div class="doc-kind">${esc(label)}</div><div class="doc-name" title="${esc(d.name)}">${esc(d.name)}</div>
      ${canChange ? `<button class="doc-change" data-act="change" aria-expanded="false">Change</button>` : ''}</div>
      <span class="doc-tag ${tagClass}">${esc(d.tag || '')}</span></div><div class="doc-pick hidden" data-pick="${kind}"></div>`;
  }

  function renderDocs() {
    if (!root) return;
    const d = state.docs;
    els.docsWrap.classList.toggle('hidden', !d);
    if (!d) return;
    Object.keys(docPickers).forEach(k => { try { docPickers[k].destroy(); } catch (e) {} delete docPickers[k]; });
    els.docs.innerHTML = docRow('resume', 'Resume', d.resume) + docRow('coverLetter', 'Cover letter', d.coverLetter);
  }

  // Searchable picker under a doc row (cv-picker.js), to switch mid-fill.
  function toggleDocPicker(kind) {
    const box = root && root.querySelector(`[data-pick="${kind}"]`);
    const btn = root && root.querySelector(`[data-kind="${kind}"] .doc-change`);
    if (!box || !state.choices || !state.choices[kind]) return;
    const show = box.classList.contains('hidden');
    box.classList.toggle('hidden', !show);
    if (btn) btn.setAttribute('aria-expanded', String(show));
    if (!show) return;
    const c = state.choices[kind];
    if (!docPickers[kind]) {
      docPickers[kind] = window.VitaCvPicker.create(box, {
        kind: kind === 'resume' ? 'cv' : 'cl', items: c.items, value: c.value, suggestions: c.suggestions || [],
        placeholder: 'Choose a file',
        onPick(id) {
          box.classList.add('hidden');
          if (btn) btn.setAttribute('aria-expanded', 'false');
          if (typeof docPickHandler === 'function') docPickHandler(kind, id);
        },
      });
    }
    docPickers[kind].open();
  }

  // Per-field debug view (behind "Details"): label read, key, source, reason.
  function renderReport() {
    if (!root) return;
    const rows = state.report || [];
    els.detWrap.classList.toggle('hidden', !rows.length);
    els.det.classList.toggle('hidden', !state.showDetails);
    els.detBtn.textContent = `Details (${rows.length} fields) ${state.showDetails ? '▾' : '▸'}`;
    els.detBtn.setAttribute('aria-expanded', String(!!state.showDetails));
    if (!state.showDetails) return;
    const order = { failed: 0, pending: 1, skipped: 2, left: 3, filled: 4 };
    const sorted = rows.slice().sort((a, b) => (order[a.status] ?? 5) - (order[b.status] ?? 5));
    els.det.innerHTML = `<table class="det"><tbody>${sorted.slice(0, 80).map(r =>
      `<tr title="${esc(`${r.label} — ${r.key || '?'} · ${r.source || ''} ${r.reason || ''}`)}"><td>${esc(r.label || '(no label)')}</td>` +
      `<td>${esc(r.key || '')}</td><td class="st-${esc(r.status)}">${esc(r.status === 'filled' ? (r.source || 'filled') : (r.reason || r.status))}</td></tr>`).join('')}</tbody></table>`;
  }

  function renderNeeds() {
    if (!root) return;
    els.needsWrap.classList.toggle('hidden', !state.needs.length);
    els.needs.innerHTML = state.needs.slice(0, 6).map(n => `<li>${esc(n)}</li>`).join('') +
      (state.needs.length > 6 ? `<li>…and ${state.needs.length - 6} more</li>` : '');
  }

  function renderActivity() {
    if (!root) return;
    els.actWrap.classList.toggle('hidden', !state.activity.length);
    els.activity.innerHTML = state.activity.slice(-4).map(a => `<div title="${esc(a)}">${esc(a)}</div>`).join('');
  }

  function renderFoot(mode) {
    if (!root) return;
    if (mode === 'review') {
      els.foot.innerHTML = `<button class="btn primary" data-act="submit">Submit application</button><button class="btn" data-act="manual">I'll submit</button><button class="btn" data-act="skip" title="Skip this application">Skip</button>`;
    } else if (mode === 'running') {
      els.foot.innerHTML = `<button class="btn" data-act="skip" title="Skip current field / step">Skip</button><button class="btn" data-act="stop">Stop</button>`;
    } else {
      els.foot.innerHTML = `<button class="btn" data-act="close">Close</button>`;
    }
  }

  function finishReview(go) {
    const r = reviewResolve;
    reviewResolve = null;
    renderFoot(go ? 'running' : 'idle');
    if (r) r(go);
  }

  // ── Public API ───────────────────────────────────────────────────────────
  function open() {
    mount();
    state.activity = [];
    state.needs = [];
    state.docs = null;
    state.choices = null;
    state.report = [];
    state.filled = state.total = state.remaining = 0;
    status('Starting autofill…', 'info');
    renderDocs(); renderNeeds(); renderActivity(); renderReport();
    renderFoot('running');
    setCollapsed(false);
  }

  function close() {
    try { simplifyObserver?.disconnect(); } catch (e) {}
    host?.remove();
    host = root = null;
    els = {};
  }

  function status(text, kind) {
    state.status = text;
    if (kind) state.kind = kind;
    renderStatus();
  }

  function progress(filled, total, remaining) {
    state.filled = filled;
    state.total = total;
    state.remaining = remaining == null ? Math.max(0, total - filled) : remaining;
    renderStatus();
  }

  // docs: { resume: {name, tag, tone}|null, coverLetter: {...}|null }
  function docs(d) { state.docs = d; renderDocs(); }

  function needs(labels) { state.needs = (labels || []).filter(Boolean); renderNeeds(); }

  // choices: { resume: { items, value, suggestions }, coverLetter: {...} }
  function docChoices(c) { state.choices = c; renderDocs(); }
  function onDocPick(fn) { docPickHandler = fn; }
  function report(rows) { state.report = Array.isArray(rows) ? rows : []; renderReport(); }

  function activity(msg) {
    const m = String(msg || '').trim();
    if (!m) return;
    state.activity.push(m.slice(0, 140));
    if (state.activity.length > 20) state.activity.shift();
    renderActivity();
  }

  // Review step: resolves true (Submit) / false (user submits). Auto-false
  // after 5 minutes so a forgotten tab never sits on a pending promise.
  function review(text) {
    mount();
    setCollapsed(false);
    status(text, 'warn');
    renderFoot('review');
    return new Promise(resolve => {
      reviewResolve = resolve;
      setTimeout(() => { if (reviewResolve === resolve) finishReview(false); }, 5 * 60 * 1000);
    });
  }

  function done(text, kind) {
    if (state.kind === 'err' && (kind || 'ok') !== 'err') return; // keep "Stopped" visible
    status(text, kind || 'ok');
    renderFoot('idle');
  }

  function onStop(fn) { stopHandler = fn; }
  function onSkip(fn) { skipHandler = fn; }

  window.vitaPanel = { open, close, status, progress, docs, docChoices, onDocPick, report, needs, activity, review, done, onStop, onSkip, isOpen: () => !!host };
})();
