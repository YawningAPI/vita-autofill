// Site overrides — manual corrections the user made on a site's form,
// remembered per page key (formatKeyForPage) and replayed on later runs.
// Plain script; loaded in content scripts (before content-simple.js) and in
// fullpage.html for the management UI. Storage: chrome.storage.local.siteOverrides
//
// { "boards.greenhouse.io/acme": [{ key, label, section, occurrence, nameAttr,
//   idAttr, type, value, optionText, skip, createdAt, updatedAt, lastUsed }] }
(function () {
  if (window.VitaSiteOverrides) return;

  const KEY = 'siteOverrides';
  const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

  function keyFor(e) {
    const label = norm(e && e.label);
    const section = norm(e && e.section);
    const occ = Number(e && e.occurrence) || 1;
    if (label) return `${label}|${section}|${occ}`;
    if (e && e.nameAttr) return `name:${e.nameAttr}`;
    if (e && e.idAttr) return `id:${e.idAttr}`;
    return '';
  }

  async function loadAll() {
    const { siteOverrides } = await chrome.storage.local.get([KEY]);
    return (siteOverrides && typeof siteOverrides === 'object' && !Array.isArray(siteOverrides)) ? siteOverrides : {};
  }

  async function saveAll(all) {
    await chrome.storage.local.set({ [KEY]: all });
  }

  async function get(pageKey) {
    const all = await loadAll();
    const list = all[pageKey];
    return Array.isArray(list) ? list.slice() : [];
  }

  async function upsert(pageKey, entry) {
    if (!pageKey || !entry) return null;
    const key = entry.key || keyFor(entry);
    if (!key) return null;
    const all = await loadAll();
    const list = Array.isArray(all[pageKey]) ? all[pageKey] : [];
    const now = Date.now();
    const idx = list.findIndex(e => e.key === key);
    const row = {
      key,
      label: String(entry.label || '').slice(0, 300),
      section: String(entry.section || '').slice(0, 100),
      occurrence: Number(entry.occurrence) || 1,
      nameAttr: String(entry.nameAttr || '').slice(0, 80),
      idAttr: String(entry.idAttr || '').slice(0, 80),
      type: String(entry.type || 'text').slice(0, 24),
      value: entry.skip ? '' : String(entry.value == null ? '' : entry.value).slice(0, 2000),
      optionText: entry.optionText ? String(entry.optionText).slice(0, 300) : null,
      skip: !!entry.skip,
      createdAt: idx >= 0 ? (list[idx].createdAt || now) : now,
      updatedAt: now,
      lastUsed: idx >= 0 ? (list[idx].lastUsed || 0) : 0,
    };
    if (idx >= 0) list[idx] = row; else list.push(row);
    // Per-site cap — keep the most recently updated overrides.
    if (list.length > 200) {
      list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      list.length = 200;
    }
    all[pageKey] = list;
    await saveAll(all);
    return row;
  }

  async function remove(pageKey, key) {
    const all = await loadAll();
    if (!Array.isArray(all[pageKey])) return false;
    const before = all[pageKey].length;
    all[pageKey] = all[pageKey].filter(e => e.key !== key);
    if (!all[pageKey].length) delete all[pageKey];
    await saveAll(all);
    return all[pageKey] ? all[pageKey].length < before : true;
  }

  async function clearSite(pageKey) {
    const all = await loadAll();
    if (!all[pageKey]) return false;
    delete all[pageKey];
    await saveAll(all);
    return true;
  }

  async function all() {
    return loadAll();
  }

  async function touch(pageKey, keys) {
    if (!Array.isArray(keys) || !keys.length) return;
    const all = await loadAll();
    const list = all[pageKey];
    if (!Array.isArray(list)) return;
    const set = new Set(keys);
    const now = Date.now();
    let changed = false;
    for (const e of list) {
      if (set.has(e.key)) { e.lastUsed = now; changed = true; }
    }
    if (changed) await saveAll(all);
  }

  async function exportJSON() {
    const sites = await loadAll();
    return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), sites }, null, 2);
  }

  async function importJSON(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('Invalid JSON'); }
    const incoming = data && typeof data === 'object' && data.sites && typeof data.sites === 'object'
      ? data.sites : (data && typeof data === 'object' ? data : null);
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) throw new Error('Invalid overrides file');
    const all = await loadAll();
    let added = 0, updated = 0;
    for (const [pageKey, list] of Object.entries(incoming)) {
      if (!pageKey || !Array.isArray(list)) continue;
      const cur = Array.isArray(all[pageKey]) ? all[pageKey] : [];
      for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        const key = String(raw.key || keyFor(raw));
        if (!key) continue;
        const now = Date.now();
        const row = {
          key,
          label: String(raw.label || '').slice(0, 300),
          section: String(raw.section || '').slice(0, 100),
          occurrence: Number(raw.occurrence) || 1,
          nameAttr: String(raw.nameAttr || '').slice(0, 80),
          idAttr: String(raw.idAttr || '').slice(0, 80),
          type: String(raw.type || 'text').slice(0, 24),
          value: raw.skip ? '' : String(raw.value == null ? '' : raw.value).slice(0, 2000),
          optionText: raw.optionText ? String(raw.optionText).slice(0, 300) : null,
          skip: !!raw.skip,
          createdAt: Number(raw.createdAt) || now,
          updatedAt: Number(raw.updatedAt) || now,
          lastUsed: Number(raw.lastUsed) || 0,
        };
        const idx = cur.findIndex(e => e.key === key);
        if (idx >= 0) { cur[idx] = row; updated++; } else { cur.push(row); added++; }
      }
      all[pageKey] = cur.slice(-200);
    }
    await saveAll(all);
    return { added, updated };
  }

  // Drop overrides not used or updated in maxAgeDays days.
  async function prune(maxAgeDays = 180) {
    const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    const all = await loadAll();
    let removed = 0;
    for (const pageKey of Object.keys(all)) {
      const list = Array.isArray(all[pageKey]) ? all[pageKey] : [];
      const keep = list.filter(e => Math.max(e.updatedAt || 0, e.lastUsed || 0, e.createdAt || 0) >= cutoff);
      removed += list.length - keep.length;
      if (keep.length) all[pageKey] = keep; else delete all[pageKey];
    }
    if (removed) await saveAll(all);
    return removed;
  }

  window.VitaSiteOverrides = {
    keyFor, get, upsert, remove, clearSite, all, touch,
    exportJSON, importJSON, prune,
  };
})();
