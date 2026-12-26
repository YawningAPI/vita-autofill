/* ============================================
   Vita — Full Page Dashboard
   fullpage.js
   ============================================ */

'use strict';

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatBytes(bytes) {
  if (!bytes) return '—';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function scoreClass(score) {
  if (score == null) return '';
  if (score >= 80) return 'badge-success';
  if (score >= 60) return 'badge-warn';
  return 'badge-error';
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------
const SECTIONS = ['applied-jobs', 'resume-library', 'my-answers', 'settings'];

function activateSettingsSubtab(tabName) {
  const map = {
    'fields': 'fields',
    'ai-setup': 'ai',
    'ai': 'ai',
    'site-templates': 'rules',
    'custom-formats': 'rules',
    'rules': 'rules',
    'general': 'general'
  };
  const key = map[tabName] || 'general';
  document.querySelectorAll('.set-tab-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.setTab === key);
  });
  document.querySelectorAll('.set-subpanel').forEach(p => {
    p.classList.toggle('active', p.id === `set-subpanel-${key}`);
  });
}

function setupSettingsSubtabs() {
  document.querySelector('.set-tabs')?.addEventListener('click', e => {
    const btn = e.target.closest('.set-tab-btn');
    if (!btn) return;
    activateSettingsSubtab(btn.dataset.setTab);
  });
}

function activateSection(name) {
  if (name === 'master-doc') name = 'resume-library'; // merged section
  if (name === 'profile') name = 'my-answers'; // Profile merged into Profile & Answers
  if (['fields', 'ai-setup', 'site-templates', 'custom-formats'].includes(name)) {
    activateSettingsSubtab(name);
    name = 'settings';
  }
  if (!SECTIONS.includes(name)) name = 'applied-jobs';

  SECTIONS.forEach(s => {
    const sec = document.getElementById('section-' + s);
    const link = document.querySelector(`.fp-nav-link[data-section="${s}"]`);
    if (sec) sec.style.display = s === name ? '' : 'none';
    if (link) link.classList.toggle('active', s === name);
  });

  try { location.hash = name; } catch (e) {}
}

// In-page shortcuts (e.g. "Set up AI" in Settings, "Link it in Settings").
document.addEventListener('click', e => {
  const el = e.target.closest('[data-goto]');
  if (!el) return;
  e.preventDefault();
  activateSection(el.dataset.goto);
});

document.querySelectorAll('.fp-nav-link').forEach(link => {
  link.addEventListener('click', e => {
    e.preventDefault();
    activateSection(link.dataset.section);
  });
});

// ---------------------------------------------------------------------------
// Profile + Settings (moved from popup — same storage keys, autosave)
// ---------------------------------------------------------------------------
const PROFILE_FIELDS = ['workRegion', 'firstName', 'lastName', 'email', 'phone', 'phoneCountryCode',
  'addressLine1', 'addressLine2', 'city', 'county', 'country', 'state', 'zipCode', 'currentTitle', 'linkedIn', 'github',
  'website', 'yearsOfExperience', 'expectedSalary', 'referralSource', 'visaType', 'visaTypeOther', 'nationality', 'nationality2'];
const SETTING_FIELDS = ['fillPace'];
const SETTING_CHECKS = [];

// Visa types per region. 'other' always offered; its free-text box appears
// when selected, or whenever the region itself is Other / unset.
const VISA_OPTIONS = {
  us:    [['us_citizen', 'US Citizen'], ['green_card', 'Green Card'], ['h1b', 'H-1B'], ['opt', 'F-1 OPT / STEM OPT'], ['o1', 'O-1'], ['tn', 'TN'], ['other', 'Other…']],
  uk:    [['uk_citizen', 'British Citizen'], ['ilr', 'ILR / Settled'], ['skilled', 'Skilled Worker'], ['student', 'Student'], ['graduate', 'Graduate visa'], ['other', 'Other…']],
  eu:    [['eu_citizen', 'EU Citizen'], ['blue_card', 'EU Blue Card'], ['national', 'National work permit'], ['other', 'Other…']],
  ca:    [['ca_citizen', 'Canadian Citizen'], ['pr', 'Permanent Resident'], ['pgwp', 'PGWP'], ['employer', 'Employer-specific permit'], ['open', 'Open work permit'], ['other', 'Other…']],
  in:    [['in_citizen', 'Indian Citizen'], ['oci', 'OCI'], ['employment', 'Employment Visa'], ['other', 'Other…']],
  au:    [['au_citizen', 'Australian Citizen'], ['pr', 'Permanent Resident'], ['tss', 'TSS 482'], ['student', 'Student'], ['other', 'Other…']],
  other: [['other', 'Other…']],
  '':    [['other', 'Other…']],
};

function visaOptionsFor(region) {
  if (typeof vitaVisaOptionsForRegion === 'function') {
    try { return vitaVisaOptionsForRegion(region); } catch (e) {}
  }
  return VISA_OPTIONS[region] || VISA_OPTIONS[''];
}

function populateVisaTypes(region, current) {
  const sel = document.getElementById('visaType');
  if (!sel) return;
  const opts = visaOptionsFor(region);
  sel.innerHTML = '';
  for (const [v, label] of opts) {
    const o = document.createElement('option');
    o.value = v; o.textContent = label;
    if (current && v === current) o.selected = true;
    sel.appendChild(o);
  }
  syncVisaOtherVisibility();
}

function profileWorkAuthState() {
  const region = document.getElementById('workRegion')?.value || '';
  const visaType = document.getElementById('visaType')?.value || '';
  const visaTypeOther = document.getElementById('visaTypeOther')?.value || '';
  const sponsorship = document.getElementById('visaSponsorship')?.value || (typeof answerBankValue === 'function' ? answerBankValue(answerBankCache, 'sponsorship_now') : '');
  const authorized = document.getElementById('legallyAuthorized')?.value || (typeof answerBankValue === 'function' ? answerBankValue(answerBankCache, 'legally_authorized') : '');
  if (typeof vitaDeriveWorkAuth !== 'function') return null;
  try {
    return { region, visaType, ...vitaDeriveWorkAuth({ workRegion: region, visaType, visaTypeOther,
      sponsorshipOverride: sponsorship, authorizedOverride: authorized }) };
  } catch (e) { return null; }
}

function updateWorkAuthSummary() {
  const box = document.getElementById('wa-summary');
  if (!box) return;
  const st = profileWorkAuthState();
  if (!st) { box.innerHTML = ''; return; }
  const meta = (typeof VITA_REGION_META !== 'undefined' && VITA_REGION_META[st.region]) || null;
  const regionName = { us: 'United States', uk: 'United Kingdom', eu: 'EU', ca: 'Canada', in: 'India', au: 'Australia' }[st.region] || 'Other / Remote';
  let text = '';
  try {
    text = vitaComposeRightToWorkText({ bankText: '', visaTypeOther: st.explanation,
      workRegion: st.region, visaType: st.visaType,
      visaSponsorship: st.sponsorshipNow, sponsorshipFuture: st.sponsorshipFuture,
      legallyAuthorized: st.legallyAuthorized, country: '' });
  } catch (e) {}
  box.innerHTML = `<div class="fp-table-wrap" style="padding:10px 12px;font-size:13px;border-left:3px solid #1e40af;">
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:4px;">
      <strong>Work authorization</strong>
      <span class="fp-count-badge">${escapeHtml(regionName)}</span>
      ${st.statusLabel ? `<span class="fp-count-badge">${escapeHtml(st.statusLabel)}</span>` : ''}
      <span class="fp-count-badge">Authorized: ${escapeHtml(st.legallyAuthorized || '—')}</span>
      <span class="fp-count-badge">Sponsorship: ${escapeHtml(st.sponsorshipNow || '—')}${st.sponsorshipFuture === 'yes' && st.sponsorshipNow !== 'yes' ? ' (future: yes)' : ''}</span>
    </div>
    ${text ? `<div style="color:#334155;">${escapeHtml(text)}</div>` : ''}
    <div style="font-size:11px;color:#64748b;margin-top:4px;">Drives work-auth answers. Region changes swap the visa list; overrides in the fields below always win.</div>
  </div>`;
}

function syncVisaOtherVisibility() {
  const sel = document.getElementById('visaType');
  const wrap = document.getElementById('visaTypeOther-wrap');
  const region = document.getElementById('workRegion')?.value || '';
  if (!sel || !wrap) return;
  let show = sel.value === 'other' || region === 'other' || !region;
  if (!show && typeof vitaDeriveWorkAuth === 'function') {
    try {
      show = !!vitaDeriveWorkAuth({ workRegion: region, visaType: sel.value || '',
        visaTypeOther: document.getElementById('visaTypeOther')?.value || '' }).requiresExplanation;
    } catch (e) {}
  }
  wrap.style.display = show ? '' : 'none';
  const help = document.getElementById('visaType-help');
  if (help) help.textContent = show
    ? 'Describe your status so autofill can answer precisely.'
    : 'Options follow your work region above.';
  updateWorkAuthSummary();
}
// ── Country, nationality and phone controls (facts.js) ──────────────────────
function fillSelect(id, choices) {
  const el = document.getElementById(id);
  if (!el) return;
  el.innerHTML = '<option value="">Not set</option>' + choices.map(([v, t]) => `<option value="${escapeHtml(v)}">${escapeHtml(t)}</option>`).join('');
}

function setupPlaceControls() {
  const byName = [...VITA_COUNTRIES].sort((a, b) => a.name.localeCompare(b.name));
  const people = [...new Set(byName.map(c => c.people[0]))].sort((a, b) => a.localeCompare(b));
  fillSelect('country', byName.map(c => [c.name, c.name]));
  fillSelect('nationality', people.map(n => [n, n]));
  fillSelect('nationality2', people.map(n => [n, n]));
  const shared = { 1: 'United States / Canada', 7: 'Russia / Kazakhstan' };
  const dials = new Map();
  byName.forEach(c => { if (!dials.has(c.dial)) dials.set(c.dial, `${shared[c.dial] || c.name} (+${c.dial})`); });
  fillSelect('phoneCountryCode', [...dials].map(([d, t]) => [`+${d}`, t]).sort((a, b) => a[1].localeCompare(b[1])));
  const list = document.getElementById('county-list');
  if (list) list.innerHTML = VITA_COUNTIES.map(c => `<option value="${escapeHtml(c)}">`).join('');
}

/** Show a saved value, even one older than today's lists ("UK", "Narnia"). */
function setProfileControl(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  let v = String(value ?? '');
  if (v && el.tagName === 'SELECT' && ![...el.options].some(o => o.value === v)) {
    const known = vitaCountry(v, { people: true, codes: true });
    const same = known && (id === 'country' ? known.country.name : /^nationality/.test(id) ? known.country.people[0] : '');
    if (same && !known.nation) v = same;
    else el.add(new Option(v, v));
  }
  el.value = v;
}

function updateProfileHints() {
  const val = id => document.getElementById(id)?.value || '';
  const note = document.getElementById('phone-note');
  if (note) {
    const own = vitaOwnDialCode(val('phone')), saved = val('phoneCountryCode').replace(/\D/g, '');
    note.hidden = !(own && saved && own !== saved);
    note.textContent = note.hidden ? '' : `Your number starts with +${own}, so Vita uses +${own} and ignores the code chosen here.`;
  }
  const hint = document.getElementById('nationality-hint');
  if (hint) {
    const word = { uk_citizen: 'British', us_citizen: 'American', ca_citizen: 'Canadian', in_citizen: 'Indian', au_citizen: 'Australian' }[val('visaType')];
    hint.textContent = word && !val('nationality') ? `Your status suggests ${word}. Choose it here if that's right.` : 'Used for nationality and citizenship questions. Never guessed from where you live.';
  }
}

let fpSaveTimer = null;
function fpFlashSaved(msg, isErr) {
  const el = document.getElementById('fp-autosave');
  if (!el) return;
  el.style.display = 'inline-flex';
  el.textContent = msg || 'Saved';
  if (isErr) {
    el.style.background = '#fef2f2';
    el.style.color = '#dc2626';
    el.style.borderColor = '#fca5a5';
  } else {
    el.style.background = '';
    el.style.color = '';
    el.style.borderColor = '';
  }
  clearTimeout(fpSaveTimer);
  fpSaveTimer = setTimeout(() => { el.style.display = 'none'; }, 2200);
}

async function loadProfileSettings() {
  const defaults = {
    fillPace: 'natural'
  };
  const localStore = await chrome.storage.local.get([
    ...PROFILE_FIELDS, ...SETTING_FIELDS, ...SETTING_CHECKS, 'vitaPreprodProfileBackup'
  ]);
  const syncStore = await chrome.storage.sync.get([
    ...PROFILE_FIELDS, ...SETTING_FIELDS, ...SETTING_CHECKS,
  ]);
  const backup = localStore.vitaPreprodProfileBackup || {};
  const cfg = { ...defaults, ...backup, ...localStore, ...syncStore };
  setupPlaceControls();

  for (const id of [...PROFILE_FIELDS, ...SETTING_FIELDS]) {
    if (id === 'visaType') continue; // options are region-built below
    setProfileControl(id, cfg[id] ?? defaults[id] ?? '');
  }
  populateVisaTypes(cfg.workRegion || '', cfg.visaType || '');
  for (const id of SETTING_CHECKS) {
    const el = document.getElementById(id);
    if (el) el.checked = cfg[id] !== undefined ? !!cfg[id] : !!defaults[id];
  }
  updateWorkAuthSummary();
  updateProfileHints();
}

async function saveProfileSettings() {
  const getVal = id => document.getElementById(id)?.value ?? '';
  const cfg = {};
  for (const id of [...PROFILE_FIELDS, ...SETTING_FIELDS]) {
    if (document.getElementById(id)) cfg[id] = getVal(id);
  }
  for (const id of SETTING_CHECKS) {
    const el = document.getElementById(id);
    if (el) cfg[id] = !!el.checked;
  }
  // Dual-write: local (unlimited, survives dev reload) + preprod backup + sync
  await chrome.storage.local.set({
    ...cfg,
    vitaPreprodProfileBackup: cfg,
    vitaProfileLastSaved: Date.now()
  });
  try {
    await chrome.storage.sync.set(cfg);
  } catch (e) {}
  fpFlashSaved('Profile saved');
}

function setupProfileSettingsAutosave() {
  let t = null;
  const queue = () => { updateProfileHints(); clearTimeout(t); t = setTimeout(saveProfileSettings, 500); };
  for (const id of [...PROFILE_FIELDS, ...SETTING_FIELDS]) {
    document.getElementById(id)?.addEventListener('input', queue);
    document.getElementById(id)?.addEventListener('change', queue);
  }
  for (const id of SETTING_CHECKS) {
    document.getElementById(id)?.addEventListener('change', saveProfileSettings);
  }
  document.getElementById('workRegion')?.addEventListener('change', e => {
    if (!e.target.value) return;
    const cur = document.getElementById('visaType')?.value || '';
    const valid = visaOptionsFor(e.target.value).some(([v]) => v === cur);
    populateVisaTypes(e.target.value, valid ? cur : 'other');
    syncBankVisaOptions(e.target.value);
    updateWorkAuthSummary();
  });
  document.getElementById('visaType')?.addEventListener('change', () => syncVisaOtherVisibility());
  document.getElementById('visaTypeOther')?.addEventListener('input', () => updateWorkAuthSummary());
  document.getElementById('visaSponsorship')?.addEventListener('change', () => updateWorkAuthSummary());
  document.getElementById('legallyAuthorized')?.addEventListener('change', () => updateWorkAuthSummary());
  // Edits made while Override is on become permanent overrides (Reseed-safe).
  for (const id of PROFILE_SEED_IDS) {
    document.getElementById(id)?.addEventListener('input', async () => {
      try {
        const meta = await getSeedMeta();
        if (meta.overrideMode && meta.origins && meta.origins[id] &&
            !(meta.overrides || []).includes(id)) {
          meta.overrides.push(id);
          await chrome.storage.sync.set({ profileSeedMeta: meta });
          profileSeedMetaCache = meta;
        }
      } catch (e) {}
    });
  }
}

// Swap the AnswerBank `visa_type` option list to the active region's wording.
// The stored answer is never cleared — only the offered options change.
async function syncBankVisaOptions(region) {
  if (typeof vitaBankVisaOptions !== 'function') return;
  if (typeof getAnswerBank !== 'function' || typeof upsertAnswer !== 'function') return;
  try {
    const options = vitaBankVisaOptions(region);
    answerBankCache = await upsertAnswer({ id: 'visa_type', options });
    renderAnswerBank();
  } catch (e) {}
}

// ── Profile seed + override lock (Master/resume → identity fields) ──────────
// Seeded + filled fields are disabled until Override; empty fields stay
// editable; edits made while Override is on become permanent overrides that
// Reseed never clobbers. Visa/work-auth/settings are never seeded or locked.
const PROFILE_SEED_IDS = ['firstName', 'lastName', 'email', 'phone', 'phoneCountryCode',
  'addressLine1', 'addressLine2', 'city', 'county', 'country', 'state', 'zipCode', 'currentTitle', 'linkedIn', 'github',
  'website', 'yearsOfExperience'];
let profileSeedMetaCache = null;

async function getSeedMeta() {
  if (profileSeedMetaCache) return profileSeedMetaCache;
  try {
    const { profileSeedMeta = null } = await chrome.storage.sync.get(['profileSeedMeta']);
    profileSeedMetaCache = profileSeedMeta || { origins: {}, overrides: [], snapshot: {}, overrideMode: false };
  } catch (e) {
    profileSeedMetaCache = { origins: {}, overrides: [], snapshot: {}, overrideMode: false };
  }
  return profileSeedMetaCache;
}

function applySeedLocks() {
  const meta = profileSeedMetaCache || { origins: {}, overrides: [], overrideMode: false };
  let locked = 0;
  for (const id of PROFILE_SEED_IDS) {
    const el = document.getElementById(id);
    if (!el) continue;
    const seeded = !!(meta.origins && meta.origins[id]);
    const overridden = (meta.overrides || []).includes(id);
    const lock = seeded && !overridden && !meta.overrideMode && String(el.value || '').trim() !== '';
    el.disabled = lock;
    el.title = lock ? `Seeded from ${meta.origins[id] || 'Master'} — enable Override to edit` : '';
    if (lock) locked++;
  }
  const btn = document.getElementById('seed-override-btn');
  if (btn) {
    btn.textContent = `Override: ${meta.overrideMode ? 'on' : 'off'}`;
    btn.setAttribute('aria-pressed', meta.overrideMode ? 'true' : 'false');
  }
  const st = document.getElementById('seed-status');
  if (st) {
    const n = Object.keys(meta.origins || {}).length;
    st.textContent = n
      ? `Seeded from ${meta.source || 'Master'} · ${locked} locked${meta.overrideMode ? ' · override on' : ''}`
      : 'Profile not seeded yet.';
  }
}

async function autoSeedProfileOnce() {
  await getSeedMeta();
  if (profileSeedMetaCache.seededAt) { applySeedLocks(); return; }
  if (typeof seedProfileFromSource !== 'function') { applySeedLocks(); return; }
  try {
    const r = await seedProfileFromSource({});
    profileSeedMetaCache = null;
    if (r.success && r.filled > 0) await loadProfileSettings();
  } catch (e) {}
  await getSeedMeta();
  applySeedLocks();
}

document.getElementById('seed-override-btn')?.addEventListener('click', async () => {
  const meta = await getSeedMeta();
  meta.overrideMode = !meta.overrideMode;
  try { await chrome.storage.sync.set({ profileSeedMeta: meta }); } catch (e) {}
  profileSeedMetaCache = meta;
  applySeedLocks();
});

document.getElementById('seed-reseed-btn')?.addEventListener('click', async () => {
  const st = document.getElementById('seed-status');
  if (typeof seedProfileFromSource !== 'function') {
    if (st) st.textContent = 'Seed module not loaded';
    return;
  }
  if (st) st.textContent = 'Reseeding…';
  try {
    const r = await seedProfileFromSource({ reseed: true });
    profileSeedMetaCache = null;
    await loadProfileSettings();
    await getSeedMeta();
    applySeedLocks();
    if (st) st.textContent = r.success
      ? `Reseeded ${r.filled} fields from ${r.source} (overrides kept)`
      : (r.error || 'Nothing to seed');
  } catch (e) {
    if (st) st.textContent = 'Reseed failed: ' + e.message;
  }
  document.getElementById('sp-seed-btn')?.click(); // structured profile too
});

// Analytics settings (mirrors popup — same sync keys)
function setupFpAnalytics() {
  const A = window.VITA_ANALYTICS;
  const toggle = document.getElementById('analyticsOptIn');
  const summary = document.getElementById('analytics-summary');
  if (!A || !toggle) return;
  A.isEnabled().then(on => { toggle.checked = !!on; refreshFpSummary(); });
  chrome.storage.sync.get(['umamiWebsiteId']).then(async ({ umamiWebsiteId }) => {
    const el = document.getElementById('umamiWebsiteId');
    if (!el) return;
    if (umamiWebsiteId) { el.value = umamiWebsiteId; return; }
    try {
      const cfg = await A.backendConfig();
      if (cfg.websiteId) el.placeholder = `Default active: ${cfg.websiteId.slice(0, 8)}… (override to change)`;
    } catch (e) {}
  });
  document.getElementById('umamiWebsiteId')?.addEventListener('change', async e => {
    await chrome.storage.sync.set({ umamiWebsiteId: (e.target.value || '').trim() });
    if (typeof A.flushQueue === 'function') A.flushQueue();
    refreshFpSummary();
  });
  toggle.addEventListener('change', async () => {
    await A.setEnabled(toggle.checked);
    refreshFpSummary();
  });
  document.getElementById('analytics-export-btn')?.addEventListener('click', async () => {
    const payload = await A.exportPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'vita-stats.json';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });
  document.getElementById('analytics-clear-btn')?.addEventListener('click', async () => {
    await A.clearAll();
    refreshFpSummary();
  });
  async function refreshFpSummary() {
    if (!summary) return;
    const s = await A.getSummary();
    const status = s?.configured ? 'Backend: Umami Cloud configured' : 'Backend: not configured — stats stay on-device only';
    if (!s?.usage) { summary.textContent = status + '. No stats recorded yet.'; return; }
    const top = Object.entries(s.usage.sites || {}).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([site, n]) => `${site} ×${n}`).join(', ');
    const evs = Object.entries(s.usage.events || {}).map(([k, v]) => `${k} ×${v}`).join(', ');
    summary.textContent = status + '. ' + (s.pending ? `${s.pending} event(s) buffered. ` : '')
      + (top ? `Top sites: ${top}. ` : '') + (evs ? `Events: ${evs}.` : '');
  }
}

