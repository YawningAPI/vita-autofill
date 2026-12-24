// Popup script for UI management
let isRunning = false;

// ── Frame targeting (iframe-embedded application forms) ─────────────────────
// Content scripts load in every frame; only the chosen frame gets `start`.
// The probe runs in each frame's isolated world via executeScript.
function vitaProbeFrameFields() {
  try {
    const shown = (el) => {
      if (!el || el.disabled) return false;
      try {
        const r = el.getBoundingClientRect();
        if (!r || (r.width === 0 && r.height === 0)) return false;
        const cs = getComputedStyle(el);
        return cs.visibility !== 'hidden' && cs.display !== 'none';
      } catch (e) { return false; }
    };
    const sel = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]):not([type="file"]), select, textarea, [role="combobox"]';
    const seen = new Set();
    let fields = 0;
    for (const el of document.querySelectorAll(sel)) {
      const key = (el.type === 'radio' || el.type === 'checkbox') ? (el.name ? 'g:' + el.name : el) : el;
      if (seen.has(key)) continue;
      let vis = shown(el);
      if (!vis && (el.type === 'radio' || el.type === 'checkbox')) {
        let l = el.closest('label');
        if (!l && el.id) { try { l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); } catch (e) {} }
        vis = !!(l && shown(l));
      }
      if (!vis) continue;
      if (el.tagName === 'INPUT' && el.type !== 'radio' && el.type !== 'checkbox' && el.readOnly) continue;
      seen.add(key);
      fields++;
    }
    let hasSubmit = false;
    try {
      hasSubmit = [...document.querySelectorAll('button, input[type="submit"], [role="button"]')].some(b =>
        shown(b) && /submit|apply|send|finish|complete/i.test((b.textContent || '') + ' ' + (b.value || '') + ' ' + (b.getAttribute('aria-label') || '')));
    } catch (e) {}
    return { fields, hasSubmit, url: location.href, isTop: window === window.top };
  } catch (e) { return { fields: 0, hasSubmit: false, url: location.href, isTop: false }; }
}

async function vitaProbeFrames(tabId) {
  try {
    const results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: vitaProbeFrameFields });
    return (results || []).map(r => Object.assign({ frameId: r.frameId }, r.result || {}));
  } catch (e) {
    try {
      const results = await chrome.scripting.executeScript({ target: { tabId }, func: vitaProbeFrameFields });
      return (results || []).map(r => Object.assign({ frameId: r.frameId }, r.result || {}));
    } catch (e2) { return []; }
  }
}

function vitaPickTargetFrame(results) {
  const list = (results || []).filter(r => r && typeof r.fields === 'number');
  if (!list.length) return null;
  const top = list.find(r => r.frameId === 0) || list.find(r => r.isTop) || null;
  const sorted = list.slice().sort((a, b) =>
    (b.fields - a.fields) || ((b.hasSubmit ? 1 : 0) - (a.hasSubmit ? 1 : 0)) || ((a.isTop ? 1 : 0) - (b.isTop ? 1 : 0)));
  const best = sorted[0];
  if (top && top.fields >= 3 && top.fields >= best.fields) return top;
  if (!best || best.fields === 0) return top || best || null;
  return best;
}

async function vitaActiveFrameId(tabId) {
  try {
    const { vitaActiveFrame } = await chrome.storage.session.get(['vitaActiveFrame']);
    if (vitaActiveFrame && vitaActiveFrame.tabId === tabId && typeof vitaActiveFrame.frameId === 'number') return vitaActiveFrame.frameId;
  } catch (e) {}
  return 0;
}

// Request host access to cross-origin iframe origins found on the page. Must
// be called directly from the click handler, before other long awaits.
async function vitaEnsureIframePermissions(tab) {
  try {
    if (!tab?.id || !/^https?:/.test(tab.url || '')) return { granted: false, origins: [], missing: [] };
    const tabOrigin = new URL(tab.url).origin;
    const res = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => [...document.querySelectorAll('iframe[src]')]
        .map(f => { try { return new URL(f.src).origin; } catch (e) { return null; } })
        .filter(Boolean),
    });
    const origins = [...new Set((res?.[0]?.result || []).filter(o => o && o !== 'null' && o !== tabOrigin))];
    if (!origins.length) return { granted: true, origins: [], missing: [] };
    // Chrome match patterns do not take ports; script access is granted for
    // the scheme + hostname. Keep full origins only for reporting/comparison.
    const patternFor = (origin) => {
      try { const u = new URL(origin); return `${u.protocol}//${u.hostname}/*`; } catch (e) { return ''; }
    };
    const patterns = [...new Set(origins.map(patternFor).filter(Boolean))];
    const missing = [];
    for (const pattern of patterns) {
      let has = false;
      try { has = await chrome.permissions.contains({ origins: [pattern] }); } catch (e) { has = false; }
      if (!has) missing.push(pattern);
    }
    if (!missing.length) return { granted: true, origins, missing: [] };
    let ok = false;
    try { ok = await chrome.permissions.request({ origins: missing }); } catch (e) { ok = false; }
    if (!ok) {
      console.log('[Vita] iframe form skipped: permission denied');
      return { granted: false, origins, missing };
    }
    console.log('[Vita] iframe permission granted for', missing.join(', '));
    return { granted: true, origins, missing };
  } catch (e) { return { granted: false, origins: [], missing: [] }; }
}

async function vitaInjectAllFrames(tabId) {
  for (const file of CONTENT_SCRIPT_FILES) {
    try {
      await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: [file] });
    } catch (e) {
      console.log('[WARN] inject allFrames', file, e?.message);
      await chrome.scripting.executeScript({ target: { tabId }, files: [file] }).catch(e2 => console.log('[WARN] inject', file, e2?.message));
    }
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['modules/page-bridge.js'], world: 'MAIN' });
  } catch (e) {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['modules/page-bridge.js'], world: 'MAIN' }).catch(() => {});
  }
}

// Running state comes from the active tab's content script (per tab). No
// script on the page, or no answer, means nothing is running there.
async function loadRunningState() {
  isRunning = false;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id && /^https?:/.test(tab.url || '')) {
      const frameId = await vitaActiveFrameId(tab.id);
      const resp = await chrome.tabs.sendMessage(tab.id, { action: 'status' }, { frameId });
      isRunning = !!resp?.running;
    }
  } catch (e) { /* not injected */ }
  updateButtons();
  updateStatusDisplay(isRunning ? 'Running' : 'Stopped', isRunning);
}

// Load config on startup
document.addEventListener('DOMContentLoaded', async () => {
  await loadConfig();
  await updateStatus();
  await loadRunningState();
  setupTabs();
  setupValidation();
  // No auto onboarding overlay — slim popup stays quiet on open.
  // AI settings (defined in modules/ai-settings.js)
  if (typeof loadAISettings === 'function') await loadAISettings();
  if (typeof setupAISettingsEvents === 'function') setupAISettingsEvents();
  // Resume manager (defined in modules/resume-manager.js)
  if (typeof initResumeManager === 'function') await initResumeManager();
  // v3.x → v4.0 storage migration (one-time, idempotent)
  if (typeof runVitaMigration === 'function') await runVitaMigration();
  // Theme (defined in modules/theme.js)
  if (typeof initTheme === 'function') await initTheme();
  document.getElementById('theme-toggle-btn')?.addEventListener('click', async () => {
    if (typeof toggleTheme === 'function') await toggleTheme();
  });
  // Anonymous analytics opt-in (modules/analytics.js)
  setupAnalyticsSettings();
  // AI gauge row shows only once a LinkedIn run reports a score.
  renderAiGauge(null);
  setupResumeOverride().then(setupDocPickers);
  setupCoverOverride();
  // Update run button label based on current tab
  await updateStartButtonForSite();
  // Pull new files from linked folders (no permission prompt on open), then
  // show this job's folder match inside the Auto-match option.
  autoImportLinkedFolders({ interactive: false }).finally(previewFolderMatch);
});

