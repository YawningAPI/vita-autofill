// Searchable resume / cover-letter picker (Plan B). Plain script, no imports.
// Works in the popup (enhances a native <select>, which stays the source of
// truth: a pick sets select.value and fires "change") and in the on-page panel
// (shadow root, items passed in directly).
//
//   VitaCvPicker.enhance(selectEl, { kind, getMeta, getSuggestions })
//   VitaCvPicker.create(container, { kind, items, value, suggestions, onPick })
//
// Top: suggestions for the current job (best match + 2 runners-up, with score).
// Search: fuzzy over file name, folder path and labels; tokens and
// abbreviations ("gsk swe" → GSK/Software_Engineer.pdf). Pinned + recent
// (last 5 used). Keyboard: ↑↓ move, Enter pick, Esc close.

(function () {
  if (window.VitaCvPicker) return;

  const STATE_KEY = 'cvPickerState';
  const ABBREV = {
    swe: 'software engineer', sde: 'software development engineer', se: 'software engineer',
    mle: 'machine learning engineer', ml: 'machine learning', ds: 'data scientist', da: 'data analyst',
    de: 'data engineer', pm: 'product manager', tpm: 'technical program manager', em: 'engineering manager',
    fe: 'frontend', be: 'backend', fs: 'full stack', qa: 'quality assurance', sre: 'site reliability engineer',
    ux: 'user experience', ui: 'user interface', ai: 'artificial intelligence', ba: 'business analyst',
  };
  const DATE_RE = /(20\d{2})[-_. ]?(0[1-9]|1[0-2])(?:[-_. ]?(0[1-9]|[12]\d|3[01]))?|(0[1-9]|1[0-2])[-_. ](20\d{2})/;
  const NOISE_WORDS = /^(resume|résumé|cv|curriculum|vitae|cover|letter|final|v\d+|copy|updated|new)$/i;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function norm(s) { return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, ''); }
  function words(s) { return norm(s).replace(/\.(pdf|docx?|rtf|txt)$/i, '').split(/[^a-z0-9]+|(?<=[a-z])(?=[0-9])/).filter(Boolean); }

  // "GSK/Software_Engineer_2024-03.pdf" → { company: 'GSK', role: 'Software Engineer', date: 'Mar 2024' }
  function describe(item) {
    const raw = String(item.name || '');
    const parts = raw.split('/');
    const leaf = parts.pop().replace(/\.(pdf|docx?|rtf|txt|odt|pages)$/i, '');
    const folder = parts.length ? parts[parts.length - 1] : '';
    let date = '';
    const dm = leaf.match(DATE_RE);
    if (dm) {
      const y = dm[1] || dm[5], m = dm[2] || dm[4];
      date = new Date(Number(y), Number(m) - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
    } else if (item.date || item.uploadDate || item.lastModified) {
      try { date = new Date(item.date || item.uploadDate || item.lastModified).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }); } catch (e) {}
    }
    const toks = leaf.replace(DATE_RE, ' ').split(/[_\-\s.]+/).filter(t => t && !NOISE_WORDS.test(t));
    let company = folder, role = '';
    if (company) role = toks.join(' ');
    else if (toks.length > 1) { company = toks[0]; role = toks.slice(1).join(' '); }
    else company = toks[0] || leaf;
    const pretty = s => s.replace(/\b([a-z])/g, (m, c) => c.toUpperCase());
    return { company: company.length <= 4 ? company.toUpperCase() : pretty(company), role: pretty(role), date };
  }

  // ── Fuzzy search ───────────────────────────────────────────────────────────
  // Per query token: exact word 3, word prefix 2.5, substring 2, initials /
  // abbreviation 2, ordered subsequence 1. Every token must hit something.
  function tokenScore(tok, hayWords, hay) {
    let best = 0;
    for (const w of hayWords) {
      if (w === tok) return 3;
      if (w.startsWith(tok)) best = Math.max(best, 2.5);
    }
    if (best) return best;
    if (hay.includes(tok)) return 2;
    const initials = hayWords.map(w => w[0]).join('');
    if (tok.length >= 2 && initials.includes(tok)) return 2;
    const ab = ABBREV[tok];
    if (ab && ab.split(' ').every(a => hayWords.some(w => w.startsWith(a.slice(0, 4))))) return 2;
    // Subsequence over the compacted haystack, chunks must start words.
    let i = 0;
    for (const ch of hay.replace(/[^a-z0-9]/g, '')) { if (ch === tok[i]) i++; if (i === tok.length) break; }
    return i === tok.length && tok.length >= 3 ? 1 : 0;
  }

  function searchScore(query, item) {
    const qToks = words(query);
    if (!qToks.length) return 1;
    const hayText = [item.name, item.path, (item.labels || []).join(' ')].filter(Boolean).join(' ');
    const hayWords = words(hayText);
    const hay = norm(hayText);
    let total = 0;
    for (const t of qToks) {
      const s = tokenScore(t, hayWords, hay);
      if (!s) return 0;
      total += s;
    }
    return total;
  }

  // Character positions of the query in text, for <mark> highlighting.
  function highlight(text, query) {
    const t = String(text || '');
    const qToks = words(query);
    if (!qToks.length) return esc(t);
    const lower = norm(t);
    const marks = new Array(t.length).fill(false);
    for (const q of qToks) {
      let at = lower.indexOf(q);
      if (at >= 0) { for (let k = at; k < at + q.length; k++) marks[k] = true; continue; }
      // initials / subsequence: mark word starts that spell the token
      let qi = 0;
      for (let k = 0; k < t.length && qi < q.length; k++) {
        const boundary = k === 0 || /[^a-z0-9]/i.test(t[k - 1]) || (/[a-z]/.test(t[k - 1]) && /[A-Z]/.test(t[k]));
        if (lower[k] === q[qi] && (boundary || qi > 0 && marks[k - 1])) { marks[k] = true; qi++; }
      }
    }
    let out = '', open = false;
    for (let k = 0; k < t.length; k++) {
      if (marks[k] && !open) { out += '<mark>'; open = true; }
      if (!marks[k] && open) { out += '</mark>'; open = false; }
      out += esc(t[k]);
    }
    return out + (open ? '</mark>' : '');
  }

  // ── Recent / pinned (chrome.storage.local) ─────────────────────────────────
  async function loadState() {
    try { return (await chrome.storage.local.get([STATE_KEY]))[STATE_KEY] || { recent: {}, pinned: {} }; }
    catch (e) { return { recent: {}, pinned: {} }; }
  }
  async function saveState(st) { try { await chrome.storage.local.set({ [STATE_KEY]: st }); } catch (e) {} }
  async function noteRecent(kind, id) {
    if (!id || id.startsWith('__')) return;
    const st = await loadState();
    st.recent = st.recent || {};
    st.recent[kind] = [id].concat((st.recent[kind] || []).filter(x => x !== id)).slice(0, 5);
    await saveState(st);
  }
  async function togglePin(kind, id) {
    const st = await loadState();
    st.pinned = st.pinned || {};
    const list = st.pinned[kind] || [];
    st.pinned[kind] = list.includes(id) ? list.filter(x => x !== id) : [id].concat(list).slice(0, 10);
    await saveState(st);
    return st;
  }

  // ── Styles (once per document / shadow root) ───────────────────────────────
  const CSS = `
    .vcp { position: relative; font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .vcp-trigger { width: 100%; display: flex; align-items: center; gap: 8px; text-align: left; cursor: pointer;
      padding: 7px 10px; border-radius: 8px; border: 1px solid var(--vcp-border, #d0d7e2); background: var(--vcp-bg, #fff); color: var(--vcp-text, #0f172a); font: inherit; }
    .vcp-trigger:focus-visible { outline: 2px solid var(--vcp-accent, #2563eb); outline-offset: 1px; }
    .vcp-trigger .vcp-t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vcp-trigger .vcp-caret { color: var(--vcp-sub, #64748b); font-size: 10px; }
    .vcp-pop { position: absolute; left: 0; right: 0; top: calc(100% + 4px); z-index: 50; background: var(--vcp-bg, #fff); color: var(--vcp-text, #0f172a);
      border: 1px solid var(--vcp-border, #d0d7e2); border-radius: 10px; box-shadow: 0 10px 28px rgba(15,23,42,.18); padding: 6px; }
    .vcp-pop[hidden] { display: none; }
    .vcp-search { width: 100%; box-sizing: border-box; padding: 7px 9px; border-radius: 7px; border: 1px solid var(--vcp-border, #d0d7e2);
      background: var(--vcp-soft, #f8fafc); color: inherit; font: inherit; margin-bottom: 4px; }
    .vcp-list { max-height: 220px; overflow-y: auto; margin: 0; padding: 0; list-style: none; }
    .vcp-sec { font-size: 10.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--vcp-sub, #64748b); padding: 6px 8px 2px; }
    .vcp-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 7px; cursor: pointer; }
    .vcp-row[aria-selected="true"] { background: var(--vcp-hover, #e8effc); }
    .vcp-row.vcp-cur .vcp-main::after { content: " ✓"; color: var(--vcp-accent, #2563eb); }
    .vcp-main { flex: 1; min-width: 0; }
    .vcp-l1 { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vcp-l2 { font-size: 11.5px; color: var(--vcp-sub, #64748b); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vcp-score { font-size: 11px; font-weight: 700; color: var(--vcp-accent, #2563eb); white-space: nowrap; }
    .vcp-pin { border: 0; background: transparent; cursor: pointer; color: var(--vcp-sub, #94a3b8); font-size: 13px; padding: 2px 4px; border-radius: 5px; }
    .vcp-pin.on { color: #d97706; }
    .vcp-empty { padding: 10px 8px; color: var(--vcp-sub, #64748b); font-size: 12px; }
    .vcp mark { background: rgba(250, 204, 21, .45); color: inherit; border-radius: 2px; padding: 0; }
  `;
  function ensureStyles(rootNode) {
    const target = rootNode && rootNode.host ? rootNode : document.head;
    if (!target || (target.querySelector && target.querySelector('style[data-vcp]'))) return;
    const st = document.createElement('style');
    st.setAttribute('data-vcp', '1');
    st.textContent = CSS;
    target.appendChild(st);
  }

  let seq = 0;

  /**
   * Mount a picker into container.
   * opts: { kind, items: [{id, name, path?, labels?, date?, special?}], value,
   *         suggestions: [{id, score}], placeholder, onPick(id) }
   * Items with special:true (e.g. "__auto") are listed first and never pinned.
   * Returns { update(opts), open(), close(), destroy(), el }.
   */
  function create(container, opts) {
    let o = Object.assign({ kind: 'cv', items: [], suggestions: [], placeholder: 'Choose a file' }, opts);
    let st = { recent: {}, pinned: {} };
    let query = '';
    let active = 0;
    let rows = [];
    const id = `vcp-${++seq}`;
    ensureStyles(container.getRootNode ? container.getRootNode() : document);

    const el = document.createElement('div');
    el.className = 'vcp';
    el.innerHTML = `<button type="button" class="vcp-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}-list">
        <span class="vcp-t"></span><span class="vcp-caret">▼</span></button>
      <div class="vcp-pop" hidden>
        <input class="vcp-search" type="text" placeholder="Search by company, role, folder…" aria-label="Search files"
          role="combobox" aria-expanded="true" aria-controls="${id}-list" aria-autocomplete="list" autocomplete="off" spellcheck="false">
        <ul class="vcp-list" id="${id}-list" role="listbox"></ul>
      </div>`;
    container.appendChild(el);
    const trigger = el.querySelector('.vcp-trigger');
    const pop = el.querySelector('.vcp-pop');
    const search = el.querySelector('.vcp-search');
    const list = el.querySelector('.vcp-list');

    const byId = i => o.items.find(x => x.id === i);

    function renderTrigger() {
      const cur = byId(o.value);
      if (!cur) { trigger.querySelector('.vcp-t').textContent = o.placeholder; return; }
      if (cur.special) { trigger.querySelector('.vcp-t').textContent = cur.name; trigger.title = cur.name; return; }
      const d = describe(cur);
      trigger.querySelector('.vcp-t').textContent = [d.company, d.role].filter(Boolean).join(' · ') || cur.name;
      trigger.title = cur.name;
    }

    function rowHtml(item, idx, score) {
      const d = item.special ? null : describe(item);
      const l1 = item.special ? esc(item.name) : highlight([d.company, d.role].filter(Boolean).join(' · ') || item.name, query);
      const l2 = item.special ? esc(item.sub || '') : [highlight(item.name, query), d.date ? esc(d.date) : '', (item.labels || []).length ? esc(item.labels.join(', ')) : '']
        .filter(Boolean).join(' · ');
      const pinned = ((st.pinned || {})[o.kind] || []).includes(item.id);
      return `<li class="vcp-row${item.id === o.value ? ' vcp-cur' : ''}" role="option" id="${id}-o${idx}" data-id="${esc(item.id)}" aria-selected="false">
        <div class="vcp-main"><div class="vcp-l1">${l1}</div>${l2 ? `<div class="vcp-l2">${l2}</div>` : ''}</div>
        ${score != null ? `<span class="vcp-score">${Math.round(score)}%</span>` : ''}
        ${item.special ? '' : `<button type="button" class="vcp-pin${pinned ? ' on' : ''}" data-pin="${esc(item.id)}" tabindex="-1" title="${pinned ? 'Unpin' : 'Pin'}" aria-label="${pinned ? 'Unpin' : 'Pin'}">${pinned ? '★' : '☆'}</button>`}
      </li>`;
    }

    function renderList() {
      rows = [];
      let html = '';
      const section = (title, entries) => {
        if (!entries.length) return;
        html += `<li class="vcp-sec" role="presentation">${esc(title)}</li>`;
        for (const [item, score] of entries) { html += rowHtml(item, rows.length, score); rows.push(item.id); }
      };
      const real = o.items.filter(x => !x.special);
      if (query.trim()) {
        const hits = real.map(x => [x, searchScore(query, x)]).filter(([, s]) => s > 0)
          .sort((a, b) => b[1] - a[1] || String(a[0].name).localeCompare(String(b[0].name)));
        section(`Results (${hits.length})`, hits.map(([x]) => [x, null]));
      } else {
        const special = o.items.filter(x => x.special);
        if (special.length) section('Automatic', special.map(x => [x, null]));
        const sug = (o.suggestions || []).map(s => [byId(s.id), s.score]).filter(([x]) => x).slice(0, 3);
        section('Suggested for this job', sug);
        const shown = new Set(sug.map(([x]) => x.id));
        const pinned = ((st.pinned || {})[o.kind] || []).map(byId).filter(x => x && !shown.has(x.id));
        pinned.forEach(x => shown.add(x.id));
        section('Pinned', pinned.map(x => [x, null]));
        const recent = ((st.recent || {})[o.kind] || []).map(byId).filter(x => x && !shown.has(x.id)).slice(0, 5);
        recent.forEach(x => shown.add(x.id));
        section('Recent', recent.map(x => [x, null]));
        section('All files', real.filter(x => !shown.has(x.id)).map(x => [x, null]));
      }
      list.innerHTML = html || `<li class="vcp-empty">No files match “${esc(query)}”.</li>`;
      active = Math.min(active, Math.max(0, rows.length - 1));
      paintActive();
    }

    function paintActive() {
      list.querySelectorAll('.vcp-row').forEach((r, i) => r.setAttribute('aria-selected', i === active ? 'true' : 'false'));
      const cur = list.querySelector(`#${id}-o${active}`);
      if (cur) { search.setAttribute('aria-activedescendant', cur.id); try { cur.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
    }

    async function pick(itemId) {
      if (!itemId) return;
      o.value = itemId;
      renderTrigger();
      close();
      noteRecent(o.kind, itemId);
      if (typeof o.onPick === 'function') o.onPick(itemId);
    }

    function openPop() {
      pop.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      query = ''; search.value = '';
      active = 0;
      renderList();
      loadState().then(s => { st = s; if (!pop.hidden) renderList(); });
      setTimeout(() => search.focus(), 0);
    }
    function close() {
      pop.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
    }

    trigger.addEventListener('click', () => (pop.hidden ? openPop() : close()));
    search.addEventListener('input', () => { query = search.value; active = 0; renderList(); });
    search.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(rows.length - 1, active + 1); paintActive(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); paintActive(); }
      else if (e.key === 'Enter') { e.preventDefault(); pick(rows[active]); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); trigger.focus(); }
    });
    list.addEventListener('mousedown', e => e.preventDefault()); // keep focus in search
    list.addEventListener('click', async e => {
      const pin = e.target.closest('[data-pin]');
      if (pin) { st = await togglePin(o.kind, pin.dataset.pin); renderList(); return; }
      const row = e.target.closest('.vcp-row');
      if (row) pick(row.dataset.id);
    });
    list.addEventListener('mousemove', e => {
      const row = e.target.closest('.vcp-row');
      if (!row) return;
      const i = rows.indexOf(row.dataset.id);
      if (i >= 0 && i !== active) { active = i; paintActive(); }
    });
    const outside = e => { if (!pop.hidden && !e.composedPath().includes(el)) close(); };
    document.addEventListener('mousedown', outside, true);

    renderTrigger();
    loadState().then(s => { st = s; });

    return {
      el,
      update(next) { o = Object.assign(o, next || {}); renderTrigger(); if (!pop.hidden) renderList(); },
      open: openPop,
      close,
      destroy() { document.removeEventListener('mousedown', outside, true); el.remove(); },
    };
  }

  /**
   * Replace a native <select> with a picker (the select stays, hidden, as the
   * source of truth). Rebuilds when the select's options change.
   * opts: { kind, getMeta(id) → library entry, getSuggestions() → [{id, score}] }
   */
  function enhance(select, opts) {
    if (!select || select.dataset.vcp) return null;
    select.dataset.vcp = '1';
    const o = opts || {};
    const holder = document.createElement('div');
    select.insertAdjacentElement('afterend', holder);
    select.style.display = 'none';
    const itemsFromSelect = () => [...select.options].filter(op => op.value).map(op => {
      const meta = (o.getMeta && o.getMeta(op.value)) || {};
      if (op.value.startsWith('__')) return { id: op.value, name: op.textContent, special: true };
      return { id: op.value, name: meta.name || op.textContent, labels: meta.labels || [], date: meta.uploadDate || meta.lastModified, path: meta.path || '' };
    });
    const emptyText = () => { const op = [...select.options].find(x => !x.value); return op ? op.textContent : 'Choose a file'; };
    const picker = create(holder, {
      kind: o.kind || 'cv',
      items: itemsFromSelect(),
      value: select.value,
      placeholder: emptyText(),
      suggestions: (o.getSuggestions && o.getSuggestions()) || [],
      onPick(idv) {
        select.value = idv;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      },
    });
    const refresh = () => picker.update({ items: itemsFromSelect(), value: select.value, placeholder: emptyText(),
      suggestions: (o.getSuggestions && o.getSuggestions()) || [] });
    new MutationObserver(refresh).observe(select, { childList: true, subtree: true, attributes: true, characterData: true });
    select.addEventListener('change', () => picker.update({ value: select.value }));
    picker.refresh = refresh;
    return picker;
  }

  window.VitaCvPicker = { create, enhance, describe, searchScore, highlight, noteRecent };
})();