// ---------------------------------------------------------------------------
// =====================  SECTION 1: CUSTOM FORMATS  ========================
// ---------------------------------------------------------------------------

const PROFILE_KEYS = [
  'firstName', 'lastName', 'email', 'phone', 'city',
  'yearsOfExperience', 'expectedSalary', 'visaSponsorship',
  'legallyAuthorized', 'willingToRelocate', 'driversLicense'
];

let customFormats = [];
let editingFormatId = null;
let editingMappings = [];

function profileKeyOptions(selected) {
  return PROFILE_KEYS.map(k =>
    `<option value="${escapeHtml(k)}"${k === selected ? ' selected' : ''}>${escapeHtml(k)}</option>`
  ).join('');
}

function renderCustomFormats() {
  const count = customFormats.length;
  document.getElementById('cf-count').textContent = count;
  const empty = document.getElementById('cf-empty');
  const tableWrap = document.getElementById('cf-table-wrap');

  if (count === 0) {
    empty.style.display = '';
    tableWrap.style.display = 'none';
    return;
  }
  empty.style.display = 'none';
  tableWrap.style.display = '';

  const tbody = document.getElementById('cf-tbody');
  tbody.innerHTML = customFormats.map(fmt => `
    <tr>
      <td><strong>${escapeHtml(fmt.name || '—')}</strong></td>
      <td><code class="fp-code">${escapeHtml(fmt.hostname || '—')}</code></td>
      <td><span class="fp-count-chip">${(fmt.fieldMappings || []).length}</span></td>
      <td>${formatDate(fmt.lastUsed)}</td>
      <td>${fmt.useCount || 0}</td>
      <td class="fp-action-cell">
        <button class="btn-secondary btn-small" data-action="edit-format" data-id="${escapeHtml(fmt.id)}">Edit</button>
        <button class="btn-danger btn-small" data-action="delete-format" data-id="${escapeHtml(fmt.id)}">Delete</button>
      </td>
    </tr>
  `).join('');
}


function renderPreloadedRules() {
  const box = document.getElementById('preloaded-rules-list');
  if (!box) return;
  const q = (document.getElementById('rule-search')?.value || '').toLowerCase().trim();
  const rules = (window.VITA_SIMPLIFY_RULES || []);
  const filtered = rules.filter(r => {
    if (!q) return true;
    if (r.name && r.name.toLowerCase().includes(q)) return true;
    if (r.id && r.id.toLowerCase().includes(q)) return true;
    if ((r.hosts || []).some(h => h.toLowerCase().includes(q))) return true;
    return false;
  });
  const cnt = document.getElementById('preloaded-count');
  if (cnt) cnt.textContent = rules.length;
  if (!filtered.length) {
    box.innerHTML = `<div class="fp-empty-state" style="padding:24px;"><p>No platforms match "${escapeHtml(q)}".</p></div>`;
    return;
  }
  box.innerHTML = `
    <div class="fp-table-wrap">
      <table class="fp-table fp-table-compact">
        <thead>
          <tr>
            <th>Platform</th>
            <th>Primary Domains</th>
            <th>Engine</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${filtered.map(r => {
            const hostsText = (r.hosts || []).slice(0, 3).map(h => `<code class="fp-code">${escapeHtml(h)}</code>`).join(' ');
            const more = (r.hosts || []).length > 3 ? ` <small style="color:var(--text-secondary);">+${r.hosts.length - 3} more</small>` : '';
            return `
              <tr>
                <td><strong>${escapeHtml(r.name || r.id)}</strong></td>
                <td>${hostsText || '<span style="color:var(--text-secondary);">Dynamic / in-page signals</span>'}${more}</td>
                <td><span class="badge badge-success">Built-in (Simplify)</span></td>
                <td>
                  <button class="btn-secondary btn-small" data-rule-customize="${escapeHtml(r.id)}">Customize</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function setupPreloadedRulesEvents() {
  document.getElementById('set-subpanel-rules')?.addEventListener('click', async e => {
    const btn = e.target.closest('[data-rule-customize]');
    if (!btn) return;
    const id = btn.dataset.ruleCustomize;
    const rule = (window.VITA_SIMPLIFY_RULES || []).find(r => r.id === id);
    if (!rule) return;
    const hostname = (rule.hosts && rule.hosts[0]) || (rule.name.toLowerCase().replace(/[^a-z0-9]/g, '') + '.com');
    let fmt = customFormats.find(f => f.hostname === hostname || f.id === 'cf_' + id);
    if (!fmt) {
      fmt = {
        id: 'cf_' + id,
        name: rule.name + ' (Custom)',
        hostname,
        fieldMappings: [
          { label: 'First Name', profileKey: 'firstName', selector: 'input[name="firstName"], input[name="first_name"]' },
          { label: 'Last Name', profileKey: 'lastName', selector: 'input[name="lastName"], input[name="last_name"]' },
          { label: 'Email', profileKey: 'email', selector: 'input[type="email"]' },
          { label: 'Phone', profileKey: 'phone', selector: 'input[type="tel"], input[name="phone"]' }
        ],
        createdAt: Date.now(),
        lastUsed: Date.now(),
        useCount: 0
      };
      customFormats.unshift(fmt);
      await chrome.storage.local.set({ customFormats });
      renderCustomFormats();
    }
    openEditModal(fmt);
  });

  document.getElementById('rule-search')?.addEventListener('input', () => {
    renderPreloadedRules();
  });
}

async function loadCustomFormats() {
  const result = await chrome.storage.local.get('customFormats');
  customFormats = result.customFormats || [];
  renderCustomFormats();
}

// Delete
document.getElementById('cf-tbody').addEventListener('click', async e => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const id = btn.dataset.id;
  const action = btn.dataset.action;

  if (action === 'delete-format') {
    if (!confirm('Delete this custom format? This cannot be undone.')) return;
    customFormats = customFormats.filter(f => f.id !== id);
    await chrome.storage.local.set({ customFormats });
    renderCustomFormats();
  }

  if (action === 'edit-format') {
    const fmt = customFormats.find(f => f.id === id);
    if (!fmt) return;
    openEditModal(fmt);
  }
});

// ---------------------------------------------------------------------------
// Site overrides (manual corrections replayed before AI autofill)
// ---------------------------------------------------------------------------
let siteOverridesAll = {};

function isChoiceOverrideType(type) {
  return /^(select|combobox|radio|checkbox|checkbox-group)$/i.test(String(type || ''));
}