/** Supported ATS platforms — shown in the start button tooltip/label */
const ATS_DISPLAY_NAMES = {
  'myworkdayjobs.com': 'Workday', 'myworkday.com': 'Workday',
  'boards.greenhouse.io': 'Greenhouse', 'job-boards.greenhouse.io': 'Greenhouse', 'greenhouse.io': 'Greenhouse',
  'jobs.lever.co': 'Lever', 'hire.lever.co': 'Lever',
  'jobs.smartrecruiters.com': 'SmartRecruiters', 'smartrecruiters.com': 'SmartRecruiters',
  'bamboohr.com': 'BambooHR',
  'icims.com': 'iCIMS',
  'taleo.net': 'Taleo',
  'jobs.ashbyhq.com': 'Ashby', 'ashby.io': 'Ashby',
  'jobs.jobvite.com': 'Jobvite', 'jobvite.com': 'Jobvite',
  'recruiting.adp.com': 'ADP', 'myjobs.adp.com': 'ADP', 'avature.net': 'Avature',
  'brassring.com': 'BrassRing', 'breezy.hr': 'Breezy HR', 'comeet.co': 'Comeet',
  'dayforcehcm.com': 'Dayforce', 'mydayforcejobs.com': 'Dayforce',
  'eightfold.ai': 'Eightfold', 'successfactors.com': 'SuccessFactors',
  'successfactors.eu': 'SuccessFactors', 'oraclecloud.com': 'Oracle',
  'phenompeople.com': 'Phenom', 'phenompro.com': 'Phenom',
  'workable.com': 'Workable', 'apply.workable.com': 'Workable',
  'jazzhr.com': 'JazzHR', 'jobscore.com': 'JobScore', 'recruitee.com': 'Recruitee',
  'teamtailor.com': 'Teamtailor', 'personio.com': 'Personio',
  'jobs.personio.de': 'Personio', 'pinpoint-ts.com': 'Pinpoint',
  'zoho.com': 'Zoho Recruit', 'harri.com': 'Harri', 'fountain.com': 'Fountain',
  'paradox.ai': 'Paradox', 'ats.rippling.com': 'Rippling', 'remote.com': 'Remote',
  'deel.com': 'Deel', 'amazon.jobs': 'Amazon Jobs',
  'careers.google.com': 'Google Careers', 'metacareers.com': 'Meta Careers',
  'jobs.apple.com': 'Apple Jobs', 'careers.microsoft.com': 'Microsoft Careers',
  'jobs.careers.microsoft.com': 'Microsoft Careers', 'indeed.com': 'Indeed',
  'glassdoor.com': 'Glassdoor', 'ziprecruiter.com': 'ZipRecruiter',
  'monster.com': 'Monster', 'dice.com': 'Dice', 'builtin.com': 'Built In',
  'wellfound.com': 'Wellfound', 'workatastartup.com': 'Work at a Startup',
  'otta.com': 'Otta', 'hired.com': 'Hired', 'careerbuilder.com': 'CareerBuilder',
  'simplyhired.com': 'SimplyHired', 'snagajob.com': 'Snagajob',
  'joinhandshake.com': 'Handshake', 'wttj.com': 'Welcome to the Jungle',
  'welcometothejungle.com': 'Welcome to the Jungle',
  'jobs.bytedance.com': 'ByteDance', 'gem.com': 'Gem',
};

async function updateStartButtonForSite() {
  // Slim popup: run button keeps its dynamic Start/Stop state; only the
  // tooltip adapts to the detected site.
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const runBtn = document.getElementById('run-btn');
    if (!runBtn || !tab?.url) return;
    if (isRunning) return; // Stop state owns the button while running
    runBtn.dataset.tip = 'Start autofill';
    const site = detectSupportedSite(tab.url);
    const label = document.getElementById('run-btn-label');
    if (site.type === 'linkedin') {
      runBtn.dataset.tip = 'Start bot — LinkedIn auto-apply';
    } else if (site.type === 'ats') {
      const name = site.atsName || 'ATS';
      runBtn.dataset.tip = `Autofill this ${name} form`;
    } else if (site.type === 'unknown') {
      runBtn.dataset.tip = 'Autofill with AI';
    } else {
      runBtn.dataset.tip = 'Go to a job page first';
    }
    runBtn.removeAttribute('title');
  } catch (e) {}
}

// Setup tabs
function setupTabs() {
  const tabs = document.querySelectorAll('.tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));

      tab.classList.add('active');
      const tabName = tab.getAttribute('data-tab');
      document.getElementById(`${tabName}-tab`).classList.add('active');

      if (tabName === 'applied') loadAppliedJobs();
      if (tabName === 'logs') loadLogs();
      if (tabName === 'resumes' && typeof renderResumeList === 'function') {
        chrome.storage.local.get(['resumeLibrary'], ({ resumeLibrary = [] }) => {
          renderResumeList(resumeLibrary, {
            onDelete: handleResumeDelete,
            onSetDefault: handleResumeSetDefault,
          });
        });
      }
    });
  });

  // "Manage" button → full dashboard (slim popup keeps no tabs).
  document.getElementById('manage-resumes-btn')?.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('fullpage.html') + '#resume-library' });
  });
  document.getElementById('manage-cl-btn')?.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('fullpage.html') + '#resume-library' });
  });
}


// Semicircle AI match gauge (arc length 163.4 for r=52 half-circle)
function renderAiGauge(score, label) {
  const arc = document.getElementById('ai-gauge-arc');
  const text = document.getElementById('ai-gauge-text');
  const sub = document.getElementById('ai-score-display');
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const row = document.getElementById('ai-gauge-row');
  if (row) row.style.display = (score == null || Number.isNaN(score)) ? 'none' : 'flex';
  if (score == null || Number.isNaN(score)) {
    if (arc) { arc.setAttribute('stroke-dasharray', '0 163.4'); arc.setAttribute('stroke', dark ? '#3b82f6' : '#1e40af'); }
    if (text) text.textContent = '—';
    if (sub) sub.textContent = label || 'No job analyzed yet';
    return;
  }
  const pct = Math.max(0, Math.min(100, Math.round(score)));
  const color = pct < 50 ? '#dc2626' : pct < 70 ? '#d97706' : dark ? '#3b82f6' : '#1e40af';
  if (arc) { arc.setAttribute('stroke-dasharray', `${(163.4 * pct / 100).toFixed(1)} 163.4`); arc.setAttribute('stroke', color); }
  if (text) { text.textContent = `${pct}%`; text.setAttribute('fill', color); }
  if (sub) sub.textContent = label || `${pct}% match`;
}

// Top-3 analysis cards: name + labels left, score right. Best first.

// Resume / cover letter selects.
// Modes: Custom Resume (search custom folder, else fallback to base) vs Base Resume directly.

const DOC_SELECTS = {
  cl: { selId: "cover-override", libKey: "coverLetterLibrary", pinKey: "pinnedCLId", noun: "cover letter" },
};

async function refreshCoverOverride(autoLabel) {
  const cfg = DOC_SELECTS.cl;
  const sel = document.getElementById(cfg.selId);
  if (!sel) return;
  const store = await chrome.storage.local.get([cfg.libKey, cfg.pinKey]);
  const lib = store[cfg.libKey] || [];
  const folderFiles = lib.filter(r => r.source === "folder");
  const uploads = lib.filter(r => r.source !== "folder");
  const pinned = lib.find(r => r.id === store[cfg.pinKey]) || null;
  let folderName = "";
  try { folderName = (await window.VitaLocalFolder?.loadDirHandle("cl"))?.name || ""; } catch (e) {}

  sel.innerHTML = "";
  const add = (parent, value, text, selected) => {
    const o = document.createElement("option");
    o.value = value; o.textContent = text; o.selected = !!selected;
    parent.appendChild(o);
  };

  if (folderFiles.length) {
    add(sel, "__auto", autoLabel || autoLabels.cl || `Auto-match folder${folderName ? ` · ${folderName}` : ""} (${folderFiles.length})`, !pinned);
  }
  if (uploads.length) {
    const group = folderFiles.length ? document.createElement("optgroup") : sel;
    if (folderFiles.length) { group.label = "Uploaded"; sel.appendChild(group); }
    const fallback = pinned || (!folderFiles.length && (uploads.find(r => r.isDefault) || uploads[0]));
    for (const r of uploads) {
      const tags = (r.labels || []).join(", ");
      add(group, r.id, tags ? `${r.name} · ${tags}` : r.name, fallback && r.id === fallback.id);
    }
  }
  if (folderFiles.length) {
    const group = document.createElement("optgroup");
    group.label = "From folder";
    for (const r of folderFiles) {
      const tags = (r.labels || []).join(", ");
      add(group, r.id, tags ? `${r.name} · ${tags}` : r.name, false);
    }
    sel.appendChild(group);
  }
  if (!folderFiles.length && !uploads.length) {
    add(sel, "", "Upload a cover letter or link a folder (Manage)", true);
  }
}

