// Master Doc — source-of-truth superset of all resume content + presets.
// Plain script. Storage (local): masterDoc, resumePresets.
// Resumes in resumeLibrary are "presets": saved views over Master item IDs.

(function () {
  if (window.__vitaMasterDoc) return;
  window.__vitaMasterDoc = true;

  function mid(prefix) {
    return (prefix || 'm') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function blankMaster() {
    return {
      sourceFile: null, // {name, fileBase64, textContent, mimeType, importDate}
      summary: '',
      basics: {},       // {firstName,lastName,email,phone,phoneCountryCode,city,country,
                        //  state,zipCode,currentTitle,linkedIn,github,website,yearsOfExperience}
      skills: [],       // [{id, name, group, excluded}]
      experience: [],   // [{id, company, title, start, end, current, bullets:[{id,text,excluded}]}]
      projects: [],     // [{id, name, context, detail, tech:[], bullets:[{id,text,excluded}], excluded, excludeReason}]
      education: [],    // [{id, school, degree, field, year}]
      updatedAt: Date.now(),
    };
  }

  // ── Storage ────────────────────────────────────────────────────────────────

  async function getMasterDoc() {
    const { masterDoc = null } = await chrome.storage.local.get(['masterDoc']);
    return masterDoc;
  }

  async function saveMasterDoc(doc) {
    doc.updatedAt = Date.now();
    await chrome.storage.local.set({ masterDoc: doc });
    return doc;
  }

  async function getPresets() {
    const { resumePresets = [] } = await chrome.storage.local.get(['resumePresets']);
    return resumePresets;
  }

  async function savePresets(presets) {
    await chrome.storage.local.set({ resumePresets: presets });
  }

  // ── Import (user-provided Word/PDF) ────────────────────────────────────────

  async function importMasterFile(file) {
    if (typeof extractResumeText !== 'function') {
      return { success: false, error: 'Text extractor not loaded' };
    }
    const { text, status, reason } = await extractResumeText(file);
    if (status !== 'success') {
      return { success: false, error: reason || 'Could not extract text' };
    }
    const fileBase64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => resolve(e.target.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    let doc = (await getMasterDoc()) || blankMaster();
    doc.sourceFile = {
      name: file.name, fileBase64, textContent: text,
      mimeType: file.type || 'application/octet-stream', importDate: Date.now(),
    };
    await saveMasterDoc(doc);
    return { success: true, textLength: text.length };
  }

  // ── AI structure pass ──────────────────────────────────────────────────────

  function sendToBackground(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, response => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else resolve(response);
        });
      } catch (e) { reject(e); }
    });
  }

  async function requestParseMaster(aiConfig) {
    const doc = (await getMasterDoc()) || blankMaster();
    const text = doc.sourceFile && doc.sourceFile.textContent;
    if (!text) return { success: false, error: 'Import a master Word/PDF file first' };
    try {
      const response = await sendToBackground({ type: 'parseMaster', resumeText: text, aiConfig });
      if (!response?.success) return { success: false, error: response?.error || 'AI unavailable' };
      return { success: true, parsed: response.master };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  // Merge AI-parsed structure into Master, assigning stable ids and never
  // dropping existing hand-edited items (matched by company/project name).
  // basics merge fills blanks only — existing values are never overwritten.
  const BASICS_KEYS = ['firstName', 'lastName', 'email', 'phone', 'phoneCountryCode',
    'addressLine1', 'addressLine2', 'city', 'county', 'country', 'state', 'zipCode', 'currentTitle', 'linkedIn', 'github',
    'website', 'yearsOfExperience'];

  function mergeBasics(doc, basics) {
    if (!basics || typeof basics !== 'object') return false;
    doc.basics = doc.basics && typeof doc.basics === 'object' ? doc.basics : {};
    let changed = false;
    for (const k of BASICS_KEYS) {
      const v = basics[k];
      if (v !== undefined && v !== null && String(v).trim() && !String(doc.basics[k] || '').trim()) {
        doc.basics[k] = String(v).trim().slice(0, 200);
        changed = true;
      }
    }
    return changed;
  }
  async function applyParsedMaster(parsed) {
    const doc = (await getMasterDoc()) || blankMaster();
    if (!parsed || typeof parsed !== 'object') return { success: false, error: 'Empty parse result' };

    if (typeof parsed.summary === 'string' && !doc.summary) doc.summary = parsed.summary.slice(0, 2000);

    const stamp = (list, key) => {
      for (const item of (parsed[list] || [])) {
        const name = String(item.company || item.name || item.school || item.name || '');
        const exists = (doc[list] || []).some(d =>
          String(d.company || d.name || d.school || '').toLowerCase() === name.toLowerCase() && name);
        if (exists) continue;
        const bullets = Array.isArray(item.bullets)
          ? item.bullets.map(b => typeof b === 'string'
              ? { id: mid('b'), text: b, excluded: false }
              : { id: mid('b'), text: String(b.text || ''), excluded: !!b.excluded })
          : [];
        const base = { ...item, id: mid(key), bullets };
        if (list === 'skills') { base.name = String(item.name || ''); base.group = String(item.group || 'General'); base.excluded = !!item.excluded; }
        if (list === 'projects') {
          base.tech = Array.isArray(item.tech) ? item.tech.map(String) : [];
          base.excluded = !!item.excluded; base.excludeReason = String(item.excludeReason || '');
        }
        doc[list] = doc[list] || [];
        doc[list].push(base);
      }
    };
    stamp('skills', 's'); stamp('experience', 'e'); stamp('projects', 'p'); stamp('education', 'ed');
    mergeBasics(doc, parsed.basics);

    await saveMasterDoc(doc);
    return { success: true, doc };
  }

  // ── Basics: regex identity extraction (no AI needed) ─────────────────────
  // Conservative: email / phone / profile URLs / header name only. Location,
  // title and years come from the AI basics pass (mergeBasics) when present.

  function deriveBasicsFromText(text) {
    const out = {};
    const t = String(text || '');
    if (!t) return out;
    const email = t.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    if (email) out.email = email[0].slice(0, 200);
    const phone = t.match(/(?:\+\d{1,3}[\s().-]?)?\d[\d\s().-]{5,22}\d/);
    if (phone && !/^(19|20)\d\d[-/]/.test(phone[0].trim())) {
      const digits = phone[0].replace(/\D/g, '');
      if (digits.length >= 7 && digits.length <= 15) out.phone = phone[0].trim().slice(0, 40);
    }
    const li = t.match(/https?:\/\/(www\.)?linkedin\.com\/in\/[^\s)>\]]+/i);
    if (li) out.linkedIn = li[0].replace(/[.,;]+$/, '').slice(0, 200);
    const gh = t.match(/https?:\/\/(www\.)?github\.com\/[^\s)>\]]+/i);
    if (gh) out.github = gh[0].replace(/[.,;]+$/, '').slice(0, 200);
    const lines = t.split('\n').map(s => s.trim()).filter(Boolean);
    for (const line of lines.slice(0, 6)) {
      if (line.length > 60 || /@|https?:|resume|curriculum|cv\b/i.test(line)) continue;
      const parts = line.split(/\s+/);
      if (parts.length >= 2 && parts.length <= 4 &&
          parts.every(w => /^[A-Z][a-z'’-]+$/.test(w) || /^[A-Z]\.?$/.test(w))) {
        out.firstName = parts[0];
        out.lastName = parts[parts.length - 1];
        break;
      }
    }
    const yrs = t.match(/(\d{1,2})\s*\+?\s*(years|yrs)\b[^.\n]{0,40}experien/i) ||
                t.match(/experien[^.\n]{0,40}(\d{1,2})\s*\+?\s*(years|yrs)/i);
    if (yrs) {
      const n = parseInt(yrs[1], 10);
      if (n > 0 && n <= 40) out.yearsOfExperience = String(n);
    }
    return out;
  }

  // Effective basics: AI-structured basics first, regex over the source text
  // filling the gaps. Returns { basics, hasStructured }.
  async function getMasterBasics() {
    const doc = await getMasterDoc();
    if (!doc) return { basics: {}, hasStructured: false, source: null };
    const structured = (doc.basics && typeof doc.basics === 'object') ? doc.basics : {};
    const text = (doc.sourceFile && doc.sourceFile.textContent) || '';
    const derived = deriveBasicsFromText(text);
    const basics = { ...derived, ...Object.fromEntries(
      Object.entries(structured).filter(([, v]) => v !== undefined && v !== null && String(v).trim())) };
    return { basics, hasStructured: Object.keys(structured).length > 0, source: 'master' };
  }

  // Seed chrome.storage.sync Profile identity fields from Master (or a resume
  // text fallback). Only fills blanks on first seed; reseed refreshes
  // non-override fields whose current value is empty or still equals the last
  // seeded snapshot. Never touches visa/work-auth/settings.
  const PROFILE_SEED_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'phoneCountryCode',
    'addressLine1', 'addressLine2', 'city', 'county', 'country', 'state', 'zipCode', 'currentTitle', 'linkedIn', 'github',
    'website', 'yearsOfExperience'];

  async function seedProfileFromSource({ reseed } = {}) {
    let { basics, source } = await getMasterBasics();
    if (!Object.keys(basics).length) {
      try {
        const { resumeLibrary = [] } = await chrome.storage.local.get(['resumeLibrary']);
        const seed = resumeLibrary.find(r => r.textExtractionStatus === 'success' && r.textContent) || resumeLibrary[0];
        if (seed && seed.textContent) {
          basics = deriveBasicsFromText(seed.textContent);
          source = 'resume';
        }
      } catch (e) {}
    }
    if (!Object.keys(basics).length) return { success: false, error: 'No Master or resume text to seed from' };
    const store = await chrome.storage.sync.get(['profileSeedMeta', ...PROFILE_SEED_FIELDS]);
    const meta = store.profileSeedMeta || { origins: {}, overrides: [], snapshot: {} };
    meta.origins = meta.origins || {}; meta.overrides = meta.overrides || []; meta.snapshot = meta.snapshot || {};
    const cfg = {};
    let filled = 0;
    for (const f of PROFILE_SEED_FIELDS) {
      const fresh = basics[f] !== undefined && basics[f] !== null ? String(basics[f]).trim() : '';
      if (!fresh) continue;
      const cur = store[f] !== undefined && store[f] !== null ? String(store[f]).trim() : '';
      if (meta.overrides.includes(f)) continue;
      if (!reseed) {
        if (cur) continue; // first seed fills blanks only
        cfg[f] = fresh; meta.origins[f] = source; meta.snapshot[f] = fresh; filled++;
      } else {
        if (cur && cur !== (meta.snapshot[f] || '')) continue; // user-typed, keep
        if (cur !== fresh) { cfg[f] = fresh; filled++; }
        meta.origins[f] = source; meta.snapshot[f] = fresh;
      }
    }
    meta.source = meta.source || source;
    meta.seededAt = meta.seededAt || Date.now();
    if (Object.keys(cfg).length) await chrome.storage.sync.set(cfg);
    await chrome.storage.sync.set({ profileSeedMeta: meta });
    return { success: true, filled, source, origins: meta.origins };
  }

  // ── Presets (resumes as views over Master) ─────────────────────────────────

  async function createPreset({ name, targetRole, linkedResumeId, selection, overrides }) {
    const presets = await getPresets();
    const preset = {
      id: mid('preset'), name: name || 'Untitled preset', targetRole: targetRole || '',
      linkedResumeId: linkedResumeId || null,
      selection: selection || { skillIds: [], bulletIds: [], projectIds: [] },
      overrides: overrides || {},
      updatedAt: Date.now(),
    };
    presets.push(preset);
    await savePresets(presets);
    return preset;
  }

  async function deletePreset(id) {
    const presets = await getPresets();
    await savePresets(presets.filter(p => p.id !== id));
  }

  // Resolve a preset to flat text (for AI scoring context or copy-out).
  function resolvePresetItems(master, preset) {
    const sel = preset.selection || {};
    const inSet = (arr, id) => Array.isArray(arr) && arr.includes(id);
    const bulletText = (b) => (preset.overrides && preset.overrides[b.id]) || b.text;
    const out = { summary: master.summary || '', skills: [], experience: [], projects: [] };
    for (const s of (master.skills || [])) {
      if (!s.excluded && inSet(sel.skillIds, s.id)) out.skills.push(s.name);
    }
    for (const e of (master.experience || [])) {
      const bullets = (e.bullets || []).filter(b => !b.excluded && inSet(sel.bulletIds, b.id)).map(bulletText);
      if (bullets.length > 0 || inSet(sel.bulletIds, e.id)) {
        out.experience.push({ company: e.company, title: e.title, dates: [e.start, e.current ? 'Present' : e.end].filter(Boolean).join(' – '), bullets });
      }
    }
    for (const p of (master.projects || [])) {
      if (p.excluded && !inSet(sel.projectIds, p.id)) continue;
      const bullets = (p.bullets || []).filter(b => !b.excluded && inSet(sel.bulletIds, b.id)).map(bulletText);
      if (bullets.length > 0 || inSet(sel.projectIds, p.id)) {
        out.projects.push({ name: p.name, detail: p.detail || '', bullets });
      }
    }
    return out;
  }

  function presetToText(resolved) {
    const lines = [];
    if (resolved.summary) lines.push(resolved.summary, '');
    if (resolved.skills.length > 0) lines.push('SKILLS: ' + resolved.skills.join(', '), '');
    for (const e of resolved.experience) {
      lines.push(`${e.title} — ${e.company} (${e.dates})`);
      for (const b of e.bullets) lines.push('• ' + b);
      lines.push('');
    }
    for (const p of resolved.projects) {
      lines.push(`PROJECT: ${p.name}`);
      if (p.detail) lines.push(p.detail);
      for (const b of p.bullets) lines.push('• ' + b);
      lines.push('');
    }
    return lines.join('\n').trim();
  }

  // ── Tailor builder (structured text + copy) ────────────────────────────────

  async function requestTailor(preset, jdText, aiConfig) {
    const master = await getMasterDoc();
    if (!master) return { success: false, error: 'Master Doc is empty — import a file first' };
    try {
      const response = await sendToBackground({
        type: 'tailorResume',
        masterJson: { summary: master.summary, skills: master.skills, experience: master.experience, projects: master.projects, education: master.education },
        selection: preset.selection || {},
        jdText, aiConfig,
      });
      if (!response?.success) return { success: false, error: response?.error || 'AI unavailable' };
      return { success: true, tailored: response.tailored };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  function tailoredToText(t) {
    const lines = [];
    if (t.summary) lines.push(t.summary, '');
    if (t.skills) lines.push(typeof t.skills === 'string' ? t.skills : String(t.skills), '');
    for (const e of (t.experience || [])) {
      lines.push(`${e.title || ''} — ${e.company || ''} (${e.dates || ''})`.trim());
      for (const b of (e.bullets || [])) lines.push('• ' + b);
      lines.push('');
    }
    for (const p of (t.projects || [])) {
      lines.push(`PROJECT: ${p.name || ''}`);
      for (const b of (p.bullets || [])) lines.push('• ' + b);
      lines.push('');
    }
    if (Array.isArray(t.flags) && t.flags.length > 0) {
      lines.push('VERIFY:');
      for (const f of t.flags) lines.push('• ' + f);
    }
    return lines.join('\n').trim();
  }

  Object.assign(window, {
    blankMaster, getMasterDoc, saveMasterDoc, getPresets, savePresets,
    importMasterFile, requestParseMaster, applyParsedMaster,
    createPreset, deletePreset, resolvePresetItems, presetToText,
    requestTailor, tailoredToText,
    BASICS_KEYS, PROFILE_SEED_FIELDS, mergeBasics, deriveBasicsFromText,
    getMasterBasics, seedProfileFromSource,
  });
})();