function renderSiteOverrides() {
  const countEl = document.getElementById('so-count');
  const box = document.getElementById('so-list');
  if (!box) return;
  const sites = Object.entries(siteOverridesAll || {})
    .map(([site, list]) => [site, (Array.isArray(list) ? list : []).slice()])
    .filter(([, list]) => list.length > 0)
    .sort((a, b) => {
      const la = Math.max(0, ...a[1].map(e => e.updatedAt || 0));
      const lb = Math.max(0, ...b[1].map(e => e.updatedAt || 0));
      return lb - la;
    });
  const total = sites.reduce((n, [, list]) => n + list.length, 0);
  if (countEl) countEl.textContent = total;
  if (!sites.length) {
    box.innerHTML = `<div class="fp-empty-state" style="padding:20px;"><p>No site overrides saved yet. Manual corrections you make to form fields are remembered automatically when "Remember my manual corrections per site" is on.</p></div>`;
    return;
  }
  box.innerHTML = sites.map(([site, list]) => `
    <div class="fp-table-wrap" style="margin-bottom:12px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-bottom:1px solid var(--border-color);">
        <div><code class="fp-code">${escapeHtml(site)}</code> <span class="fp-count-chip">${list.length}</span></div>
        <button class="btn-secondary btn-small" data-so-action="clear-site" data-so-site="${escapeHtml(site)}">Clear this site</button>
      </div>
      <table class="fp-table fp-table-compact">
        <thead>
          <tr><th>Label</th><th>Section</th><th>Type</th><th>Value</th><th>Updated</th><th>Actions</th></tr>
        </thead>
        <tbody>
          ${list.map(e => `
            <tr>
              <td><strong>${escapeHtml(e.label || '—')}</strong>${Number(e.occurrence) > 1 ? ` <small style="color:var(--text-secondary);">#${Number(e.occurrence)}</small>` : ''}</td>
              <td>${escapeHtml(e.section || '—')}</td>
              <td><code class="fp-code">${escapeHtml(e.type || 'text')}</code></td>
              <td>${e.skip ? '<em style="color:var(--text-secondary);">leave blank</em>' : escapeHtml(String(e.value || '').slice(0, 120))}</td>
              <td>${formatDate(e.updatedAt)}</td>
              <td class="fp-action-cell">
                <button class="btn-secondary btn-small" data-so-action="edit" data-so-site="${escapeHtml(site)}" data-so-key="${escapeHtml(e.key)}">Edit</button>
                <button class="btn-secondary btn-small" data-so-action="toggle-skip" data-so-site="${escapeHtml(site)}" data-so-key="${escapeHtml(e.key)}">${e.skip ? 'Fill value' : 'Leave blank'}</button>
                <button class="btn-danger btn-small" data-so-action="delete" data-so-site="${escapeHtml(site)}" data-so-key="${escapeHtml(e.key)}">Delete</button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `).join('');
}

async function loadSiteOverrides() {
  if (!window.VitaSiteOverrides) { renderSiteOverrides(); return; }
  try {
    siteOverridesAll = await window.VitaSiteOverrides.all();
  } catch (e) {
    siteOverridesAll = {};
  }
  renderSiteOverrides();
}

function setupSiteOverridesEvents() {
  const listEl = document.getElementById('so-list');
  listEl?.addEventListener('click', async e => {
    const btn = e.target.closest('[data-so-action]');
    if (!btn || !window.VitaSiteOverrides) return;
    const action = btn.dataset.soAction;
    const site = btn.dataset.soSite;
    const key = btn.dataset.soKey || '';
    const list = Array.isArray(siteOverridesAll[site]) ? siteOverridesAll[site] : [];
    const entry = key ? list.find(x => x.key === key) : null;

    if (action === 'clear-site') {
      if (!site || !confirm(`Clear all saved overrides for ${site}?`)) return;
      await window.VitaSiteOverrides.clearSite(site);
      await loadSiteOverrides();
      return;
    }
    if (action === 'delete') {
      if (!entry || !confirm(`Delete override for "${entry.label || entry.key}"?`)) return;
      await window.VitaSiteOverrides.remove(site, key);
      await loadSiteOverrides();
      return;
    }
    if (action === 'toggle-skip') {
      if (!entry) return;
      if (!entry.skip) {
        await window.VitaSiteOverrides.upsert(site, { ...entry, skip: true, value: '', optionText: null });
      } else {
        const value = prompt('Value to fill for this field:', entry.optionText || entry.value || '');
        if (value === null) return;
        if (!value.trim()) { alert('Enter a value. To leave the field blank, keep it as "leave blank".'); return; }
        await window.VitaSiteOverrides.upsert(site, {
          ...entry, skip: false, value: value.trim(),
          optionText: isChoiceOverrideType(entry.type) ? value.trim() : (entry.optionText || null),
        });
      }
      await loadSiteOverrides();
      return;
    }
    if (action === 'edit') {
      if (!entry) return;
      const shown = entry.skip ? (entry.optionText || entry.value || '') : (entry.value || '');
      const value = prompt(`Value for "${entry.label || entry.key}":`, shown);
      if (value === null) return;
      const trimmed = value.trim();
      if (!trimmed) {
        if (!confirm('Save this field as "leave blank"?')) return;
        await window.VitaSiteOverrides.upsert(site, { ...entry, skip: true, value: '', optionText: null });
      } else {
        await window.VitaSiteOverrides.upsert(site, {
          ...entry, skip: false, value: trimmed,
          optionText: isChoiceOverrideType(entry.type) ? trimmed : (entry.optionText || null),
        });
      }
      await loadSiteOverrides();
    }
  });

  document.getElementById('so-export')?.addEventListener('click', async () => {
    if (!window.VitaSiteOverrides) return;
    try {
      const json = await window.VitaSiteOverrides.exportJSON();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'vita-site-overrides.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { alert('Export failed: ' + e.message); }
  });

  document.getElementById('so-import-btn')?.addEventListener('click', () => {
    document.getElementById('so-import')?.click();
  });
  document.getElementById('so-import')?.addEventListener('change', async e => {
    const input = e.target;
    const file = input.files && input.files[0];
    if (!file || !window.VitaSiteOverrides) return;
    try {
      const text = await file.text();
      const res = await window.VitaSiteOverrides.importJSON(text);
      alert(`Imported site overrides: ${res.added} added, ${res.updated} updated.`);
      await loadSiteOverrides();
    } catch (err) {
      alert('Import failed: ' + err.message);
    } finally {
      input.value = '';
    }
  });

  document.getElementById('so-clear-all')?.addEventListener('click', async () => {
    if (!window.VitaSiteOverrides) return;
    const sites = Object.keys(siteOverridesAll || {});
    if (!sites.length) return;
    if (!confirm(`Clear all saved overrides for ${sites.length} site${sites.length === 1 ? '' : 's'}? This cannot be undone.`)) return;
    for (const site of sites) {
      try { await window.VitaSiteOverrides.clearSite(site); } catch (e) {}
    }
    await loadSiteOverrides();
  });
}

// ---------------------------------------------------------------------------
// Edit Modal
// ---------------------------------------------------------------------------
function openEditModal(fmt) {
  editingFormatId = fmt.id;
  editingMappings = (fmt.fieldMappings || []).map(m => ({ ...m }));
  document.getElementById('cf-edit-name').value = fmt.name || '';
  renderMappingsTable();
  document.getElementById('cf-modal-overlay').style.display = '';
}

function closeEditModal() {
  document.getElementById('cf-modal-overlay').style.display = 'none';
  editingFormatId = null;
  editingMappings = [];
}

function renderMappingsTable() {
  const tbody = document.getElementById('cf-mappings-tbody');
  if (editingMappings.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#94a3b8;padding:16px;">No fields. Click "Add Field" to add one.</td></tr>`;
    return;
  }
  tbody.innerHTML = editingMappings.map((m, i) => `
    <tr data-mapping-index="${i}">
      <td><span class="fp-mapping-label">${escapeHtml(m.label || '—')}</span></td>
      <td>
        <input type="text" class="fp-input fp-input-sm mapping-selector"
          data-index="${i}" value="${escapeHtml(m.selector || '')}" placeholder="CSS selector">
      </td>
      <td>
        <select class="fp-input fp-input-sm mapping-profile-key" data-index="${i}">
          <option value="">— none —</option>
          ${profileKeyOptions(m.profileKey || '')}
        </select>
      </td>
      <td>
        <input type="text" class="fp-input fp-input-sm mapping-custom-value"
          data-index="${i}" value="${escapeHtml(m.customValue || '')}" placeholder="Override value">
      </td>
      <td>
        <button class="btn-danger btn-small mapping-delete-btn" data-index="${i}" title="Remove field">&times;</button>
      </td>
    </tr>
  `).join('');
}

// Live-sync mapping inputs to editingMappings
document.getElementById('cf-mappings-tbody').addEventListener('input', e => {
  const el = e.target;
  const idx = parseInt(el.dataset.index, 10);
  if (isNaN(idx)) return;
  if (el.classList.contains('mapping-selector')) editingMappings[idx].selector = el.value;
  if (el.classList.contains('mapping-profile-key')) editingMappings[idx].profileKey = el.value;
  if (el.classList.contains('mapping-custom-value')) editingMappings[idx].customValue = el.value;
});

document.getElementById('cf-mappings-tbody').addEventListener('click', e => {
  const btn = e.target.closest('.mapping-delete-btn');
  if (!btn) return;
  const idx = parseInt(btn.dataset.index, 10);
  if (!isNaN(idx)) {
    editingMappings.splice(idx, 1);
    renderMappingsTable();
  }
});

document.getElementById('cf-add-field-btn').addEventListener('click', () => {
  editingMappings.push({ label: 'New Field', selector: '', profileKey: '', customValue: '' });
  renderMappingsTable();
});

document.getElementById('cf-modal-close').addEventListener('click', closeEditModal);
document.getElementById('cf-modal-cancel').addEventListener('click', closeEditModal);
document.getElementById('cf-modal-overlay').addEventListener('click', e => {
  if (e.target === document.getElementById('cf-modal-overlay')) closeEditModal();
});

document.getElementById('cf-modal-save').addEventListener('click', async () => {
  const newName = document.getElementById('cf-edit-name').value.trim();
  if (!newName) {
    alert('Format name cannot be empty.');
    return;
  }
  const idx = customFormats.findIndex(f => f.id === editingFormatId);
  if (idx === -1) return;
  customFormats[idx] = {
    ...customFormats[idx],
    name: newName,
    fieldMappings: editingMappings.map(m => ({ ...m }))
  };
  await chrome.storage.local.set({ customFormats });
  renderCustomFormats();
  closeEditModal();
});

// ---------------------------------------------------------------------------
// =====================  SECTION 2: APPLIED JOBS  ==========================
// ---------------------------------------------------------------------------

let appliedJobs = [];
let ajFilterText = '';

function renderAppliedJobs() {
  const filtered = appliedJobs.filter(j => {
    if (!ajFilterText) return true;
    const q = ajFilterText.toLowerCase();
    return (j.title || '').toLowerCase().includes(q) ||
           (j.company || '').toLowerCase().includes(q);
  });

  document.getElementById('aj-count').textContent = appliedJobs.length;

  const empty = document.getElementById('aj-empty');
  const tableWrap = document.getElementById('aj-table-wrap');

  if (filtered.length === 0) {
    empty.style.display = '';
    tableWrap.style.display = 'none';
    return;
  }
  empty.style.display = 'none';
  tableWrap.style.display = '';

  const tbody = document.getElementById('aj-tbody');
  tbody.innerHTML = filtered.map(j => {
    const sc = j.matchScore != null ? j.matchScore : null;
    const scBadge = sc != null
      ? `<span class="badge ${scoreClass(sc)}">${sc}%</span>`
      : '<span class="fp-muted">—</span>';
    const linkCell = j.url
      ? `<a href="${escapeHtml(j.url)}" target="_blank" class="fp-link">View</a>`
      : '<span class="fp-muted">—</span>';
    return `
      <tr>
        <td class="fp-nowrap">${formatDate(j.appliedAt || j.date)}</td>
        <td>${escapeHtml(j.title || j.jobTitle || '—')}</td>
        <td>${escapeHtml(j.company || '—')}</td>
        <td>${scBadge}</td>
        <td><span class="fp-resume-tag">${escapeHtml(j.resumeName || j.resumeUsed || '—')}</span></td>
        <td>${linkCell}</td>
      </tr>
    `;
  }).join('');
}

async function loadAppliedJobs() {
  const result = await chrome.storage.local.get('appliedJobs');
  // sort descending by date
  appliedJobs = (result.appliedJobs || []).sort((a, b) => {
    const ta = a.appliedAt || a.date || 0;
    const tb = b.appliedAt || b.date || 0;
    return tb - ta;
  });
  renderAppliedJobs();
}

document.getElementById('aj-search').addEventListener('input', e => {
  ajFilterText = e.target.value;
  renderAppliedJobs();
});

document.getElementById('aj-clear-btn').addEventListener('click', async () => {
  if (!confirm('Clear all applied jobs? This cannot be undone.')) return;
  appliedJobs = [];
  await chrome.storage.local.set({ appliedJobs: [] });
  renderAppliedJobs();
});