async function setupCoverOverride() {
  const cfg = DOC_SELECTS.cl;
  const sel = document.getElementById(cfg.selId);
  if (!sel) return;
  sel.addEventListener("change", async () => {
    if (!sel.value) return;
    if (sel.value === "__auto") {
      await chrome.storage.local.remove([cfg.pinKey]);
      showToast("Auto-matching cover letters from folder", "success");
      return;
    }
    await chrome.storage.local.set({ [cfg.pinKey]: sel.value });
    if (typeof setDefaultCoverLetter === "function") await setDefaultCoverLetter(sel.value);
    showToast("Using cover letter for application", "success");
  });
  return refreshCoverOverride();
}

function populateBaseSelect(sel, baseResumes, selectedBaseId) {
  if (!sel) return;
  sel.innerHTML = "";
  if (!baseResumes.length) {
    const o = document.createElement("option");
    o.value = "";
    o.textContent = "No base resumes found (Upload or Link Base folder)";
    sel.appendChild(o);
    return;
  }
  const folderBase = baseResumes.filter(r => r.source === "folder");
  const uploads = baseResumes.filter(r => r.source !== "folder");

  const add = (parent, r) => {
    const o = document.createElement("option");
    o.value = r.id;
    const tags = (r.labels || []).join(", ");
    o.textContent = tags ? `${r.name} · ${tags}` : r.name;
    o.selected = (r.id === selectedBaseId);
    parent.appendChild(o);
  };

  if (folderBase.length && uploads.length) {
    const gFolder = document.createElement("optgroup");
    gFolder.label = "Base Folder";
    folderBase.forEach(r => add(gFolder, r));
    sel.appendChild(gFolder);

    const gUploads = document.createElement("optgroup");
    gUploads.label = "Uploaded Resumes";
    uploads.forEach(r => add(gUploads, r));
    sel.appendChild(gUploads);
  } else {
    baseResumes.forEach(r => add(sel, r));
  }

  if (!sel.value && baseResumes.length) {
    const fallback = baseResumes.find(r => r.isDefault) || baseResumes[0];
    sel.value = fallback.id;
  }
}

async function onBaseResumeChange(val) {
  if (!val) return;
  await chrome.storage.local.set({ selectedBaseResumeId: val, pinnedResumeId: val });
  const baseSel = document.getElementById("base-override");
  const fallbackSel = document.getElementById("base-fallback-select");
  if (baseSel && baseSel.value !== val) baseSel.value = val;
  if (fallbackSel && fallbackSel.value !== val) fallbackSel.value = val;
  const store = await chrome.storage.local.get(["resumeLibrary"]);
  const lib = store.resumeLibrary || [];
  const found = lib.find(r => r.id === val);
  if (found) showToast(`Selected base resume: ${found.name}`, "success");
}

async function switchResumeMode(mode) {
  await chrome.storage.local.set({ resumeMode: mode });

  const pillCustom = document.getElementById("mode-pill-custom");
  const pillBase = document.getElementById("mode-pill-base");
  const customBox = document.getElementById("resume-custom-container");
  const baseBox = document.getElementById("resume-base-container");

  if (pillCustom) pillCustom.classList.toggle("active", mode === "custom");
  if (pillBase) pillBase.classList.toggle("active", mode === "base");
  if (customBox) customBox.style.display = (mode === "custom" ? "block" : "none");
  if (baseBox) baseBox.style.display = (mode === "base" ? "block" : "none");

  await refreshResumeOverride();

  if (mode === "base") {
    const store = await chrome.storage.local.get(["selectedBaseResumeId"]);
    if (store.selectedBaseResumeId) {
      await chrome.storage.local.set({ pinnedResumeId: store.selectedBaseResumeId });
    }
  } else {
    await chrome.storage.local.remove(["pinnedResumeId"]);
    await previewFolderMatch();
  }
}

async function refreshResumeOverride(autoLabel) {
  const store = await chrome.storage.local.get(["resumeLibrary", "resumeMode", "selectedBaseResumeId", "pinnedResumeId"]);
  const lib = store.resumeLibrary || [];
  const mode = store.resumeMode || "custom";

  // Base resumes pool: if dedicated cv_base exists, prefer it + manual uploads; otherwise all library resumes
  const explicitBase = lib.filter(r => r.folderKind === "cv_base");
  const baseResumes = explicitBase.length > 0
    ? lib.filter(r => r.folderKind === "cv_base" || r.source !== "folder")
    : lib;

  // Custom resumes pool: if dedicated cv_custom exists, use it; otherwise folder-synced resumes or all library
  const explicitCustom = lib.filter(r => r.folderKind === "cv_custom");
  const customResumes = explicitCustom.length > 0
    ? explicitCustom
    : lib.filter(r => r.source === "folder" || r.folderKind === "cv_custom");

  let selectedBaseId = store.selectedBaseResumeId;
  if (!selectedBaseId || !baseResumes.some(r => r.id === selectedBaseId)) {
    const def = baseResumes.find(r => r.isDefault) || baseResumes[0];
    selectedBaseId = def ? def.id : null;
    if (selectedBaseId) {
      await chrome.storage.local.set({ selectedBaseResumeId: selectedBaseId });
    }
  }

  // Populate Base dropdowns
  const baseSel = document.getElementById("base-override");
  const fallbackSel = document.getElementById("base-fallback-select");
  populateBaseSelect(baseSel, baseResumes, selectedBaseId);
  populateBaseSelect(fallbackSel, baseResumes, selectedBaseId);

  // Populate Custom dropdown
  const customSel = document.getElementById("resume-override");
  if (customSel) {
    customSel.innerHTML = "";
    const add = (parent, value, text, selected) => {
      const o = document.createElement("option");
      o.value = value; o.textContent = text; o.selected = !!selected;
      parent.appendChild(o);
    };

    let customFolderName = "";
    try {
      customFolderName = (await window.VitaLocalFolder?.loadDirHandle("cv_custom") || await window.VitaLocalFolder?.loadDirHandle("cv"))?.name || "";
    } catch (e) {}

    const listToUse = customResumes.length ? customResumes : lib;
    if (listToUse.length) {
      add(customSel, "__auto", autoLabel || autoLabels.cv || `Auto-match custom folder${customFolderName ? ` · ${customFolderName}` : ""} (${listToUse.length})`, !store.pinnedResumeId || store.pinnedResumeId === "__auto");
      const group = document.createElement("optgroup");
      group.label = "Custom Folder Resumes";
      for (const r of listToUse) {
        const tags = (r.labels || []).join(", ");
        add(group, r.id, tags ? `${r.name} · ${tags}` : r.name, store.pinnedResumeId === r.id);
      }
      customSel.appendChild(group);
    } else {
      add(customSel, "", "Link Custom Resume folder in Settings", true);
    }
  }

  // Update pills and visibility
  const pillCustom = document.getElementById("mode-pill-custom");
  const pillBase = document.getElementById("mode-pill-base");
  const customBox = document.getElementById("resume-custom-container");
  const baseBox = document.getElementById("resume-base-container");

  if (pillCustom) pillCustom.classList.toggle("active", mode === "custom");
  if (pillBase) pillBase.classList.toggle("active", mode === "base");
  if (customBox) customBox.style.display = (mode === "custom" ? "block" : "none");
  if (baseBox) baseBox.style.display = (mode === "base" ? "block" : "none");
}

async function setupResumeOverride() {
  const switcher = document.querySelector(".resume-mode-switch");
  switcher?.addEventListener("click", e => {
    const btn = e.target.closest(".resume-mode-pill");
    if (!btn) return;
    const mode = btn.dataset.mode;
    if (mode) switchResumeMode(mode);
  });

  document.getElementById("mode-pill-custom")?.addEventListener("click", () => switchResumeMode("custom"));
  document.getElementById("mode-pill-base")?.addEventListener("click", () => switchResumeMode("base"));

  document.getElementById("base-override")?.addEventListener("change", async e => {
    await onBaseResumeChange(e.target.value);
  });
  document.getElementById("base-fallback-select")?.addEventListener("change", async e => {
    await onBaseResumeChange(e.target.value);
  });

  const customSel = document.getElementById("resume-override");
  customSel?.addEventListener("change", async () => {
    if (!customSel.value) return;
    if (customSel.value === "__auto") {
      await chrome.storage.local.remove(["pinnedResumeId"]);
      if (typeof showToast === 'function') showToast("Auto-matching custom resumes", "success");
      return;
    }
    await chrome.storage.local.set({ pinnedResumeId: customSel.value });
    const lib = (await chrome.storage.local.get(["resumeLibrary"])).resumeLibrary || [];
    const found = lib.find(r => r.id === customSel.value);
    if (typeof showToast === 'function') showToast(`Using custom resume: ${found ? found.name : ""}`, "success");
  });

  await refreshResumeOverride();
}

const autoLabels = { cv: "", cl: "" };

// ── Searchable CV / cover-letter pickers (cv-picker.js) ──────────────────────
// The native selects stay the source of truth; each picker mirrors one and
// writes back through its "change" handler. Suggestions come from the folder
// match for the open job (best + 2 runners-up).
const pickerSuggestions = { cv: [], cl: [] };
const docPickers = {};
let pickerLibCache = { resumeLibrary: [], coverLetterLibrary: [] };

async function refreshPickerLibCache() {
  try { pickerLibCache = await chrome.storage.local.get(["resumeLibrary", "coverLetterLibrary"]); } catch (e) {}
}

async function setupDocPickers() {
  if (!window.VitaCvPicker) return;
  await refreshPickerLibCache();
  const metaFrom = key => id => (pickerLibCache[key] || []).find(r => r.id === id) || null;
  const defs = [
    ["resume-override", "cv", "resumeLibrary", () => pickerSuggestions.cv],
    ["base-override", "cv-base", "resumeLibrary", () => []],
    ["base-fallback-select", "cv-base", "resumeLibrary", () => []],
    ["cover-override", "cl", "coverLetterLibrary", () => pickerSuggestions.cl],
  ];
  for (const [selId, kind, key, sugg] of defs) {
    const sel = document.getElementById(selId);
    if (sel && !docPickers[selId]) docPickers[selId] = window.VitaCvPicker.enhance(sel, { kind, getMeta: metaFrom(key), getSuggestions: sugg });
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.resumeLibrary || changes.coverLetterLibrary)) {
      refreshPickerLibCache().then(() => Object.values(docPickers).forEach(p => p && p.refresh && p.refresh()));
    }
  });
}

function refreshDocPickers() { Object.values(docPickers).forEach(p => p && p.refresh && p.refresh()); }

async function previewFolderMatch() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:/.test(tab.url || "")) return;

    const {
      resumeLibrary = [],
      coverLetterLibrary = [],
      selectedBaseResumeId,
      resumeMode = "custom"
    } = await chrome.storage.local.get(["resumeLibrary", "coverLetterLibrary", "selectedBaseResumeId", "resumeMode"]);

    // If currently in Base mode, do NOT show the custom fallback box
    if (resumeMode === "base") {
      const fallbackBox = document.getElementById("custom-fallback-box");
      if (fallbackBox) fallbackBox.style.display = "none";
      await refreshResumeOverride();
      return;
    }

    const explicitCustom = resumeLibrary.filter(r => r.folderKind === "cv_custom");
    const customResumes = explicitCustom.length > 0
      ? explicitCustom
      : resumeLibrary.filter(r => r.source === "folder" || r.folderKind === "cv_custom");
    const matchPool = customResumes.length > 0 ? customResumes : resumeLibrary;

    const clFolder = coverLetterLibrary.filter(r => r.source === "folder");

    let meta = { company: "", title: "" };
    try {
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          if (typeof window.extractJobDescription === "function") {
            try { const j = window.extractJobDescription(); if (j && (j.company || j.title)) return { company: j.company || "", title: j.title || "" }; } catch (e) {}
          }
          const og = n => document.querySelector(`meta[property="og:${n}"]`)?.content || "";
          const h1 = document.querySelector("h1")?.textContent || "";
          const title = (og("title") || h1 || document.title || "").replace(/^job application for\s+/i, "").split(/\s+[|·–—-]+\s+|\s+at\s+/)[0];
          return { company: og("site_name"), title: title.trim() };
        },
      });
      if (res && res.result) meta = res.result;
    } catch (e) {}

    try {
      const u = new URL(tab.url);
      const seg = u.pathname.split("/").filter(s => s && !/^(oneclick-ui|company|publication|jobs?|en(-us)?)$/i.test(s))[0] || "";
      if (/greenhouse|lever|ashby|workable|smartrecruiters|jobvite|recruitee|breezy/.test(u.hostname) && seg) meta.company = seg;
      else if (!meta.company) meta.company = u.hostname.replace(/^(www|jobs|careers|apply)\./, "").split(".")[0];
    } catch (e) {}

    const { cvPattern = "", clPattern = "" } = await chrome.storage.sync.get(["cvPattern", "clPattern"]);

    const fallbackBox = document.getElementById("custom-fallback-box");
    const fallbackMsg = document.getElementById("custom-fallback-msg");
    const fallbackSel = document.getElementById("base-fallback-select");

    if (matchPool.length && window.VitaLocalFolder?.rankWithPattern) {
      pickerSuggestions.cv = window.VitaLocalFolder.rankWithPattern(cvPattern, meta.company, meta.title, matchPool, 3, 15);
    }
    if (clFolder.length && window.VitaLocalFolder?.rankWithPattern) {
      pickerSuggestions.cl = window.VitaLocalFolder.rankWithPattern(clPattern, meta.company, meta.title, clFolder, 3, 15);
    }
    refreshDocPickers();

    if (matchPool.length && window.VitaLocalFolder) {
      const hit = window.VitaLocalFolder.matchWithPattern(cvPattern, meta.company, meta.title, matchPool);
      if (hit) {
        autoLabels.cv = `Auto-match: ${hit.name} (${hit.score}%)`;
        if (fallbackBox) fallbackBox.style.display = "none";
      } else {
        autoLabels.cv = `Auto-match custom: no file matches "${meta.company || 'job'}"`;
        if (fallbackBox) fallbackBox.style.display = "flex";
        if (fallbackMsg) fallbackMsg.textContent = meta.company ? `No custom resume found for "${meta.company}".` : "No custom resume found for this job.";
        if (fallbackSel && selectedBaseResumeId) fallbackSel.value = selectedBaseResumeId;
      }
      await refreshResumeOverride();
    } else {
      if (fallbackBox) fallbackBox.style.display = "flex";
      if (fallbackMsg) fallbackMsg.textContent = "Custom resume folder is not linked or empty.";
      if (fallbackSel && selectedBaseResumeId) fallbackSel.value = selectedBaseResumeId;
      await refreshResumeOverride();
    }

    if (clFolder.length && window.VitaLocalFolder) {
      const clHit = window.VitaLocalFolder.matchWithPattern(clPattern, meta.company, meta.title, clFolder);
      autoLabels.cl = clHit ? `Auto-match: ${clHit.name}` : `Auto-match folder (${clFolder.length}): no file matches job`;
      await refreshCoverOverride();
    }
  } catch (e) {}
}

async function autoImportLinkedFolders(opts) {
  if (!window.VitaLocalFolder?.syncLinkedFolders) return;
  try {
    const res = await window.VitaLocalFolder.syncLinkedFolders(
      { cv: uploadResume, cl: uploadCoverLetter }, opts || { interactive: true });
    const changed = ["cv_base", "cv_custom", "cv", "cl"].some(k => res[k]?.added || res[k]?.removed);
    if (changed) {
      await refreshResumeOverride();
      await refreshCoverOverride();
    }
    return res;
  } catch (e) {}
}