document.getElementById('aj-export-btn').addEventListener('click', () => {
  if (appliedJobs.length === 0) {
    alert('No jobs to export.');
    return;
  }
  const headers = ['Date', 'Job Title', 'Company', 'Match Score', 'Resume Used', 'URL'];
  const rows = appliedJobs.map(j => [
    formatDate(j.appliedAt || j.date),
    j.title || j.jobTitle || '',
    j.company || '',
    j.matchScore != null ? j.matchScore + '%' : '',
    j.resumeName || j.resumeUsed || '',
    j.url || ''
  ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','));

  const csv = [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `applied-jobs-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// ---------------------------------------------------------------------------
// =====================  SECTION 3: RESUME LIBRARY  ========================
// ---------------------------------------------------------------------------

let resumeLibrary = [];

function extractionBadge(status) {
  const map = {
    extracted: 'badge-success',
    pending: 'badge-warn',
    failed: 'badge-error',
    processing: 'badge-info'
  };
  const label = status || 'pending';
  const cls = map[label] || 'badge-info';
  return `<span class="badge ${cls}">${escapeHtml(label)}</span>`;
}

function renderResumeLibrary() {
  document.getElementById('rl-count').textContent = resumeLibrary.length;
  const empty = document.getElementById('rl-empty');
  const grid = document.getElementById('rl-grid');

  if (resumeLibrary.length === 0) {
    empty.style.display = '';
    grid.innerHTML = '';
    return;
  }
  empty.style.display = 'none';

  grid.innerHTML = resumeLibrary.map(r => {
    const rid = escapeHtml(r.id || '');
    const isDefault = !!r.isDefault;

    const labelChips = (r.labels || []).map(l =>
      `<span class="fp-label-chip">${escapeHtml(l)}<button class="fp-label-remove" data-action="remove-label" data-id="${rid}" data-label="${escapeHtml(l)}" title="Remove">×</button></span>`
    ).join('');

    return `
      <div class="fp-resume-card${isDefault && r.source !== 'folder' ? ' is-default' : ''}" data-id="${rid}">
        <div class="fp-resume-card-top">
          <div class="fp-resume-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M14 2H6C4.9 2 4 2.9 4 4V20C4 21.1 4.9 22 6 22H18C19.1 22 20 21.1 20 20V8L14 2Z"/>
              <polyline points="14,2 14,8 20,8"/>
            </svg>
          </div>
          ${r.source === 'folder' ? '' : (isDefault ? `<span class="badge badge-success">Default</span>` : `<button class="btn-secondary btn-small" data-action="set-default" data-id="${rid}" title="Set as default">Set default</button>`)}
        </div>
        <div class="fp-resume-name" title="${escapeHtml(r.name || '')}">${escapeHtml(r.name || 'Untitled')}</div>
        ${r.source === 'folder' ? `<span class="badge badge-info" title="Synced from your linked folder">${r.folderKind === 'cv_base' ? 'Base folder' : (r.folderKind === 'cv_custom' ? 'Custom folder' : 'From folder')}</span>` : ''}
        <div class="fp-resume-meta">
          <span>${formatDate(r.uploadDate)}</span>
          <span>${formatBytes(r.fileSizeBytes)}</span>
        </div>
        <div class="fp-resume-status">${extractionBadge(r.textExtractionStatus)}</div>
        <div class="fp-resume-labels" data-id="${rid}">
          ${labelChips}
          <input class="fp-label-input" type="text" placeholder="+ label" data-id="${rid}" maxlength="30">
        </div>
        <div class="fp-resume-actions">
          <button class="btn-secondary btn-small" data-action="preview-resume" data-id="${rid}">Preview</button>
          ${!isDefault && r.source !== 'folder' ? `<button class="btn-secondary btn-small" data-action="set-default" data-id="${rid}">Set Default</button>` : ''}
          <button class="btn-danger btn-small" data-action="delete-resume" data-id="${rid}">Delete</button>
        </div>
      </div>
    `;
  }).join('');
}

async function loadResumeLibrary() {
  const result = await chrome.storage.local.get('resumeLibrary');
  resumeLibrary = result.resumeLibrary || [];
  renderResumeLibrary();
}

document.getElementById('rl-grid').addEventListener('click', async e => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const id = btn.dataset.id;
  const action = btn.dataset.action;

  if (action === 'preview-resume') {
    const resume = resumeLibrary.find(r => r.id === id);
    if (!resume?.fileBase64) { alert('No file data available for preview.'); return; }
    try {
      const parts = resume.fileBase64.split(',');
      const mime = (parts[0].match(/data:([^;]+)/) || [])[1] || resume.mimeType || 'application/pdf';
      const binary = atob(parts[1]);
      const arr = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) arr[i] = binary.charCodeAt(i);
      const blob = new Blob([arr], { type: mime });
      const blobUrl = URL.createObjectURL(blob);
      window.open(blobUrl, '_blank');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } catch (e) { alert('Preview error: ' + e.message); }
  }

  if (action === 'set-default') {
    resumeLibrary = resumeLibrary.map(r => ({ ...r, isDefault: r.id === id }));
    await chrome.storage.local.set({ resumeLibrary });
    renderResumeLibrary();
  }

  if (action === 'delete-resume') {
    const resume = resumeLibrary.find(r => r.id === id);
    const name = resume ? (resume.name || 'this resume') : 'this resume';
    if (!confirm(`Delete "${name}"? This cannot be undone.`)) return;
    resumeLibrary = resumeLibrary.filter(r => r.id !== id);
    await chrome.storage.local.set({ resumeLibrary });
    renderResumeLibrary();
  }

  if (action === 'remove-label') {
    const label = btn.dataset.label;
    const resume = resumeLibrary.find(r => r.id === id);
    if (!resume) return;
    resume.labels = (resume.labels || []).filter(l => l !== label);
    await chrome.storage.local.set({ resumeLibrary });
    renderResumeLibrary();
  }
});

// Label add — keyboard Enter on label input
document.getElementById('rl-grid').addEventListener('keydown', async e => {
  if (e.key !== 'Enter') return;
  const input = e.target.closest('.fp-label-input');
  if (!input) return;
  e.preventDefault();
  const label = input.value.trim();
  const id = input.dataset.id;
  if (!label || !id) return;
  const resume = resumeLibrary.find(r => r.id === id);
  if (!resume) return;
  resume.labels = resume.labels || [];
  if (!resume.labels.includes(label)) {
    resume.labels.push(label);
    await chrome.storage.local.set({ resumeLibrary });
    renderResumeLibrary();
  }
});

// ---------------------------------------------------------------------------
// =====================  SECTION 4: MY ANSWERS (AnswerBank)  ===============
// ---------------------------------------------------------------------------

let answerBankCache = [];
let learnedCache = [];
let lowconfCache = [];

const AB_CAT_LABELS = { work_auth: 'Work auth', sponsorship: 'Sponsorship', logistics: 'Logistics', eeo: 'Voluntary / EEO', general: 'General' };

// Priority bucket: answered > stored priority > eeo default > required default.
function abPriority(q) {
  if (q.answer && String(q.answer).trim()) return 'answered';
  const p = String(q.priority || '').toLowerCase();
  if (p === 'non-priority' || p === 'non_priority' || p === 'optional' || p === 'low') return 'non-priority';
  if (p === 'required' || p === 'high') return 'required';
  if (q.category === 'eeo' || q.eeo) return 'non-priority';
  return 'required';
}

function abMatchesFilter(item, labelText, category, needsReview) {
  const q = (document.getElementById('ab-search')?.value || '').toLowerCase();
  const f = document.getElementById('ab-filter')?.value || '';
  if (f === 'needs_review' && !needsReview) return false;
  if (f && f !== 'needs_review' && category !== f) return false;
  if (q && !(labelText || '').toLowerCase().includes(q)) return false;
  return true;
}

function abProgress() {
  const answered = answerBankCache.filter(q => q.answer && String(q.answer).trim()).length;
  const total = answerBankCache.length;
  const pct = total ? Math.round((answered / total) * 100) : 0;
  const el = document.getElementById('ab-progress');
  if (el) el.innerHTML = `<div style="display:flex;align-items:center;gap:10px;font-size:13px;">
    <div style="flex:1;background:#e2e8f0;border-radius:6px;height:8px;overflow:hidden;">
      <div style="width:${pct}%;background:#1e40af;height:8px;"></div></div>
    <span>${answered}/${total} answered (${pct}%)</span></div>`;
  const cnt = document.getElementById('ab-count');
  if (cnt) cnt.textContent = total;
}

const AB_OTHER = '__other__';
function abCard(q) {
  const id = escapeHtml(q.id);
  const cat = AB_CAT_LABELS[q.category] || q.category || 'General';
  const origin = q.origin === 'ai' ? ' · AI' : (q.origin === 'learned' ? ' · learned' : '');
  const needsReview = q.status === 'needs_review'
    ? ' <span class="badge badge-warn">needs review</span>' : '';
  // Region chip on work-auth/sponsorship cards → jumps to the Profile region.
  let regionChip = '';
  if (q.category === 'work_auth' || q.category === 'sponsorship') {
    const r = document.getElementById('workRegion')?.value || '';
    const rn = { us: 'US', uk: 'UK', eu: 'EU', ca: 'CA', in: 'IN', au: 'AU' }[r] || 'unset';
    regionChip = ` <button class="fp-count-badge" data-ab-region title="Answers follow your Profile work region — click to review">region: ${escapeHtml(rn)}</button>`;
  }
  let control = '';
  const isList = q.type === 'select' && Array.isArray(q.options) && q.options.length > 0;
  if (q.type === 'yes_no' || isList) {
    // Every standard question is a dropdown; "Not set" means Vita leaves it blank.
    const saved = String(q.answer || '');
    const choices = isList ? q.options.map(o => [o, o]) : [['yes', 'Yes'], ['no', 'No']];
    const current = isList ? saved : saved.toLowerCase();
    if (current && !choices.some(([v]) => v === current)) choices.push([current, current]); // the user's own wording
    const opts = choices.map(([v, t]) => `<option value="${escapeHtml(v)}"${v === current ? ' selected' : ''}>${escapeHtml(t)}</option>`).join('');
    const other = isList && !q.eeo && q.id !== 'visa_type' ? `<option value="${AB_OTHER}">Other…</option>` : '';
    control = `<select class="fp-input" data-ab-select="${id}" aria-label="${escapeHtml(q.question)}" style="max-width:320px;">
      <option value="">Not set</option>${opts}${other}</select>`;
  } else {
    control = `<input type="text" class="fp-input" data-ab-text="${id}" value="${escapeHtml(q.answer || '')}" placeholder="Your answer…" style="max-width:320px;">`;
  }
  if (q.previousAnswer && !q.answer) {
    control += `<small data-ab-previous>Earlier versions filled in “${escapeHtml(/^(yes|no)$/i.test(q.previousAnswer) ? q.previousAnswer[0].toUpperCase() + q.previousAnswer.slice(1) : q.previousAnswer)}” for you. Choose your answer to use it.</small>`;
  }
  return `<div class="fp-table-wrap" style="margin-bottom:8px;padding:10px 12px;" data-ab-card="${id}">
    <div style="font-size:13px;font-weight:600;margin-bottom:2px;">${escapeHtml(q.question)}</div>
    <div style="font-size:11px;color:#64748b;margin-bottom:8px;">${escapeHtml(cat)}${escapeHtml(origin)}${needsReview}${regionChip}</div>
    ${control}${abWordings(q)}</div>`;
}

// Other wordings of a question. Ones the AI matched wait for a yes.
function abWordings(q) {
  const row = (a, pending) => `
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px;"><span>${escapeHtml(a)}</span>
      ${pending ? `<button class="btn-primary btn-small" data-ab-confirm="${escapeHtml(q.id)}" data-wording="${escapeHtml(a)}" aria-label="Same question: ${escapeHtml(a)}">Same question</button>` : ''}
      <button class="btn-secondary btn-small" data-ab-split="${escapeHtml(q.id)}" data-wording="${escapeHtml(a)}" aria-label="Separate: ${escapeHtml(a)}">Separate</button></div>`;
  const known = q.aliases || [], pending = q.pendingAliases || [];
  return (pending.length ? `<div style="margin-top:8px;font-size:12px;"><strong>Is this the same question?</strong> AI thinks so. It gets this answer only if you agree.${pending.map(a => row(a, true)).join('')}</div>` : '')
    + (known.length ? `<details style="margin-top:8px;font-size:12px;"><summary>Also asked as (${known.length})</summary>${known.map(a => row(a, false)).join('')}</details>` : '');
}

function getOpenGroups() {
  const openMap = {};
  document.querySelectorAll('#ab-groups > details').forEach(d => {
    const text = d.querySelector('summary')?.textContent || '';
    if (text.includes('Required')) openMap.required = d.open;
    if (text.includes('Non-Priority')) openMap.nonp = d.open;
    if (text.includes('Answered')) openMap.ans = d.open;
  });
  return openMap;
}

function renderAnswerBank() {
  abProgress();
  const box = document.getElementById('ab-groups');
  if (!box) return;

  const bank = answerBankCache.filter(item =>
    abMatchesFilter(item, item.question, item.category, item.status === 'needs_review'));
  const req = bank.filter(i => abPriority(i) === 'required');
  const nonp = bank.filter(i => abPriority(i) === 'non-priority');
  const ans = bank.filter(i => abPriority(i) === 'answered');

  const learned = learnedCache.filter(l =>
    abMatchesFilter(l, l.label, l.eeo ? 'eeo' : 'general', true));
  const learnedReq = learned.filter(l => !l.eeo);
  const learnedNonp = learned.filter(l => l.eeo);

  const lowconf = lowconfCache.filter(l =>
    abMatchesFilter(l, l.label, l.eeo ? 'eeo' : 'general', true));
  const lowconfHTML = lowconf.length
    ? `<div style="font-size:12px;font-weight:700;color:#9a3412;margin:6px 0 4px;">⚠ Needs your input — AI wasn't sure, left blank on form:</div>` +
      lowconf.map(lowconfCard).join('')
    : '';

  const prevOpen = getOpenGroups();
  const reqOpen = prevOpen.required !== undefined ? prevOpen.required : true;
  const nonpOpen = prevOpen.nonp !== undefined ? prevOpen.nonp : false;
  // If an answer was just saved, keep Answered group open so user sees it landed safely!
  const ansOpen = window.__vitaJustSavedAnswer ? true : (prevOpen.ans !== undefined ? prevOpen.ans : false);
  window.__vitaJustSavedAnswer = false;

  box.innerHTML =
    abGroup('Required', '🔴', lowconfHTML + learnedReq.map(learnedCard).join('') + req.map(abCard).join(''),
      lowconf.length + learnedReq.length + req.length, reqOpen) +
    abGroup('Non-Priority', '⚪', learnedNonp.map(learnedCard).join('') + nonp.map(abCard).join(''),
      learnedNonp.length + nonp.length, nonpOpen) +
    abGroup('Answered', '✅', ans.map(abCard).join(''), ans.length, ansOpen || ans.some(q => (q.pendingAliases || []).length));

  renderLearned();
}

function abGroup(title, icon, itemsHTML, count, open) {
  return `<details class="fp-collapse"${open ? ' open' : ''}>` +
    `<summary>${icon} ${escapeHtml(title)} <span class="fp-count-badge">${count}</span></summary>` +
    `<div class="fp-collapse-body">${itemsHTML || '<div class="fp-empty-state"><p>Nothing here yet.</p></div>'}</div></details>`;
}

function learnedCard(l) {
  return `<div class="fp-table-wrap" style="margin-bottom:8px;padding:10px 12px;">
    <div style="font-size:13px;font-weight:600;">${escapeHtml(l.label || '')}</div>
    <div style="font-size:11px;color:#64748b;margin:2px 0 8px;">
      ${escapeHtml(l.hostname || '')}${l.eeo ? ' · EEO' : ''}${l.type ? ' · ' + escapeHtml(l.type) : ''}
      ${(l.options || []).length ? ' · options: ' + escapeHtml(l.options.slice(0, 5).join(' / ')) : ''}
      ${l.required ? ' · <span class="badge badge-warn">required on form</span>' : ''}
      <span class="badge badge-info">raw · pending AI cleanup</span>
    </div>
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
      <input type="text" class="fp-input" id="learned-ans-${escapeHtml(l.id)}" placeholder="Answer (for future autofill)…" style="max-width:280px;">
      <button class="btn-primary btn-small" data-learned-save="${escapeHtml(l.id)}">Save answer</button>
      <button class="btn-secondary btn-small" data-learned-dismiss="${escapeHtml(l.id)}">Dismiss</button>
    </div>
  </div>`;
}

function lowconfCard(l) {
  return `<div class="fp-table-wrap" style="margin-bottom:8px;padding:10px 12px;border-left:3px solid #ea580c;">
    <div style="font-size:13px;font-weight:600;">${escapeHtml(l.label || '')}</div>
    <div style="font-size:11px;color:#64748b;margin:2px 0 8px;">
      ${escapeHtml(l.hostname || '')}${l.section ? ' · ' + escapeHtml(l.section) : ''} ·
      <span class="badge badge-warn">AI confidence ${Math.round((l.confidence || 0) * 100)}%</span>
    </div>
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
      <input type="text" class="fp-input" id="lowconf-ans-${escapeHtml(l.id)}" value="${escapeHtml(l.suggestion || '')}" placeholder="Correct answer…" style="max-width:280px;">
      <button class="btn-primary btn-small" data-lowconf-save="${escapeHtml(l.id)}">Save answer</button>
      <button class="btn-secondary btn-small" data-lowconf-dismiss="${escapeHtml(l.id)}">Dismiss</button>
    </div>
  </div>`;
}

function renderLearned() {
  const badge = document.getElementById('nav-learned-badge');
  const n = learnedCache.length + lowconfCache.length;
  if (badge) {
    badge.style.display = n > 0 ? '' : 'none';
    badge.textContent = n;
  }
  const cnt = document.getElementById('ab-learned-count');
  if (cnt) cnt.textContent = learnedCache.length;
}

async function loadAnswerBank() {
  if (typeof ensureSeeded === 'function') {
    answerBankCache = await ensureSeeded();
  } else if (typeof getAnswerBank === 'function') {
    answerBankCache = (await getAnswerBank()) || [];
  } else {
    const local = await chrome.storage.local.get(['answerBank', 'answerBankBackup']);
    const sync = await chrome.storage.sync.get(['answerBank']);
    answerBankCache = (Array.isArray(local.answerBank) && local.answerBank.length > 0)
      ? local.answerBank
      : (Array.isArray(local.answerBankBackup) ? local.answerBankBackup : (sync.answerBank || []));
  }
  if (typeof migrateBlankDefaults === 'function') {
    const migrated = await migrateBlankDefaults();
    if (migrated && typeof getAnswerBank === 'function') {
      const fresh = await getAnswerBank();
      if (fresh) answerBankCache = fresh;
    }
  }
  if (typeof tidyQuestions === 'function') answerBankCache = (await tidyQuestions()) || answerBankCache;
  if (typeof getLearnedQueue === 'function') learnedCache = await getLearnedQueue();
  if (typeof getLowConfQueue === 'function') lowconfCache = await getLowConfQueue();
  try {
    const local = await chrome.storage.local.get(['workRegion']);
    const sync = await chrome.storage.sync.get(['workRegion']);
    const workRegion = local.workRegion || sync.workRegion || '';
    if (workRegion) await syncBankVisaOptions(workRegion);
  } catch (e) {}
  renderAnswerBank();
  renderLearned();
  loadStructuredProfile();
}

document.getElementById('ab-search')?.addEventListener('input', renderAnswerBank);
document.getElementById('ab-filter')?.addEventListener('change', renderAnswerBank);

// Grouped list: bank yes/no + selects/text, learned save/dismiss, low-conf save/dismiss.
document.getElementById('ab-groups')?.addEventListener('click', async e => {
  const region = e.target.closest('[data-ab-region]');
  if (region) {
    const grp = document.getElementById('ab-profile-group');
    if (grp && !grp.open) grp.open = true;
    const sel = document.getElementById('workRegion');
    if (sel) { sel.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); sel.focus(); }
    return;
  }
  const save = e.target.closest('[data-learned-save]');
  const dismiss = e.target.closest('[data-learned-dismiss]');
  if (save || dismiss) {
    if (save) {
      const id = save.getAttribute('data-learned-save');
      const inputEl = document.getElementById(`learned-ans-${id}`);
      const ans = inputEl?.value?.trim() || '';
      if (!ans) {
        fpFlashSaved('Please enter an answer before saving.', true);
        inputEl?.focus();
        return;
      }
      if (typeof promoteLearned === 'function') {
        answerBankCache = await promoteLearned(id, ans) || answerBankCache;
        window.__vitaJustSavedAnswer = true;
        fpFlashSaved(`Saved answer: "${ans.length > 25 ? ans.slice(0, 25) + '…' : ans}"`);
      }
    } else if (dismiss && typeof dismissLearned === 'function') {
      await dismissLearned(dismiss.getAttribute('data-learned-dismiss'));
      fpFlashSaved('Dismissed question');
    }
    if (typeof getLearnedQueue === 'function') learnedCache = await getLearnedQueue();
    renderAnswerBank();
    renderLearned();
    return;
  }
  const same = e.target.closest('[data-ab-confirm]');
  if (same) {
    answerBankCache = await confirmWording(same.dataset.abConfirm, same.dataset.wording);
    fpFlashSaved('Wording saved');
    renderAnswerBank();
    return;
  }
  const split = e.target.closest('[data-ab-split]');
  if (split) {
    answerBankCache = await splitWording(split.dataset.abSplit, split.dataset.wording);
    learnedCache = await getLearnedQueue();
    fpFlashSaved('Now a separate question');
    renderAnswerBank();
    return;
  }
  const lcSave = e.target.closest('[data-lowconf-save]');
  const lcDismiss = e.target.closest('[data-lowconf-dismiss]');
  if (lcSave || lcDismiss) {
    if (lcSave) {
      const id = lcSave.getAttribute('data-lowconf-save');
      const inputEl = document.getElementById(`lowconf-ans-${id}`);
      const ans = inputEl?.value?.trim() || '';
      if (!ans) {
        fpFlashSaved('Please enter an answer before saving.', true);
        inputEl?.focus();
        return;
      }
      if (typeof saveLowConfAnswer === 'function') {
        answerBankCache = await saveLowConfAnswer(id, ans) || answerBankCache;
        window.__vitaJustSavedAnswer = true;
        fpFlashSaved(`Saved answer: "${ans.length > 25 ? ans.slice(0, 25) + '…' : ans}"`);
      }
    } else if (lcDismiss && typeof dismissLowConf === 'function') {
      await dismissLowConf(lcDismiss.getAttribute('data-lowconf-dismiss'));
      fpFlashSaved('Dismissed question');
    }
    if (typeof getLowConfQueue === 'function') lowconfCache = await getLowConfQueue();
    renderAnswerBank();
    renderLearned();
  }
});

  document.getElementById('ab-groups')?.addEventListener('change', async e => {
    const sel = e.target.closest('[data-ab-select]');
    const txt = e.target.closest('[data-ab-text]');
    if (typeof upsertAnswer !== 'function') return;
    if (sel && sel.value === AB_OTHER) {
      // Swap in a text box; its own change event saves the answer.
      const box = document.createElement('input');
      box.type = 'text';
      box.className = 'fp-input';
      box.style.maxWidth = '320px';
      box.placeholder = 'Your answer…';
      box.setAttribute('aria-label', sel.getAttribute('aria-label') || 'Your answer');
      box.setAttribute('data-ab-text', sel.getAttribute('data-ab-select'));
      sel.replaceWith(box);
      box.focus();
      return;
    }
    if (sel) {
      const id = sel.getAttribute('data-ab-select');
      answerBankCache = await upsertAnswer({ id, answer: sel.value, status: sel.value ? 'answered' : 'needs_review' });
      fpFlashSaved(sel.value ? 'Answer saved' : 'Answer cleared');
    } else if (txt) {
      const id = txt.getAttribute('data-ab-text');
      answerBankCache = await upsertAnswer({ id, answer: txt.value, status: txt.value.trim() ? 'answered' : 'needs_review' });
      fpFlashSaved(txt.value.trim() ? 'Answer saved' : 'Answer cleared');
    }
    if (typeof getLearnedQueue === 'function') learnedCache = await getLearnedQueue();
    if (typeof getLowConfQueue === 'function') lowconfCache = await getLowConfQueue();
    renderAnswerBank();
  });
function normalizeSummaryHTML(s) {
  if (!s) return '';
  const parts = [`Merged <strong>${s.merged || 0}</strong> into existing`,
    `<strong>${s.added || 0}</strong> new cleaned`,
    `<strong>${s.mergedExisting || 0}</strong> existing dupe(s) merged`,
    `<strong>${s.discarded || 0}</strong> discarded`];
  if ((s.conflicts || []).length) {
    parts.push(`<strong>${s.conflicts.length}</strong> conflict(s) need you: ` +
      s.conflicts.map(c => escapeHtml(c.question || '')).join('; '));
  }
  return parts.join(' · ');
}

function normalizeBoxHTML(inner) {
  return `<div class="fp-table-wrap" style="padding:10px 12px;font-size:13px;">${inner}
    <div style="margin-top:4px;"><button class="btn-secondary btn-small" id="ab-ai-clear">Dismiss</button></div></div>`;
}

function wireNormalizeDismiss(box) {
  document.getElementById('ab-ai-clear')?.addEventListener('click', () => { if (box) box.innerHTML = ''; });
}

// Manual normalize of the learned queue (auto-runs from the content script too).
document.getElementById('ab-normalize-btn')?.addEventListener('click', async () => {
  const box = document.getElementById('ab-ai-suggest');
  if (box) box.innerHTML = '<p style="font-size:13px;">Normalizing learned questions with AI…</p>';
  try {
    const { aiConfig = {} } = await chrome.storage.sync.get(['aiConfig']);
    const r = (typeof requestNormalize === 'function')
      ? await requestNormalize({ source: 'learned', aiConfig })
      : { success: false, error: 'AnswerBank module not loaded' };
    await loadAnswerBank();
    if (!r.success) { if (box) box.innerHTML = `<p style="font-size:13px;color:#b45309;">${escapeHtml(r.error || 'AI unavailable')}</p>`; return; }
    if (box) box.innerHTML = r.noop
      ? '<p style="font-size:13px;">Nothing new to normalize.</p>'
      : normalizeBoxHTML(normalizeSummaryHTML(r.summary));
    wireNormalizeDismiss(box);
  } catch (err) {
    if (box) box.innerHTML = `<p style="font-size:13px;color:#b45309;">${escapeHtml(err.message)}</p>`;
  }
});

// Smart review: prefill from resume+master, ask only what's missing/ambiguous
document.getElementById('ab-gap-btn')?.addEventListener('click', async () => {
  const box = document.getElementById('ab-ai-suggest');
  if (box) box.innerHTML = '<p style="font-size:13px;">Analyzing resume + Master against your answers…</p>';
  try {
    const { resumeLibrary = [] } = await chrome.storage.local.get(['resumeLibrary']);
    const { aiConfig = {} } = await chrome.storage.sync.get(['aiConfig']);
    const seed = resumeLibrary.find(r => r.textExtractionStatus === 'success') || resumeLibrary[0];
    if (!seed?.textContent) { if (box) box.innerHTML = '<p style="font-size:13px;color:#b45309;">Upload a resume first so AI has context.</p>'; return; }
    const master = (typeof getMasterDoc === 'function') ? await getMasterDoc() : null;
    const masterSummary = master ? JSON.stringify({
      summary: master.summary,
      skills: (master.skills || []).filter(s => !s.excluded).map(s => s.name),
      experience: (master.experience || []).map(e => `${e.title} @ ${e.company} (${e.start || ''}-${e.current ? 'present' : (e.end || '')})`),
      projects: (master.projects || []).filter(p => !p.excluded).map(p => p.name),
    }) : '';
    const res = (typeof requestGapAnalysis === 'function')
      ? await requestGapAnalysis(seed.textContent, masterSummary, aiConfig)
      : { success: false, error: 'AnswerBank module not loaded' };
    if (!res.success) { if (box) box.innerHTML = `<p style="font-size:13px;color:#b45309;">${escapeHtml(res.error || 'AI unavailable')}</p>`; return; }
    // Prefill applies directly (never overwrites user answers); new questions
    // go through AI normalize (dedupe + clean + company/role-agnostic wording).
    const applied = (typeof applyGapResult === 'function')
      ? await applyGapResult(res.prefill, []) : null;
    let normPart = '';
    const gapQs = res.questions || [];
    if (gapQs.length && typeof requestNormalize === 'function') {
      const r = await requestNormalize({
        source: 'ai-gap', aiConfig,
        newQuestions: gapQs.map((q, i) => ({
          tempId: q.id || ('g' + i), label: q.question, type: q.type,
          options: q.options, required: false, eeo: q.category === 'eeo',
        })),
      });
      if (r.success && !r.noop) normPart = `<br>${normalizeSummaryHTML(r.summary)}`;
      else if (!r.success && typeof applyGapResult === 'function') {
        // Normalize unavailable — queue questions raw so nothing is lost.
        const raw = await applyGapResult([], gapQs);
        if (raw) normPart = `<br>Normalize unavailable — <strong>${raw.addedQ || 0}</strong> question(s) queued raw.`;
      }
    }
    await loadAnswerBank();
    if (box) box.innerHTML = `<div class="fp-table-wrap" style="padding:10px 12px;font-size:13px;">
      Prefilled <strong>${applied ? applied.applied : 0}</strong> (high confidence) ·
      <strong>${applied ? applied.queued : 0}</strong> need your confirmation${normPart}.
      <div style="margin-top:4px;"><button class="btn-secondary btn-small" id="ab-gap-clear">Dismiss</button></div></div>`;
    document.getElementById('ab-gap-clear')?.addEventListener('click', () => { if (box) box.innerHTML = ''; });
  } catch (err) {
    if (box) box.innerHTML = `<p style="font-size:13px;color:#b45309;">${escapeHtml(err.message)}</p>`;
  }
});

// AI question top-up
document.getElementById('ab-ai-btn')?.addEventListener('click', async () => {
  const box = document.getElementById('ab-ai-suggest');
  if (box) box.innerHTML = '<p style="font-size:13px;">Generating…</p>';
  try {
    const { resumeLibrary = [] } = await chrome.storage.local.get(['resumeLibrary']);
    const { aiConfig = {} } = await chrome.storage.sync.get(['aiConfig']);
    const seed = resumeLibrary.find(r => r.textExtractionStatus === 'success') || resumeLibrary[0];
    if (!seed?.textContent) { if (box) box.innerHTML = '<p style="font-size:13px;color:#b45309;">Upload a resume first so AI has context.</p>'; return; }
    const res = (typeof requestAIQuestions === 'function')
      ? await requestAIQuestions(seed.textContent, aiConfig)
      : { success: false, error: 'AI module not loaded' };
    if (!res.success) { if (box) box.innerHTML = `<p style="font-size:13px;color:#b45309;">${escapeHtml(res.error || 'AI unavailable')}</p>`; return; }
    const pending = res.questions || [];
    if (box) box.innerHTML = `<div class="fp-table-wrap" style="padding:10px 12px;">
      <div style="font-size:13px;font-weight:600;margin-bottom:8px;">AI suggested ${pending.length} question(s)</div>
      ${pending.map(p => `<div style="font-size:13px;margin:4px 0;">• ${escapeHtml(p.question)} <span style="color:#64748b;">(${escapeHtml(p.category || '')})</span></div>`).join('')}
      <div style="margin-top:8px;display:flex;gap:8px;">
        <button class="btn-primary btn-small" id="ab-ai-accept">Accept all to review queue</button>
        <button class="btn-secondary btn-small" id="ab-ai-discard">Discard</button>
      </div></div>`;
    document.getElementById('ab-ai-accept')?.addEventListener('click', async () => {
      // Accept runs through AI normalize so suggestions are deduped + cleaned
      // against the bank (company/role-agnostic) instead of raw-appended.
      if (box) box.innerHTML = '<p style="font-size:13px;">Normalizing suggestions with AI…</p>';
      try {
        const { aiConfig = {} } = await chrome.storage.sync.get(['aiConfig']);
        if (typeof requestNormalize === 'function') {
          const r = await requestNormalize({
            source: 'ai-suggest', aiConfig,
            newQuestions: pending.map((p, i) => ({
              tempId: 's' + i, label: p.question, type: p.type,
              options: p.options, required: false, eeo: p.category === 'eeo',
            })),
          });
          await loadAnswerBank();
          if (box) box.innerHTML = r.success && !r.noop
            ? normalizeBoxHTML(normalizeSummaryHTML(r.summary))
            : `<p style="font-size:13px;">${r.success ? 'Nothing new to add.' : escapeHtml(r.error || 'AI unavailable')}</p>`;
          wireNormalizeDismiss(box);
        } else if (typeof acceptAIQuestions === 'function') {
          const r = await acceptAIQuestions(pending);
          answerBankCache = r.bank;
          renderAnswerBank();
          if (box) box.innerHTML = '';
        }
      } catch (err) {
        if (box) box.innerHTML = `<p style="font-size:13px;color:#b45309;">${escapeHtml(err.message)}</p>`;
      }
    });
    document.getElementById('ab-ai-discard')?.addEventListener('click', () => { if (box) box.innerHTML = ''; });
  } catch (err) {
    if (box) box.innerHTML = `<p style="font-size:13px;color:#b45309;">${escapeHtml(err.message)}</p>`;
  }
});

// Structured profile (workHistory / education / skills in sync storage)
async function loadStructuredProfile() {
  const cfg = await chrome.storage.sync.get(['workHistory', 'education', 'skills']);
  const fmt = (v) => (typeof v === 'string' ? v : JSON.stringify(v || [], null, 1));
  const w = document.getElementById('sp-workHistory'); if (w && !w.dataset.touched) w.value = cfg.workHistory ? fmt(cfg.workHistory) : '';
  const ed = document.getElementById('sp-education'); if (ed && !ed.dataset.touched) ed.value = cfg.education ? fmt(cfg.education) : '';
  const sk = document.getElementById('sp-skills');
  if (sk && !sk.dataset.touched) sk.value = Array.isArray(cfg.skills) ? cfg.skills.join(', ') : (cfg.skills || '');
}

['sp-workHistory', 'sp-education', 'sp-skills'].forEach(id => {
  document.getElementById(id)?.addEventListener('input', e => { e.target.dataset.touched = '1'; });
});

document.getElementById('sp-save-btn')?.addEventListener('click', async () => {
  const st = document.getElementById('sp-status');
  try {
    const parseArr = (id) => {
      const raw = document.getElementById(id)?.value.trim() || '';
      if (!raw) return [];
      return JSON.parse(raw);
    };
    const workHistory = parseArr('sp-workHistory');
    const education = parseArr('sp-education');
    const skills = (document.getElementById('sp-skills')?.value || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!Array.isArray(workHistory) || !Array.isArray(education)) throw new Error('Work history and education must be JSON arrays');
    await chrome.storage.sync.set({ workHistory, education, skills });
    if (st) { st.textContent = 'Saved'; st.style.color = '#1e40af'; }
  } catch (err) {
    if (st) { st.textContent = 'Error: ' + err.message; st.style.color = '#dc2626'; }
  }
});

document.getElementById('sp-seed-btn')?.addEventListener('click', async () => {
  const st = document.getElementById('sp-status');
  const doc = (typeof getMasterDoc === 'function') ? await getMasterDoc() : null;
  if (!doc) { if (st) { st.textContent = 'Master Doc is empty — import first.'; st.style.color = '#b45309'; } return; }
  const workHistory = (doc.experience || []).map(e => ({
    company: e.company, title: e.title, start: e.start, end: e.end,
    current: !!e.current, description: (e.bullets || []).map(b => b.text).join(' '),
  }));
  const education = (doc.education || []).map(e => ({ school: e.school, degree: e.degree, field: e.field, gradYear: e.year }));
  const skills = (doc.skills || []).filter(s => !s.excluded).map(s => s.name);
  await chrome.storage.sync.set({ workHistory, education, skills });
  for (const id of ['sp-workHistory', 'sp-education', 'sp-skills']) delete document.getElementById(id)?.dataset.touched;
  await loadStructuredProfile();
  if (st) { st.textContent = 'Seeded from Master'; st.style.color = '#1e40af'; }
});

// ---------------------------------------------------------------------------
// =====================  SECTION 5: MASTER DOC  =============================
// ---------------------------------------------------------------------------

let masterCache = null;
let presetsCache = [];
let masterSelection = { skillIds: [], bulletIds: [], projectIds: [] };

function mdItemRow(html) { return html; }

function renderMaster() {
  const src = document.getElementById('md-source');
  const box = document.getElementById('md-content');
  if (!masterCache || (!masterCache.sourceFile && (masterCache.skills || []).length === 0)) {
    if (src) src.innerHTML = '';
    if (box) box.innerHTML = '<div class="fp-empty-state"><p>No Master Doc yet.</p><small>Import your Word/PDF master resume, then Structure with AI.</small></div>';
    renderPresets();
    return;
  }
  if (src) {
    const f = masterCache.sourceFile;
    src.innerHTML = f ? `<div class="fp-table-wrap" style="padding:8px 12px;font-size:13px;">
      Source: <strong>${escapeHtml(f.name)}</strong> · imported ${formatDate(f.importDate)} · ${(f.textContent || '').length} chars</div>` : '';
  }
  const skillHtml = (masterCache.skills || []).map(s => `
    <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;margin:2px 6px 2px 0;${s.excluded ? 'opacity:.45;text-decoration:line-through;' : ''}">
      <input type="checkbox" data-md-skill="${escapeHtml(s.id)}"${masterSelection.skillIds.includes(s.id) ? ' checked' : ''}> ${escapeHtml(s.name)}
    </label>`).join('');
  const expHtml = (masterCache.experience || []).map(e => `
    <div style="margin-bottom:10px;font-size:13px;">
      <div style="font-weight:600;">${escapeHtml(e.title || '')} — ${escapeHtml(e.company || '')}</div>
      ${(e.bullets || []).map(b => `
        <label style="display:flex;gap:6px;align-items:flex-start;font-size:12px;margin:3px 0;${b.excluded ? 'opacity:.45;' : ''}">
          <input type="checkbox" data-md-bullet="${escapeHtml(b.id)}"${masterSelection.bulletIds.includes(b.id) ? ' checked' : ''}>
          <span>${escapeHtml(b.text)}${b.excluded ? ' (excluded)' : ''}</span>
        </label>`).join('')}
    </div>`).join('');
  const projHtml = (masterCache.projects || []).map(p => `
    <div style="margin-bottom:10px;font-size:13px;${p.excluded ? 'opacity:.6;' : ''}">
      <label style="display:flex;gap:6px;align-items:center;font-weight:600;">
        <input type="checkbox" data-md-project="${escapeHtml(p.id)}"${masterSelection.projectIds.includes(p.id) ? ' checked' : ''}>
        ${escapeHtml(p.name || '')}${p.excluded ? ` <span class="badge badge-warn">excluded: ${escapeHtml(p.excludeReason || '')}</span>` : ''}
      </label>
      ${p.detail ? `<div style="font-size:12px;color:#475569;margin:2px 0 2px 22px;">${escapeHtml(p.detail)}</div>` : ''}
      ${(p.bullets || []).map(b => `
        <label style="display:flex;gap:6px;align-items:flex-start;font-size:12px;margin:3px 0 3px 22px;${b.excluded ? 'opacity:.45;' : ''}">
          <input type="checkbox" data-md-bullet="${escapeHtml(b.id)}"${masterSelection.bulletIds.includes(b.id) ? ' checked' : ''}>
          <span>${escapeHtml(b.text)}</span>
        </label>`).join('')}
    </div>`).join('');
  if (box) box.innerHTML = `
    <h4 style="font-size:13px;">Skills</h4><div style="margin-bottom:10px;">${skillHtml || '<small>None</small>'}</div>
    <h4 style="font-size:13px;">Experience</h4>${expHtml || '<small>None</small>'}
    <h4 style="font-size:13px;">Projects</h4>${projHtml || '<small>None</small>'}
    <h4 style="font-size:13px;">Education</h4>
    <div style="font-size:12px;">${(masterCache.education || []).map(e => `${escapeHtml(e.degree || '')} — ${escapeHtml(e.school || '')} (${escapeHtml(e.year || '')})`).join('<br>') || '<small>None</small>'}</div>`;
  renderPresets();
}

function renderPresets() {
  const box = document.getElementById('md-presets');
  const sel = document.getElementById('tailor-preset');
  if (box) box.innerHTML = presetsCache.length ? presetsCache.map(p => `
    <div class="fp-table-wrap" style="margin-bottom:8px;padding:10px 12px;font-size:13px;">
      <strong>${escapeHtml(p.name)}</strong>
      ${p.targetRole ? `<span style="color:#64748b;"> · ${escapeHtml(p.targetRole)}</span>` : ''}
      <span style="color:#64748b;"> · ${(p.selection?.bulletIds || []).length} bullets · ${(p.selection?.projectIds || []).length} projects</span>
      <div style="margin-top:6px;display:flex;gap:6px;">
        <button class="btn-secondary btn-small" data-preset-load="${escapeHtml(p.id)}">Load selection</button>
        <button class="btn-secondary btn-small" data-preset-text="${escapeHtml(p.id)}">Copy text</button>
        <button class="btn-danger btn-small" data-preset-del="${escapeHtml(p.id)}">Delete</button>
      </div>
    </div>`).join('')
    : '<div class="fp-empty-state"><p>No presets yet. Select items above, then save as preset.</p></div>';
  if (sel) sel.innerHTML = presetsCache.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('')
    + '<option value="__current">Current checkbox selection</option>';
}

async function loadMaster() {
  if (typeof getMasterDoc === 'function') masterCache = await getMasterDoc();
  if (typeof getPresets === 'function') presetsCache = await getPresets();
  renderMaster();
}

document.getElementById('md-content')?.addEventListener('change', e => {
  const t = e.target;
  const toggle = (arr, id) => {
    const i = arr.indexOf(id);
    if (t.checked && i < 0) arr.push(id);
    if (!t.checked && i >= 0) arr.splice(i, 1);
  };
  if (t.dataset.mdSkill) toggle(masterSelection.skillIds, t.dataset.mdSkill);
  if (t.dataset.mdBullet) toggle(masterSelection.bulletIds, t.dataset.mdBullet);
  if (t.dataset.mdProject) toggle(masterSelection.projectIds, t.dataset.mdProject);
});

document.getElementById('md-import-btn')?.addEventListener('click', () => {
  document.getElementById('md-file')?.click();
});

document.getElementById('md-file')?.addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  const box = document.getElementById('md-source');
  if (box) box.innerHTML = '<p style="font-size:13px;">Extracting text…</p>';
  const res = (typeof importMasterFile === 'function')
    ? await importMasterFile(file) : { success: false, error: 'Master module not loaded' };
  if (!res.success && box) box.innerHTML = `<p style="font-size:13px;color:#b45309;">${escapeHtml(res.error)}</p>`;
  masterCache = (typeof getMasterDoc === 'function') ? await getMasterDoc() : null;
  renderMaster();
  e.target.value = '';
});