async function handleResumeDelete(id) {
  if (typeof deleteResume === 'function') {
    await deleteResume(id);
    await updateActiveResumeIndicator();
  }
}

async function handleResumeSetDefault(id) {
  if (typeof setDefaultResume === 'function') {
    await setDefaultResume(id);
    await updateActiveResumeIndicator();
  }
}

async function updateActiveResumeIndicator() {
  // Slim popup shows the resume override select — keep it in sync.
  await refreshResumeOverride();
  await refreshCoverOverride();
}

// Load saved configuration
async function loadConfig() {
  const keys = [
    'firstName', 'lastName', 'email', 'phone', 'phoneCountryCode',
    'city', 'country', 'state', 'zipCode',
    'currentTitle', 'linkedIn', 'github', 'website',
    'yearsOfExperience', 'maxYearsRequired', 'blacklistKeywords', 'autoNextPage', 'expectedSalary',
    'visaSponsorship', 'legallyAuthorized', 'willingToRelocate', 'driversLicense', 'vitaPreprodProfileBackup'
  ];
  const syncStore = await chrome.storage.sync.get(keys);
  const localStore = await chrome.storage.local.get(keys);
  const backup = localStore.vitaPreprodProfileBackup || {};
  const config = { ...backup, ...localStore, ...syncStore };

  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = v; };
  setVal('firstName', config.firstName || '');
  setVal('lastName', config.lastName || '');
  setVal('email', config.email || '');
  setVal('phoneCountryCode', config.phoneCountryCode || '+1');
  setVal('phone', config.phone || '');
  setVal('city', config.city || '');
  setVal('country', config.country || '');
  setVal('state', config.state || '');
  setVal('zipCode', config.zipCode || '');
  setVal('currentTitle', config.currentTitle || '');
  setVal('linkedIn', config.linkedIn || '');
  setVal('github', config.github || '');
  setVal('website', config.website || '');
  setVal('yearsOfExperience', config.yearsOfExperience || '2');
  setVal('maxYearsRequired', config.maxYearsRequired || '3');
  setVal('expectedSalary', config.expectedSalary || '');
  setVal('blacklistKeywords', config.blacklistKeywords || '');
  setChk('autoNextPage', config.autoNextPage !== false);

  setVal('visaSponsorship', config.visaSponsorship || 'no');
  setVal('legallyAuthorized', config.legallyAuthorized || 'yes');
  setVal('willingToRelocate', config.willingToRelocate || 'yes');
  setVal('driversLicense', config.driversLicense || 'yes');

  setupAutoSave();
  await updateActiveResumeIndicator();
}

// Auto-save indicator
let saveTimeout;
function showAutoSaveIndicator(saving = false) {
  const indicator = document.getElementById('autosave-indicator');
  if (!indicator) return;
  indicator.classList.remove('show', 'saving');

  if (saving) {
    indicator.classList.add('saving', 'show');
    indicator.querySelector('span').textContent = 'Saving...';
  } else {
    indicator.classList.add('show');
    indicator.querySelector('span').textContent = 'Saved';
    setTimeout(() => {
      indicator.classList.remove('show');
    }, 2000);
  }
}

// Auto-save configuration
async function saveConfig() {
  const getValue = id => document.getElementById(id)?.value || '';
  const getChecked = id => !!document.getElementById(id)?.checked;

  const config = {
    firstName: getValue('firstName'),
    lastName: getValue('lastName'),
    email: getValue('email'),
    phoneCountryCode: getValue('phoneCountryCode'),
    phone: getValue('phone'),
    city: getValue('city'),
    country: getValue('country'),
    state: getValue('state'),
    zipCode: getValue('zipCode'),
    currentTitle: getValue('currentTitle'),
    linkedIn: getValue('linkedIn'),
    github: getValue('github'),
    website: getValue('website'),
    yearsOfExperience: getValue('yearsOfExperience'),
    maxYearsRequired: getValue('maxYearsRequired'),
    expectedSalary: getValue('expectedSalary'),
    blacklistKeywords: getValue('blacklistKeywords'),
    autoNextPage: getChecked('autoNextPage'),
    visaSponsorship: getValue('visaSponsorship'),
    legallyAuthorized: getValue('legallyAuthorized'),
    willingToRelocate: getValue('willingToRelocate'),
    driversLicense: getValue('driversLicense'),
  };

  showAutoSaveIndicator(true);
  // Dual-write: local + backup + sync
  await chrome.storage.local.set({
    ...config,
    vitaPreprodProfileBackup: config,
    vitaProfileLastSaved: Date.now()
  });
  try {
    await chrome.storage.sync.set(config);
  } catch (e) {}
  showAutoSaveIndicator(false);
}

// Setup auto-save on all form fields
function setupAutoSave() {
  const inputFields = [
    'firstName', 'lastName', 'email', 'phone', 'phoneCountryCode',
    'city', 'country', 'state', 'zipCode',
    'currentTitle', 'linkedIn', 'github', 'website',
    'yearsOfExperience', 'maxYearsRequired', 'expectedSalary', 'blacklistKeywords',
    'visaSponsorship', 'legallyAuthorized', 'willingToRelocate', 'driversLicense'
  ];

  inputFields.forEach(fieldId => {
    const field = document.getElementById(fieldId);
    if (field) {
      field.addEventListener('input', () => {
        // Debounce: wait 500ms after user stops typing
        clearTimeout(saveTimeout);
        saveTimeout = setTimeout(() => {
          saveConfig();
        }, 500);
      });
    }
  });

  // For checkboxes, save immediately
  ['autoNextPage'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', saveConfig);
  });

  // When AI enabled toggled, refresh score item visibility
}

// Open full-page view
function openFullDashboard(hash) {
  chrome.tabs.create({ url: chrome.runtime.getURL('fullpage.html') + (hash || '') });
}
document.getElementById('open-fullpage-btn')?.addEventListener('click', () => openFullDashboard());
document.getElementById('open-fullpage-btn-2')?.addEventListener('click', () => openFullDashboard('#settings'));

// Known ATS hostname substrings (mirrors KNOWN_ATS_SUBSTRINGS in ats-patterns.js
// + hosts from modules/site-rules-db.js + modules/ats-simplify.js)
const KNOWN_ATS_HOSTS = [
  'myworkdayjobs.com', 'myworkday.com',
  'boards.greenhouse.io', 'job-boards.greenhouse.io', 'greenhouse.io',
  'jobs.lever.co', 'hire.lever.co',
  'jobs.smartrecruiters.com', 'smartrecruiters.com',
  'bamboohr.com',
  'icims.com',
  'taleo.net',
  'jobs.ashbyhq.com', 'ashby.io',
  'jobs.jobvite.com', 'jobvite.com',
  // Extended DB (site-rules-db.js)
  'recruiting.adp.com', 'myjobs.adp.com', 'avature.net', 'brassring.com',
  'breezy.hr', 'comeet.co', 'dayforcehcm.com', 'mydayforcejobs.com',
  'eightfold.ai', 'successfactors.com', 'successfactors.eu', 'oraclecloud.com',
  'phenompeople.com', 'phenompro.com', 'workable.com', 'apply.workable.com',
  'jazzhr.com', 'jobscore.com', 'recruitee.com', 'teamtailor.com',
  'personio.com', 'jobs.personio.de', 'pinpoint-ts.com', 'zoho.com',
  'harri.com', 'fountain.com', 'paradox.ai', 'ats.rippling.com',
  'remote.com', 'deel.com', 'amazon.jobs', 'careers.google.com',
  'metacareers.com', 'jobs.apple.com', 'careers.microsoft.com',
  'jobs.careers.microsoft.com', 'indeed.com', 'glassdoor.com',
  'ziprecruiter.com', 'monster.com', 'dice.com', 'builtin.com',
  'wellfound.com', 'workatastartup.com', 'otta.com', 'hired.com',
  'careerbuilder.com', 'simplyhired.com', 'snagajob.com',
  'joinhandshake.com', 'wttj.com', 'welcometothejungle.com',
  'jobs.bytedance.com', 'gem.com',
  // Simplify-derived pack (ats-simplify.js) — ATS-specific hosts only
  // (generic google.com / linkedin.com deliberately excluded)
  'boards.eu.greenhouse.io', 'job-boards.eu.greenhouse.io', 'jobs.eu.lever.co',
  'myworkdaysite.com', 'sapsf.com', 'sapsf.eu', 'ns2cloud.com',
  'successfactors.eu', 'tal.net', 'jibeapply.com', 'apply.workable.com',
  'jobs.workable.com', 'jobs.dayforcehcm.com', 'workforcenow.adp.com',
  'rec.pro.ukg.net', 'ultipro.com', 'ultipro.ca', 'ats.rippling.com',
  'rippling-ats.com', 'jobs.gusto.com', 'jobs.polymer.co', 'applytojob.com',
  'pinpointhq.com', 'recruitee.com', 'freshteam.com', 'comeet.com',
  'app.dover.com', 'app.trinethire.com', 'paylocity.com', 'eightfold.ai',
  'smartapply.indeed.com', 'seek.com', 'seek.com.au', 'seek.co.nz',
  'careers.jobscore.com', 'careers.ibm.com', 'careers.roblox.com',
  'jobs.roblox.com', 'explore.jobs.netflix.net', 'careers.withwaymo.com',
  'waymo.com', 'careers.bain.com', 'www.bain.com', 'careers.jacobs.com',
  'careers.tql.com', 'www.okta.com', 'jobs.dropbox.com', 'jobs.apple.com',
  'facebookcareers.com', 'governmentjobs.com', 'naukri.com',
];