document.getElementById('md-parse-btn')?.addEventListener('click', async () => {
  const box = document.getElementById('md-content');
  if (box) box.innerHTML = '<p style="font-size:13px;">Structuring with AI…</p>';
  try {
    const { aiConfig = {} } = await chrome.storage.sync.get(['aiConfig']);
    const res = (typeof requestParseMaster === 'function')
      ? await requestParseMaster(aiConfig) : { success: false, error: 'Master module not loaded' };
    if (!res.success) { if (box) box.innerHTML = `<p style="font-size:13px;color:#b45309;">${escapeHtml(res.error)}</p>`; return; }
    const applied = (typeof applyParsedMaster === 'function') ? await applyParsedMaster(res.parsed) : { success: false };
    if (!applied.success) { if (box) box.innerHTML = '<p style="font-size:13px;color:#b45309;">Could not merge parse result.</p>'; return; }
    masterCache = applied.doc;
    renderMaster();
  } catch (err) {
    if (box) box.innerHTML = `<p style="font-size:13px;color:#b45309;">${escapeHtml(err.message)}</p>`;
  }
});

document.getElementById('preset-create-btn')?.addEventListener('click', async () => {
  const name = document.getElementById('preset-name')?.value.trim() || 'Untitled preset';
  if (typeof createPreset === 'function') {
    await createPreset({ name, selection: JSON.parse(JSON.stringify(masterSelection)) });
    presetsCache = await getPresets();
    renderPresets();
    const inp = document.getElementById('preset-name'); if (inp) inp.value = '';
  }
});

document.getElementById('md-presets')?.addEventListener('click', async e => {
  const load = e.target.closest('[data-preset-load]');
  const del = e.target.closest('[data-preset-del]');
  const txt = e.target.closest('[data-preset-text]');
  if (load && typeof getPresets === 'function') {
    const p = presetsCache.find(x => x.id === load.getAttribute('data-preset-load'));
    if (p) { masterSelection = JSON.parse(JSON.stringify(p.selection || masterSelection)); renderMaster(); }
  }
  if (del && typeof deletePreset === 'function') {
    if (!confirm('Delete this preset?')) return;
    await deletePreset(del.getAttribute('data-preset-del'));
    presetsCache = await getPresets();
    renderPresets();
  }
  if (txt && masterCache && typeof resolvePresetItems === 'function') {
    const p = presetsCache.find(x => x.id === txt.getAttribute('data-preset-text'));
    if (p) {
      const text = presetToText(resolvePresetItems(masterCache, p));
      try { await navigator.clipboard.writeText(text); txt.textContent = 'Copied!'; setTimeout(() => { txt.textContent = 'Copy text'; }, 1500); } catch (err) {}
    }
  }
});

document.getElementById('tailor-run-btn')?.addEventListener('click', async () => {
  const out = document.getElementById('tailor-out');
  const jd = document.getElementById('tailor-jd')?.value.trim() || '';
  if (!jd) { if (out) out.value = 'Paste a job description first.'; return; }
  if (out) out.value = 'Tailoring…';
  try {
    const { aiConfig = {} } = await chrome.storage.sync.get(['aiConfig']);
    const selId = document.getElementById('tailor-preset')?.value;
    let selection = masterSelection;
    if (selId && selId !== '__current') {
      const p = presetsCache.find(x => x.id === selId);
      if (p) selection = p.selection;
    }
    const res = (typeof requestTailor === 'function')
      ? await requestTailor({ selection }, jd, aiConfig)
      : { success: false, error: 'Master module not loaded' };
    if (!res.success) { if (out) out.value = 'Error: ' + res.error; return; }
    if (out) out.value = tailoredToText(res.tailored);
  } catch (err) {
    if (out) out.value = 'Error: ' + err.message;
  }
});

document.getElementById('tailor-copy-btn')?.addEventListener('click', async e => {
  const out = document.getElementById('tailor-out');
  try { await navigator.clipboard.writeText(out?.value || ''); e.target.textContent = 'Copied!'; setTimeout(() => { e.target.textContent = 'Copy output'; }, 1500); } catch (err) {}
});

// ---------------------------------------------------------------------------
// =====================  SECTION 6: SITE TEMPLATES  =========================
// ---------------------------------------------------------------------------