/**
 * Returns info about whether the URL is supported.
 * { ok: true, type: 'linkedin'|'ats'|'unknown', atsName: string|null }
 */
function detectSupportedSite(url) {
  if (!url) return { ok: false, type: null, atsName: null };
  try {
    const { hostname, pathname } = new URL(url);
    // LinkedIn jobs pages
    if (hostname.includes('linkedin.com') && pathname.includes('/jobs/')) {
      return { ok: true, type: 'linkedin', atsName: null };
    }
    // Known ATS
    for (const host of KNOWN_ATS_HOSTS) {
      if (hostname.endsWith(host) || hostname === host) {
        const displayName = (typeof ATS_DISPLAY_NAMES !== 'undefined' && ATS_DISPLAY_NAMES[host])
          || host.split('.').slice(-2).join('.');
        return { ok: true, type: 'ats', atsName: displayName };
      }
    }
    // Unknown site — allow with warning
    return { ok: true, type: 'unknown', atsName: null };
  } catch (e) {
    return { ok: false, type: null, atsName: null };
  }
}

// Injected on Start, in order (keep in sync with background.js).
const CONTENT_SCRIPT_FILES = [
  'modules/analytics.js', 'modules/safe-click.js', 'modules/jd-extractor.js', 'modules/resume-scorer.js',
  'modules/local-folder-source.js', 'modules/cover-letter.js', 'modules/custom-formats.js',
  'modules/theme.js', 'modules/cv-picker.js', 'modules/vita-panel.js', 'modules/field-taxonomy.js', 'modules/answer-bank.js',
  'modules/field-prefs.js', 'modules/ats-patterns.js', 'modules/field-scanner.js', 'modules/site-rules-db.js', 'modules/work-auth.js',
  'modules/ats-simplify.js', 'modules/site-overrides.js',
  'modules/simplify-profile.js', 'modules/simplify-engine.js',
  'modules/site-capture.js', 'modules/loop-filler.js', 'content-simple.js',
];

// Single dynamic run button (icon + label swap between Start / Stop)
document.getElementById('run-btn')?.addEventListener('click', async () => {
  if (isRunning) await handleStop();
  else await handleStart();
});

async function handleStart() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    const site = detectSupportedSite(tab.url);

    if (!site.ok) {
      showToast('Cannot access this tab URL. Try navigating to a job listing page.', 'warning', 6000);
      return;
    }

    if (site.type === 'linkedin') {
      // LinkedIn browse-and-apply mode — no extra toast needed
    } else if (site.type === 'ats') {
      showToast(`${site.atsName || 'ATS'} detected — filling form with hardcoded patterns + AI fallback`, 'info', 4000);
    } else if (site.type === 'unknown') {
      showToast('Unknown site — AI will detect and fill fields (custom format saved after first run)', 'info', 5000);
    } else {
      showToast('Navigate to a LinkedIn jobs page or a job application form first.', 'warning', 6000);
      return;
    }

    // Validate personal info fields before starting
    if (!validateAllFields()) {
      showToast('Please fix the errors in your personal information before starting', 'error');
      return;
    }

    chrome.action.setBadgeText({ tabId: tab.id, text: '' }).catch(() => {});
    console.log('[SEC] Injecting content script ONLY when user clicks Start...');

    // Ask for cross-origin iframe access while the click gesture is fresh.
    const iframePerm = await vitaEnsureIframePermissions(tab);
    if (iframePerm.missing.length && !iframePerm.granted) {
      showToast('iframe form skipped: permission denied — top page will still fill', 'warning', 5000);
    }
    try {
      window.VITA_ANALYTICS?.track('iframe_form', { site: new URL(tab.url).hostname, granted: !!iframePerm.granted });
    } catch (e) {}

    // CRITICAL: Inject content script ONLY when user clicks Start
    try {
      // Analytics first: content-script ISOLATED world has no access to
      // popup's window.VITA_ANALYTICS — it must exist in-page for track() calls.
      // One file per call: a file that fails (or was injected before) never
      // stops the rest. Same order as CONTENT_SCRIPT_FILES in background.js.
      await vitaInjectAllFrames(tab.id);
      console.log('[OK] Content script injected successfully');

      await new Promise(resolve => setTimeout(resolve, 1000));
    } catch (injectError) {
      console.log('[WARN] Script may already be injected, continuing...');
    }

    // Pick the frame that holds the application form (top frame by default).
    const targetFrame = vitaPickTargetFrame(await vitaProbeFrames(tab.id));
    const frameId = targetFrame ? targetFrame.frameId : 0;
    try {
      await chrome.storage.session.set({
        vitaActiveFrame: { tabId: tab.id, frameId, url: tab.url, ts: Date.now() },
      });
    } catch (e) {}
    console.log('[Vita] Target frame:', frameId, targetFrame && `${targetFrame.fields} fields`, targetFrame && targetFrame.url || '');

    // Send message and wait for response
    const response = await chrome.tabs.sendMessage(tab.id, { action: 'start' }, { frameId });
    // Folder sync runs after autofill has started and never blocks it; the
    // page picks documents from whatever is already in the library.
    autoImportLinkedFolders({ interactive: false });

    if (response && response.success) {
      console.log('Bot started successfully:', response.message);
      isRunning = true;
      updateButtons();
      updateStatusDisplay('Running', true);
    }

    await new Promise(resolve => setTimeout(resolve, 300));
  } catch (error) {
    console.error('Start error:', error);
    showToast('Error starting bot. Check the page URL and try again.', 'error');
  }
}

async function handleStop() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // If on an unsupported page, just clear local state
    const stopSite = detectSupportedSite(tab.url);
    if (!stopSite.ok) {
      await chrome.storage.local.set({ isRunning: false });
      await loadRunningState();
      console.log('Bot stopped (page not accessible)');
      return;
    }

    // Send message to whichever frame the run chose (top frame by default).
    const frameId = await vitaActiveFrameId(tab.id);
    const response = await chrome.tabs.sendMessage(tab.id, { action: 'stop' }, { frameId });

    if (response && response.success) {
      console.log('Bot stopped successfully:', response.message);
    }

    // Content script will send botStarted/botStopped messages
    await new Promise(resolve => setTimeout(resolve, 300));
  } catch (error) {
    console.error('Stop error:', error);

    // Even if error, try to stop by updating storage directly
    await chrome.storage.local.set({ isRunning: false });
    await loadRunningState();
    console.log('Bot stopped (via storage fallback)');
  }
}

// Update button states — single dynamic run button (never disabled)
function updateButtons() {
  const btn = document.getElementById('run-btn');
  const iconPlay = document.getElementById('run-btn-icon-play');
  const iconStop = document.getElementById('run-btn-icon-stop');
  const label = document.getElementById('run-btn-label');
  if (!btn) return;
  if (isRunning) {
    btn.classList.remove('btn-primary'); btn.classList.add('btn-danger');
    btn.dataset.tip = 'Stop'; btn.removeAttribute('title');
    if (label) label.textContent = 'Stop';
    if (iconPlay) iconPlay.style.display = 'none';
    if (iconStop) iconStop.style.display = '';
  } else {
    btn.classList.add('btn-primary'); btn.classList.remove('btn-danger');
    btn.dataset.tip = 'Start autofill'; btn.removeAttribute('title');
    if (label) label.textContent = 'Start';
    if (iconPlay) iconPlay.style.display = '';
    if (iconStop) iconStop.style.display = 'none';
  }
}

// Update status display — dot + plain text in the strip
function updateStatusDisplay(text, running) {
  const statusEl = document.getElementById('status');
  const dot = document.getElementById('status-dot');
  if (!statusEl) return;
  statusEl.textContent = text;
  if (dot) dot.className = running ? 'status-dot running' : 'status-dot stopped';
}

// Update status from storage
async function updateStatus() {
  const local = await chrome.storage.local.get(['appliedCount', 'skippedCount']);
  const ac = document.getElementById('applied-count'); if (ac) ac.textContent = local.appliedCount || 0;
  const sc = document.getElementById('skipped-count'); if (sc) sc.textContent = local.skippedCount || 0;
}

// Listen for updates from content script
chrome.runtime.onMessage.addListener((request) => {
  if (request.type === 'updateCount') {
    const ac = document.getElementById('applied-count'); if (ac) ac.textContent = request.count;
  } else if (request.type === 'updateSkippedCount') {
    const sc = document.getElementById('skipped-count'); if (sc) sc.textContent = request.count;
  } else if (request.type === 'botStarted') {
    isRunning = true;
    updateButtons();
    updateStatusDisplay('Running', true);
  } else if (request.type === 'botStopped') {
    isRunning = false;
    updateButtons();
    updateStatusDisplay('Stopped', false);
  } else if (request.type === 'logEntry') {
    const logsTab = document.getElementById('logs-tab');
    if (logsTab && logsTab.classList.contains('active')) {
      appendLogEntry(request.msg, request.ts);
    }
  } else if (request.type === 'aiScoreUpdate') {
    if (request.score !== null && request.score !== undefined) {
      renderAiGauge(request.score, request.resumeName ? `${request.score}% · ${request.resumeName}` : `${request.score}% match`);
    } else {
      renderAiGauge(null);
    }
  }
});

// Update status (counters) every 2 seconds
// NOTE: isRunning state is NOT in storage anymore, managed by messages from content script
setInterval(async () => {
  await updateStatus();
}, 2000);

// ── Logs tab ──────────────────────────────────────────────────────────────────

async function loadLogs() {
  const { vitaLogs = [] } = await chrome.storage.local.get(['vitaLogs']);
  const list = document.getElementById('log-list');
  if (!list) return;
  list.innerHTML = '';
  if (vitaLogs.length === 0) {
    list.innerHTML = '<div class="log-empty">No logs yet — start the bot to see activity</div>';
    return;
  }
  for (const entry of vitaLogs) {
    list.appendChild(buildLogRow(entry.msg, entry.ts));
  }
  list.scrollTop = list.scrollHeight;
}

function appendLogEntry(msg, ts) {
  const list = document.getElementById('log-list');
  if (!list) return;
  const empty = list.querySelector('.log-empty');
  if (empty) empty.remove();
  list.appendChild(buildLogRow(msg, ts));
  list.scrollTop = list.scrollHeight;
}

function buildLogRow(msg, ts) {
  const row = document.createElement('div');
  row.className = 'log-entry' + getLogClass(msg);
  const time = new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  row.innerHTML = `<span class="log-ts">${time}</span><span class="log-msg">${escapeHtmlLog(msg)}</span>`;
  return row;
}

function getLogClass(msg) {
  if (/^(error|fail)/i.test(msg)) return ' log-error';
  if (/^(success|applied|filled)/i.test(msg)) return ' log-success';
  if (/^(AI|generating|scoring)/i.test(msg)) return ' log-ai';
  if (/^|waiting|sleep|delay/i.test(msg)) return ' log-wait';
  return '';
}

function escapeHtmlLog(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('logs-clear-btn')?.addEventListener('click', async () => {
    await chrome.storage.local.set({ vitaLogs: [] });
    const list = document.getElementById('log-list');
    if (list) list.innerHTML = '<div class="log-empty">No logs yet — start the bot to see activity</div>';
  });

  document.getElementById('logs-copy-btn')?.addEventListener('click', async () => {
    const { vitaLogs = [] } = await chrome.storage.local.get(['vitaLogs']);
    const text = vitaLogs.map(e => `[${new Date(e.ts).toLocaleTimeString()}] ${e.msg}`).join('\n');
    await navigator.clipboard.writeText(text);
    const btn = document.getElementById('logs-copy-btn');
    if (btn) { btn.textContent = 'Copied!'; setTimeout(() => { btn.textContent = 'Copy'; }, 2000); }
  });
});

// Export jobs to CSV
document.getElementById('export-csv-btn')?.addEventListener('click', async () => {
  try {
    // Read directly from storage instead of content script
    const local = await chrome.storage.local.get(['appliedJobs']);
    const jobs = local.appliedJobs || [];

    if (jobs.length === 0) {
      showToast('No jobs applied yet. Start the bot first!', 'info');
      return;
    }

    // Convert to CSV
    const csvContent = convertToCSV(jobs);

    // Download CSV
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `linkedin_applied_jobs_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    URL.revokeObjectURL(url);

    // Visual feedback
    const btn = document.getElementById('export-csv-btn');
    const originalHTML = btn.innerHTML;
    btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M20 6L9 17l-5-5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg> Exported ${jobs.length} jobs!`;
    btn.style.background = '#1e40af';

    setTimeout(() => {
      btn.innerHTML = originalHTML;
      btn.style.background = '';
    }, 3000);
  } catch (error) {
    console.error('Export error:', error);
    showToast('Error exporting jobs: ' + error.message, 'error');
  }
});

// Anonymous analytics settings (opt-out, no PII — see PRIVACY.md)
function setupAnalyticsSettings() {
  const A = window.VITA_ANALYTICS;
  const toggle = document.getElementById('analyticsOptIn');
  const summary = document.getElementById('analytics-summary');
  if (!A) return;
  maybeShowAnalyticsNotice(); // slim popup has no toggle — notice still required
  if (!toggle) return;
  A.isEnabled().then(on => { toggle.checked = !!on; refreshAnalyticsSummary(); });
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
    refreshAnalyticsSummary();
  });
  toggle.addEventListener('change', async () => {
    await A.setEnabled(toggle.checked);
    refreshAnalyticsSummary();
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
    refreshAnalyticsSummary();
  });
  async function refreshAnalyticsSummary() {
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

// First-run analytics notice: disclosure precedes ANY collection.
// No events fire until the user dismisses this (Keep on or Turn off).
async function maybeShowAnalyticsNotice() {
  const A = window.VITA_ANALYTICS;
  if (!A) return;
  let seen = true;
  try { seen = await A.noticeSeen(); } catch (e) {}
  if (seen) return;
  const bar = document.getElementById('analytics-notice');
  if (!bar) return;
  bar.style.display = 'block';
  const done = async (keepOn) => {
    await A.markNoticeSeen();
    await A.setEnabled(keepOn);
    bar.style.display = 'none';
    const toggle = document.getElementById('analyticsOptIn');
    if (toggle) toggle.checked = keepOn;
  };
  document.getElementById('analytics-notice-keep')?.addEventListener('click', () => done(true));
  document.getElementById('analytics-notice-off')?.addEventListener('click', () => done(false));
  document.getElementById('analytics-notice-privacy')?.addEventListener('click', () => {
    try { chrome.tabs.create({ url: chrome.runtime.getURL('PRIVACY.md') }); } catch (e) {}
  });
}

// Capture site template (structure only, no personal data)
document.getElementById('capture-site-btn')?.addEventListener('click', async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:/.test(tab.url || '')) {
      showToast('Open a job application page first, then capture.', 'warning');
      return;
    }
    try {
      // Analytics first so template_captured events fire in content context.
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['modules/analytics.js'] });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['modules/site-capture.js'] });
    } catch (e) { /* already injected */ }
    await new Promise(r => setTimeout(r, 300));
    const resp = await chrome.tabs.sendMessage(tab.id, { action: 'capture' }, { frameId: await vitaActiveFrameId(tab.id) });
    if (resp?.success) {
      showToast('Capture bar injected — snapshot each step, then Finish & export. Find templates on the full page.', 'info', 6000);
      window.close();
    } else {
      showToast('Capture failed: ' + (resp?.error || 'no response'), 'error');
    }
  } catch (e) {
    showToast('Capture failed: ' + e.message, 'error');
  }
});