let siteTemplatesCache = [];
let customRulesCache = [];

async function loadSiteTemplates() {
  const local = await chrome.storage.local.get(['siteTemplates', 'customSiteRules']);
  siteTemplatesCache = local.siteTemplates || [];
  customRulesCache = local.customSiteRules || [];
  renderSiteTemplates();
}

function renderSiteTemplates() {
  const cnt = document.getElementById('st-count');
  if (cnt) cnt.textContent = siteTemplatesCache.length;
  const box = document.getElementById('st-list');
  if (box) box.innerHTML = siteTemplatesCache.length ? siteTemplatesCache.map(t => {
    const fieldTotal = (t.pages || []).reduce((n, p) => n + (p.fields || []).length, 0);
    return `<div class="fp-table-wrap" style="margin-bottom:8px;padding:10px 12px;font-size:13px;">
      <strong>${escapeHtml(t.siteName || '')}</strong>
      <span style="color:#64748b;"> · ${t.pageCount || 0} page(s) · ${fieldTotal} fields · ${formatDate(t.capturedAt)}</span>
      ${t.noPII ? ' <span class="badge badge-success">no PII</span>' : ''}
      <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;">
        <button class="btn-secondary btn-small" data-tpl-dl="${escapeHtml(t.id)}">Download JSON</button>
        <button class="btn-secondary btn-small" data-tpl-copy="${escapeHtml(t.id)}">Copy JSON</button>
        <button class="btn-primary btn-small" data-tpl-parse="${escapeHtml(t.id)}">AI-parse to rule</button>
        <button class="btn-danger btn-small" data-tpl-del="${escapeHtml(t.id)}">Delete</button>
      </div>
      <div id="tpl-parse-${escapeHtml(t.id)}" style="margin-top:6px;font-size:12px;"></div>
    </div>`;
  }).join('')
    : '<div class="fp-empty-state"><p>No templates yet.</p><small>Use “Capture Site Template” on a job page, or upload a JSON file.</small></div>';

  const rules = document.getElementById('st-rules');
  if (rules) rules.innerHTML = customRulesCache.length ? customRulesCache.map(r => `
    <div class="fp-table-wrap" style="margin-bottom:8px;padding:10px 12px;font-size:13px;">
      <strong>${escapeHtml(r.name)}</strong>
      <span style="color:#64748b;"> · id: ${escapeHtml(r.id)} · ${(r.fields || []).length} fields · from ${escapeHtml(r.fromTemplate || 'manual')}</span>
      ${r.notes ? `<div style="font-size:12px;color:#475569;">${escapeHtml(r.notes)}</div>` : ''}
      <div style="margin-top:6px;display:flex;gap:6px;">
        <button class="btn-secondary btn-small" data-rule-copy="${escapeHtml(r.id)}">Copy rule JSON</button>
        <button class="btn-danger btn-small" data-rule-del="${escapeHtml(r.id)}">Delete</button>
      </div>
    </div>`).join('')
    : '<div class="fp-empty-state"><p>No custom rules yet.</p></div>';
}

document.getElementById('st-list')?.addEventListener('click', async e => {
  const dl = e.target.closest('[data-tpl-dl]');
  const copy = e.target.closest('[data-tpl-copy]');
  const parse = e.target.closest('[data-tpl-parse]');
  const del = e.target.closest('[data-tpl-del]');
  const tplOf = (el) => siteTemplatesCache.find(t => t.id === el.dataset.tplDl || el.dataset.tplCopy || el.dataset.tplParse || el.dataset.tplDel);
  if (dl) {
    const t = tplOf(dl); if (!t) return;
    const blob = new Blob([JSON.stringify(t, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `site-template-${t.siteName}.json`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  if (copy) {
    const t = tplOf(copy); if (!t) return;
    try { await navigator.clipboard.writeText(JSON.stringify(t, null, 2)); copy.textContent = 'Copied!'; setTimeout(() => { copy.textContent = 'Copy JSON'; }, 1500); } catch (err) {}
  }
  if (del) {
    if (!confirm('Delete this template?')) return;
    siteTemplatesCache = siteTemplatesCache.filter(t => t.id !== del.dataset.tplDel);
    await chrome.storage.local.set({ siteTemplates: siteTemplatesCache });
    renderSiteTemplates();
  }
  if (parse) {
    const t = tplOf(parse); if (!t) return;
    const out = document.getElementById(`tpl-parse-${t.id}`);
    if (out) out.innerHTML = '<span style="color:#64748b;">Parsing with AI…</span>';
    try {
      const { aiConfig = {} } = await chrome.storage.sync.get(['aiConfig']);
      const resp = await new Promise(resolve => {
        chrome.runtime.sendMessage({ type: 'parseSiteTemplate', template: t, aiConfig }, resolve);
      });
      if (!resp?.success) { if (out) out.innerHTML = `<span style="color:#b45309;">${escapeHtml(resp?.error || 'AI unavailable')}</span>`; return; }
      const { customSiteRules = [] } = await chrome.storage.local.get(['customSiteRules']);
      customRulesCache = customSiteRules;
      renderSiteTemplates();
      try {
        window.VITA_ANALYTICS?.track('rule_parsed', {
          site: t.siteName || window.location.hostname,
          fields: (resp.rule?.fields || []).length,
        });
      } catch (e) {}
    } catch (err) {
      if (out) out.innerHTML = `<span style="color:#b45309;">${escapeHtml(err.message)}</span>`;
    }
  }
});

document.getElementById('st-rules')?.addEventListener('click', async e => {
  const copy = e.target.closest('[data-rule-copy]');
  const del = e.target.closest('[data-rule-del]');
  if (copy) {
    const r = customRulesCache.find(x => x.id === copy.dataset.ruleCopy);
    if (!r) return;
    try { await navigator.clipboard.writeText(JSON.stringify(r, null, 2)); copy.textContent = 'Copied!'; setTimeout(() => { copy.textContent = 'Copy rule JSON'; }, 1500); } catch (err) {}
  }
  if (del) {
    if (!confirm('Delete this custom rule?')) return;
    customRulesCache = customRulesCache.filter(x => x.id !== del.dataset.ruleDel);
    await chrome.storage.local.set({ customSiteRules: customRulesCache });
    renderSiteTemplates();
  }
});

document.getElementById('st-upload-btn')?.addEventListener('click', () => {
  document.getElementById('st-upload')?.click();
});

document.getElementById('st-upload')?.addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const tpl = JSON.parse(text);
    if (!tpl.pages || !tpl.siteName) throw new Error('Not a site-template JSON (need siteName + pages)');
    tpl.id = 'tpl_' + Date.now().toString(36);
    tpl.noPII = tpl.noPII !== false;
    siteTemplatesCache.push(tpl);
    await chrome.storage.local.set({ siteTemplates: siteTemplatesCache });
    renderSiteTemplates();
  } catch (err) {
    alert('Upload failed: ' + err.message);
  }
  e.target.value = '';
});

// ---------------------------------------------------------------------------
// ============  SECTION 3b: LOCAL FOLDERS + COVER LETTER LIBRARY  ==========
// ---------------------------------------------------------------------------

let coverLetterLibraryCache = [];

function renderCoverLetterLibrary() {
  const grid = document.getElementById('cl-grid');
  const empty = document.getElementById('cl-empty');
  const count = document.getElementById('cl-count');
  if (!grid) return;
  if (count) count.textContent = coverLetterLibraryCache.length;
  if (coverLetterLibraryCache.length === 0) {
    if (empty) empty.style.display = '';
    grid.innerHTML = '';
    return;
  }
  if (empty) empty.style.display = 'none';
  grid.innerHTML = coverLetterLibraryCache.map(r => {
    const rid = escapeHtml(r.id || '');
    return `
      <div class="fp-resume-card${r.isDefault && r.source !== 'folder' ? ' is-default' : ''}" data-id="${rid}">
        <div class="fp-resume-card-top">
          <div class="fp-resume-icon">CL</div>
          ${r.source === 'folder' ? '' : (r.isDefault ? `<span class="badge badge-success">Default</span>` : `<button class="btn-secondary btn-small" data-cl-action="set-default" data-id="${rid}">Set default</button>`)}
        </div>
        <div class="fp-resume-name" title="${escapeHtml(r.name || '')}">${escapeHtml(r.name || 'Untitled')}</div>
        ${r.source === 'folder' ? '<span class="badge badge-info" title="Synced from your linked folder; used only by Auto-match from folder">From folder</span>' : ''}
        <div class="fp-resume-meta"><span>${formatDate(r.uploadDate)}</span><span>${formatBytes(r.fileSizeBytes)}</span></div>
        <div class="fp-resume-actions">
          ${!r.isDefault && r.source !== 'folder' ? `<button class="btn-secondary btn-small" data-cl-action="set-default" data-id="${rid}">Set Default</button>` : ''}
          <button class="btn-danger btn-small" data-cl-action="delete" data-id="${rid}">Delete</button>
        </div>
      </div>`;
  }).join('');
}

async function loadCoverLetterLibrary() {
  if (typeof getCoverLetterLibrary === 'function') {
    coverLetterLibraryCache = await getCoverLetterLibrary();
  } else {
    const { coverLetterLibrary = [] } = await chrome.storage.local.get(['coverLetterLibrary']);
    coverLetterLibraryCache = coverLetterLibrary;
  }
  renderCoverLetterLibrary();
}

function localFolderStatus(msg, isErr) {
  const el = document.getElementById('local-folder-status');
  if (el) {
    el.textContent = msg;
    el.classList.toggle('is-warn', !!isErr);
  }
}

// Folder rows show "<folder> · N files" from linked handle + last index.
async function renderFolderRows(syncResult) {
  if (!window.VitaLocalFolder) return;
  const {
    cvBaseFolderIndex = [],
    cvCustomFolderIndex = [],
    cvFolderIndex = [],
    clFolderIndex = []
  } = await chrome.storage.local.get(["cvBaseFolderIndex", "cvCustomFolderIndex", "cvFolderIndex", "clFolderIndex"]);

  const targets = [
    { kind: "cv_base", nameId: "cv-base-folder-name", btnId: "cv-base-folder-link-btn", unlinkId: "cv-base-folder-unlink-btn", index: cvBaseFolderIndex, label: "base resumes" },
    { kind: "cv_custom", nameId: "cv-custom-folder-name", btnId: "cv-custom-folder-link-btn", unlinkId: "cv-custom-folder-unlink-btn", index: cvCustomFolderIndex.length ? cvCustomFolderIndex : cvFolderIndex, label: "custom resumes" },
    { kind: "cl", nameId: "cl-folder-name", btnId: "cl-folder-link-btn", unlinkId: "cl-folder-unlink-btn", index: clFolderIndex, label: "cover letters" }
  ];

  for (const t of targets) {
    const el = document.getElementById(t.nameId);
    const btn = document.getElementById(t.btnId);
    const unlinkBtn = document.getElementById(t.unlinkId);
    if (!el) continue;
    let handle = await window.VitaLocalFolder.loadDirHandle(t.kind);
    if (!handle && t.kind === "cv_custom") {
      handle = await window.VitaLocalFolder.loadDirHandle("cv");
    }
    const r = syncResult && (syncResult[t.kind] || (t.kind === "cv_custom" ? syncResult.cv : null));
    if (!handle) {
      el.textContent = `Not linked. Link one for ${t.label} (scanned recursively).`;
      el.className = "set-desc";
      if (btn) btn.textContent = "Choose folder";
      if (unlinkBtn) unlinkBtn.style.display = "none";
      continue;
    }
    const count = r && r.permitted ? r.files : t.index.length;
    const lapsed = r && r.linked && !r.permitted;
    el.textContent = lapsed
      ? `${handle.name} · access paused — click Sync now to allow`
      : `${handle.name} · ${count} file${count === 1 ? "" : "s"} (scanned recursively)`;
    el.className = "set-desc " + (lapsed ? "is-warn" : "is-ok");
    if (btn) btn.textContent = "Change";
    if (unlinkBtn) unlinkBtn.style.display = "inline-flex";
  }
}

async function syncFolders(interactive) {
  if (!window.VitaLocalFolder?.syncLinkedFolders) return null;
  const res = await window.VitaLocalFolder.syncLinkedFolders(
    { cv: uploadResume, cl: uploadCoverLetter }, { interactive });
  const changed = ["cv_base", "cv_custom", "cv", "cl"].some(k => res[k]?.added || res[k]?.removed);
  if (changed) {
    await loadResumeLibrary();
    await loadCoverLetterLibrary();
  }
  await renderFolderRows(res);
  return res;
}

function describeSync(res) {
  const bits = [];
  for (const [kind, name] of [["cv_base", "base resume"], ["cv_custom", "custom resume"], ["cv", "resume"], ["cl", "cover letter"]]) {
    const r = res && res[kind];
    if (!r || !r.permitted) continue;
    if (r.added) bits.push(`${r.added} ${name}${r.added === 1 ? "" : "s"} added`);
    if (r.removed) bits.push(`${r.removed} removed`);
  }
  return bits.length ? bits.join(", ") + "." : "Up to date.";
}

async function loadFolderSettings() {
  const cfg = await chrome.storage.sync.get(["cvPattern", "clPattern", "resumeMatchStrategy"]);
  const cvp = document.getElementById("cv-pattern");
  const clp = document.getElementById("cl-pattern");
  const strat = document.getElementById("resume-strategy-select");
  if (cvp) cvp.value = cfg.cvPattern || "";
  if (clp) clp.value = cfg.clPattern || "";
  if (strat) {
    strat.value = cfg.resumeMatchStrategy || "search_custom_else_match";
    strat.onchange = () => chrome.storage.sync.set({ resumeMatchStrategy: strat.value });
  }
  await renderFolderRows();
  startFolderAutoSync();
}

// Automatic sync while the dashboard is open: on load, every minute while the
// tab is visible, and whenever you come back to it. Never prompts — if Chrome
// paused folder access, the row says so and Sync now re-allows it.
let folderSyncTimer = null;
let folderSyncBusy = false;
async function autoSyncFolders() {
  if (folderSyncBusy || document.hidden) return;
  folderSyncBusy = true;
  try {
    const res = await syncFolders(false);
    const linked = res && (res.cv?.linked || res.cl?.linked);
    if (linked) {
      const changed = describeSync(res);
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      localFolderStatus(`Synced automatically at ${time}. ${changed}`);
    }
  } catch (e) {} finally { folderSyncBusy = false; }
}
function startFolderAutoSync() {
  autoSyncFolders();
  clearInterval(folderSyncTimer);
  folderSyncTimer = setInterval(autoSyncFolders, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) autoSyncFolders(); });
  window.addEventListener('focus', autoSyncFolders);
}

function setupFolderSettingsAutosave() {
  let t = null;
  const save = () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      await chrome.storage.sync.set({
        cvPattern: document.getElementById('cv-pattern')?.value || '',
        clPattern: document.getElementById('cl-pattern')?.value || '',
      });
    }, 500);
  };
  document.getElementById('cv-pattern')?.addEventListener('input', save);
  document.getElementById('cl-pattern')?.addEventListener('input', save);
}