// Reset counters
document.getElementById('reset-counters-btn')?.addEventListener('click', async () => {
  if (!confirm('Reset all counters and clear applied jobs list?')) return;

  try {
    // Update storage directly - more reliable than messaging content script
    await chrome.storage.local.set({
      appliedCount: 0,
      skippedCount: 0,
      appliedJobs: []
    });

    // Also try to notify content script if it's running
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab.url && tab.url.includes('linkedin.com')) {
        await chrome.tabs.sendMessage(tab.id, { action: 'resetCounters' }, { frameId: await vitaActiveFrameId(tab.id) });
      }
    } catch (e) {
      // Content script not available, that's ok - we already updated storage
      console.log('Content script not available, counters reset in storage only');
    }

    // Update display
    document.getElementById('applied-count').textContent = '0';
    document.getElementById('skipped-count').textContent = '0';

    // Visual feedback
    const btn = document.getElementById('reset-counters-btn');
    const originalHTML = btn.innerHTML;
    btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M20 6L9 17l-5-5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg> Reset!`;
    btn.style.background = '#1e40af';

    setTimeout(() => {
      btn.innerHTML = originalHTML;
      btn.style.background = '';
    }, 2000);
  } catch (error) {
    console.error(error);
  }
});

// Convert jobs to CSV
function convertToCSV(jobs) {
  const headers = ['Date', 'Job Title', 'Company', 'Match Score', 'Resume Used', 'Link'];
  const rows = jobs.map(job => [
    new Date(job.date).toLocaleString(),
    `"${(job.title || '').replace(/"/g, '""')}"`,
    `"${(job.company || '').replace(/"/g, '""')}"`,
    job.matchScore != null ? `${job.matchScore}%` : '',
    `"${(job.resumeName || '').replace(/"/g, '""')}"`,
    job.link,
  ]);

  return [
    headers.join(','),
    ...rows.map(row => row.join(','))
  ].join('\n');
}

// Load and display applied jobs
async function loadAppliedJobs() {
  try {
    const { appliedJobs = [] } = await chrome.storage.local.get(['appliedJobs']);

    const listContainer = document.getElementById('applied-jobs-list');
    const countElement = document.getElementById('applied-jobs-count');
    if (!listContainer || !countElement) return; // slim popup: list lives in fullpage

    countElement.textContent = appliedJobs.length;

    if (appliedJobs.length === 0) {
      listContainer.innerHTML =`
        <div class="empty-state">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M20 6H16V4C16 2.89543 15.1046 2 14 2H10C8.89543 2 8 2.89543 8 4V6H4C2.89543 6 2 6.89543 2 8V19C2 20.1046 2.89543 21 4 21H20C21.1046 21 22 20.1046 22 19V8C22 6.89543 21.1046 6 20 6Z" stroke="currentColor" stroke-width="2"/>
            <path d="M8 6V4H16V6" stroke="currentColor" stroke-width="2"/>
            <path d="M12 11V17M9 14H15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
          </svg>
          <p>No applications yet</p>
          <small>Start applying to see your job applications here</small>
        </div>
      `;
      return;
    }

    // Sort by date (most recent first)
    const sortedJobs = [...appliedJobs].sort((a, b) => new Date(b.date) - new Date(a.date));

    listContainer.innerHTML = sortedJobs.map(job => {
      const scoreChip = job.matchScore != null
        ? `<span class="score-chip" style="background:${job.matchScore >= 70 ? '#dcfce7' : '#fef3c7'};color:${job.matchScore >= 70 ? '#166534' : '#92400e'};">${job.matchScore}%</span>`
        : '';
      const resumeTag = job.resumeName ? `<span class="resume-tag">${escapeHtml(job.resumeName)}</span>` : '';
      return`
        <div class="job-card">
          <div class="job-card-header">
            <div style="flex:1;min-width:0;">
              <h4 class="job-title">${escapeHtml(job.title)}</h4>
              <p class="job-company">${escapeHtml(job.company)}</p>
              ${job.location ? `<p class="job-location">${escapeHtml(job.location)}</p>` : ''}
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">${scoreChip}${resumeTag}</div>
            </div>
            <span class="job-time">${formatTimeAgo(job.date)}</span>
          </div>
          <a href="${job.link}" target="_blank" class="job-link">
            View on LinkedIn
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </a>
        </div>`;
    }).join('');

  } catch (error) {
    console.error('Error loading applied jobs:', error);
  }
}

// Escape HTML to prevent XSS
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Format time ago
function formatTimeAgo(dateString) {
  const date = new Date(dateString);
  const now = new Date();
  const seconds = Math.floor((now - date) / 1000);

  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;

  return date.toLocaleDateString();
}

// Clear all applied jobs
document.getElementById('clear-applied-jobs')?.addEventListener('click', async () => {
  if (!confirm('Clear all applied jobs from the list? This cannot be undone.')) return;

  try {
    await chrome.storage.local.set({ appliedJobs: [] });
    loadAppliedJobs();

    // Also try to clear from content script
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab) {
      try {
        await chrome.tabs.sendMessage(tab.id, { action: 'clearAppliedJobs' }, { frameId: await vitaActiveFrameId(tab.id) });
      } catch (e) {
        // Content script might not be loaded, that's okay
      }
    }
  } catch (error) {
    console.error('Error clearing applied jobs:', error);
  }
});

// Resume upload (legacy — kept for reference but no longer called)
function setupResumeUpload() {
  const fileInput = document.getElementById('resumeFile');
  const uploadBtn = document.getElementById('uploadResumeBtn');
  const fileName = document.getElementById('resumeFileName');
  const removeBtn = document.getElementById('removeResumeBtn');
  if (!fileInput || !uploadBtn) return;

  // Click upload button triggers file input
  uploadBtn.addEventListener('click', () => {
    fileInput.click();
  });

  // Handle file selection
  fileInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    // Check file size (max 5MB for Chrome Storage local)
    if (file.size > 5 * 1024 * 1024) {
      showToast('File too large! Please upload a file smaller than 5MB.');
      return;
    }

    // Check file type
    const allowedTypes = ['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
    if (!allowedTypes.includes(file.type)) {
      showToast('Invalid file type! Please upload PDF, DOC, or DOCX files only.');
      return;
    }

    try {
      // Convert file to base64
      const reader = new FileReader();
      reader.onload = async (event) => {
        const base64 = event.target.result;

        // Save to Chrome storage local (larger quota than sync)
        await chrome.storage.local.set({
          resumeFile: base64,
          resumeFileName: file.name,
          resumeFileType: file.type
        });

        // Update UI
        fileName.textContent = file.name;
        fileName.classList.add('has-file');
        removeBtn.style.display = 'inline-flex';

        // Show saved indicator
        showAutoSaveIndicator(false);

        console.log('Resume uploaded successfully:', file.name);
      };

      reader.readAsDataURL(file);
    } catch (error) {
      console.error('Error uploading resume:', error);
      showToast('Error uploading file. Please try again.');
    }
  });

  // Handle remove button
  removeBtn.addEventListener('click', async () => {
    if (!confirm('Remove uploaded resume?')) return;

    try {
      // Remove from storage
      await chrome.storage.local.remove(['resumeFile', 'resumeFileName', 'resumeFileType']);

      // Reset UI
      fileName.textContent = 'No file chosen';
      fileName.classList.remove('has-file');
      removeBtn.style.display = 'none';
      fileInput.value = '';

      console.log('Resume removed');
    } catch (error) {
      console.error('Error removing resume:', error);
    }
  });
}