async function handleLinkFolder(kind) {
  if (!window.VitaLocalFolder) { localFolderStatus("Folder module not loaded.", true); return; }
  const res = await window.VitaLocalFolder.linkFolder(kind);
  if (!res.success) { localFolderStatus(res.error || "Link failed.", true); return; }
  localFolderStatus(`Importing from "${res.folderName}"…`);
  const synced = await syncFolders(true);
  localFolderStatus(`Linked "${res.folderName}". ${describeSync(synced)}`);
}

async function handleUnlinkFolder(kind) {
  if (!window.VitaLocalFolder?.unlinkFolder) return;
  await window.VitaLocalFolder.unlinkFolder(kind);
  if (kind === "cv_custom") {
    await window.VitaLocalFolder.unlinkFolder("cv");
  }
  await loadResumeLibrary();
  await loadCoverLetterLibrary();
  await renderFolderRows();
  localFolderStatus("Folder unlinked.", false);
}

function setupLocalFolders() {
  document.getElementById("cv-base-folder-link-btn")?.addEventListener("click", () => handleLinkFolder("cv_base"));
  document.getElementById("cv-custom-folder-link-btn")?.addEventListener("click", () => handleLinkFolder("cv_custom"));
  document.getElementById("cv-folder-link-btn")?.addEventListener("click", () => handleLinkFolder("cv_custom"));
  document.getElementById("cl-folder-link-btn")?.addEventListener("click", () => handleLinkFolder("cl"));

  document.getElementById("cv-base-folder-unlink-btn")?.addEventListener("click", () => handleUnlinkFolder("cv_base"));
  document.getElementById("cv-custom-folder-unlink-btn")?.addEventListener("click", () => handleUnlinkFolder("cv_custom"));
  document.getElementById("cl-folder-unlink-btn")?.addEventListener("click", () => handleUnlinkFolder("cl"));

  document.getElementById("folder-sync-btn")?.addEventListener("click", async () => {
    localFolderStatus("Syncing…");
    const res = await syncFolders(true);
    const linked = res && (res.cv_base?.linked || res.cv_custom?.linked || res.cv?.linked || res.cl?.linked);
    localFolderStatus(linked ? describeSync(res) : "Choose a resume or cover letter folder first.", !linked);
  });
  setupFolderSettingsAutosave();
  document.getElementById('cl-upload-btn')?.addEventListener('click', () => document.getElementById('cl-file')?.click());
  document.getElementById('cl-file')?.addEventListener('change', async e => {
    const files = Array.from(e.target.files || []);
    for (const f of files) { try { await uploadCoverLetter(f); } catch (err) {} }
    e.target.value = '';
    await loadCoverLetterLibrary();
  });
  document.getElementById('cl-grid')?.addEventListener('click', async e => {
    const btn = e.target.closest('[data-cl-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.clAction === 'delete') {
      if (!confirm('Delete this cover letter?')) return;
      await deleteCoverLetter(id);
    } else if (btn.dataset.clAction === 'set-default') {
      await setDefaultCoverLetter(id);
    }
    await loadCoverLetterLibrary();
  });
  document.getElementById('match-test-btn')?.addEventListener('click', async () => {
    const company = document.getElementById('match-test-company')?.value || '';
    const title = document.getElementById('match-test-title')?.value || '';
    const out = document.getElementById('match-test-out');
    if (!window.VitaLocalFolder || !out) return;
    // Same pool as Start: folder files only, with the templates as typed.
    const { resumeLibrary = [], coverLetterLibrary = [] } = await chrome.storage.local.get(['resumeLibrary', 'coverLetterLibrary']);
    const fromFolder = lib => lib.filter(r => r.source === 'folder');
    const cvPattern = document.getElementById('cv-pattern')?.value || '';
    const clPattern = document.getElementById('cl-pattern')?.value || '';
    const cv = window.VitaLocalFolder.matchWithPattern(cvPattern, company, title, fromFolder(resumeLibrary));
    const cl = window.VitaLocalFolder.matchWithPattern(clPattern, company, title, fromFolder(coverLetterLibrary));
    const how = m => m.rule === 'fuzzy' ? 'fuzzy name' : `template "${m.rule}"`;
    out.textContent = `Resume: ${cv ? `${cv.name} (${cv.score}%, ${how(cv)})` : 'no match'} · Cover letter: ${cl ? `${cl.name} (${cl.score}%, ${how(cl)})` : 'no match'}`;
  });
}

// Settings → Autofill: say whether AI handles the leftover questions.
async function renderAiStateNote() {
  const el = document.getElementById('set-ai-state');
  if (!el) return;
  const { aiConfig = {} } = await chrome.storage.sync.get(['aiConfig']);
  el.textContent = aiConfig.enabled
    ? `On (${aiConfig.provider || 'AI'}). Profile fields are still filled directly; AI only answers what's left.`
    : 'Off. Name, email, phone and address are filled from your profile without AI.';
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.aiConfig) renderAiStateNote();
});

// ---------------------------------------------------------------------------
// Fields: per-field on/off + aliases (modules/field-prefs.js)
// ---------------------------------------------------------------------------
function fieldsEsc(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function renderFieldsSection() {
  const host = document.getElementById('fields-groups');
  if (!host || !window.VITA_FIELDS) return;
  const prefs = await loadFieldPrefs();
  const off = new Set(prefs.disabled);
  const groups = [];
  for (const f of window.VITA_FIELDS) {
    let g = groups.find(x => x.name === f.group);
    if (!g) groups.push(g = { name: f.group, fields: [] });
    g.fields.push(f);
  }
  host.innerHTML = groups.map(g => `
    <h2 class="set-group-title">${fieldsEsc(g.name)}</h2>
    <div class="set-card">${g.fields.map(f => {
      const aliases = prefs.aliases[f.id] || [];
      const canAlias = !!f.canonical;
      return `<div class="set-row field-row${off.has(f.id) ? ' is-off' : ''}" data-field="${f.id}">
        <div class="set-text">
          <span class="set-title">${fieldsEsc(f.label)}</span>
          <div class="field-chips">
            ${(f.synonyms || []).map(x => `<span class="field-chip is-builtin">${fieldsEsc(x)}</span>`).join('')}
            ${aliases.map(a => `<span class="field-chip is-alias">${fieldsEsc(a)}<button data-alias-remove="${fieldsEsc(a)}" aria-label="Remove alias ${fieldsEsc(a)}">×</button></span>`).join('')}
            ${canAlias ? `<input class="field-alias-input" placeholder="+ alias" aria-label="Add alias for ${fieldsEsc(f.label)}" maxlength="60">` : ''}
          </div>
        </div>
        <input type="checkbox" class="set-switch" data-field-toggle ${off.has(f.id) ? '' : 'checked'} aria-label="Autofill ${fieldsEsc(f.label)}">
      </div>`;
    }).join('')}</div>`).join('');
  const total = window.VITA_FIELDS.length;
  const onCount = total - off.size;
  const badge = document.getElementById('fields-on-count');
  if (badge) badge.textContent = `${onCount}/${total}`;
  const note = document.getElementById('set-fields-state');
  if (note) note.textContent = off.size
    ? `${onCount} of ${total} fields on. Off: ${prefs.disabled.map(id => window.VITA_FIELDS.find(f => f.id === id)?.label).join(', ')}.`
    : `All ${total} fields on. Group site-specific field names under aliases.`;
  await renderUnmatchedLabels();
}

// Field names seen on real applications that no field claims yet — one click
// files them under a field as an alias.
async function renderUnmatchedLabels() {
  const host = document.getElementById('fields-unmatched');
  if (!host) return;
  const { learnedQueue = [] } = await chrome.storage.local.get(['learnedQueue']);
  const seen = new Set();
  const labels = [];
  for (const q of learnedQueue.slice().reverse()) {
    const label = String(q.label || '').replace(/\s*\*\s*$/, '').trim();
    const key = label.toLowerCase();
    if (!label || label.length > 60 || seen.has(key) || q.eeo) continue;
    if (!['text', 'email', 'tel', 'url', 'number', 'textarea', 'select'].includes(q.type || 'text')) continue;
    seen.add(key);
    if (!vitaFieldForLabel(label)) labels.push(label);
    if (labels.length >= 12) break;
  }
  if (!labels.length) { host.innerHTML = ''; return; }
  const opts = window.VITA_FIELDS.filter(f => f.canonical)
    .map(f => `<option value="${f.id}">${fieldsEsc(f.label)}</option>`).join('');
  host.innerHTML = `
    <h2 class="set-group-title">Field names Vita couldn't place</h2>
    <div class="set-card">${labels.map(l => `
      <div class="set-row" data-unmatched="${fieldsEsc(l)}">
        <div class="set-text"><span class="set-title">${fieldsEsc(l)}</span>
          <span class="set-desc">Seen on an application. Group it under a field so it fills next time.</span></div>
        <div class="set-inline">
          <select class="fp-input set-control" data-unmatched-target><option value="">Group under…</option>${opts}</select>
          <button class="btn-secondary btn-small" data-unmatched-add>Add</button>
        </div>
      </div>`).join('')}</div>`;
}

async function addFieldAlias(id, alias) {
  const a = String(alias || '').replace(/\s*\*\s*$/, '').trim().toLowerCase().slice(0, 60);
  if (!id || a.length < 2) return;
  const prefs = vitaFieldPrefs();
  const aliases = Object.assign({}, prefs.aliases);
  // An alias belongs to one field: moving it removes it elsewhere.
  for (const k of Object.keys(aliases)) aliases[k] = (aliases[k] || []).filter(x => x !== a);
  aliases[id] = [...(aliases[id] || []), a];
  await saveFieldPrefs({ disabled: prefs.disabled, aliases });
  await renderFieldsSection();
}

function setupFieldsSection() {
  const groups = document.getElementById('fields-groups');
  groups?.addEventListener('change', async e => {
    if (!e.target.matches('[data-field-toggle]')) return;
    const id = e.target.closest('[data-field]').dataset.field;
    const prefs = vitaFieldPrefs();
    const disabled = new Set(prefs.disabled);
    e.target.checked ? disabled.delete(id) : disabled.add(id);
    await saveFieldPrefs({ disabled: [...disabled], aliases: prefs.aliases });
    await renderFieldsSection();
  });
  groups?.addEventListener('click', async e => {
    const btn = e.target.closest('[data-alias-remove]');
    if (!btn) return;
    const id = btn.closest('[data-field]').dataset.field;
    const prefs = vitaFieldPrefs();
    const aliases = Object.assign({}, prefs.aliases);
    aliases[id] = (aliases[id] || []).filter(a => a !== btn.dataset.aliasRemove);
    if (!aliases[id].length) delete aliases[id];
    await saveFieldPrefs({ disabled: prefs.disabled, aliases });
    await renderFieldsSection();
  });
  groups?.addEventListener('keydown', async e => {
    if (!e.target.matches('.field-alias-input') || e.key !== 'Enter') return;
    e.preventDefault();
    const id = e.target.closest('[data-field]').dataset.field;
    await addFieldAlias(id, e.target.value);
    groups.querySelector(`[data-field="${id}"] .field-alias-input`)?.focus();
  });
  document.getElementById('fields-unmatched')?.addEventListener('click', async e => {
    if (!e.target.matches('[data-unmatched-add]')) return;
    const row = e.target.closest('[data-unmatched]');
    const id = row.querySelector('[data-unmatched-target]').value;
    if (id) await addFieldAlias(id, row.dataset.unmatched);
  });
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------
async function init() {
  if (typeof runVitaMigration === 'function') await runVitaMigration();
  if (typeof initTheme === 'function') await initTheme();
  for (const id of ['fp-theme-toggle', 'set-theme-btn']) {
    document.getElementById(id)?.addEventListener('click', async () => {
      if (typeof toggleTheme === 'function') await toggleTheme();
    });
  }
  renderAiStateNote();
  // Moved-from-popup sections
  await loadProfileSettings();
  setupProfileSettingsAutosave();
  await autoSeedProfileOnce();
  if (typeof loadAISettings === 'function') await loadAISettings();
  if (typeof setupAISettingsEvents === 'function') setupAISettingsEvents();
  setupFpAnalytics();
  setupFpResumeUpload();
  setupLocalFolders();
  setupBackupHandlers();
  await loadFolderSettings();
  setupFieldsSection();
  await renderFieldsSection();
  setupSettingsSubtabs();
  setupPreloadedRulesEvents();
  renderPreloadedRules();
  setupSiteOverridesEvents();
  // Deep-link: popup Manage buttons open fullpage.html#<section>
  try {
    const hash = (location.hash || '').replace('#', '');
    if (hash && SECTIONS.includes(hash)) activateSection(hash);
  } catch (e) {}
  window.addEventListener('hashchange', () => {
    try {
      const h = (location.hash || '').replace('#', '');
      if (h && SECTIONS.includes(h)) activateSection(h);
    } catch (e) {}
  });
  await Promise.all([
    loadCustomFormats(),
    loadSiteOverrides(),
    loadAppliedJobs(),
    loadResumeLibrary(),
    loadCoverLetterLibrary(),
    loadAnswerBank(),
    loadMaster(),
    loadSiteTemplates(),
  ]);
}

// Resume uploads from the dashboard (shared library with popup)
function setupFpResumeUpload() {
  const btn = document.getElementById('rl-upload-btn');
  const input = document.getElementById('rl-file');
  if (!btn || !input || typeof uploadResume !== 'function') return;
  btn.addEventListener('click', () => input.click());
  input.addEventListener('change', async e => {
    const files = Array.from(e.target.files || []);
    for (const f of files) {
      try { await uploadResume(f); } catch (err) {}
    }
    input.value = '';
    await loadResumeLibrary();
  });
}

init();

function setupBackupHandlers() {
  document.getElementById('ab-backup-export-btn')?.addEventListener('click', async () => {
    try {
      const local = await chrome.storage.local.get(null);
      const sync = await chrome.storage.sync.get(null);
      const backup = {
        app: 'Vita',
        version: 1,
        exportedAt: new Date().toISOString(),
        sync,
        local
      };
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vita-preprod-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      fpFlashSaved('Backup exported!');
    } catch (e) {
      alert('Export failed: ' + e.message);
    }
  });

  const fileInput = document.getElementById('ab-backup-file-input');
  document.getElementById('ab-backup-import-btn')?.addEventListener('click', () => {
    fileInput?.click();
  });

  fileInput?.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (data.local && typeof data.local === 'object') {
        await chrome.storage.local.set(data.local);
      }
      if (data.sync && typeof data.sync === 'object') {
        try { await chrome.storage.sync.set(data.sync); } catch (err) {}
      }
      await loadProfileSettings();
      await loadAnswerBank();
      fpFlashSaved('Backup restored!');
    } catch (err) {
      alert('Failed to restore backup: ' + err.message);
    }
    e.target.value = '';
  });
}

// The manifest is the only place the version is set.
document.getElementById('app-version').textContent = chrome.runtime.getManifest().version_name;
