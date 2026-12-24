// ULTRA SIMPLE - COPIE EXACTE DU PYTHON
if (window.__vitaContentScript) {
  // Already injected — send a ready signal so popup gets a response and bail out
  chrome.runtime.onMessage.hasListener(() => {}) || void 0; // keep existing listener
  console.log('[Vita] Content script already injected — skipping re-init');
} else {
window.__vitaContentScript = true;

let isRunning = false;
let continuedRun = false; // started again by background after the apply link navigated
let config = {};
let appliedCount = 0;
let skippedCount = 0;
let appliedJobs = []; // Liste des jobs appliqués pour export
let lastActivityTime = Date.now(); // Track last activity for stuck detection

// SECURITY: Ultimate protection flag - bot can ONLY run if user explicitly clicked Start
let userExplicitlyClickedStart = false;
let awaitingReview = false; // fill finished; only the panel's Submit / I'll submit is pending
let skipFieldSeq = 0;       // incremented by Skip button in Vita panel to abort stuck fields

// Resume/CV data for automatic upload (legacy single-resume fallback)
let resumeFile = null; // Base64 data
let resumeFileName = null;
let resumeFileType = null;

// AI features state
let aiConfig = null; // loaded from chrome.storage.sync on start
let selectedResumeId = null;  // set per-job by filename-match or scoring workflow
let selectedCoverLetterId = null; // set per-job by filename-match (CL library)
let currentJobScore = null; // best score for current job
let localCVMatch = null; // {id, name, score} filename match for current job
let localCLMatch = null; // {id, name, score} filename match for current job
let docSource = { cv: 'none', cl: 'none' }; // pinned | folder | folder-miss | default | none

// Per-application doc resolution — exactly two modes per doc type:
//   1. A file you selected in the popup (pinnedResumeId / pinnedCLId) is used as is.
//   2. Otherwise, if a folder is linked, the best file-name match from THAT
//      FOLDER ONLY. No match → nothing is attached (you attach it yourself).
// With no folder linked and nothing selected, your default upload is used.
// No AI guessing, no scoring-based swaps, no matching against manual uploads.
async function resolvePerJobDocs(company, title) {
  selectedResumeId = null;
  selectedCoverLetterId = null;
  localCVMatch = null;
  localCLMatch = null;
  try {
    const {
      resumeLibrary = [],
      coverLetterLibrary = [],
      pinnedResumeId,
      pinnedCLId,
      resumeMode = "custom",
      selectedBaseResumeId
    } = await chrome.storage.local.get(["resumeLibrary", "coverLetterLibrary", "pinnedResumeId", "pinnedCLId", "resumeMode", "selectedBaseResumeId"]);
    const { cvPattern = "", clPattern = "" } = await chrome.storage.sync.get(["cvPattern", "clPattern"]);

    const pickCL = (lib, pinnedId, pattern) => {
      const pinned = pinnedId && lib.find(r => r.id === pinnedId);
      if (pinned) {
        log(` Cover letter: "${pinned.name}" (selected by you)`);
        return { doc: pinned, match: null, source: "pinned" };
      }
      const folderFiles = lib.filter(r => r.source === "folder");
      if (folderFiles.length) {
        const m = window.VitaLocalFolder
          ? window.VitaLocalFolder.matchWithPattern(pattern, company, title, folderFiles) : null;
        if (m) {
          log(` Cover letter: "${m.name}" (folder match ${m.score}%)`.substring(0, 160));
          return { doc: lib.find(r => r.id === m.id), match: m, source: "folder" };
        }
        log(` Cover letter: no file in folder matches ${company || "this company"} — not attaching one`.substring(0, 160));
        return { doc: null, match: null, source: "folder-miss" };
      }
      const uploads = lib.filter(r => r.source !== "folder");
      const fallback = uploads.find(r => r.isDefault) || uploads[0] || null;
      if (fallback) log(` Cover letter: "${fallback.name}" (your default upload)`);
      return { doc: fallback, match: null, source: fallback ? "default" : "none" };
    };

    const baseResumes = resumeLibrary.filter(r => r.folderKind === "cv_base" || r.source !== "folder");
    const customResumes = resumeLibrary.filter(r => r.folderKind === "cv_custom" || (r.source === "folder" && !r.folderKind));

    const selectedBase = (selectedBaseResumeId && resumeLibrary.find(r => r.id === selectedBaseResumeId))
      || (pinnedResumeId && resumeLibrary.find(r => r.id === pinnedResumeId))
      || baseResumes.find(r => r.isDefault)
      || baseResumes[0]
      || resumeLibrary.find(r => r.isDefault)
      || resumeLibrary[0]
      || null;

    let cvResult = { doc: null, match: null, source: "none" };

    if (resumeMode === "base") {
      if (selectedBase) {
        log(` Resume: "${selectedBase.name}" (selected base resume)`);
        cvResult = { doc: selectedBase, match: null, source: "base" };
      }
    } else {
      // Custom mode: search custom, else match base
      let customMatch = null;
      if (customResumes.length && window.VitaLocalFolder) {
        customMatch = window.VitaLocalFolder.matchWithPattern(cvPattern, company, title, customResumes);
      }
      if (customMatch) {
        log(` Resume: "${customMatch.name}" (custom folder match ${customMatch.score}%)`.substring(0, 160));
        cvResult = { doc: resumeLibrary.find(r => r.id === customMatch.id), match: customMatch, source: "folder" };
      } else {
        if (selectedBase) {
          log(` Resume: no custom resume matched for ${company || "this company"} — using base resume: "${selectedBase.name}"`.substring(0, 160));
          cvResult = { doc: selectedBase, match: null, source: "base-fallback" };
        } else {
          log(` Resume: no custom match and no base resume found`.substring(0, 160));
          cvResult = { doc: null, match: null, source: "folder-miss" };
        }
      }
    }

    const cv = cvResult;
    const cl = pickCL(coverLetterLibrary, pinnedCLId, clPattern);

    selectedResumeId = cv.doc ? cv.doc.id : null;
    selectedCoverLetterId = cl.doc ? cl.doc.id : null;
    localCVMatch = cv.match;
    localCLMatch = cl.match;
    docSource = { cv: cv.source, cl: cl.source };
    if (cv.match) currentJobScore = cv.match.score;
  } catch (e) { log(` Doc selection skipped: ${e.message}`); }
}

// Company + role for the open application page, without AI. LinkedIn uses the
// JD extractor; ATS pages encode the company in the URL (boards.greenhouse.io/
// acme, acme.wd5.myworkdayjobs.com, …); anything else falls back to og tags,
// the first <h1> and the registrable domain.
const ATS_PATH_HOSTS = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|jobvite\.com|recruitee\.com|personio\.(de|com)|pinpointhq\.com|rippling\.com|dover\.com|wellfound\.com)$/;
const ATS_SUBDOMAIN_HOSTS = /\.(myworkdayjobs\.com|myworkdaysite\.com|bamboohr\.com|breezy\.hr|teamtailor\.com|icims\.com|applytojob\.com|recruitee\.com|freshteam\.com|jazzhr\.com|zohorecruit\.com|taleo\.net|successfactors\.com)$/;
const GENERIC_SUBDOMAINS = /^(www|jobs|careers|career|apply|boards|job-boards|app|hire|recruiting|talent|en|us|eu)$/;

function pageJobContext() {
  let company = '', title = '';
  try {
    if (typeof extractJobDescription === 'function') {
      const jd = extractJobDescription() || {};
      company = (jd.company || '').trim();
      title = (jd.title || '').trim();
    }
  } catch (e) {}
  const host = location.hostname.replace(/^www\./, '');
  const unslug = v => decodeURIComponent(v || '').replace(/[-_]+/g, ' ').trim();
  if (!company) {
    const forParam = new URLSearchParams(location.search).get('for');
    if (forParam) {
      company = unslug(forParam);
    } else if (ATS_PATH_HOSTS.test(host)) {
      const seg = location.pathname.split('/').filter(Boolean)
        .find(x => !/^(embed|job_app|jobs?|apply|careers?|en|en-us|o|p|v\d+|oneclick-ui|company|publication)$/i.test(x));
      company = unslug(seg);
    } else if (ATS_SUBDOMAIN_HOSTS.test(host)) {
      company = unslug(host.split('.')[0].replace(/^careers?-|-careers?$/i, ''));
    }
  }
  if (!company) {
    const og = document.querySelector('meta[property="og:site_name"]')?.content || '';
    if (og && !/workday|greenhouse|lever|linkedin|indeed/i.test(og)) company = og.trim();
  }
  if (!company) {
    const parts = host.split('.');
    const label = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    if (!GENERIC_SUBDOMAINS.test(label)) company = unslug(label);
  }
  if (!title) {
    const h1 = document.querySelector('h1')?.textContent || '';
    const og = document.querySelector('meta[property="og:title"]')?.content || '';
    title = (h1 || og || document.title || '').replace(/^(job\s+)?application\s+for\s+/i, '')
      .split(/\s[|–—-]\s|\sat\s/)[0].trim();
  }
  return { company: company.slice(0, 80), title: title.slice(0, 120) };
}

// Resume + cover letter for this page: pinned > filename match > default.
// No AI scoring involved — basic autofill never waits on Analyze.
async function loadDocsForPage() {
  const { company, title } = pageJobContext();
  log(` Page context: ${company || '(company unknown)'} — ${title || '(title unknown)'}`.substring(0, 160));
  await resolvePerJobDocs(company, title);
  const { resumeLibrary = [], coverLetterLibrary = [] } =
    await chrome.storage.local.get(['resumeLibrary', 'coverLetterLibrary']);
  const on = id => typeof vitaIsFieldEnabled !== 'function' || vitaIsFieldEnabled(id);
  const resume = on('resume') ? (resumeLibrary.find(r => r.id === selectedResumeId) || null) : null;
  const coverLetter = on('coverLetter') ? (coverLetterLibrary.find(r => r.id === selectedCoverLetterId) || null) : null;
  try {
    if (typeof vitaPanel !== 'undefined' && vitaPanel.isOpen()) {
      const row = (doc, src, match, enabled) => {
        if (!enabled) return { name: 'Switched off', tag: 'Fields page', tone: 'muted' };
        if (src === 'folder-miss') return { name: 'No folder match', tag: 'Attach yourself', tone: 'warn' };
        if (!doc) return { name: 'None', tag: 'Upload one', tone: 'muted' };
        const tag = src === 'folder' ? `Folder match ${match ? match.score : ''}%` : (src === 'pinned' ? 'Selected' : 'Default upload');
        return { name: doc.name, tag, tone: src === 'folder' ? 'ok' : 'muted' };
      };
      lastDocRows = {
        resume: row(resume, docSource.cv, localCVMatch, on('resume')),
        coverLetter: row(coverLetter, docSource.cl, localCLMatch, on('coverLetter')),
      };
      vitaPanel.docs(lastDocRows);
      await offerDocChoices(company, title, resume, coverLetter);
    }
  } catch (e) {}
  if (resume || coverLetter) {
    try {
      window.VITA_ANALYTICS?.track('docs_matched', {
        site: location.hostname, cvScore: localCVMatch ? localCVMatch.score : 0,
        clMatched: localCLMatch ? 1 : 0, usedDefault: localCVMatch ? 0 : 1,
      });
    } catch (e) {}
  }
  return { resume, coverLetter };
}

// ─── Switch CV / cover letter mid-fill (panel picker, Plan B) ───────────────
let lastDocRows = null;
const docOverride = { resume: null, coverLetter: null };

/** Apply a panel pick to a docs object in place (loops keep their reference). */
function applyDocOverride(docs) {
  if (docs) {
    if (docOverride.resume) docs.resume = docOverride.resume;
    if (docOverride.coverLetter) docs.coverLetter = docOverride.coverLetter;
  }
  return docs;
}

async function offerDocChoices(company, title, resume, coverLetter) {
  if (typeof vitaPanel === 'undefined' || !vitaPanel.docChoices) return;
  const { resumeLibrary = [], coverLetterLibrary = [] } = await chrome.storage.local.get(['resumeLibrary', 'coverLetterLibrary']);
  const { cvPattern = '', clPattern = '' } = await chrome.storage.sync.get(['cvPattern', 'clPattern']);
  const rank = (pat, files) => (window.VitaLocalFolder && window.VitaLocalFolder.rankWithPattern)
    ? window.VitaLocalFolder.rankWithPattern(pat, company, title, files, 3, 15) : [];
  const item = r => ({ id: r.id, name: r.name, labels: r.labels || [], date: r.uploadDate || r.lastModified });
  const on = id => typeof vitaIsFieldEnabled !== 'function' || vitaIsFieldEnabled(id);
  vitaPanel.docChoices({
    resume: on('resume') ? { items: resumeLibrary.map(item), value: resume ? resume.id : null, suggestions: rank(cvPattern, resumeLibrary) } : null,
    coverLetter: on('coverLetter') ? { items: coverLetterLibrary.map(item), value: coverLetter ? coverLetter.id : null, suggestions: rank(clPattern, coverLetterLibrary) } : null,
  });
  vitaPanel.onDocPick(switchDocMidFill);
}

/** Use another file for the rest of this run; re-attach where Vita attached
 *  the old one (files the user attached themselves are never replaced). */
async function switchDocMidFill(kind, id) {
  const key = kind === 'resume' ? 'resumeLibrary' : 'coverLetterLibrary';
  const lib = (await chrome.storage.local.get([key]))[key] || [];
  const doc = lib.find(r => r.id === id);
  if (!doc) return;
  docOverride[kind] = doc;
  if (kind === 'resume') selectedResumeId = doc.id; else selectedCoverLetterId = doc.id;
  let replaced = 0;
  if (typeof deepQueryAll === 'function' && typeof uploadFileToInput === 'function' && doc.fileBase64) {
    deepQueryAll('input[type="file"]').forEach(input => {
      if (!input.dataset.vitaUploaded) return;
      const isCL = typeof isCoverLetterFileInput === 'function' && isCoverLetterFileInput(input);
      if ((kind === 'coverLetter') !== isCL) return;
      if (uploadFileToInput(input, doc.fileBase64, doc.name || doc.fileName, doc.mimeType || doc.fileType)) replaced++;
    });
  }
  const noun = kind === 'resume' ? 'Resume' : 'Cover letter';
  log(` ${noun} switched to "${doc.name}"${replaced ? ` — re-attached (${replaced})` : ' — used for the next upload'}`.substring(0, 160));
  try {
    if (lastDocRows) {
      lastDocRows[kind] = { name: doc.name, tag: 'Selected', tone: 'ok' };
      vitaPanel.docs(lastDocRows);
      const { company, title } = pageJobContext();
      await offerDocChoices(company, title, kind === 'resume' ? doc : (docOverride.resume || null), kind === 'coverLetter' ? doc : (docOverride.coverLetter || null));
    }
  } catch (e) {}
}

// Pause between fills, per Settings → Fill speed (matches the rule engine).
const FILL_PACES = { fast: [40, 40], natural: [120, 320], careful: [350, 800] };
function pacePause() {
  const [lo, hi] = FILL_PACES[config.fillPace] || FILL_PACES.natural;
  return wait(lo + Math.round(Math.random() * (hi - lo)));
}

// Attach docs to visible file inputs, leaving user-attached files alone.
function attachDocsForStep(docs) {
  if (typeof attachDocsToFileInputs !== 'function') return;
  applyDocOverride(docs);
  const res = attachDocsToFileInputs(docs.resume, docs.coverLetter, document);
  if (res.resume) log(` Resume attached: ${docs.resume.name}`);
  if (res.coverLetter) log(` Cover letter attached: ${docs.coverLetter.name}`);
  res.kept.forEach(k => log(` ${k} field already has a file — keeping yours`));
  if (res.kept.length) {
    try { window.VITA_ANALYTICS?.track('upload_kept_user_file', { site: location.hostname, count: res.kept.length }); } catch (e) {}
  }
}

// Theme for injected overlays (modules/theme.js loads before this script)
try { if (typeof initTheme === 'function') initTheme(); } catch (e) {}

// Logs simples
function log(msg) {
  console.log('[Vita]', msg);
  try {
    chrome.runtime.sendMessage({ type: 'log', msg });
  } catch (e) {}
  try {
    if (typeof vitaPanel !== 'undefined' && vitaPanel.isOpen() && !/security|flags|config:|counters:/i.test(msg)) vitaPanel.activity(msg);
  } catch (e) {}
}

// Attendre
function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Cliquer - PROTECTED: Only works if bot is running
async function click(element) {
  // CRITICAL SECURITY CHECK: Prevent ANY clicks if bot is not explicitly started
  if (!isRunning || !userExplicitlyClickedStart) {
    console.error(' SECURITY VIOLATION: Attempted click() but bot is NOT running!');
    console.error(' isRunning:', isRunning, '| userExplicitlyClickedStart:', userExplicitlyClickedStart);
    console.error(' Click BLOCKED for security');
    console.trace('Call stack:'); // Show where this was called from
    return; // BLOCK THE CLICK
  }

  // Web-component buttons keep the real <button> in a shadow root; a click on
  // the host element doesn't reach its handler.
  let target = element;
  for (let i = 0; i < 3 && target && target.tagName !== 'BUTTON' && target.tagName !== 'A'; i++) {
    const inner = (target.shadowRoot && target.shadowRoot.querySelector('button, a, [role="button"]'))
      || target.querySelector?.(':scope > spl-button, :scope > *[class*="button"]');
    if (!inner || inner === target) break;
    target = inner;
  }
  (target || element).click();
  updateActivity(); // Update activity on every click
  await wait(500);
}

// Update last activity time
function updateActivity() {
  lastActivityTime = Date.now();
}

// Mettre à jour le compteur appliqués
function updateAppliedCount() {
  chrome.storage.local.set({ appliedCount: appliedCount });
  try {
    chrome.runtime.sendMessage({ type: 'updateCount', count: appliedCount });
  } catch (e) {}
}

// Mettre à jour le compteur skipped
function updateSkippedCount() {
  chrome.storage.local.set({ skippedCount: skippedCount });
  try {
    chrome.runtime.sendMessage({ type: 'updateSkippedCount', count: skippedCount });
  } catch (e) {}
}

// ── Shared messaging helper ───────────────────────────────────────────────────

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

// ── Autofill helpers ──────────────────────────────────────────────────────────

function cleanScrapedLabelText(raw) {
  if (!raw) return '';
  let s = String(raw).replace(/\u00a0/g, ' ');
  s = s.replace(/No location found\.?\s*Try entering a different location\.?/gi, '');
  s = s.replace(/Loading(?:\s+Current\s+location)?/gi, '');
  s = s.replace(/\b(searching|loading|select option|choose file|no options|type to search)\b\.?/gi, '');
  s = s.replace(/\s+/g, ' ').trim();
  const words = s.split(' ');
  if (words.length >= 4 && words.length % 2 === 0) {
    const half = words.length / 2;
    if (words.slice(0, half).join(' ').toLowerCase() === words.slice(half).join(' ').toLowerCase()) {
      s = words.slice(0, half).join(' ');
    }
  }
  return s.replace(/^[\s*:—–-]+|[\s*:—–-]+$/g, '').trim();
}

// Get the best label text for a form element
function getFieldLabelText(el, container) {
  // Shared reader (field-scanner.js): aria-labelledby, own label before any
  // fieldset legend, nearest question text. Legacy reader below is the fallback.
  try {
    if (typeof vitaReadLabel === 'function') {
      const r = vitaReadLabel(el);
      if (r.label && r.source !== 'name') {
        const t = cleanScrapedLabelText(r.label);
        if (t) return typeof vitaCanonicalLabel === 'function' ? vitaCanonicalLabel(t) : t;
      }
    }
  } catch (e) {}
  const ariaLabel = (el.getAttribute('aria-label') || '').trim();
  if (ariaLabel && ariaLabel.length > 2 && !/^(text|input|select)$/i.test(ariaLabel)) {
    return cleanScrapedLabelText(typeof vitaCanonicalLabel === 'function' ? vitaCanonicalLabel(ariaLabel) : ariaLabel);
  }

  let text = '';
  const id = el.id;
  const tree = (el.getRootNode && el.getRootNode().querySelector) ? el.getRootNode() : null;
  if (id) {
    const labelEl = (tree && tree !== document ? tree : (container || document)).querySelector(`label[for="${CSS.escape(id)}"]`);
    if (labelEl) {
      const clone = labelEl.cloneNode(true);
      clone.querySelectorAll('[aria-live], .loading, .spinner, [role="status"], .dropdown-menu, .dropdown-results, .dropdown-location, [aria-hidden="true"], svg, button').forEach(n => n.remove());
      text = clone.textContent.trim();
    }
  }
  if (!text && tree && tree.host) text = (tree.host.getAttribute('label') || tree.host.getAttribute('aria-label') || '').trim();
  if (!text) {
    const parentLabel = el.closest('label');
    if (parentLabel) {
      const clone = parentLabel.cloneNode(true);
      clone.querySelectorAll('[aria-live], .loading, .spinner, [role="status"], .dropdown-menu, .dropdown-results, .dropdown-location, [aria-hidden="true"], svg, button, input, select, textarea').forEach(n => n.remove());
      text = clone.textContent.trim();
    }
  }
  if (!text) {
    const parentFieldset = el.closest('fieldset');
    if (parentFieldset) {
      const legend = parentFieldset.querySelector('legend');
      if (legend) text = legend.textContent.trim();
    }
  }
  if (!text) {
    let p = el.parentElement;
    for (let i = 0; i < 4 && p; i++, p = p.parentElement) {
      const labelDiv = p.querySelector('[class*="label"], [class*="title"], [class*="question"]');
      if (labelDiv && labelDiv !== el && !labelDiv.contains(el)) {
        const clone = labelDiv.cloneNode(true);
        clone.querySelectorAll('[aria-live], .loading, .spinner, [role="status"], .dropdown-menu, .dropdown-results, .dropdown-location, [aria-hidden="true"], svg, button').forEach(n => n.remove());
        text = clone.textContent.trim();
        break;
      }
    }
  }
  if (!text) text = (el.getAttribute('placeholder') || '').trim();
  text = cleanScrapedLabelText(text);
  return typeof vitaCanonicalLabel === 'function' ? vitaCanonicalLabel(text) : text;
}

// Fill using React-compatible native setter (works on controlled inputs & selects)
function fillNative(el, value) {
  if (!el || el.dataset.vitaSkipped === '1') return false;
  if (el.tagName === 'SELECT') {
    const opts = [...el.options].filter(o => o.value !== '' || o.text.trim());
    const want = String(value ?? '').trim().toLowerCase();
    let hit = opts.find(o => o.value.toLowerCase() === want || o.text.trim().toLowerCase() === want)
      || opts.find(o => o.text.trim().toLowerCase().startsWith(want))
      || opts.find(o => o.text.trim().toLowerCase().includes(want));
    if (!hit && typeof VITA_TAXONOMY !== 'undefined' && /prefer not|wish not|decline|not wish/i.test(want)) {
      const idx = VITA_TAXONOMY.matchDeclineOption(opts.map(o => o.text));
      if (idx >= 0) hit = opts[idx];
    }
    if (!hit) {
      const tries = (parseInt(el.dataset.vitaTries || '0', 10) || 0) + 1;
      el.dataset.vitaTries = String(tries);
      if (tries >= 3) el.dataset.vitaSkipped = '1';
      return false;
    }
    try {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set;
      if (setter) setter.call(el, hit.value);
      else el.value = hit.value;
    } catch (e) { el.value = hit.value; }
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    el.dataset.vitaFilled = '1';
    try { if (typeof vitaFlashFilled === 'function') vitaFlashFilled(el); } catch (e) {}
    return true;
  }
  // Text: shared fill that reads the value back before marking it filled.
  if (typeof vitaFillTextAndVerify === 'function') return vitaFillTextAndVerify(el, value);
  try {
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
  } catch (e) { el.value = value; }
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  if (!String(el.value || '').trim()) return false;
  el.dataset.vitaFilled = '1';
  try { if (typeof vitaFlashFilled === 'function') vitaFlashFilled(el); } catch (e) {}
  return true;
}

// Mark text inputs as filled after section 1 runs (so AI fallback skips them)
function markInputFilled(el) { if (el) el.dataset.vitaFilled = '1'; }

// AI autofill fallback — tries custom formats first, then calls AI.
// Fields the AI answers with confidence < MIN_FILL_CONFIDENCE are left blank
// and reported to the user (low-confidence queue + on-page notice) instead of
// being filled with a guess. sectionHint labels the current step for notices
// (e.g. "Step 2", "Easy Apply").
const MIN_FILL_CONFIDENCE = 0.7;
let lastLowConfidence = [];
// ── Whole-form AI autofill helpers ──────────────────────────────────────────
// One AI call per page/step on unknown sites: every eligible field (label,
// section, help, options, current value) + profile + CV text goes out, and
// distinct answers come back keyed by fieldId. Manual corrections are saved
// per page key and replayed before anything else.
const WF_CAPTCHA_RE = /captcha|recaptcha|hcaptcha/i;
const WF_SENSITIVE_RE = /ssn|social security|national (id|insurance)|passport|tax id|date of birth|\bdob\b|bank|account number|sort code|iban|credit card/i;
const WF_JOB_SPECIFIC_RE = /why|motivat|interest|cover|tell us|describe|about yourself|how did you hear/i;
const WF_PLACEHOLDER_OPT_RE = /^(?:select(?:\s+an?\s+option)?|choose(?:\s+an?\s+option)?|please(?:\s+select)?.*|--+|-|—+|\.{3})$/i;
const WF_CHOICE_TYPES = new Set(['select', 'combobox', 'radio', 'checkbox-group', 'checkbox']);
// Per-page run session: prevents sending the same field twice within a step
// (follow-up conditional fields, SPA observer retries, rescan rounds).
const WF_SESSION = { anchor: '', sentKeys: new Set(), stepId: '' };
let wfLoopActive = false;
let wfPendingStepRun = false;
let wfLastObservedStepId = '';
let wfStepObserver = null;
let wfStepObserverTimer = null;
let wfStepObserverEverStarted = false;

function wfNormKey(s) {
  return cleanScrapedLabelText(String(s == null ? '' : s)).toLowerCase().replace(/\s+/g, ' ').trim();
}
function wfNormValue(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
}
function wfOverrideKey(meta) {
  const m = meta || {};
  const label = wfNormKey(m.label);
  const section = wfNormKey(m.section);
  const occ = Number(m.occurrence) || 1;
  if (label) return `${label}|${section}|${occ}`;
  if (m.nameAttr) return `name:${m.nameAttr}`;
  if (m.idAttr) return `id:${m.idAttr}`;
  return '';
}
function wfEnsureFieldId(el) {
  if (!el || !el.dataset) return '';
  if (!el.dataset.vitaFid) {
    let id = '';
    if (el.id) { try { id = el.id; } catch (e) {} }
    el.dataset.vitaFid = id || `vita-f${++_vitaFieldSeq}`;
  }
  return el.dataset.vitaFid;
}
function wfHash(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
function wfVisibleHeadings(limit) {
  const out = [];
  const seen = new Set();
  try {
    for (const h of document.querySelectorAll('h1, h2, h3')) {
      try {
        if (!h.offsetParent && getComputedStyle(h).position !== 'fixed') continue;
      } catch (e) { continue; }
      if (h.closest('nav, footer')) continue;
      const t = String(h.textContent || '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      const low = t.toLowerCase();
      if (seen.has(low)) continue;
      seen.add(low);
      out.push(t.slice(0, 80));
      if (out.length >= (limit || 8)) break;
    }
  } catch (e) {}
  return out;
}
function wfStepAnchor() {
  const heads = wfVisibleHeadings(6).map(t => t.toLowerCase()).join('|');
  return wfHash(`${location.pathname}|${heads}`);
}
function wfStepIdFromScanned(scanned) {
  const ids = [];
  const list = scanned || (typeof vitaScanFields === 'function' ? vitaScanFields() : []);
  for (const f of list) {
    if (!f || !f.el) continue;
    const id = f.fieldId || wfEnsureFieldId(f.el);
    if (!id) continue;
    // Include label/section/occurrence/type so a re-render that reuses ids for
    // different questions is still detected as a step change.
    const sig = `${id}:${wfNormKey(wfFieldStatementLabel(f))}:${wfNormKey(f.section || '')}:${Number(f.occurrence) || 1}:${f.type || ''}`;
    ids.push(sig);
  }
  ids.sort();
  return wfHash(`${location.pathname}|${ids.join('|')}|${wfVisibleHeadings(6).map(t => t.toLowerCase()).join('|')}`);
}
function wfFieldTypeForPayload(f) {
  if (!f) return 'text';
  if (f.type === 'contenteditable') return 'textarea';
  return f.type || 'text';
}
function wfFieldStatementLabel(f) {
  if (f.type === 'checkbox' && f.statement) return cleanScrapedLabelText(f.statement).slice(0, 200);
  return cleanScrapedLabelText(f.label || '').slice(0, 200);
}
function wfOptionLabelForEl(input) {
  try {
    const tree = (input.getRootNode && input.getRootNode().querySelector) ? input.getRootNode() : document;
    let lbl = null;
    if (input.id) { try { lbl = tree.querySelector(`label[for="${CSS.escape(input.id)}"]`); } catch (e) {} }
    if (!lbl) lbl = input.closest('label');
    if (!lbl) lbl = input.closest('[role="radio"], [role="checkbox"], [role="option"]');
    const text = lbl ? (lbl.textContent || '') : (input.getAttribute('aria-label') || '');
    return cleanScrapedLabelText(text);
  } catch (e) { return ''; }
}
function wfDisplayValueForField(f) {
  if (!f || !f.el) return '';
  const el = f.el;
  const type = f.type;
  try {
    if (type === 'select') {
      const opts = [...el.selectedOptions || []].map(o => cleanScrapedLabelText(o.text || o.textContent || ''));
      const vals = opts.filter(t => t && !WF_PLACEHOLDER_OPT_RE.test(t));
      return vals.join('; ').slice(0, 200);
    }
    if (type === 'combobox') {
      let inp = (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') ? el : null;
      if (!inp && el.querySelector) inp = el.querySelector('input, textarea');
      if (!inp && el.shadowRoot) inp = el.shadowRoot.querySelector('input, textarea');
      let txt = inp ? String(inp.value || '') : String(el.textContent || '');
      txt = cleanScrapedLabelText(txt);
      if (WF_PLACEHOLDER_OPT_RE.test(txt)) return '';
      return txt.slice(0, 200);
    }
    if (type === 'radio') {
      const checked = (f.els || []).find(x => x.checked);
      return checked ? cleanScrapedLabelText(wfOptionLabelForEl(checked)).slice(0, 200) : '';
    }
    if (type === 'checkbox-group') {
      return (f.els || []).filter(x => x.checked).map(wfOptionLabelForEl).filter(Boolean).join('; ').slice(0, 200);
    }
    if (type === 'checkbox') return el.checked ? 'Yes' : '';
    if (type === 'contenteditable') return cleanScrapedLabelText(el.textContent || '').slice(0, 200);
    const v = String(el.value == null ? '' : el.value).trim();
    if (el.tagName === 'INPUT' && (el.type === 'radio' || el.type === 'checkbox')) return el.checked ? (cleanScrapedLabelText(wfOptionLabelForEl(el)) || 'Yes') : '';
    return cleanScrapedLabelText(v).slice(0, 200);
  } catch (e) { return ''; }
}
function wfHasCurrentValue(f) {
  return !!wfDisplayValueForField(f);
}
function wfChoiceOptionsFull(f) {
  if (!f) return [];
  const seen = new Set();
  const out = [];
  const add = (raw) => {
    const t = cleanScrapedLabelText(String(raw == null ? '' : raw)).slice(0, 120);
    if (!t || WF_PLACEHOLDER_OPT_RE.test(t)) return;
    const low = t.toLowerCase();
    if (seen.has(low)) return;
    seen.add(low);
    out.push(t);
  };
  try {
    if (f.type === 'select') {
      [...f.el.options].forEach((o, i) => {
        const text = cleanScrapedLabelText(o.text || o.textContent || '');
        if (!text || WF_PLACEHOLDER_OPT_RE.test(text)) return;
        if (i === 0 && String(o.value || '') === '' && !text) return;
        if (String(o.value || '') === '' && i === 0 && /^(select|choose|please|--|—)/i.test(text)) return;
        add(text);
      });
    } else if (f.type === 'radio' || f.type === 'checkbox-group') {
      const labels = Array.isArray(f.options) && f.options.length ? f.options : (f.els || []).map(wfOptionLabelForEl);
      labels.forEach(add);
    } else if (f.type === 'checkbox') {
      add('Yes'); add('No');
    } else if (f.type === 'combobox') {
      let opts = Array.isArray(f.options) ? f.options.slice() : [];
      if (!opts.length && typeof collectDropdownOptions === 'function') {
        try { opts = collectDropdownOptions(f.el) || []; } catch (e) {}
      }
      opts.forEach(add);
    }
  } catch (e) {}
  return out;
}
function wfPayloadOptions(f) {
  const full = wfChoiceOptionsFull(f);
  if (!full.length) return { options: [] };
  if (full.length <= 40) return { options: full };
  return { options: full.slice(0, 25), optionsTotal: full.length };
}
function wfNearbyTextFor(el) {
  try {
    let node = el;
    for (let d = 0; d < 4 && node; d++, node = node.parentElement) {
      let sib = node.previousElementSibling;
      for (let k = 0; k < 3 && sib; k++, sib = sib.previousElementSibling) {
        if (sib.querySelector && sib.querySelector('input, select, textarea, [role="combobox"]')) continue;
        const t = cleanScrapedLabelText(String(sib.textContent || '')).slice(0, 120);
        if (t) return t;
      }
    }
  } catch (e) {}
  return '';
}
function wfPlaceholderFor(el) {
  if (!el) return '';
  let ph = '';
  try {
    ph = el.getAttribute('placeholder') || '';
    if (!ph && el.querySelector) { const inp = el.querySelector('input[placeholder], textarea[placeholder]'); if (inp) ph = inp.getAttribute('placeholder') || ''; }
    if (!ph && el.shadowRoot) { const inp = el.shadowRoot.querySelector('input[placeholder], textarea[placeholder]'); if (inp) ph = inp.getAttribute('placeholder') || ''; }
  } catch (e) {}
  return String(ph || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}
function wfFormatFor(el, type, placeholder) {
  if (type === 'date') return 'YYYY-MM-DD';
  if (type === 'month') return 'YYYY-MM';
  const pat = el && el.getAttribute ? (el.getAttribute('pattern') || '') : '';
  const looksDate = /[ymd]{1,4}[\/\-.\s][ymd]{1,4}/i.test(placeholder || '') || /[ymd]{1,4}[\/\-.\s][ymd]{1,4}/i.test(pat);
  if (looksDate) return String(placeholder || pat).slice(0, 40);
  if (type === 'number') return undefined;
  return undefined;
}
function wfIsFieldExcludedFromAI(f, label) {
  if (!f || !f.el) return true;
  const el = f.el;
  if (el.dataset && el.dataset.vitaSkipped === '1') return true;
  if (el.dataset && (parseInt(el.dataset.vitaTries || '0', 10) || 0) >= 3) return true;
  try {
    if (el.disabled) return true;
    if (el.closest && el.closest('fieldset[disabled]')) return true;
  } catch (e) {}
  const tag = el.tagName;
  const type = (el.getAttribute('type') || '').toLowerCase();
  if (tag === 'INPUT' && /^(password|file|hidden|submit|button|reset|image)$/.test(type)) return true;
  if (el.readOnly && f.type !== 'combobox') return true;
  const raw = [label, el.name, el.id, el.getAttribute('aria-label') || ''].join(' ');
  if (WF_CAPTCHA_RE.test(raw)) return true;
  if (label && typeof VITA_TAXONOMY !== 'undefined' && VITA_TAXONOMY.isEEOQuestion && VITA_TAXONOMY.isEEOQuestion(label)) return true;
  try {
    if (f.els && f.els.length > 1) {
      const anyEnabled = f.els.some(x => !x.disabled && !(x.closest && x.closest('fieldset[disabled]')));
      if (!anyEnabled) return true;
    }
  } catch (e) {}
  return false;
}
function wfJobForWholeForm() {
  const ctx = pageJobContext();
  let description = '';
  try {
    if (typeof extractJobDescription === 'function') {
      const jd = extractJobDescription() || {};
      description = String(jd.text || jd.description || '').slice(0, 3000);
      if (!ctx.title && jd.title) ctx.title = String(jd.title).slice(0, 120);
      if (!ctx.company && jd.company) ctx.company = String(jd.company).slice(0, 80);
    }
  } catch (e) {}
  let location = '';
  try {
    if (typeof extractJobCountry === 'function') {
      const jc = extractJobCountry() || {};
      if (jc.jobLocation) location = String(jc.jobLocation).slice(0, 120);
    }
  } catch (e) {}
  return { title: ctx.title || document.title || '', company: ctx.company || '', description, location };
}
function buildWholeFormPayload(scanned, opts) {
  const o = opts || {};
  const fieldsIn = scanned || (typeof vitaScanFields === 'function' ? vitaScanFields() : []);
  const only = o.onlyFieldIds && o.onlyFieldIds.size ? o.onlyFieldIds : null;
  const excluded = o.excludeFieldIds || null;
  const fields = [];
  for (const f of fieldsIn) {
    if (!f || !f.el) continue;
    const fieldId = wfEnsureFieldId(f.el);
    if (!fieldId) continue;
    if (only && !only.has(fieldId)) continue;
    if (excluded && excluded.has(fieldId)) continue;
    const label = wfFieldStatementLabel(f);
    if (wfIsFieldExcludedFromAI(f, label)) continue;
    const type = wfFieldTypeForPayload(f);
    const section = String(f.section || '').slice(0, 100);
    const occurrence = Number(f.occurrence) || 1;
    const el = f.el;
    const placeholder = wfPlaceholderFor(el);
    const currentValue = wfDisplayValueForField(f);
    const prefilled = !!currentValue;
    const genericLabel = !label || label.length <= 2 || /^(input|field|text|select|value|answer|name|entry)$/i.test(label);
    const nameAttr = (genericLabel ? String(el.name || el.getAttribute('name') || '') : '').slice(0, 80);
    const idAttr = (genericLabel ? String(el.id || '') : '').slice(0, 80);
    const help = String(f.help || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const optsInfo = wfPayloadOptions(f);
    const multiple = type === 'checkbox-group' ||
      (type === 'select' && !!el.multiple) ||
      (type === 'combobox' && (/multiselect/i.test(String(el.tagName) + ' ' + String(el.className || '') + ' ' + (el.getAttribute && el.getAttribute('data-uxi-widget-type') || '')) || el.getAttribute('aria-multiselectable') === 'true'));
    const entry = {
      fieldId, label: label || '', section, occurrence,
      help: help || undefined,
      placeholder: placeholder || undefined,
      type, options: optsInfo.options || [],
      required: !!f.required,
      currentValue,
      prefilled,
    };
    if (nameAttr) entry.nameAttr = nameAttr;
    if (idAttr) entry.idAttr = idAttr;
    if (!label) { const near = wfNearbyTextFor(el); if (near) entry.nearbyText = near; }
    if (optsInfo.optionsTotal) entry.optionsTotal = optsInfo.optionsTotal;
    if (multiple) entry.multiple = true;
    if (f.els && f.els.length > 1 && f.type === 'checkbox-group') entry.multiple = true;
    const fmt = wfFormatFor(el, type, placeholder);
    if (fmt) entry.format = fmt;
    const ml = parseInt(el.getAttribute('maxlength') || '', 10);
    if (ml > 0) entry.maxLength = ml;
    const min = el.getAttribute('min'); const max = el.getAttribute('max');
    if (min !== null && min !== '') entry.min = String(min).slice(0, 30);
    if (max !== null && max !== '') entry.max = String(max).slice(0, 30);
    fields.push(entry);
  }
  return {
    stepId: wfStepIdFromScanned(fieldsIn),
    page: {
      title: String(document.title || '').slice(0, 200),
      url: location.origin + location.pathname,
      headings: wfVisibleHeadings(8),
    },
    job: wfJobForWholeForm(),
    fields,
  };
}

// ── Overrides replay ────────────────────────────────────────────────────────
let wfLastPruneCheck = 0;
async function applySiteOverrides(scanned) {
  const out = { filled: 0, matched: new Set(), skipped: new Set(), entries: [] };
  const store = window.VitaSiteOverrides;
  if (!store) return out;
  const pageKey = typeof formatKeyForPage === 'function' ? formatKeyForPage() : location.hostname;
  let entries = [];
  try { entries = await store.get(pageKey); } catch (e) { return out; }
  if (!Array.isArray(entries) || !entries.length) return out;
  out.entries = entries;
  const fields = scanned || (typeof vitaScanFields === 'function' ? vitaScanFields() : []);
  const usedKeys = [];
  const claimed = new Set();
  for (const f of fields) {
    if (!f || !f.el) continue;
    const fieldId = wfEnsureFieldId(f.el);
    const el = f.el;
    const groupEls = [el].concat(Array.isArray(f.els) ? f.els : []);
    if (groupEls.some(x => x && x.dataset && x.dataset.vitaUserEdited === '1')) continue;
    if (wfHasCurrentValue(f)) continue;
    const label = wfFieldStatementLabel(f);
    const meta = {
      label, section: f.section || '', occurrence: Number(f.occurrence) || 1,
      type: wfFieldTypeForPayload(f),
      nameAttr: String(el.name || el.getAttribute('name') || ''),
      idAttr: String(el.id || ''),
      placeholder: wfPlaceholderFor(el),
      help: String(f.help || '').slice(0, 200),
    };
    const key = wfOverrideKey(meta);
    let entry = entries.find(e => e && !claimed.has(e.key) && e.key === key);
    if (!entry && meta.nameAttr) entry = entries.find(e => e && !claimed.has(e.key) && e.nameAttr === meta.nameAttr && (e.label || '') && wfNormKey(e.label) === wfNormKey(label));
    if (!entry && meta.idAttr) entry = entries.find(e => e && !claimed.has(e.key) && e.idAttr === meta.idAttr && (e.label || '') && wfNormKey(e.label) === wfNormKey(label));
    if (!entry) continue;
    claimed.add(entry.key);
    out.matched.add(fieldId);
    usedKeys.push(entry.key);
    const markOverrideSkipped = () => {
      out.skipped.add(fieldId);
      for (const x of [el].concat(Array.isArray(f.els) ? f.els : [])) {
        if (x && x.dataset) x.dataset.vitaSkipped = '1';
      }
    };
    if (entry.skip) { markOverrideSkipped(); continue; }
    const val = String(entry.value == null ? '' : entry.value);
    if (!val.trim()) { markOverrideSkipped(); continue; }
    const ok = await wfApplyValueToField(f, meta, val, { source: 'override', optionText: entry.optionText || val });
    if (ok) out.filled++;
    else {
      markOverrideSkipped();
      log(` override for "${label || key}" could not be replayed (option/field changed)`);
    }
  }
  if (usedKeys.length) { try { await store.touch(pageKey, usedKeys); } catch (e) {} }
  try {
    const now = Date.now();
    if (!wfLastPruneCheck || now - wfLastPruneCheck > 24 * 60 * 60 * 1000) {
      const { siteOverridesPrunedAt = 0 } = await chrome.storage.local.get(['siteOverridesPrunedAt']);
      if (now - (Number(siteOverridesPrunedAt) || 0) > 24 * 60 * 60 * 1000) {
        wfLastPruneCheck = now;
        try { await chrome.storage.local.set({ siteOverridesPrunedAt: now }); } catch (e) {}
        store.prune(180).catch(() => {});
      } else {
        wfLastPruneCheck = now;
      }
    }
  } catch (e) {}
  return out;
}

// ── Whole-form value normalization / validation ───────────────────────────
const WF_MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
function wfMonthNum(s) { return WF_MONTHS[String(s || '').toLowerCase().replace(/\.$/, '')] || 0; }
function wfPad2(n) { return String(n).padStart(2, '0'); }
function wfParseDateParts(raw, hint) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return null;
  s = s.replace(/[T\s]+\d{1,2}:\d{2}.*$/, '').trim();
  let m = s.match(/^(\d{4})[-\/.](\d{1,2})(?:[-\/.](\d{1,2}))?$/);
  if (m) {
    const y = +m[1], mo = +m[2], d = m[3] ? +m[3] : 1;
    return (y >= 1900 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) ? { y, m: mo, d } : null;
  }
  const mn = s.match(/^([A-Za-z]{3,9})\.?[\s,.\-\/]+(\d{1,2})(?:st|nd|rd|th)?,?[\s,.\-\/]+(\d{4})$/);
  if (mn) { const mo = wfMonthNum(mn[1]); if (mo) return { y: +mn[3], m: mo, d: +mn[2] }; }
  const my = s.match(/^([A-Za-z]{3,9})\.?[\s,.\-\/]+(\d{4})$/);
  if (my) { const mo = wfMonthNum(my[1]); if (mo) return { y: +my[2], m: mo, d: 1 }; }
  const dmy = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s,.\-\/]+([A-Za-z]{3,9})\.?,?[\s,.\-\/]+(\d{4})$/);
  if (dmy) { const mo = wfMonthNum(dmy[2]); if (mo) return { y: +dmy[3], m: mo, d: +dmy[1] }; }
  const myNum = s.match(/^(\d{1,2})[\/\-.](\d{4})$/);
  if (myNum) {
    const mo = +myNum[1], y = +myNum[2];
    return (mo >= 1 && mo <= 12 && y >= 1900 && y <= 2100) ? { y, m: mo, d: 1 } : null;
  }
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (m) {
    let a = +m[1], b = +m[2], y = +m[3];
    if (m[3].length === 2) y += y >= 70 ? 1900 : 2000;
    const h = String(hint || '');
    let dayFirst = false;
    if (/dd?\s*[\/\-.]\s*mm?/i.test(h)) dayFirst = true;
    else if (/mm?\s*[\/\-.]\s*dd?/i.test(h)) dayFirst = false;
    else if (a > 12) dayFirst = true;
    else if (b > 12) dayFirst = false;
    const d = dayFirst ? a : b, mo = dayFirst ? b : a;
    if (y >= 1900 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return { y, m: mo, d };
  }
  return null;
}
function wfNormalizeDateValue(value, meta, el) {
  const type = meta.type;
  const fmt = String(meta.format || '');
  const ph = meta.placeholder || wfPlaceholderFor(el);
  const looksDate = type === 'date' || type === 'month' ||
    /[ymd]{1,4}[\/\-.\s][ymd]{1,4}/i.test(fmt) || /[ymd]{1,4}[\/\-.\s][ymd]{1,4}/i.test(ph);
  if (!looksDate) return value;
  const parts = wfParseDateParts(value, fmt || ph);
  if (!parts) return value;
  if (type === 'date' || /^yyyy-mm-dd$/i.test(fmt)) return `${parts.y}-${wfPad2(parts.m)}-${wfPad2(parts.d)}`;
  if (type === 'month' || /^yyyy-mm$/i.test(fmt)) return `${parts.y}-${wfPad2(parts.m)}`;
  if (fmt) {
    const y = String(parts.y), yy = y.slice(-2), mo = wfPad2(parts.m), dd = wfPad2(parts.d);
    let out = fmt
      .replace(/YYYY/ig, '{Y}').replace(/YY/ig, '{YY}')
      .replace(/MM/ig, '{MO}').replace(/\bM\b/g, '{M}')
      .replace(/DD/ig, '{D2}').replace(/\bD\b/g, '{D}');
    out = out.replace(/\{Y\}/g, y).replace(/\{YY\}/g, yy)
      .replace(/\{MO\}/g, mo).replace(/\{M\}/g, String(parts.m))
      .replace(/\{D2\}/g, dd).replace(/\{D\}/g, String(parts.d));
    if (out !== fmt) return out;
  }
  return value;
}
function wfNormalizeNumberValue(value, meta) {
  let s = String(value == null ? '' : value).trim();
  s = s.replace(/[^\d.,+\-]/g, '');
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (s.includes(',')) {
    if (/,\d{1,2}$/.test(s)) s = s.replace(/,/g, '.'); else s = s.replace(/,/g, '');
  }
  const sign = /^-/.test(s) ? '-' : '';
  s = s.replace(/[+\-]/g, '');
  const dot = s.indexOf('.');
  if (dot >= 0) s = s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, '');
  s = sign + s;
  if (!s || s === '-' || s === '.' || s === '-.') return String(value);
  let n = Number(s);
  if (!isFinite(n)) return String(value);
  const min = parseFloat(meta.min), max = parseFloat(meta.max);
  if (isFinite(min) && n < min) n = min;
  if (isFinite(max) && n > max) n = max;
  return String(n);
}
function wfNormalizeValueForMeta(value, meta, el) {
  let out = String(value == null ? '' : value).trim();
  const type = meta.type || 'text';
  if (type === 'date' || type === 'month' || meta.format) out = wfNormalizeDateValue(out, meta, el);
  else if (type === 'number') out = wfNormalizeNumberValue(out, meta);
  if (type !== 'textarea' && type !== 'combobox' && el && el.tagName === 'INPUT') {
    out = out.replace(/\s*[\r\n]+\s*/g, ' ').trim();
  }
  if (meta.maxLength && out.length > meta.maxLength) out = out.slice(0, meta.maxLength);
  return out;
}
function wfMetaForField(f) {
  if (!f || !f.el) return null;
  const el = f.el;
  return {
    fieldId: wfEnsureFieldId(el),
    label: wfFieldStatementLabel(f),
    section: String(f.section || '').slice(0, 100),
    occurrence: Number(f.occurrence) || 1,
    type: wfFieldTypeForPayload(f),
    nameAttr: String(el.name || el.getAttribute('name') || ''),
    idAttr: String(el.id || ''),
    placeholder: wfPlaceholderFor(el),
    help: String(f.help || '').replace(/\s+/g, ' ').trim().slice(0, 200),
  };
}
function wfIdentitySet(profile) {
  const p = profile || {};
  const set = new Set();
  const compactSet = new Set();
  const compact = s => wfNormValue(s).replace(/[^\p{L}\p{N}@.+]/gu, '');
  const add = (v) => {
    const s = wfNormValue(v);
    if (!s || s.length < 2) return;
    set.add(s);
    const c = compact(s);
    if (c && c.length >= 2) compactSet.add(c);
  };
  add(p.email);
  add(p.firstName);
  add(p.lastName);
  add([p.firstName, p.lastName].filter(Boolean).join(' '));
  add([p.firstName, p.middleName, p.lastName].filter(Boolean).join(' '));
  add(p.addressLine1);
  add(p.addressLine2);
  add([p.addressLine1, p.addressLine2, p.city, p.state, p.zipCode, p.country].filter(Boolean).join(' '));
  add(p.phone);
  if (p.phone && p.phoneCountryCode) add(`${p.phoneCountryCode}${p.phone}`);
  const phoneDigits = String(p.phone || '').replace(/\D/g, '');
  return { set, compactSet, compact, phoneDigits };
}
function wfValueIsApplicantIdentity(value, identity) {
  const v = wfNormValue(value);
  if (!v) return false;
  if (identity.set.has(v)) return true;
  const c = identity.compact(v);
  if (c && identity.compactSet.has(c)) return true;
  const d = String(value || '').replace(/\D/g, '');
  if (d.length >= 6 && identity.phoneDigits && identity.phoneDigits.length >= 6 &&
      (d === identity.phoneDigits || d.endsWith(identity.phoneDigits) || identity.phoneDigits.endsWith(d))) return true;
  return false;
}

// ── Choice helpers, fill wrapper, duplicate guard ──────────────────────────
function wfPickOptionIndex(options, value) {
  const v = wfNormValue(value);
  if (!v) return -1;
  const opts = (options || []).map(o => String(o == null ? '' : o));
  let i = opts.findIndex(o => wfNormValue(o) === v);
  if (i < 0 && typeof vitaPickOption === 'function') i = vitaPickOption(opts, value);
  return i;
}
function wfValidateChoiceValue(field, meta, value) {
  const type = meta.type || wfFieldTypeForPayload(field);
  if (type === 'checkbox') {
    const v = wfNormValue(value);
    if (/^(yes|true|checked|agree|i agree|1|on|y)$/.test(v)) return 'Yes';
    if (/^(no|false|unchecked|0|off|n)$/.test(v)) return 'No';
    return null;
  }
  if (type === 'select' || type === 'radio' || type === 'checkbox-group') {
    const opts = wfChoiceOptionsFull(field);
    if (!opts.length) return null;
    const el = field.el;
    const multi = type === 'checkbox-group' || (type === 'select' && !!(el && el.multiple));
    if (multi) {
      const parts = String(value == null ? '' : value).split(/\s*;\s*/).map(x => x.trim()).filter(Boolean);
      if (!parts.length) return null;
      const chosen = [];
      for (const p of parts) {
        const idx = wfPickOptionIndex(opts, p);
        if (idx < 0) return null;
        chosen.push(opts[idx]);
      }
      return chosen.join('; ');
    }
    const idx = wfPickOptionIndex(opts, value);
    return idx >= 0 ? opts[idx] : null;
  }
  return value;
}
function wfClickChoice(input) {
  if (!input) return;
  try {
    let lbl = null;
    if (input.id) {
      const root = (input.getRootNode && input.getRootNode().querySelector) ? input.getRootNode() : document;
      try { lbl = root.querySelector(`label[for="${CSS.escape(input.id)}"]`); } catch (e) {}
    }
    if (!lbl && input.closest) lbl = input.closest('label');
    if (lbl) lbl.click(); else input.click();
    if (input.type === 'radio' && !input.checked) input.click();
  } catch (e) { try { input.click(); } catch (e2) {} }
}
function wfFillRadio(field, value) {
  const els = field.els || [];
  const labels = els.map((el, i) => wfOptionLabelForEl(el) || (field.options && field.options[i]) || '');
  const idx = wfPickOptionIndex(labels, value);
  if (idx < 0 || !els[idx]) return false;
  if (!els[idx].checked) wfClickChoice(els[idx]);
  return !!els[idx].checked;
}
function wfFillCheckboxGroup(field, value) {
  const els = field.els || [];
  const labels = els.map((el, i) => wfOptionLabelForEl(el) || (field.options && field.options[i]) || '');
  const parts = String(value == null ? '' : value).split(/\s*;\s*/).map(x => x.trim()).filter(Boolean);
  if (!parts.length) return false;
  let all = true;
  for (const p of parts) {
    const idx = wfPickOptionIndex(labels, p);
    if (idx < 0 || !els[idx]) { all = false; continue; }
    if (!els[idx].checked) wfClickChoice(els[idx]);
    if (!els[idx].checked) all = false;
  }
  return all;
}
function wfFillMultiSelect(field, value) {
  const el = field.el;
  if (!el || el.tagName !== 'SELECT') return false;
  const opts = [...el.options];
  const parts = String(value == null ? '' : value).split(/\s*;\s*/).map(x => x.trim()).filter(Boolean);
  const chosen = [];
  for (const p of parts) {
    const idx = wfPickOptionIndex(opts.map(o => o.text), p);
    if (idx >= 0 && opts[idx]) chosen.push(opts[idx]);
  }
  if (!chosen.length) return false;
  for (const o of opts) o.selected = chosen.includes(o);
  try {
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  } catch (e) {}
  return chosen.every(o => o.selected);
}
async function wfFillCombobox(field, value, profile) {
  const el = field.el;
  if (!el) return false;
  let input = (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') ? el : null;
  if (!input && el.querySelector) input = el.querySelector('input, textarea');
  if (!input && el.shadowRoot) input = el.shadowRoot.querySelector('input, textarea');
  let optionsAtStart = [];
  try { if (typeof collectDropdownOptions === 'function') optionsAtStart = collectDropdownOptions(el) || []; } catch (e) {}
  let typed = false;
  if (input && !optionsAtStart.length) {
    try { input.focus(); } catch (e) {}
    try {
      const proto = input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(input, value); else input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      typed = true;
    } catch (e) {}
    const t0 = Date.now();
    while (Date.now() - t0 < 2500) {
      await new Promise(r => setTimeout(r, 150));
      let opts = [];
      try { opts = (typeof collectDropdownOptions === 'function' ? collectDropdownOptions(el) : []) || []; } catch (e) {}
      if (opts.length) break;
    }
  }
  let ok = false;
  try {
    ok = !!(await selectCustomDropdownOption(el, { value, label: String(field.label || '').slice(0, 80), profile }));
  } catch (e) { ok = false; }
  if (!ok && typed && input) {
    try {
      const proto = input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(input, ''); else input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    } catch (e) {}
    return false;
  }
  return ok;
}
function wfFilledDisplay(f, fallback) {
  if (!f || !f.el) return String(fallback == null ? '' : fallback);
  if ((f.type || '') === 'checkbox') return f.el.checked ? 'Yes' : 'No';
  return wfDisplayValueForField(f) || String(fallback == null ? '' : fallback);
}
async function wfApplyValueToField(f, meta, rawValue, opts) {
  if (!f || !f.el) return false;
  const o = opts || {};
  const el = f.el;
  const m = Object.assign({}, meta || {});
  m.type = m.type || wfFieldTypeForPayload(f);
  m.label = m.label || wfFieldStatementLabel(f);
  m.section = m.section || f.section || '';
  m.placeholder = m.placeholder || wfPlaceholderFor(el);
  if (!m.format) { const fmt = wfFormatFor(el, m.type, m.placeholder); if (fmt) m.format = fmt; }
  if (!m.maxLength) { const ml = parseInt(el.getAttribute('maxlength') || '', 10); if (ml > 0) m.maxLength = ml; }
  if (m.min === undefined) { const x = el.getAttribute('min'); if (x !== null && x !== '') m.min = x; }
  if (m.max === undefined) { const x = el.getAttribute('max'); if (x !== null && x !== '') m.max = x; }
  const type = m.type;
  let candidate = String(o.optionText || rawValue || '').trim();
  if (!candidate) return false;
  if (type === 'select' || type === 'radio' || type === 'checkbox-group' || type === 'checkbox') {
    const checked = wfValidateChoiceValue(f, m, candidate);
    if (checked === null) return false;
    candidate = checked;
  } else if (!WF_CHOICE_TYPES.has(type)) {
    candidate = wfNormalizeValueForMeta(candidate, m, el);
    if (!candidate) return false;
  }
  let ok = false;
  const comboMulti = type === 'combobox' && (m.multiple ||
    (el.getAttribute && el.getAttribute('aria-multiselectable') === 'true') ||
    /multiselect/i.test(`${el.className || ''} ${el.getAttribute && el.getAttribute('data-uxi-widget-type') || ''}`));
  if (comboMulti) {
    const parts = String(candidate).split(/\s*;\s*/).map(x => x.trim()).filter(Boolean);
    if (!parts.length) return false;
    ok = true;
    for (const part of parts) {
      if (!(await wfFillCombobox(f, part, o.profile))) ok = false;
    }
  } else if (type === 'combobox') {
    ok = await wfFillCombobox(f, candidate, o.profile);
  } else if (type === 'select' && el.multiple) {
    ok = wfFillMultiSelect(f, candidate);
  } else if (type === 'radio') {
    ok = wfFillRadio(f, candidate);
  } else if (type === 'checkbox-group') {
    ok = wfFillCheckboxGroup(f, candidate);
  } else if (type === 'checkbox') {
    const want = /^yes$/i.test(candidate);
    if (want && !el.checked) wfClickChoice(el);
    if (!want && el.checked) wfClickChoice(el);
    await new Promise(r => setTimeout(r, 20));
    ok = want ? !!el.checked : !el.checked;
  } else if (typeof vitaFillField === 'function') {
    try { ok = !!(await vitaFillField(f, candidate, { profile: o.profile })); } catch (e) { ok = false; }
  }
  if (!ok) return false;
  const disp = wfFilledDisplay(f, candidate);
  const targets = [el].concat(Array.isArray(f.els) ? f.els : []);
  for (const t of targets) {
    if (!t || !t.dataset) continue;
    t.dataset.vitaFilled = '1';
    t.dataset.vitaFilledBy = o.source || 'ai-form';
    t.dataset.vitaFilledValue = disp;
    delete t.dataset.vitaPreEditValue;
    delete t.dataset.vitaWasBlank;
    delete t.dataset.vitaOverrideSaved;
  }
  return true;
}
function wfDuplicatePairAllowed(a, b, profile) {
  const la = String(a.label || ''), lb = String(b.label || '');
  const hasConfirm = s => /\b(confirm|re-?enter|re-?type|repeat|verify|again)\b/i.test(s);
  const stripConfirm = s => wfNormKey(s).replace(/\b(confirm|re-?enter|re-?type|repeat|verify|again)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const ac = hasConfirm(la), bc = hasConfirm(lb);
  if (ac !== bc) {
    if (ac && stripConfirm(la) === wfNormKey(lb)) return true;
    if (bc && stripConfirm(lb) === wfNormKey(la)) return true;
  }
  const cityRe = /\b(city|town|locality)\b/i;
  if (cityRe.test(la) && cityRe.test(lb) && wfNormKey(a.section || '') !== wfNormKey(b.section || '')) return true;
  return false;
}
function wfLowConfItem(label, section, suggestion, confidence, meta, field, reason) {
  return {
    label: String(label || '').slice(0, 200),
    section: String(section || '').slice(0, 100),
    suggestion: String(suggestion == null ? '' : suggestion).slice(0, 500),
    confidence: Math.round((Number(confidence) || 0) * 100) / 100,
    options: field ? wfChoiceOptionsFull(field).slice(0, 20) : [],
    eeo: false,
    reason: reason || undefined,
  };
}

async function getResumeTextForWholeForm() {
  try {
    const { resumeLibrary = [], masterDoc = null } = await chrome.storage.local.get(['resumeLibrary', 'masterDoc']);
    let text = '';
    if (selectedResumeId) {
      const doc = (resumeLibrary || []).find(r => r && r.id === selectedResumeId);
      if (doc && doc.textExtractionStatus === 'success' && typeof doc.textContent === 'string' && doc.textContent.trim()) {
        text = doc.textContent;
      }
    }
    if (!text && Array.isArray(resumeLibrary)) {
      const pick = resumeLibrary.find(r => r && r.textExtractionStatus === 'success' && typeof r.textContent === 'string' && r.textContent.trim());
      if (pick) text = pick.textContent;
    }
    if (!text && masterDoc && masterDoc.sourceFile && typeof masterDoc.sourceFile.textContent === 'string' && masterDoc.sourceFile.textContent.trim()) {
      text = masterDoc.sourceFile.textContent;
    }
    text = String(text || '').trim();
    if (!text) { log(' whole-form AI: no CV text — sending profile only'); return ''; }
    return text.slice(0, 20000);
  } catch (e) {
    log(` whole-form AI: CV text unavailable (${e.message}) — profile only`);
    return '';
  }
}
async function applyWholeFormAnswers(payload, scanned, answers, opts) {
  const o = opts || {};
  const res = {
    filled: 0, skipped: 0, lowConfidence: [], droppedDuplicates: 0, droppedThirdParty: 0,
    applied: [], answers: [], stale: false, error: false,
  };
  const payloadFields = Array.isArray(payload && payload.fields) ? payload.fields : [];
  if (!payloadFields.length || !Array.isArray(answers) || !answers.length) return res;
  const freshScanned = typeof vitaScanFields === 'function' ? vitaScanFields() : (scanned || []);
  const nowStep = wfStepIdFromScanned(freshScanned);
  if (payload.stepId && nowStep !== payload.stepId) {
    res.stale = true;
    log(' whole-form AI: stale step discarded (page changed during call)');
    return res;
  }
  const payloadById = new Map();
  for (const pf of payloadFields) if (pf && pf.fieldId) payloadById.set(pf.fieldId, pf);
  const liveById = new Map();
  for (const f of freshScanned) {
    if (!f || !f.el) continue;
    const id = wfEnsureFieldId(f.el);
    f.fieldId = id;
    if (id && !liveById.has(id)) liveById.set(id, f);
  }
  const profile = o.profile || buildProfileForAI();
  const identity = wfIdentitySet(profile);
  const claimed = new Set();
  const candidates = [];
  let order = 0;
  for (const a of answers) {
    order++;
    if (!a || typeof a.fieldId !== 'string') continue;
    const meta = payloadById.get(a.fieldId);
    if (!meta) continue;
    const mLabel = wfNormKey(meta.label), mSec = wfNormKey(meta.section), mOcc = Number(meta.occurrence) || 1;
    const matchesMeta = (f) => {
      if (!f || !f.el) return false;
      if (wfNormKey(wfFieldStatementLabel(f)) !== mLabel) return false;
      if (wfNormKey(f.section || '') !== mSec) return false;
      if ((Number(f.occurrence) || 1) !== mOcc) return false;
      return true;
    };
    let field = liveById.get(a.fieldId) || null;
    if (field && (claimed.has(field.el) || !matchesMeta(field))) field = null;
    if (!field) {
      // Either the original element is gone (ids reset) or its id now points
      // at a different question: re-match by label + section + occurrence.
      field = freshScanned.find(f => {
        if (!f || !f.el || claimed.has(f.el) || !matchesMeta(f)) return false;
        const liveId = wfEnsureFieldId(f.el);
        if (payloadById.has(liveId) && liveId !== meta.fieldId) return false;
        return true;
      }) || null;
    }
    if (!field || !field.el || !field.el.isConnected) continue;
    claimed.add(field.el);
    const el = field.el;
    const groupEls = [el].concat(Array.isArray(field.els) ? field.els : []);
    if (groupEls.some(x => x && x.dataset && x.dataset.vitaUserEdited === '1')) continue;
    if (wfHasCurrentValue(field) && meta.prefilled !== false) continue;
    const label = meta.label || wfFieldStatementLabel(field);
    const section = meta.section || field.section || '';
    let eeo = false;
    try {
      if (typeof VITA_TAXONOMY !== 'undefined' && VITA_TAXONOMY.isEEOQuestion && VITA_TAXONOMY.isEEOQuestion(label)) eeo = true;
    } catch (e) {}
    if (eeo) continue;
    const conf = Number.isFinite(Number(a.confidence)) ? Math.max(0, Math.min(1, Number(a.confidence))) : 0;
    const value = String(a.value == null ? '' : a.value).trim();
    if (conf < MIN_FILL_CONFIDENCE) {
      res.lowConfidence.push(wfLowConfItem(label, section, value, conf, meta, field));
      log(` whole-form AI: low confidence (${Math.round(conf * 100)}%) for "${label.slice(0, 40)}" — left blank`);
      continue;
    }
    if (typeof vitaIsThirdPartyContext === 'function' && vitaIsThirdPartyContext(label, section) &&
        wfValueIsApplicantIdentity(value, identity)) {
      res.droppedThirdParty++;
      log(` whole-form AI: dropped applicant identity in third-party section for "${label.slice(0, 40)}"`);
      continue;
    }
    candidates.push({ a, meta, field, label, section, conf, order, value });
  }
  const isDupCheckable = (c) => {
    const v = c.value;
    if (v.length < 4) return false;
    if (/^(yes|no|true|false|n\/?a|none|other|prefer not.*)$/i.test(v)) return false;
    if (/^[\d\s+\-().]+$/.test(v)) return false;
    const type = c.meta.type || wfFieldTypeForPayload(c.field);
    if (WF_CHOICE_TYPES.has(type)) {
      const opts = wfChoiceOptionsFull(c.field);
      if (opts.length && wfPickOptionIndex(opts, v) >= 0) return false;
    }
    return true;
  };
  const groups = new Map();
  for (const c of candidates) {
    if (!isDupCheckable(c)) continue;
    const k = wfNormValue(c.value);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  const droppedOrders = new Set();
  for (const [val, list] of groups.entries()) {
    if (list.length < 2) continue;
    const sorted = list.slice().sort((x, y) => (y.conf - x.conf) || (x.order - y.order));
    const kept = [];
    for (const c of sorted) {
      const allowed = kept.every(k => wfDuplicatePairAllowed(k, c, profile));
      if (allowed) kept.push(c);
      else {
        droppedOrders.add(c.order);
        res.droppedDuplicates++;
        log(` whole-form AI: dropped duplicate value (${val.slice(0, 24)}) for "${c.label.slice(0, 40)}"`);
      }
    }
  }
  for (const c of candidates) {
    if (droppedOrders.has(c.order)) continue;
    const type = c.meta.type || wfFieldTypeForPayload(c.field);
    if (type === 'select' || type === 'radio' || type === 'checkbox-group' || type === 'checkbox') {
      const checked = wfValidateChoiceValue(c.field, Object.assign({}, c.meta, { type }), c.value);
      if (checked === null) {
        res.lowConfidence.push(wfLowConfItem(c.label, c.section, c.value, c.conf, c.meta, c.field, 'no matching option'));
        log(` whole-form AI: no matching option for "${c.label.slice(0, 40)}" — left blank`);
        continue;
      }
      c.value = checked;
    }
    const ok = await wfApplyValueToField(c.field, c.meta, c.value, { source: 'ai-form', profile });
    if (ok) {
      res.filled++;
      const actual = wfFilledDisplay(c.field, c.value);
      res.applied.push({
        fieldId: c.meta.fieldId, field: c.field, meta: c.meta, label: c.label,
        section: c.section, confidence: c.conf, value: actual || c.value,
      });
      res.answers.push({ fieldId: c.meta.fieldId, label: c.label, section: c.section, value: actual || c.value });
    } else if (type === 'combobox') {
      res.lowConfidence.push(wfLowConfItem(c.label, c.section, c.value, c.conf, c.meta, c.field, 'no matching option'));
      log(` whole-form AI: no matching option for "${c.label.slice(0, 40)}" — left blank`);
    } else {
      log(` whole-form AI: value for "${c.label.slice(0, 40)}" did not stick`);
    }
  }
  return res;
}

async function wfLearnWholeForm(applied) {
  try {
    if (!Array.isArray(applied) || !applied.length) return;
    if (typeof mergeCustomFormat !== 'function' || typeof formatKeyForPage !== 'function') return;
    const pageKey = formatKeyForPage();
    if (!pageKey) return;
    const mappings = [];
    const seenKeys = new Set();
    for (const a of applied) {
      if (!a || !(Number(a.confidence) >= 0.85)) continue;
      const label = String(a.label || '').trim();
      const section = String(a.section || '').trim();
      const meta = a.meta || {};
      const f = a.field || null;
      const type = meta.type || (f ? wfFieldTypeForPayload(f) : 'text');
      if (!label || label.length > 150) continue;
      if (typeof vitaIsThirdPartyContext === 'function' && vitaIsThirdPartyContext(label, section)) continue;
      if (WF_JOB_SPECIFIC_RE.test(label)) continue;
      if (type === 'textarea' || type === 'contenteditable' || type === 'combobox' ||
          type === 'radio' || type === 'checkbox' || type === 'checkbox-group') continue;
      if (f && (f.type === 'textarea' || f.type === 'contenteditable' || (f.el && f.el.tagName === 'TEXTAREA'))) continue;
      const val = String(a.value == null ? '' : a.value);
      if (!val || val.length > 150) continue;
      const el = f && f.el;
      let selector = '';
      if (el && el.id) { try { selector = `#${CSS.escape(el.id)}`; } catch (e) { selector = ''; } }
      if (!selector && el && el.name) { try { selector = `[name="${CSS.escape(el.name)}"]`; } catch (e) { selector = ''; } }
      if (!selector && meta.fieldId) { try { selector = `[data-vita-fid="${CSS.escape(meta.fieldId)}"]`; } catch (e) { selector = ''; } }
      if (!selector) continue;
      const dedupe = `${wfNormKey(label)}|${wfNormKey(section)}|${wfNormKey(val)}`;
      if (seenKeys.has(dedupe)) continue;
      seenKeys.add(dedupe);
      mappings.push({ label, selector, profileKey: null, customValue: val.slice(0, 500) });
      if (mappings.length >= 120) break;
    }
    if (!mappings.length) return;
    const result = await mergeCustomFormat(pageKey, {
      name: `${pageKey} (learned)`, hostname: pageKey, fieldMappings: mappings,
    });
    if (result && result.added) {
      log(` whole-form AI: learned ${result.added} high-confidence mapping(s) for ${pageKey}`);
    }
  } catch (e) {}
}
async function runWholeFormAI(scannedArg, opts) {
  const o = opts || {};
  const base = {
    filled: 0, skipped: 0, lowConfidence: [], droppedDuplicates: 0, droppedThirdParty: 0,
    applied: [], answers: [], stale: false, error: false, empty: false,
  };
  if (!aiFillAvailable()) return base;
  const profile = o.profile || buildProfileForAI();
  const scanned = scannedArg || (typeof vitaScanFields === 'function' ? vitaScanFields() : []);
  const payload = buildWholeFormPayload(scanned, {
    onlyFieldIds: o.onlyFieldIds || null,
    excludeFieldIds: o.excludeFieldIds || null,
  });
  if (!payload.fields.length) { base.empty = true; return base; }
  const anchor = wfStepAnchor();
  if (WF_SESSION.anchor !== anchor) {
    WF_SESSION.anchor = anchor;
    WF_SESSION.sentKeys.clear();
  }
  payload.fields = payload.fields.filter(pf => {
    const key = `k:${wfOverrideKey(pf) || pf.fieldId}`;
    return !WF_SESSION.sentKeys.has(key);
  });
  if (!payload.fields.length) { base.empty = true; return base; }
  const addedKeys = [];
  for (const pf of payload.fields) {
    const key = `k:${wfOverrideKey(pf) || pf.fieldId}`;
    WF_SESSION.sentKeys.add(key);
    addedKeys.push(key);
  }
  const releaseKeys = () => { for (const k of addedKeys) WF_SESSION.sentKeys.delete(k); };
  let cvText = '';
  if (aiConfig && aiConfig.sendResumeToAI === false) {
    log(' whole-form AI: sendResumeToAI off — profile only (no CV text)');
  } else {
    cvText = await getResumeTextForWholeForm();
  }
  const pageKey = typeof formatKeyForPage === 'function' ? formatKeyForPage() : location.hostname;
  let overrides = [];
  try { if (window.VitaSiteOverrides) overrides = await window.VitaSiteOverrides.get(pageKey); } catch (e) {}
  const bankRaw = (config.answerBank && Array.isArray(config.answerBank)) ? config.answerBank : [];
  const answerBank = bankRaw.filter(q => {
    if (!q || !q.answer || !String(q.answer).trim()) return false;
    if (q.eeo || q.category === 'eeo') return false;
    try {
      if (typeof VITA_TAXONOMY !== 'undefined' && VITA_TAXONOMY.isEEOQuestion && VITA_TAXONOMY.isEEOQuestion(q.question)) return false;
    } catch (e) {}
    return true;
  }).slice(0, 80).map(q => ({
    id: q.id || '', question: String(q.question || '').slice(0, 300),
    answer: String(q.answer || '').slice(0, 800), category: q.category || '',
  }));
  const t0 = Date.now();
  let resp;
  try {
    resp = await sendToBackground({
      type: 'generateWholeFormAutofill',
      payload,
      userProfile: profile,
      cvText,
      answerBank,
      overrides,
      job: payload.job,
      hostname: location.hostname,
      aiConfig,
      alreadyAnswered: Array.isArray(o.alreadyAnswered) ? o.alreadyAnswered : [],
    });
  } catch (e) {
    releaseKeys();
    base.error = true;
    log(` whole-form AI error: ${e.message}`);
    return base;
  }
  if (!resp || resp.ok === false || resp.success === false) {
    releaseKeys();
    base.error = true;
    log(` whole-form AI error: ${resp && resp.error ? resp.error : 'no response'}`);
    return base;
  }
  const answers = Array.isArray(resp.answers) ? resp.answers : [];
  const chunks = resp.chunks || 1;
  log(` whole-form AI: ${payload.fields.length} fields, ${chunks} chunks, model ${resp.model || (aiConfig && aiConfig.provider) || '?'}`);
  const applyRes = await applyWholeFormAnswers(payload, scanned, answers, { profile });
  // A stale step discards every answer; free the sentKeys so the retry on the
  // new step can send the same labels again.
  if (applyRes.stale) releaseKeys();
  Object.assign(base, applyRes);
  base.lowConfidence = applyRes.lowConfidence || [];
  base.answers = applyRes.answers || [];
  base.applied = applyRes.applied || [];
  base.payload = payload;
  if (applyRes.lowConfidence && applyRes.lowConfidence.length && !o.deferLowConfidence) {
    lastLowConfidence = applyRes.lowConfidence.slice();
    try { await persistLowConfidence(applyRes.lowConfidence); } catch (e) {}
    try { if (typeof showLowConfidenceNotice === 'function') showLowConfidenceNotice(applyRes.lowConfidence); } catch (e) {}
  }
  try { await wfLearnWholeForm(base.applied); } catch (e) {}
  const lowCount = base.lowConfidence.length;
  log(` whole-form AI: filled ${base.filled}, low-confidence ${lowCount}, dropped duplicates ${base.droppedDuplicates}, dropped third-party ${base.droppedThirdParty}, truncated: ${!!resp.truncated}`);
  try {
    window.VITA_ANALYTICS?.track('whole_form_ai', {
      site: location.hostname, fields: payload.fields.length, filled: base.filled,
      lowConf: lowCount, droppedDuplicates: base.droppedDuplicates,
      droppedThirdParty: base.droppedThirdParty, chunks, truncated: !!resp.truncated,
      ms: Date.now() - t0,
    });
  } catch (e) {}
  return base;
}

// ── Manual override capture (trusted edits only) ───────────────────────────
let wfFieldCache = new WeakMap();
let wfCapturePending = new Map();
let wfCaptureInstalled = false;
function wfControlForTarget(el) {
  if (!el || !el.tagName) return null;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return el;
  if (el.isContentEditable) return el;
  try {
    if (el.closest) {
      const cb = el.closest('[role="combobox"], [contenteditable="true"], [contenteditable=""]');
      if (cb) {
        if (cb.tagName === 'INPUT' || cb.tagName === 'TEXTAREA') return cb;
        const inp = cb.querySelector && cb.querySelector('input, textarea');
        return inp || cb;
      }
      const lbl = el.closest('label');
      if (lbl) {
        if (lbl.control) return lbl.control;
        const fid = lbl.getAttribute('for');
        if (fid) { const c = document.getElementById(fid); if (c) return c; }
        const inp = lbl.querySelector && lbl.querySelector('input, textarea, select');
        if (inp) return inp;
      }
      const ctrl = el.closest('input, textarea, select');
      if (ctrl) return ctrl;
    }
  } catch (e) {}
  return null;
}
function wfIsEditableControl(el) {
  if (!el || !el.tagName) return false;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
    if (el.disabled) return false;
    if (el.tagName === 'INPUT') {
      const t = (el.getAttribute('type') || '').toLowerCase();
      if (/^(hidden|file|password|submit|button|reset|image)$/.test(t)) return false;
    }
    return true;
  }
  if (el.isContentEditable) return true;
  if (el.getAttribute && (el.getAttribute('role') === 'combobox' || el.getAttribute('contenteditable') === 'true' || el.getAttribute('contenteditable') === '')) return true;
  return false;
}
function wfFindFieldForElement(el, force) {
  if (!el) return null;
  const control = wfControlForTarget(el) || el;
  if (!force) {
    const cached = wfFieldCache.get(control);
    if (cached && cached.el && cached.el.isConnected) return cached;
  }
  if (typeof vitaScanFields !== 'function') return null;
  let found = null;
  try {
    const fields = vitaScanFields();
    for (const f of fields) {
      if (!f || !f.el) continue;
      if (f.el === control || f.el === el) { found = f; break; }
      if (Array.isArray(f.els) && (f.els.includes(control) || f.els.includes(el))) { found = f; break; }
    }
    if (!found) {
      for (const f of fields) {
        if (f && f.el && f.el.contains && f.el.contains(control)) { found = f; break; }
      }
    }
  } catch (e) {}
  if (found) {
    wfFieldCache.set(control, found);
    wfFieldCache.set(found.el, found);
    if (Array.isArray(found.els)) found.els.forEach(x => wfFieldCache.set(x, found));
  }
  return found;
}
function wfRememberPreEdit(target) {
  const control = wfControlForTarget(target);
  if (!control || !wfIsEditableControl(control)) return;
  const f = wfFindFieldForElement(control);
  if (!f || !f.el) return;
  const root = f.el;
  if (root.dataset.vitaPreEditValue !== undefined) return;
  const cur = wfDisplayValueForField(f);
  root.dataset.vitaPreEditValue = cur;
  const group = [root].concat(Array.isArray(f.els) ? f.els : []);
  const vitaFilled = group.some(x => x.dataset && x.dataset.vitaFilled === '1');
  if (!cur && !vitaFilled) root.dataset.vitaWasBlank = '1';
  if (vitaFilled) {
    let stored = root.dataset.vitaFilledValue;
    if (stored === undefined) {
      const w = group.find(x => x.dataset && x.dataset.vitaFilledValue !== undefined);
      if (w) stored = w.dataset.vitaFilledValue;
    }
    if (stored === undefined) stored = cur;
    for (const x of group) {
      if (x.dataset && x.dataset.vitaFilledValue === undefined) x.dataset.vitaFilledValue = stored;
    }
  }
}
function wfMarkEdited(target) {
  const control = wfControlForTarget(target);
  if (!control || !wfIsEditableControl(control)) return false;
  if (control.dataset) {
    control.dataset.vitaUserEdited = '1';
    delete control.dataset.vitaOverrideSaved;
  }
  const f = wfFindFieldForElement(control);
  if (f && f.el) {
    const group = [f.el].concat(Array.isArray(f.els) ? f.els : []);
    for (const x of group) {
      if (!x || !x.dataset) continue;
      x.dataset.vitaUserEdited = '1';
      delete x.dataset.vitaOverrideSaved;
    }
  }
  return true;
}
function wfScheduleSnapshot(el) {
  const control = wfControlForTarget(el) || el;
  if (!control) return;
  if (aiConfig && aiConfig.rememberManualEdits === false) return;
  const prev = wfCapturePending.get(control);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    wfCapturePending.delete(control);
    wfRunCaptureSnapshot(control).catch(() => {});
  }, 1000);
  wfCapturePending.set(control, timer);
}
async function wfRunCaptureSnapshot(el) {
  if (!el || !el.isConnected) return;
  if (aiConfig && aiConfig.rememberManualEdits === false) return;
  const f = wfFindFieldForElement(el, true);
  if (!f) return;
  const snap = wfComputeOverrideSnapshot(f);
  if (!snap) return;
  await wfSaveOverrideForField(f, snap);
}
function wfComputeOverrideSnapshot(f) {
  if (!f || !f.el) return null;
  if (aiConfig && aiConfig.rememberManualEdits === false) return null;
  const root = f.el;
  const meta = wfMetaForField(f);
  const label = meta.label || '';
  const raw = [label, root.name, root.id, root.getAttribute && root.getAttribute('aria-label') || ''].join(' ');
  if (WF_CAPTCHA_RE.test(raw)) return null;
  if (WF_SENSITIVE_RE.test(label)) return null;
  try {
    if (label && typeof VITA_TAXONOMY !== 'undefined' && VITA_TAXONOMY.isEEOQuestion && VITA_TAXONOMY.isEEOQuestion(label)) return null;
  } catch (e) {}
  const type = meta.type || f.type || '';
  if (!type || type === 'textarea' || type === 'contenteditable') return null;
  if (f.type === 'textarea' || f.type === 'contenteditable') return null;
  if (root.tagName === 'TEXTAREA') return null;
  if (root.tagName === 'INPUT') {
    const t = (root.getAttribute('type') || '').toLowerCase();
    if (/^(password|file|hidden)$/.test(t)) return null;
  }
  if (WF_JOB_SPECIFIC_RE.test(label)) return null;
  const valNow = wfDisplayValueForField(f);
  if (valNow.length > 150) return null;
  const group = [root].concat(Array.isArray(f.els) ? f.els : []);
  const wasFilledByVita = group.some(x => x.dataset && x.dataset.vitaFilled === '1');
  let stored = root.dataset.vitaFilledValue;
  if (stored === undefined) {
    const w = group.find(x => x.dataset && x.dataset.vitaFilledValue !== undefined);
    if (w) stored = w.dataset.vitaFilledValue;
  }
  if (stored === undefined) stored = '';
  if (wasFilledByVita) {
    if (!valNow.trim()) {
      return String(stored || '').trim() ? { value: '', skip: true } : null;
    }
    if (wfNormValue(valNow) !== wfNormValue(stored)) return { value: valNow, skip: false };
    return null;
  }
  if (!valNow.trim()) return null;
  const wasBlank = root.dataset.vitaWasBlank === '1' || root.dataset.vitaPreEditValue === '';
  if (!wasBlank) return null;
  return { value: valNow, skip: false };
}
async function wfSaveOverrideForField(f, snapshot) {
  if (!f || !f.el || !snapshot) return;
  const store = window.VitaSiteOverrides;
  if (!store) return;
  if (aiConfig && aiConfig.rememberManualEdits === false) return;
  const meta = wfMetaForField(f);
  if (!meta) return;
  const key = wfOverrideKey(meta);
  if (!key) return;
  const pageKey = typeof formatKeyForPage === 'function' ? formatKeyForPage() : location.hostname;
  const sig = `${snapshot.skip ? 'skip' : 'val'}:${wfNormValue(snapshot.value)}`;
  const root = f.el;
  const group = [root].concat(Array.isArray(f.els) ? f.els : []);
  if (root.dataset.vitaOverrideSaved === sig) return;
  const optionText = (!snapshot.skip && WF_CHOICE_TYPES.has(meta.type)) ? String(snapshot.value).slice(0, 200) : null;
  const entry = {
    key,
    label: String(meta.label || '').slice(0, 200),
    section: String(meta.section || '').slice(0, 100),
    occurrence: Number(meta.occurrence) || 1,
    type: meta.type || '',
    nameAttr: String(meta.nameAttr || '').slice(0, 80),
    idAttr: String(meta.idAttr || '').slice(0, 80),
    value: snapshot.skip ? '' : String(snapshot.value || '').slice(0, 200),
    optionText,
    skip: !!snapshot.skip,
  };
  try {
    await store.upsert(pageKey, entry);
    for (const x of group) {
      if (!x || !x.dataset) continue;
      x.dataset.vitaOverrideSaved = sig;
      x.dataset.vitaFilledValue = snapshot.skip ? '' : String(snapshot.value || '');
    }
    log(` override saved: "${entry.label.slice(0, 40)}" = ${snapshot.skip ? '(leave blank)' : entry.value.slice(0, 40)}`);
    try { window.VITA_ANALYTICS?.track('site_override_saved', { site: location.hostname }); } catch (e) {}
  } catch (e) {
    log(` override save failed: ${e.message}`);
  }
}
function wfFlushOverrideSnapshots() {
  if (!wfCapturePending.size) return;
  const controls = [...wfCapturePending.keys()];
  wfCapturePending.forEach(t => clearTimeout(t));
  wfCapturePending.clear();
  if (aiConfig && aiConfig.rememberManualEdits === false) return;
  // Snapshot all pending controls synchronously before any storage await so a
  // click handler that tears down this DOM step cannot remove them first.
  const jobs = [];
  for (const control of controls) {
    try {
      if (!control || !control.isConnected) continue;
      const f = wfFindFieldForElement(control, true);
      if (!f) continue;
      const snap = wfComputeOverrideSnapshot(f);
      if (snap) jobs.push(wfSaveOverrideForField(f, snap));
    } catch (e) {}
  }
  if (jobs.length) Promise.all(jobs).catch(() => {});
}
function wfResetWholeFormSession() {
  WF_SESSION.anchor = '';
  WF_SESSION.sentKeys.clear();
  WF_SESSION.stepId = '';
  wfLastObservedStepId = '';
  wfPendingStepRun = false;
}
function wfInstallOverrideCapture() {
  if (wfCaptureInstalled || window.__vitaOverrideCapture) return;
  wfCaptureInstalled = true;
  window.__vitaOverrideCapture = true;
  const rememberPre = (e) => {
    if (!e.isTrusted) return;
    wfRememberPreEdit(e.target);
  };
  document.addEventListener('focusin', rememberPre, true);
  document.addEventListener('mousedown', rememberPre, true);
  document.addEventListener('beforeinput', rememberPre, true);
  const onEdit = (e) => {
    if (!e.isTrusted) return;
    const control = wfControlForTarget(e.target);
    if (!control || !wfIsEditableControl(control)) return;
    if (!wfMarkEdited(control)) return;
    if (aiConfig && aiConfig.rememberManualEdits === false) return;
    wfScheduleSnapshot(control);
  };
  document.addEventListener('input', onEdit, true);
  document.addEventListener('change', onEdit, true);
  document.addEventListener('blur', (e) => {
    if (!e.isTrusted) return;
    const control = wfControlForTarget(e.target);
    if (!control) return;
    if (aiConfig && aiConfig.rememberManualEdits === false) return;
    if (control.dataset && control.dataset.vitaUserEdited === '1') wfScheduleSnapshot(control);
  }, true);
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const btn = e.target && e.target.closest && e.target.closest('button, a, input[type="submit"], [role="button"]');
    if (!btn) return;
    const txt = [btn.textContent || '', btn.value || '', (btn.getAttribute && btn.getAttribute('aria-label')) || ''].join(' ');
    if (/next|continue|submit|review|save/i.test(txt)) wfFlushOverrideSnapshots();
  }, true);
  document.addEventListener('submit', (e) => { if (e.isTrusted) wfFlushOverrideSnapshots(); }, true);
  window.addEventListener('pagehide', () => wfFlushOverrideSnapshots());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') wfFlushOverrideSnapshots(); });
}

async function tryAIAutofillFallback(fields, modal, sectionHint) {
  if (typeof vitaIsLabelDisabled === 'function') fields = fields.filter(f => !vitaIsLabelDisabled(f.label));
  if (!aiConfig?.enabled || fields.length === 0) return;
  lastLowConfidence = [];

  const hostname = window.location.hostname;

  const pageKey = typeof formatKeyForPage === 'function' ? formatKeyForPage() : hostname;

  // Saved custom format first — then everything it didn't fill still goes to
  // the AI (no early return: a format learned once must not hide new fields).
  try {
    const { customFormats = [] } = await chrome.storage.local.get(['customFormats']);
    const saved = findFormatForPage(customFormats, pageKey);
    if (saved) {
      const userProfile = buildProfileForAI();
      const filled = await applyCustomFormat(saved, modal, userProfile);
      if (filled > 0) {
        log(` Applied saved custom format "${saved.name}" (${filled} fields)`);
        await incrementFormatUseCount(saved.id);
        fields = fields.filter(f => {
          const el = f.el;
          if (!el || !el.dataset) return true;
          if (el.dataset.vitaFilled) return false;
          if (f.isGroup) return !(f.els || []).some(x => x.checked);
          return !(el.tagName === 'SELECT' ? el.selectedIndex > 0 : String(el.value || '').trim());
        });
        if (!fields.length) return;
      }
    }
  } catch (e) { log(` Custom format error: ${e.message}`); }

  // Pre-inspect dropdown fields: read listed options first & resolve deterministic work-auth/EEO/yes-no dropdowns before AI
  const aiFields = [];
  const aiProfileSnapshot = buildProfileForAI();
  for (const f of fields) {
    if (f.el && f.isDropdown) {
      if (!f.options || !f.options.length) {
        try {
          if (typeof inspectDropdownOptions === 'function') {
            f.options = (await inspectDropdownOptions(f.el)).slice(0, 300);
          }
        } catch (e) {}
      }
      // Try deterministic dropdown selection (EEO / yes-no / visa status) from listed options first
      const qLbl = f.label || f.labelText || '';
      const isDeterministic = f.eeo
        || (typeof detectQuestionType === 'function' && detectQuestionType(qLbl))
        || /visa|permit|status|authori[sz]|citizen|resident|sponsor|right\s+to\s+work|eligibility/i.test(qLbl);
      if (isDeterministic && typeof selectCustomDropdownOption === 'function') {
        try {
          const picked = await selectCustomDropdownOption(f.el, { label: qLbl, profile: aiProfileSnapshot, isEEO: !!f.eeo });
          if (picked) {
            log(` Dropdown selected "${qLbl.slice(0, 40)}" from listed options`);
            continue;
          }
        } catch (e) {}
      }
    }
    aiFields.push(f);
  }
  if (!aiFields.length) return;

  // AI fallback
  try {
    log(` AI autofill: ${aiFields.length} unrecognized fields on ${hostname}…`);
    const fieldDescriptions = aiFields.map(f => ({
      id: f.id || f.el?.id || '',
      name: f.name || f.el?.name || '',
      label: f.label || f.labelText || '',
      type: f.isDropdown ? 'select' : (f.type || f.el?.tagName?.toLowerCase() || 'text'),
      isDropdown: !!f.isDropdown,
      selector: f.selector || '',
      options: f.options || undefined,
      section: f.section || undefined,
      required: !!f.required,
      eeo: !!f.eeo,
      help: f.help || undefined,
    }));

    // Job context for role-aware answers (title/company/location/site only).
    let jobCtx = { site: hostname };
    try {
      jobCtx.title = String(document.title || '').slice(0, 160);
      if (typeof extractJobDescription === 'function') {
        const jd = extractJobDescription() || {};
        if (jd.title) jobCtx.title = String(jd.title).slice(0, 160);
        if (jd.company) jobCtx.company = String(jd.company).slice(0, 120);
      }
      if (typeof extractJobCountry === 'function') {
        const jc = extractJobCountry() || {};
        if (jc.jobCountry) jobCtx.country = jc.jobCountry;
        if (jc.jobLocation) jobCtx.location = String(jc.jobLocation).slice(0, 120);
      }
    } catch (e) {}
    let masterSummary = '';
    try {
      const { masterDoc = null } = await chrome.storage.local.get(['masterDoc']);
      if (masterDoc && masterDoc.summary) masterSummary = String(masterDoc.summary).slice(0, 500);
    } catch (e) {}

    const response = await sendToBackground({
      type: 'generateAutofillMapping',
      fieldDescriptions,
      userProfile: buildProfileForAI(),
      // Existing answers: the AI reuses these verbatim on match (high confidence).
      answerBank: ((config.answerBank || []).filter(q => q && q.answer && String(q.answer).trim())
        .map(q => ({ id: q.id, question: q.question, answer: q.answer, category: q.category || '' })).slice(0, 80)),
      hostname,
      extra: { job: jobCtx, masterSummary },
      aiConfig,
    });

    if (!response?.success || !response.mappings?.length) {
      log(` AI autofill returned no mappings`);
      return;
    }

    // Apply mappings — confidence-gated: low-confidence answers are NOT filled.
    const lowConf = [];
    const aiIdentity = wfIdentitySet(aiProfileSnapshot);
    for (const mapping of response.mappings) {
      if (!mapping.value && !mapping.profileKey) continue;
      let value = mapping.value || buildProfileForAI()[mapping.profileKey] || '';
      if (!value) continue;

      // Known field element first (works inside shadow roots), then the
      // AI's selector, then label fuzzy match.
      let targetEl = null;
      let field = aiFields.find(f =>
        (f.id && f.id === mapping.fieldId) ||
        (f.label && mapping.label && f.label.toLowerCase() === mapping.label.toLowerCase())
      ) || null;
      targetEl = field?.el || null;
      if (!targetEl && mapping.selector) {
        try { targetEl = document.querySelector(mapping.selector); } catch (e) {}
      }
      if (!targetEl && mapping.label) {
        // fuzzy label match as last resort
        field = aiFields.find(f =>
          f.label && f.label.toLowerCase().includes(mapping.label.toLowerCase().slice(0, 10))
        );
        targetEl = field?.el || null;
      }

      const confidence = Math.max(0, Math.min(1, Number(mapping.confidence ?? (mapping.profileKey ? 1 : 0.5)) || 0));
      const label = mapping.label || field?.label || '';
      if (targetEl) {
        const guardEls = [targetEl].concat(field && Array.isArray(field.els) ? field.els : []);
        if (guardEls.some(x => x && x.dataset && x.dataset.vitaUserEdited === '1')) continue;
      }
      const mappingSection = field?.section || findSectionLabel(targetEl || field?.el, sectionHint || hostname);
      if (typeof vitaIsThirdPartyContext === 'function' && vitaIsThirdPartyContext(label, mappingSection) &&
          wfValueIsApplicantIdentity(String(value), aiIdentity)) {
        log(` AI dropped third-party applicant value for "${label.slice(0, 40)}"`);
        continue;
      }
      if (confidence < MIN_FILL_CONFIDENCE) {
        lowConf.push({
          label,
          section: findSectionLabel(targetEl || field?.el, sectionHint || hostname),
          suggestion: String(value).slice(0, 500),
          confidence: Math.round(confidence * 100) / 100,
          options: field?.options || [],
          eeo: !!field?.eeo,
        });
        log(` AI low confidence (${Math.round(confidence * 100)}%) for "${label}" — leaving blank for you`);
        continue;
      }

      const groupField = field && (field.isGroup || field.scanType === 'contenteditable');
      if (targetEl && (groupField || (typeof isRendered === 'function' ? isRendered(targetEl) : targetEl.offsetParent))) {
        try { targetEl.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
        const isDd = (typeof isDropdownField === 'function' && isDropdownField(targetEl)) || !!field?.isDropdown;
        // Phone always goes through the shared picker (code control → national).
        if (!isDd && !groupField && typeof pickPhoneFormat === 'function'
          && (mapping.profileKey === 'phone' || (typeof vitaIsPhoneField === 'function' && vitaIsPhoneField(targetEl, label)))) {
          value = pickPhoneFormat(targetEl, aiProfileSnapshot) || value;
        }
        if (groupField && typeof vitaFillField === 'function') {
          const ok = await vitaFillField({ el: field.el, els: field.els || [field.el], type: field.scanType, options: field.scanType === 'checkbox' ? undefined : field.options, label },
            String(value), { profile: aiProfileSnapshot });
          if (typeof vitaRecordField === 'function') vitaRecordField({ el: field.el, label, type: field.scanType }, { key: mapping.profileKey || 'ai', source: 'ai', status: ok ? 'filled' : 'failed', reason: ok ? '' : `no option matched "${String(value).slice(0, 30)}"` });
          log(ok ? ` AI answered "${label.slice(0, 40)}": "${String(value).substring(0, 40)}"` : ` AI answer for "${label.slice(0, 40)}" matched no option`);
        } else if (isDd && typeof selectCustomDropdownOption === 'function') {
          const ok = await selectCustomDropdownOption(targetEl, {
            value: String(value),
            label,
            profile: aiProfileSnapshot,
            isEEO: !!field?.eeo,
          });
          if (ok) {
            log(` AI selected option for "${mapping.label}": "${String(value).substring(0, 40)}"`);
          } else {
            const tries = (parseInt(targetEl.dataset.vitaTries || '0', 10) || 0) + 1;
            targetEl.dataset.vitaTries = String(tries);
            if (tries >= 3) targetEl.dataset.vitaSkipped = '1';
            log(` Dropdown "${label.slice(0, 40)}" had no matching option — skipped typing long text`);
          }
        } else {
          const ok = fillNative(targetEl, String(value));
          if (typeof vitaRecordField === 'function') vitaRecordField({ el: targetEl, label, type: field?.scanType || 'text' }, { key: mapping.profileKey || 'ai', source: 'ai', status: ok ? 'filled' : 'failed', reason: ok ? '' : 'value did not stick' });
          log(ok ? ` AI filled "${mapping.label}": "${String(value).substring(0, 40)}"` : ` AI value for "${mapping.label}" did not stick`);
        }
        await pacePause();
      }
    }

    // Notify the user about the section(s) that still need their input.
    if (lowConf.length > 0) {
      lastLowConfidence = lowConf;
      await persistLowConfidence(lowConf);
      showLowConfidenceNotice(lowConf);
    }

    // Learn: merge the new mappings into this page's saved format.
    if (response.format && typeof mergeCustomFormat === 'function') {
      // Never learn low-confidence guesses as fixed answers.
      const lowLabels = new Set(lowConf.map(l => String(l.label || '').toLowerCase()));
      const fmt = { ...response.format, name: `${pageKey} (AI)`,
        fieldMappings: (response.format.fieldMappings || []).filter(m => !lowLabels.has(String(m.label || '').toLowerCase())) };
      const res = await mergeCustomFormat(pageKey, fmt);
      if (res.created) log(` Saved new custom format for ${pageKey}`);
      else if (res.added) log(` Custom format for ${pageKey}: learned ${res.added} new field${res.added === 1 ? '' : 's'}`);
    }
  } catch (e) {
    log(` AI autofill fallback error: ${e.message}`);
  }
}

// Heading chain for a field, e.g. "References > Reference 2". Walks ancestors
// (fieldset legends, labelled regions, direct-child headings before the
// branch, preceding heading siblings) and keeps up to 3 distinct headings,
// outermost first. Falls back to the caller's hint when nothing is found.
const SECTION_HEADING_SEL = 'h1, h2, h3, h4, h5, h6, legend, [role="heading"], .section-title, ' +
  '[class*="section-title" i], [class*="sectionTitle"], .section-header, [class*="section-header" i], ' +
  '[data-automation-id*="Header" i]';
function findSectionLabel(el, fallback) {
  const fb = fallback === undefined ? 'this form' : String(fallback || '');
  try {
    if (!el || !el.parentElement) return fb;
    const docTitle = String(document.title || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const found = [];
    const seenText = new Set();
    const isNoise = (node) => {
      try { return !!(node.closest && node.closest('nav, footer, [role="navigation"], [role="contentinfo"]')); } catch (e) { return false; }
    };
    const add = (raw) => {
      const t = String(raw || '').replace(/\s+/g, ' ').trim();
      if (t.length < 2 || t.length > 70) return;
      const low = t.toLowerCase();
      if (low === docTitle || seenText.has(low)) return;
      seenText.add(low);
      found.push(t.slice(0, 60));
    };
    const headingIn = (node) => {
      if (!node || !node.matches || isNoise(node)) return '';
      if (node.matches(SECTION_HEADING_SEL)) return node.textContent || '';
      // A wrapper holding just a heading (e.g. <div class="section-header"><h3>..</h3></div>)
      if (node.querySelector && !node.querySelector('input, select, textarea, [role="combobox"]')) {
        const h = node.querySelector(':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6, :scope > legend, :scope > [role="heading"]');
        if (h && !isNoise(h)) return h.textContent || '';
      }
      return '';
    };
    // Fieldset legend (nearest first).
    try {
      const fs = el.closest('fieldset');
      if (fs) { const lg = fs.querySelector(':scope > legend') || fs.querySelector('legend'); if (lg) add(lg.textContent); }
    } catch (e) {}
    let child = el;
    let node = el.parentElement;
    for (let depth = 0; depth < 14 && node && node !== document.documentElement; depth++) {
      const tag = node.tagName;
      if (tag === 'BODY') break;
      // aria-labelledby / aria-label on regions and groups.
      try {
        const role = String(node.getAttribute('role') || '').toLowerCase();
        if (role === 'group' || role === 'region' || tag === 'SECTION' || tag === 'FIELDSET') {
          const lb = node.getAttribute('aria-labelledby');
          if (lb) {
            const t = lb.split(/\s+/).map(id => { try { const n = document.getElementById(id); return n ? n.textContent || '' : ''; } catch (e) { return ''; } }).filter(Boolean).join(' ');
            if (t.trim()) add(t);
          } else {
            const al = node.getAttribute('aria-label');
            if (al && al.trim()) add(al);
          }
        }
      } catch (e) {}
      // Direct heading children of this ancestor that come before our branch.
      let headingBefore = '';
      try {
        for (const ch of node.children) {
          if (ch === child || ch.contains(child)) break;
          const h = headingIn(ch);
          if (h && h.trim()) headingBefore = h;
        }
        if (!headingBefore) {
          // Preceding siblings of the branch (up to 5), nearest first.
          let sib = child.previousElementSibling;
          for (let k = 0; sib && k < 5; k++, sib = sib.previousElementSibling) {
            const h = headingIn(sib);
            if (h && h.trim()) { headingBefore = h; break; }
          }
        }
      } catch (e) {}
      if (headingBefore) add(headingBefore);
      child = node;
      node = node.parentElement;
    }
    let text = found.reverse().join(' > ');
    if (!text) return fb;
    // Repeated block (same tag + class siblings that hold form controls): append #2, #3…
    try {
      if (!/#\s*\d+\s*$|\b\d+\s*$/.test(text)) {
        let n = el;
        for (let d = 0; d < 8 && n && n.parentElement; d++, n = n.parentElement) {
          const cls = typeof n.className === 'string' ? n.className : '';
          if (!cls && !['LI', 'FIELDSET'].includes(n.tagName)) continue;
          const sibs = [...n.parentElement.children].filter(s => s.tagName === n.tagName && (typeof s.className === 'string' ? s.className : '') === cls);
          if (sibs.length < 2) continue;
          if (!sibs.some(s => s !== n && s.querySelector && s.querySelector('input, select, textarea, [role="combobox"]'))) continue;
          const idx = sibs.indexOf(n);
          if (idx > 0) text += ` #${idx + 1}`;
          break;
        }
      }
    } catch (e) {}
    return text.slice(0, 100);
  } catch (e) {}
  return fb;
}
try {
  window.vitaFindSectionLabel = findSectionLabel;
  window.vitaSectionFor = function (el) { try { return String(findSectionLabel(el, '') || '').slice(0, 100); } catch (e) { return ''; } };
} catch (e) {}

// Persist low-confidence fields so Profile & Answers can surface them with the
// AI's suggestion attached (user confirms — suggestions never auto-fill).
async function persistLowConfidence(items) {
  try {
    const { lowConfidenceQueue = [] } = await chrome.storage.local.get(['lowConfidenceQueue']);
    const have = new Set(lowConfidenceQueue.map(q => ((q.label || '') + '|' + (q.hostname || '')).toLowerCase()));
    let added = 0;
    for (const it of items) {
      const key = ((it.label || '') + '|' + window.location.hostname).toLowerCase();
      if (!String(it.label || '').trim() || have.has(key)) continue;
      lowConfidenceQueue.push({
        id: 'lowconf_' + Date.now().toString(36) + '_' + added,
        label: String(it.label).slice(0, 200),
        section: String(it.section || '').slice(0, 80),
        suggestion: String(it.suggestion || '').slice(0, 500),
        confidence: it.confidence || 0,
        options: Array.isArray(it.options) ? it.options.slice(0, 12) : [],
        eeo: !!it.eeo,
        hostname: window.location.hostname,
        url: window.location.href.slice(0, 300),
        status: 'needs_review',
        createdAt: Date.now(),
      });
      have.add(key);
      added++;
    }
    await chrome.storage.local.set({ lowConfidenceQueue: lowConfidenceQueue.slice(-50) });
  } catch (e) {}
}

// On-page notice: which section(s) still need the user's input.
function showLowConfidenceNotice(items) {
  if (typeof vitaPanel !== 'undefined' && vitaPanel.isOpen()) {
    vitaPanel.needs(items.map(i => String(i.label || '').slice(0, 80)));
    return;
  }
  try {
    const existing = document.getElementById('vita-lowconf-notice');
    if (existing) existing.remove();
    const sections = [...new Set(items.map(i => i.section).filter(Boolean))].slice(0, 3);
    const rows = items.slice(0, 6).map(i =>
      `<div style="font-size:12px;opacity:.92">• ${escapeHtmlAttr(String(i.label).slice(0, 70))} <span style="opacity:.7">(${escapeHtmlAttr(String(i.section).slice(0, 40))} · ${Math.round((i.confidence || 0) * 100)}%)</span></div>`).join('');
    const div = document.createElement('div');
    div.id = 'vita-lowconf-notice';
    const warn = typeof statusColor === 'function' ? statusColor('warn') : '#b45309';
    const sf = typeof surface === 'function' ? surface() : { bg: '#ffffff', text: '#0f172a', sub: '#475569', border: '#e2e8f0' };
    div.style.cssText = `position:fixed;left:24px;bottom:24px;z-index:2147483647;background:${sf.bg};color:${sf.text};` +
      `border:1px solid ${sf.border};border-top:3px solid ${warn};` +
      'border-radius:10px;padding:12px 16px;font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:360px;' +
      'box-shadow:0 4px 20px rgba(0,0,0,.18);';
    div.innerHTML = `<div style="font-size:11px;font-weight:700;letter-spacing:.08em;color:${warn}">NEEDS INPUT</div><div style="font-weight:700;margin-bottom:6px">${items.length} question(s) need your input${sections.length ? ' — ' + escapeHtmlAttr(sections.join(', ')) : ''}</div>` +
      rows +
      (items.length > 6 ? `<div style="font-size:12px;opacity:.7">…and ${items.length - 6} more</div>` : '') +
      `<div style="font-size:12px;opacity:.8;margin-top:6px">Left blank on purpose — answer in Profile &amp; Answers.</div>`;
    const close = document.createElement('button');
    close.textContent = '×';
    close.style.cssText = `position:absolute;top:6px;right:8px;background:transparent;border:none;color:${sf.sub};cursor:pointer;font-size:15px;`;
    close.addEventListener('click', () => div.remove());
    div.appendChild(close);
    document.body.appendChild(div);
    setTimeout(() => document.getElementById('vita-lowconf-notice')?.remove(), 30000);
  } catch (e) {}
}

// One-line summary for the submit review bar, e.g. " · ⚠ 3 need your input (Personal details, Work auth)".
function lowConfidenceSummary() {
  if (!lastLowConfidence || lastLowConfidence.length === 0) return '';
  const sections = [...new Set(lastLowConfidence.map(i => i.section).filter(Boolean))].slice(0, 3);
  return ` · ⚠ ${lastLowConfidence.length} need your input${sections.length ? ' (' + sections.join(', ') + ')' : ''}`;
}

function escapeHtmlAttr(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildProfileForAI() {
  // AnswerBank (authoritative for work-auth/EEO) overrides legacy flat keys.
  const bank = (config.answerBank && Array.isArray(config.answerBank)) ? config.answerBank : [];
  const bankVal = (id, fallback) => {
    const e = bank.find(q => q.id === id && q.answer);
    return e ? e.answer : fallback;
  };
  let workHistory = config.workHistory || [];
  let education = config.education || [];
  let skills = config.skills || [];
  try {
    if (typeof workHistory === 'string') workHistory = JSON.parse(workHistory);
    if (typeof education === 'string') education = JSON.parse(education);
    if (typeof skills === 'string') skills = JSON.parse(skills);
  } catch (e) {}
  if (!Array.isArray(workHistory)) workHistory = [];

  const visaType = bankVal('visa_type', config.visaType || '');
  // Region-aware eligibility (work-auth.js): explicit bank/Profile values win,
  // blanks fall back to status-aware defaults (e.g. OPT → future sponsorship).
  let wa = null;
  try {
    if (typeof vitaDeriveWorkAuth === 'function') {
      wa = vitaDeriveWorkAuth({
        workRegion: config.workRegion || '',
        visaType: config.visaType || '',
        visaTypeOther: config.visaTypeOther || '',
        sponsorshipOverride: bankVal('sponsorship_now', '') || config.visaSponsorship || '',
        sponsorshipFutureOverride: bankVal('sponsorship_future', '') || '',
        authorizedOverride: bankVal('legally_authorized', '') || config.legallyAuthorized || '',
      });
    }
  } catch (e) { wa = null; }
  let jobCountry = '';
  try {
    if (typeof extractJobCountry === 'function') jobCountry = extractJobCountry().jobCountry || '';
  } catch (e) {}
  const rightToWorkText = composeRightToWorkText({
    bankText: bankVal('right_to_work_notes', ''),
    region: config.workRegion || '',
    // Use the Profile code (e.g. 'ilr', 'uk_citizen') for phrase lookup, not the
    // AnswerBank human label, so the composed sentence stays specific.
    visaType: config.visaType || '',
    visaTypeOther: config.visaTypeOther || '',
    country: config.country || '',
    visaSponsorship: (wa && wa.sponsorshipNow) || bankVal('sponsorship_now', config.visaSponsorship || 'no'),
    sponsorshipFuture: (wa && wa.sponsorshipFuture) || bankVal('sponsorship_future', 'no'),
    legallyAuthorized: (wa && wa.legallyAuthorized) || bankVal('legally_authorized', config.legallyAuthorized || 'yes'),
  });

  const profile = {
    firstName: config.firstName || '',
    middleName: config.middleName || '',
    preferredName: config.preferredName || '',
    lastName: config.lastName || '',
    email: config.email || '',
    phone: config.phone || '',
    phoneCountryCode: config.phoneCountryCode || '',
    addressLine1: config.addressLine1 || '',
    addressLine2: config.addressLine2 || '',
    city: config.city || '',
    county: config.county || '',
    country: config.country || '',
    state: config.state || '',
    zipCode: config.zipCode || '',
    currentTitle: config.currentTitle || '',
    currentCompany: (workHistory[0] && workHistory[0].company) || '',
    linkedIn: config.linkedIn || '',
    github: config.github || '',
    website: config.website || '',
    yearsOfExperience: config.yearsOfExperience || '2',
    expectedSalary: config.expectedSalary || '',
    visaSponsorship: (wa && wa.sponsorshipNow) || bankVal('sponsorship_now', config.visaSponsorship || 'no'),
    sponsorshipFuture: (wa && wa.sponsorshipFuture) || bankVal('sponsorship_future', 'no'),
    visaType,
    visaTypeOther: config.visaTypeOther || '',
    visaStatusLabel: (wa && wa.statusLabel) || '',
    workRegion: config.workRegion || '',
    jobCountry,
    rightToWorkText,
    referralSource: bankVal('referral_source', config.referralSource || 'LinkedIn'),
    legallyAuthorized: (wa && wa.legallyAuthorized) || bankVal('legally_authorized', config.legallyAuthorized || 'yes'),
    willingToRelocate: bankVal('willing_relocate', config.willingToRelocate || 'yes'),
    driversLicense: bankVal('drivers_license', config.driversLicense || 'yes'),
    securityClearance: bankVal('security_clearance', 'no'),
    remoteOnly: bankVal('remote_only', ''),
    workHistory,
    education: Array.isArray(education) ? education : [],
    skills: Array.isArray(skills) ? skills : [],
  };
  return typeof vitaApplyFieldPrefs === 'function' ? vitaApplyFieldPrefs(profile) : profile;
}

// Compose the free-text answer for "what kind of visa or work permit allows you
// to work…" style questions. Priority: user's own AnswerBank wording → their
// free-text visa description → a phrase derived from region + visa type →
// a neutral UK-safe fallback. Never AI-invented.
const REGION_LABEL = { us: 'the US', uk: 'the UK', eu: 'the EU', ca: 'Canada', in: 'India', au: 'Australia' };
const VISA_TYPE_PHRASES = {
  us_citizen: 'I am a US citizen', green_card: 'I hold a US Green Card (permanent resident)',
  h1b: 'I hold an H-1B visa', opt: 'I hold F-1 OPT work authorization', o1: 'I hold an O-1 visa',
  tn: 'I hold a TN visa', uk_citizen: 'I am a British citizen', ilr: 'I hold Indefinite Leave to Remain (settled status)',
  skilled: 'I hold a Skilled Worker visa', student: 'I hold a Student visa with work permission',
  eu_citizen: 'I am an EU citizen', blue_card: 'I hold an EU Blue Card', national: 'I hold a national work permit',
  ca_citizen: 'I am a Canadian citizen', pr: 'I am a permanent resident', pgwp: 'I hold a Post-Graduation Work Permit',
  employer: 'I hold an employer-specific work permit', in_citizen: 'I am an Indian citizen', oci: 'I hold OCI status',
  employment: 'I hold an employment visa', au_citizen: 'I am an Australian citizen', tss: 'I hold a TSS 482 visa',
};
function composeRightToWorkText({ bankText, region, visaType, visaTypeOther, country,
  visaSponsorship, sponsorshipFuture, legallyAuthorized }) {
  // Region-aware composer lives in work-auth.js; keep the legacy table as an
  // offline fallback so content contexts without the module still work.
  if (typeof vitaComposeRightToWorkText === 'function') {
    return vitaComposeRightToWorkText({ bankText, visaTypeOther, workRegion: region, visaType,
      visaSponsorship, sponsorshipFuture, legallyAuthorized, country });
  }
  if (bankText && String(bankText).trim()) return String(bankText).trim();
  if (visaTypeOther && String(visaTypeOther).trim()) return String(visaTypeOther).trim();
  const place = REGION_LABEL[region] || (country ? country : 'the country of the role');
  const phrase = VISA_TYPE_PHRASES[visaType];
  if (phrase) return `${phrase}, and I do not require employer visa sponsorship to work in ${place}.`;
  return `I currently hold the right to work in ${place} and do not require employer visa sponsorship.`;
}

// ─── EEO fuzzy-decline pass ─────────────────────────────────────────────────
// Selects "Prefer not to answer"-style options in any unanswered EEO
// select / radio group / custom listbox. Runs AFTER AI mapping as a hard
// override so custom prompts can never self-identify the user.
function fillEEODecline(container) {
  if (typeof VITA_TAXONOMY === 'undefined') return 0;
  if (typeof vitaIsFieldEnabled === 'function' && !vitaIsFieldEnabled('eeo')) return 0;
  let filled = 0;
  const root = container || document.body;
  const eeoLabels = [];
  // Native + custom selects
  root.querySelectorAll('select').forEach(sel => {
    if (!sel.offsetParent || sel.dataset.vitaFilled || sel.dataset.vitaSkipped === '1') return;
    if ((parseInt(sel.dataset.vitaTries || '0', 10) || 0) >= 3) { sel.dataset.vitaSkipped = '1'; return; }
    if (sel.value && sel.selectedIndex > 0) return;
    const label = getFieldLabelText(sel, root) || sel.getAttribute('aria-label') || sel.name || '';
    if (!VITA_TAXONOMY.isEEOQuestion(label)) return;
    const texts = [...sel.options].map(o => o.text);
    const idx = VITA_TAXONOMY.matchDeclineOption(texts);
    if (idx >= 0) {
      sel.selectedIndex = idx;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      sel.dataset.vitaFilled = '1';
      filled++;
    } else {
      const tries = (parseInt(sel.dataset.vitaTries || '0', 10) || 0) + 1;
      sel.dataset.vitaTries = String(tries);
      if (tries >= 3) sel.dataset.vitaSkipped = '1';
      eeoLabels.push(label);
    }
  });
  // Radio groups
  root.querySelectorAll('fieldset, [role="radiogroup"]').forEach(group => {
    if (!group.offsetParent) return;
    const radios = [...group.querySelectorAll('input[type="radio"]')];
    if (radios.length === 0 || radios.some(r => r.checked)) return;
    const legend = group.querySelector('legend, label, .field-label, [class*="label"]');
    const label = (legend ? legend.textContent : '') || '';
    if (!VITA_TAXONOMY.isEEOQuestion(label)) return;
    const labels = radios.map(r => {
      const lbl = group.querySelector(`label[for="${r.id}"]`) || r.closest('label');
      return (lbl ? lbl.textContent : r.value).trim();
    });
    const idx = VITA_TAXONOMY.matchDeclineOption(labels);
    if (idx >= 0) {
      const lbl = group.querySelector(`label[for="${radios[idx].id}"]`) || radios[idx].closest('label');
      lbl ? lbl.click() : radios[idx].click();
      filled++;
    } else {
      eeoLabels.push(label);
    }
  });
  if (eeoLabels.length > 0) reportLearnedQuestions(eeoLabels.map(l => ({ label: l, type: 'select', eeo: true })));
  return filled;
}

// Report unfilled/unknown fields back as learned-question candidates.
// Stored in chrome.storage.local.learnedQueue for review on the full page.
// Returns the number of newly queued items. Labels already tracked in the
// low-confidence queue are skipped (they are surfaced with a suggestion there).
let _learnReportThrottle = 0;
async function reportLearnedQuestions(fields) {
  const now = Date.now();
  if (now - _learnReportThrottle < 10000) return 0; // max once per 10s
  _learnReportThrottle = now;
  try {
    const { learnedQueue = [], lowConfidenceQueue = [] } = await chrome.storage.local.get(['learnedQueue', 'lowConfidenceQueue']);
    const have = new Set(learnedQueue.map(q => (q.label || '').toLowerCase()));
    const lowconf = new Set((lowConfidenceQueue || []).map(q => (q.label || '').toLowerCase()));
    let added = 0;
    for (const f of (fields || []).slice(0, 10)) {
      let label = String(f.label || '').trim();
      label = typeof cleanScrapedLabelText === 'function' ? cleanScrapedLabelText(label) : label;
      if (!label || label.length < 3 || label.length > 160) continue;
      if (/no location found|different location|locationloading/i.test(label)) continue;
      if (have.has(label.toLowerCase())) continue;
      if (lowconf.has(label.toLowerCase())) continue;
      learnedQueue.push({
        id: 'learned_' + now.toString(36) + '_' + added,
        label, type: f.type || 'text',
        options: Array.isArray(f.options) ? f.options.slice(0, 12) : [],
        required: !!f.required,
        hostname: window.location.hostname,
        url: window.location.href.slice(0, 300),
        eeo: !!f.eeo,
        status: 'needs_review',
        createdAt: now,
      });
      have.add(label.toLowerCase());
      added++;
    }
    if (added > 0) {
      const trimmed = learnedQueue.slice(-200); // cap queue
      await chrome.storage.local.set({ learnedQueue: trimmed });
      log(` Queued ${added} learned question(s) for review`);
    }
    return added;
  } catch (e) { return 0; }
}

// Detect whether a field is marked required: required/aria-required attrs,
// a trailing * in the label, or a required/mandatory marker in the wrapper.
function isRequiredField(el, labelText) {
  try {
    if (!el) return false;
    if (el.required || el.getAttribute('aria-required') === 'true') return true;
    if (/(^|\s)\*\s*$/.test(String(labelText || '').trim())) return true;
    let p = el.parentElement;
    for (let i = 0; i < 4 && p; i++, p = p.parentElement) {
      const c = typeof p.className === 'string' ? p.className : '';
      if (/(^|\s)(required|mandatory|req)(\s|$)/i.test(c)) return true;
    }
  } catch (e) {}
  return false;
}

// Harvest EVERY question on the page — text/textarea/select AND radio/checkbox
// groups (grouped by name), with label, input type, options, required flag and
// EEO marker. Unlike collectUnfilledFields (unfilled-only, no radios), this is
// the indexing pass: it runs regardless of fill success so filled questions
// (e.g. Lever custom-card radios) are learned too.
function harvestPageQuestions() {
  const out = [];
  const seen = new Set();
  const isEEO = (label) => {
    try {
      return typeof VITA_TAXONOMY !== 'undefined' && VITA_TAXONOMY.isEEOQuestion(label);
    } catch (e) { return false; }
  };
  const push = (f) => {
    const label = String(f.label || '').trim().replace(/\s+/g, ' ').slice(0, 200);
    if (!label || seen.has(label.toLowerCase())) return;
    seen.add(label.toLowerCase());
    out.push({
      label,
      type: f.type || 'text',
      options: Array.isArray(f.options) ? f.options.slice(0, 12) : [],
      required: !!f.required,
      eeo: !!f.eeo || isEEO(label),
    });
  };
  const labelOf = (el) => {
    try {
      return getFieldLabelText(el, document.body)
        || (typeof getGenericLabelText === 'function' ? getGenericLabelText(el) : '');
    } catch (e) { return ''; }
  };

  // 1. Text-like inputs, textareas, selects
  document.querySelectorAll(
    'input:not([type="hidden"]):not([type="file"]):not([type="submit"])' +
    ':not([type="button"]):not([type="checkbox"]):not([type="radio"]), textarea, select'
  ).forEach(el => {
    if (!el.offsetParent) return;
    const label = labelOf(el);
    const entry = { label, type: el.tagName === 'SELECT' ? 'select' : (el.type || 'text'), required: isRequiredField(el, label) };
    if (el.tagName === 'SELECT') {
      entry.options = [...el.options].map(o => (o.text || '').trim()).filter(Boolean);
    }
    push(entry);
  });

  // 2. Radio groups (by name) — covers fieldset AND bare <ul> groups (Lever).
  const radioGroups = new Map();
  document.querySelectorAll('input[type="radio"]').forEach((r, i) => {
    if (!r.offsetParent) return;
    const key = r.name || ('__radio_' + i);
    if (!radioGroups.has(key)) radioGroups.set(key, []);
    radioGroups.get(key).push(r);
  });
  radioGroups.forEach((radios) => {
    const first = radios[0];
    let label = '';
    try {
      if (typeof questionTextForGroup === 'function') label = questionTextForGroup(first) || '';
    } catch (e) {}
    if (!label) {
      // Inline fallback (no ats-patterns dependency): question text lives in the
      // group's wrapper — e.g. Lever's .application-question .application-label.
      // NOTE: no bare 'li' — closest() would stop at the radio's own inner <li>
      // instead of climbing to the question container.
      try {
        const wrap = first.closest
          ? first.closest('.application-question, fieldset, [role="radiogroup"], .form-group, form, section') : null;
        const lbl = wrap ? wrap.querySelector('.application-label, legend, .field-label, [class*="label"], .text') : null;
        if (lbl && lbl.textContent.trim()) label = lbl.textContent.trim().replace(/\s+/g, ' ');
      } catch (e) {}
    }
    if (!label) label = labelOf(first);
    const options = radios.map(r => {
      try {
        if (r.id) {
          const l = document.querySelector(`label[for="${CSS.escape(r.id)}"]`);
          if (l && l.textContent.trim()) return l.textContent.trim().replace(/\s+/g, ' ');
        }
        const pl = r.closest('label');
        if (pl && pl.textContent.trim()) return pl.textContent.trim().replace(/\s+/g, ' ');
      } catch (e) {}
      return (r.value || '').trim();
    }).filter(Boolean).slice(0, 12);
    const yesNo = options.length > 0 && options.length <= 3 &&
      options.every(o => /^(yes|no|y|n)\b/i.test(o.trim()));
    push({
      label,
      type: yesNo ? 'yes_no' : 'select',
      options: yesNo ? [] : options,
      required: radios.some(r => isRequiredField(r, label)),
    });
  });

  // 3. Checkbox groups (by name); lone checkboxes as yes/no.
  const checkGroups = new Map();
  document.querySelectorAll('input[type="checkbox"]').forEach((c, i) => {
    if (!c.offsetParent) return;
    const key = c.name || ('__check_' + i);
    if (!checkGroups.has(key)) checkGroups.set(key, []);
    checkGroups.get(key).push(c);
  });
  checkGroups.forEach((checks) => {
    if (checks.length === 1) {
      const c = checks[0];
      const label = labelOf(c);
      push({ label, type: 'yes_no', options: [], required: isRequiredField(c, label) });
      return;
    }
    const first = checks[0];
    const label = labelOf(first);
    const options = checks.map(c => labelOf(c)).filter(Boolean).slice(0, 12);
    push({ label, type: 'select', options, required: checks.some(r => isRequiredField(r, label)) });
  });

  return out.slice(0, 40);
}

// Page-level learning: harvest ALL questions, queue the new ones, and — when
// new items landed and AI is enabled — trigger the background normalize
// pipeline (dedupe + clean + company/role-agnostic canonical list).
let _pageHarvested = false;
let _lastNormalizeTrigger = 0;
async function learnPageQuestions() {
  if (_pageHarvested) return;
  _pageHarvested = true;
  let added = 0;
  try {
    added = await reportLearnedQuestions(harvestPageQuestions()) || 0;
  } catch (e) {}
  if (added > 0 && aiConfig?.enabled) {
    const now = Date.now();
    if (now - _lastNormalizeTrigger < 60000) return; // at most one AI normalize per minute
    _lastNormalizeTrigger = now;
    try {
      log(' Triggering AI question normalize for newly learned questions…');
      sendToBackground({ type: 'normalizeQuestions', source: 'learned', aiConfig })
        .then(res => {
          if (res?.success && res.summary) {
            const s = res.summary;
            log(` Normalize: ${s.merged || 0} merged · ${s.added || 0} new · ${s.discarded || 0} discarded` +
              ((s.conflicts || []).length ? ` · ${(s.conflicts || []).length} conflict(s) need you` : ''));
          }
        }).catch(() => {});
    } catch (e) {}
  }
}

// Filling is done once the review step shows: the popup flips back to Start
// while the panel keeps Submit / I'll submit. Flags stay set so the user's
// Submit click can still go through.
function markFillFinished() {
  awaitingReview = true;
  try { chrome.storage.local.set({ isRunning: false }); } catch (e) {}
  try { chrome.runtime.sendMessage({ type: 'botStopped' }); } catch (e) {}
}

// Fill-first review bar: pause before the FINAL submit so the user reviews.
// Returns a Promise resolving true (submit) or false (stop).
function showSubmitReviewBar(atsName, stats) {
  if (typeof vitaPanel !== 'undefined' && vitaPanel.isOpen()) {
    return vitaPanel.review(`Filled ${stats} on ${atsName}. Check the form, then submit.`);
  }
  return new Promise(resolve => {
    const existing = document.getElementById('vita-review-bar');
    if (existing) existing.remove();
    const ok = typeof statusColor === 'function' ? statusColor('ok') : '#1e40af';
    const s = typeof surface === 'function' ? surface() : { bg: '#0f172a', text: '#fff', sub: '#cbd5e1', border: '#334155' };
    const bar = document.createElement('div');
    bar.id = 'vita-review-bar';
    bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:999999;' +
      `background:${s.bg};color:${s.text};border-top:3px solid ${ok};` +
      'padding:14px 20px;display:flex;gap:12px;align-items:center;' +
      'justify-content:center;box-shadow:0 -4px 24px rgba(0,0,0,.35);' +
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:13px;';
    bar.innerHTML =
      `<span><span style="font-size:11px;font-weight:700;letter-spacing:.08em;color:${ok};">REVIEW</span>&nbsp;&nbsp;Filled ${stats} on ${atsName}. Check the form, then:</span>` +
      `<button id="vita-rb-submit" style="padding:8px 18px;background:${ok};color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;">Submit application</button>` +
      `<button id="vita-rb-stop" style="padding:8px 18px;background:transparent;color:${s.text};border:1px solid ${s.border};border-radius:8px;cursor:pointer;">I'll submit myself</button>`;
    document.body.appendChild(bar);
    document.getElementById('vita-rb-submit').addEventListener('click', () => { bar.remove(); resolve(true); });
    document.getElementById('vita-rb-stop').addEventListener('click', () => { bar.remove(); resolve(false); });
    setTimeout(() => { if (document.getElementById('vita-review-bar')) { bar.remove(); resolve(false); } }, 5 * 60 * 1000);
  });
}

// ─── ATS Filler Loop ────────────────────────────────────────────────────────

/**
 * Multi-step ATS form filler. Runs until confirmation page or maxSteps.
 */
async function runATSFillerLoop(atsConfig) {
  const MAX_STEPS = 20;
  let step = 0;

  // Documents are picked in parallel and never hold up field filling: the
  // upload step waits at most a moment for them, then carries on without.
  let docs = { resume: null, coverLetter: null };
  const docsReady = loadDocsForPage().then(d => { docs = d; }).catch(() => {});
  let simplifySpec = null;        // full Simplify-format rule, fetched on first step
  const engineState = {};         // remembers inputs the engine already filled this run

  const profile = buildProfileForAI();
  const coverLetter = null; // ATS: cover letter generated per-job if needed
  // Non-blocking note when the posting country differs from the profile region.
  let regionMismatchNote = '';
  try {
    const jr = (typeof vitaRegionForCountry === 'function' && profile.jobCountry)
      ? vitaRegionForCountry(profile.jobCountry) : '';
    if (jr && config.workRegion && jr !== config.workRegion) {
      regionMismatchNote = ` · posting in ${profile.jobCountry}, profile region ${config.workRegion} — work-auth answered for the posting country`;
    }
  } catch (e) {}
  const loopT0 = Date.now();
  let loopFilledTotal = 0;
  let zeroFillStreak = 0;
  try { window.VITA_ANALYTICS?.track('fill_start', { site: window.location.hostname, ats: atsConfig.id, custom: atsConfig.custom ? 1 : 0 }); } catch (e) {}

  log(` ATS loop started: ${atsConfig.name}, up to ${MAX_STEPS} steps`);
  if (typeof vitaClearFillReport === 'function') vitaClearFillReport();

  while (isRunning && step < MAX_STEPS) {
    step++;
    updateActivity();

    // Check if done
    if (isATSDone(atsConfig)) {
      log(` ATS application complete after ${step} steps`);
      await recordATSApplication(atsConfig);
      break;
    }

    await wait(1500); // Let dynamic content settle

    // Replay this site's saved manual corrections before any deterministic pass.
    let overrideFilled = 0;
    try {
      const ov = await applySiteOverrides(typeof vitaScanFields === 'function' ? vitaScanFields() : []);
      overrideFilled = ov.filled || 0;
      if (overrideFilled > 0) {
        log(` override replayed ${overrideFilled}`);
        try { window.VITA_ANALYTICS?.track('override_replayed', { site: window.location.hostname, count: overrideFilled }); } catch (e) {}
      }
    } catch (e) {}

    // Board → form assist: on job-board pages the pack knows the "start apply"
    // control. Click once, then continue filling the form that appears.
    if (step === 1 && !continuedRun && typeof findATSApplyButton === 'function') {
      try {
        const applyBtn = findATSApplyButton(atsConfig);
        if (applyBtn) {
          const href = applyBtn.tagName === 'A' ? applyBtn.getAttribute('href') || '' : '';
          if (href && !href.startsWith('#') && !/^javascript:/i.test(href)) {
            // The form is a separate page: this script won't survive the
            // navigation, so arm a one-shot continuation and follow the link
            // in this tab (never a new tab, which would lose the run).
            log(' Apply link opens the form on a new page — continuing there');
            if (typeof vitaPanel !== 'undefined') vitaPanel.status('Opening the application form…');
            await sendToBackground({ type: 'armContinue' });
            location.assign(new URL(href, location.href).href);
            return;
          }
          log(' Board "apply" control found — opening the application form');
          await click(applyBtn);
          await wait(3000);
        }
      } catch (e) {}
    }

    // Same-page Apply click above may have just revealed the form; replay
    // again so corrections land before the rule engine and generic passes.
    try {
      const ov2 = await applySiteOverrides(typeof vitaScanFields === 'function' ? vitaScanFields() : []);
      if (ov2.filled > overrideFilled) {
        overrideFilled = ov2.filled;
        log(` override replayed ${ov2.filled}`);
        try { window.VITA_ANALYTICS?.track('override_replayed', { site: window.location.hostname, count: ov2.filled }); } catch (e) {}
      }
    } catch (e) {}

    try { if (typeof vitaPanel !== 'undefined') vitaPanel.status(`Filling ${atsConfig.name} · step ${step}`, 'info'); } catch (e) {}
    await verifyExperienceDescriptions();

    // Simplify-format rule engine: the platform's full rule (actions, option
    // paths, value maps, repeated sections) runs first. Vita's own passes
    // below then cover anything the rule doesn't.
    let engineFilled = 0;
    const skippedLabels = [];
    if (atsConfig.hasSpec && typeof VitaSimplifyEngine !== 'undefined' && typeof VitaSimplifyProfile !== 'undefined') {
      try {
        if (!simplifySpec) {
          const r = await sendToBackground({ type: 'getSimplifyRule', id: atsConfig.id });
          simplifySpec = r && r.success ? r : { inputSelectors: [], values: {} };
        }
        await Promise.race([docsReady, wait(2500)]);
        const res = await VitaSimplifyEngine.run({
          rule: atsConfig,
          spec: simplifySpec.inputSelectors,
          maps: simplifySpec.values,
          profile: VitaSimplifyProfile.buildSimplifyProfile(profile, simplifySpec.values, docs),
          docs: () => applyDocOverride(docs),
          enabled: (field, keyPath) => VitaSimplifyProfile.simplifyFieldEnabled(keyPath ? keyPath.split(/[.[]/)[0] : field),
          stopped: () => !isRunning,
          skipToken: () => skipFieldSeq,
          onSkipField: (lbl) => {
            if (lbl && !skippedLabels.includes(lbl)) skippedLabels.push(lbl);
            try { if (typeof vitaPanel !== 'undefined' && vitaPanel.isOpen()) vitaPanel.needs(skippedLabels); } catch (e) {}
          },
          state: engineState,
          pace: config.fillPace || 'natural',
          phoneFor: (el) => (typeof pickPhoneFormat === 'function' ? pickPhoneFormat(el, profile) : ''),
        });
        engineFilled = res.filled.length;
        if (engineFilled) log(` Step ${step}: ${atsConfig.name} rules filled ${res.filled.join(', ')}`.substring(0, 200));
        if (res.skipped && res.skipped.length) log(` Step ${step}: skipped ${res.skipped.join(', ')}`.substring(0, 200));
        if (res.failed.length) log(` Step ${step}: rule could not fill ${res.failed.join(', ')}`.substring(0, 200));
        res.kept.forEach(k => log(` ${k === 'coverLetter' ? 'cover letter' : k} field already has a file — keeping yours`));
      } catch (e) { log(` Rule engine error: ${e.message}`); }
    }

    // Fill visible form fields using hardcoded patterns, then by label for
    // anything the site map missed (basic details never depend on AI).
    let filledCount = overrideFilled + engineFilled + fillATSForm(atsConfig, profile, coverLetter);
    if (typeof fillWithGenericFormatPaced === 'function') filledCount += await fillWithGenericFormatPaced(profile, pacePause);
    else {
      if (typeof fillWithGenericFormat === 'function') filledCount += fillWithGenericFormat(profile);
      if (typeof fillCustomDropdownsAsync === 'function') filledCount += await fillCustomDropdownsAsync(document.body, profile);
    }
    // Label pass: every field still empty, read by its label (rules are a speed-up only).
    filledCount += await runLabelPass();
    loopFilledTotal += filledCount;
    zeroFillStreak = filledCount === 0 ? zeroFillStreak + 1 : 0;
    log(` Step ${step}: filled ${filledCount} field${filledCount === 1 ? '' : 's'}`);
    if (zeroFillStreak >= 3) {
      log(' No new fields filled for 3 consecutive steps — stopping loop to avoid spinning');
      break;
    }

    // Multi-entry work/education loops ("Add Another") + skills picker
    if (typeof fillLoopSections === 'function') {
      const loops = await fillLoopSections(profile);
      if (loops.work.filled > 0) log(` Work history: filled ${loops.work.filled} (+${loops.work.added} rows)`);
      if (loops.education.filled > 0) log(` Education: filled ${loops.education.filled} (+${loops.education.added} rows)`);
      loopFilledTotal += loops.work.filled + loops.education.filled;
      try {
        if (loops.work.added > 0) window.VITA_ANALYTICS?.track('loop_rows_added', { site: window.location.hostname, kind: 'work', rows: loops.work.added });
        if (loops.education.added > 0) window.VITA_ANALYTICS?.track('loop_rows_added', { site: window.location.hostname, kind: 'education', rows: loops.education.added });
      } catch (e) {}
    }
    if (typeof fillSkillsPicker === 'function') {
      const added = await fillSkillsPicker(profile);
      if (added > 0) log(` Skills picker: added ${added}`);
    }

    // Resume into the ATS's known input first, then any remaining resume /
    // cover-letter inputs. Inputs that already hold a file are skipped.
    await Promise.race([docsReady, wait(2500)]);
    const resume = applyDocOverride(docs).resume;
    if (resume && (atsConfig.fileInput || atsConfig.fileInputXpath)) {
      const uploaded = uploadResumeToATS(atsConfig, resume.fileBase64,
        resume.name || resume.fileName, resume.mimeType || resume.fileType);
      if (uploaded) log(` Resume uploaded: ${resume.name || resume.fileName}`);
    }
    attachDocsForStep(docs);
    if (/smartrecruiters\.com|myworkdayjobs|workday/i.test(window.location.hostname) && docs.resume && step === 1) {
      for (let w = 0; w < 8; w++) {
        await wait(500);
        const hasText = [...document.querySelectorAll('textarea')].some(t => t.value && t.value.trim() && !t.dataset.vitaDescCleaned);
        if (hasText) break;
      }
    }
    await verifyExperienceDescriptions();

    // Location autocomplete (Lever et al.): pick a suggestion so the hidden
    // location id is set, otherwise the field may not validate on submit.
    await fillLocationAutocomplete(atsConfig);

    // AI for what's left (incl. radios / checkboxes), then rescan for
    // conditional fields revealed by the answers.
    const unfilledFields = collectUnfilledFields();
    try {
      if (typeof showFillProgressBar === 'function') showFillProgressBar(loopFilledTotal, unfilledFields.length, Math.max(1, loopFilledTotal + unfilledFields.length));
    } catch (e) {}
    const rest = await fillRemainingWithRescan(`Step ${step}`);
    loopFilledTotal += rest.filled;

    // EEO fuzzy-decline hard override (runs after AI so prompts can't self-identify)
    const eeoFilled = fillEEODecline(document.body);
    if (eeoFilled > 0) {
      log(` EEO decline-to-answer: filled ${eeoFilled}`);
      try { window.VITA_ANALYTICS?.track('eeo_decline_used', { site: window.location.hostname, count: eeoFilled }); } catch (e) {}
    }

    // Iterative learning: harvest ALL page questions (incl. filled + radios)
    // for full-page review + AI normalize. Runs once per page load.
    await learnPageQuestions();

    await wait(800);

    // Find and click Next or Submit
    const submitBtn = findATSSubmitButton(atsConfig);
    const nextBtn = findATSNextButton(atsConfig);

    if (submitBtn && isSubmitStep(submitBtn)) {
      // CAPTCHA present → never auto-submit. Fill-first handoff: leave the form
      // filled and let the user solve the challenge and submit.
      if (typeof hasCaptchaChallenge === 'function' && hasCaptchaChallenge()) {
        log(' CAPTCHA detected on submit — handing off (form stays filled)');
        try { window.VITA_ANALYTICS?.track('fill_captcha_handoff', { site: window.location.hostname, ats: atsConfig.id }); } catch (e) {}
        markFillFinished();
        await showSubmitReviewBar(atsConfig.name, `${loopFilledTotal + eeoFilled} fields (CAPTCHA — solve & submit yourself)` + lowConfidenceSummary() + regionMismatchNote);
        break;
      }
      // Fill-first policy: user reviews, then decides. Never auto-submit.
      markFillFinished();
      const go = await showSubmitReviewBar(atsConfig.name, `${loopFilledTotal + eeoFilled} fields` + lowConfidenceSummary() + regionMismatchNote);
      awaitingReview = false;
      try {
        window.VITA_ANALYTICS?.track(go ? 'fill_review_submit' : 'fill_review_manual',
          { site: window.location.hostname, ats: atsConfig.id });
      } catch (e) {}
      if (go === 'skip') { log(' User clicked Skip — ending loop (form stays filled)'); break; }
      if (!go) { log(' User chose manual submit — ending loop (form stays filled)'); break; }
      log(' User confirmed — clicking Submit');
      await click(submitBtn);
      await wait(3000);
      if (isATSDone(atsConfig)) {
        await recordATSApplication(atsConfig);
        break;
      }
      // Submit clicked but page did not reach a confirmation state. Re-clicking
      // just spins (captcha / validation / slow server) — stop instead.
      log(' Submit did not complete — stopping loop (check the page for validation or CAPTCHA)');
      break;
    } else if (nextBtn) {
      log(` Clicking Next (step ${step})`);
      await click(nextBtn);
      await wait(2000);
    } else {
      log(' No Next/Submit button found — stopping ATS loop');
      break;
    }
  }

  isRunning = false;
  userExplicitlyClickedStart = false;
  awaitingReview = false;
  try { await chrome.storage.local.set({ isRunning: false }); } catch (e) {}
  try {
    window.VITA_ANALYTICS?.track('fill_complete',
      { site: window.location.hostname, ats: atsConfig.id, custom: atsConfig.custom ? 1 : 0, fieldsFilled: loopFilledTotal, steps: step, ms: Date.now() - loopT0 });
  } catch (e) {}
  try { chrome.runtime.sendMessage({ type: 'botStopped' }); } catch (e) {}
  try { if (typeof vitaPanel !== 'undefined' && vitaPanel.isOpen()) vitaPanel.done(`Done on ${atsConfig.name}: ${loopFilledTotal} fields filled. Check anything left blank.`); } catch (e) {}
  log(' ATS filler loop ended');
}

/** Fill a location autocomplete and click the first suggestion (Lever et al.).
 *  Sets the site's hidden location id so the field validates on submit. */
async function fillLocationAutocomplete(atsConfig) {
  const sel = atsConfig && atsConfig.locationInput;
  if (!sel) return;
  try {
    const input = document.querySelector(sel);
    if (!input || !input.offsetParent) return;
    if (input.dataset.vitaLocDone) return;
    if (!input.value || !input.value.trim()) return;
    input.focus();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(900);
    const dd = document.querySelector(atsConfig.locationDropdown
      || '.dropdown-results a, .dropdown-results li, .dropdown-location');
    if (dd && dd.offsetParent) {
      dd.click();
      input.dataset.vitaLocDone = '1';
      log(` Location autocomplete: selected "${(dd.textContent || '').trim().slice(0, 30)}"`);
    }
  } catch (e) {}
}

// Verify and clean work-experience description textareas (including SmartRecruiters
// resume auto-parse): ensures `* ` bullet on each line, collapses extra spaces,
// strips blank lines, and rejoins wrapped lines.
function _isExperienceDescriptionTextarea(ta) {
  if (!ta || ta.tagName !== 'TEXTAREA') return false;
  if (ta.getAttribute('data-test') === 'experience-description') return true;

  // Workday: data-automation-id="description" inside work experience / employment panel
  const autoId = ta.getAttribute('data-automation-id') || '';
  if (autoId === 'description') return true;
  if (/roleDescription|jobDescription/i.test(ta.id || '')) return true;

  const lbl = (getFieldLabelText(ta, document.body) || '').toLowerCase();
  if (/cover.?letter|why.*(work|role|company)|additional|comment|message|motivation/i.test(lbl) ||
      /coverLetter/i.test(ta.id || '') || /coverLetter/i.test(autoId)) {
    return false;
  }

  // Workday or general container check
  if (ta.closest && ta.closest(
    '[data-automation-id*="workExperience" i], [data-automation-id*="experience" i], ' +
    '[data-automation-id*="employment" i], [aria-labelledby*="Employment" i], ' +
    '[aria-labelledby*="Work-Experience" i], [role="group"][aria-labelledby*="panel" i]'
  )) {
    return /description|responsibilit|summary|duties|achievements/i.test(lbl) || !lbl || autoId === 'description';
  }

  let cur = ta;
  for (let i = 0; i < 5 && cur; i++) {
    const rn = cur.getRootNode ? cur.getRootNode() : null;
    if (rn && rn.host) {
      const h = rn.host;
      if (h.tagName === 'SPL-TEXTAREA') {
        const hl = (h.getAttribute('label') || h.getAttribute('aria-label') || '').toLowerCase();
        if (/description|responsibilit|summary/.test(hl)) {
          if (h.closest && h.closest('oc-experience-entry, [data-test="experience-edit-form"], [class*="experience" i]')) return true;
          if (/^description$/.test(hl)) return true;
        }
      }
      if (h.closest && h.closest('oc-experience-entry, [data-test="experience-edit-form"]')) return true;
      cur = h;
    } else break;
  }
  if (ta.closest && ta.closest('oc-experience-entry, [data-test="experience-edit-form"], [class*="experience" i], [class*="work-history" i]')) {
    return /description|responsibilit|summary|duties|achievements/.test(lbl) || !lbl;
  }
  return false;
}

function _applyVerifiedDescription(ta) {
  if (!ta || typeof vitaFormatBulletDescription !== 'function') return false;
  const raw = ta.value || '';
  if (!raw.trim()) return false;
  const cleaned = vitaFormatBulletDescription(raw);
  if (!cleaned || cleaned === raw) {
    ta.dataset.vitaDescCleaned = cleaned || raw;
    return false;
  }
  if (ta.dataset.vitaDescCleaned === cleaned && raw === cleaned) return false;
  try {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
    if (setter) setter.call(ta, cleaned);
    else ta.value = cleaned;
  } catch (e) { ta.value = cleaned; }
  ta.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  ta.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  ta.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
  ta.dataset.vitaDescCleaned = cleaned;
  ta.dataset.vitaFilled = '1';
  return true;
}

async function verifyExperienceDescriptions() {
  let fixed = 0;
  try {
    const allTa = typeof deepQueryAll === 'function' ? deepQueryAll('textarea') : [...document.querySelectorAll('textarea')];
    for (const ta of allTa) {
      if (typeof isRendered === 'function' ? !isRendered(ta) : !ta.offsetParent) continue;
      if (!_isExperienceDescriptionTextarea(ta)) continue;
      if (_applyVerifiedDescription(ta)) fixed++;
    }
    // SmartRecruiters collapsed auto-parsed experience entries: if an entry has
    // unformatted description preview text, open edit -> clean -> save once.
    if (/smartrecruiters\.com$/i.test(window.location.hostname)) {
      const entries = typeof deepQueryAll === 'function' ? deepQueryAll('oc-experience-entry') : [...document.querySelectorAll('oc-experience-entry')];
      for (const entry of entries) {
        if (entry.dataset.vitaEntryVerified === '1') continue;
        const editForm = entry.querySelector('[data-test="experience-edit-form"]') || (entry.shadowRoot && entry.shadowRoot.querySelector('[data-test="experience-edit-form"]'));
        if (editForm) {
          entry.dataset.vitaEntryVerified = '1';
          continue; // already covered by open textarea pass
        }
        const rawText = (entry.innerText || entry.textContent || '').trim();
        const needsCheck = rawText && (!/^\*\s+/m.test(rawText) || / {2,}|\n\s*\n/.test(rawText));
        if (!needsCheck) { entry.dataset.vitaEntryVerified = '1'; continue; }
        const editBtn = (entry.querySelector('button[data-test="experience-edit"], spl-button[aria-label*="Edit" i], button[aria-label*="Edit" i]')
          || (entry.shadowRoot && entry.shadowRoot.querySelector('button[data-test="experience-edit"], spl-button[aria-label*="Edit" i], button[aria-label*="Edit" i]')));
        if (!editBtn) { entry.dataset.vitaEntryVerified = '1'; continue; }
        editBtn.click();
        await wait(300);
        const innerTas = typeof deepQueryAll === 'function'
          ? deepQueryAll('textarea').filter(t => (t.closest && t.closest('oc-experience-entry') === entry) || entry.contains(t))
          : [...entry.querySelectorAll('textarea')];
        for (const ta of innerTas) {
          if (_applyVerifiedDescription(ta)) fixed++;
        }
        const saveBtn = (entry.querySelector('spl-button[aria-label="Save experience entry"], button[data-test="experience-save"], spl-button[data-test="experience-save"], oc-button[data-test="experience-save"]')
          || (entry.shadowRoot && entry.shadowRoot.querySelector('spl-button[aria-label="Save experience entry"], button[data-test="experience-save"], spl-button[data-test="experience-save"], oc-button[data-test="experience-save"]')));
        if (saveBtn) { saveBtn.click(); await wait(300); }
        entry.dataset.vitaEntryVerified = '1';
      }
    }
    if (fixed > 0) log(` Verified bullet formatting (* ) and spacing on ${fixed} experience description(s)`);
  } catch (e) {}
  return fixed;
}

// ─── Plan A pass order ───────────────────────────────────────────────────────
// Site rules → label pass (every still-empty field, read by its label) → one
// AI call for what's left (radios / checkboxes included) → rescan for
// conditional fields that appear after answers, up to 3 rounds.

/** Label pass over the whole page. Returns the number of fields filled. */
async function runLabelPass() {
  if (typeof vitaLabelPass !== 'function') return 0;
  try {
    const res = await vitaLabelPass({ profile: buildProfileForAI(), bank: config.answerBank || [], pause: pacePause, log });
    if (res.filled) log(` Label pass: filled ${res.filled} field${res.filled === 1 ? '' : 's'}`);
    return res.filled;
  } catch (e) { log(` Label pass error: ${e.message}`); return 0; }
}

function aiFillAvailable() { return !!(aiConfig?.enabled && aiConfig?.provider); }

/**
 * AI on whatever is still empty, then watch for fields revealed by those
 * answers (MutationObserver) and run label pass + AI on them, up to 3 rounds.
 * With AI off, the open questions left are listed in the panel for the user.
 * Returns { filled, remaining }.
 */
async function fillRemainingWithRescan(sectionHint, opts) {
  const skipAI = !!(opts && opts.skipAI);
  let filled = 0;
  let remaining = collectUnfilledFields();
  for (let round = 0; round <= 3 && isRunning; round++) {
    // Every round: label pass first (catches fields revealed by earlier answers).
    filled += await runLabelPass();
    const before = collectUnfilledFields();
    if (before.length && aiFillAvailable() && !skipAI) {
      log(` ${before.length} unfilled field${before.length === 1 ? '' : 's'} — running AI fallback${round ? ` (rescan ${round}/3)` : ''}`);
      try { window.VITA_ANALYTICS?.track('ai_fallback_used', { site: window.location.hostname, fieldsSent: before.length }); } catch (e) {}
      await tryAIAutofillFallback(before, document.body, sectionHint);
    }
    remaining = collectUnfilledFields();
    filled += Math.max(0, before.length - remaining.length);
    if (round === 3 || typeof vitaWaitForNewFields !== 'function') break;
    const appeared = await vitaWaitForNewFields(round === 0 ? 1500 : 1000);
    if (!appeared) break;
    log(` New fields appeared after answers — rescanning (${round + 1}/3)`);
  }
  if ((!aiFillAvailable() || skipAI) && remaining.length) {
    const labels = remaining.filter(f => !f.eeo).sort((a, b) => (b.required ? 1 : 0) - (a.required ? 1 : 0))
      .map(f => f.label).filter(Boolean).slice(0, 12);
    if (labels.length) {
      log(`${skipAI ? 'AI fallback unavailable' : 'AI is off'} — ${labels.length} question${labels.length === 1 ? '' : 's'} left for you: ${labels.slice(0, 4).join(' | ').slice(0, 160)}`);
      try { if (typeof vitaPanel !== 'undefined' && vitaPanel.isOpen()) vitaPanel.needs(labels); } catch (e) {}
    }
  }
  // Debug view: fields filled by site rules / earlier passes appear too.
  try {
    if (typeof vitaScanFields === 'function' && typeof vitaRecordField === 'function') {
      const known = new Set(vitaFillReport().map(r => `${r.label}|${r.type}`));
      vitaScanFields({ withSection: false }).forEach(f => {
        if (f.filled && !known.has(`${(f.label || '').slice(0, 120)}|${f.type}`)) {
          vitaRecordField(f, { key: '', status: 'filled', source: f.el.dataset.vitaFilled ? 'rule' : 'already set' });
        }
      });
    }
    if (typeof vitaPanel !== 'undefined' && vitaPanel.isOpen() && vitaPanel.report) vitaPanel.report(vitaFillReport());
  } catch (e) {}
  return { filled, remaining };
}

/** Collect visible, unfilled fields on the page for the AI: text inputs,
 *  textareas, selects, comboboxes, contenteditables AND radio / checkbox
 *  groups (field-scanner.js). One entry per element or group — never merged
 *  by label text, so repeated labels ("Reference name" ×2) all reach the AI. */
let _vitaFieldSeq = 0;
function collectUnfilledFields(scanned) {
  if (typeof vitaScanFields === 'function') {
    const out = [];
    const fields = scanned || vitaScanFields();
    for (const f of fields) {
      const el = f.el;
      if (f.filled) continue;
      if (el.dataset.vitaSkipped === '1') continue;
      const cmpEls = [el].concat(Array.isArray(f.els) ? f.els : []);
      if (cmpEls.some(x => x && x.dataset && x.dataset.vitaUserEdited === '1')) continue;
      if (el.dataset.vitaFilled && f.type !== 'checkbox') continue;
      if ((parseInt(el.dataset.vitaTries || '0', 10) || 0) >= 3) { el.dataset.vitaSkipped = '1'; continue; }
      const label = cleanScrapedLabelText(f.label || '');
      if (!label && !el.name && !el.id) continue;
      if (!el.dataset.vitaFid) el.dataset.vitaFid = el.id || `vita-f${++_vitaFieldSeq}`;
      let eeo = false;
      try {
        if (typeof VITA_TAXONOMY !== 'undefined' && VITA_TAXONOMY.isEEOQuestion) eeo = !!VITA_TAXONOMY.isEEOQuestion(label);
      } catch (e) {}
      const isDd = f.type === 'select' || f.type === 'combobox';
      const group = f.type === 'radio' || f.type === 'checkbox-group' || f.type === 'checkbox';
      out.push({
        el,
        els: f.els,
        scanType: f.type,
        label: f.type === 'checkbox' && f.statement && f.statement !== label ? `${label} — ${f.statement}`.slice(0, 300) : label,
        help: f.help || undefined,
        id: el.dataset.vitaFid,
        name: el.name || '',
        type: isDd ? 'select' : group ? f.type : (f.type === 'contenteditable' ? 'textarea' : f.type),
        isDropdown: isDd,
        isGroup: group,
        selector: el.id ? `#${CSS.escape(el.id)}` : (el.name && f.type !== 'radio' ? `[name="${CSS.escape(el.name)}"]` : ''),
        section: f.section || '',
        occurrence: Number(f.occurrence) || 1,
        required: !!f.required,
        eeo,
        options: f.type === 'checkbox' ? ['Yes', 'No'] : f.options,
      });
    }
    return out;
  }
  return collectUnfilledFieldsLegacy();
}

/** Pre-scanner collector (fallback when field-scanner.js isn't loaded). */
function collectUnfilledFieldsLegacy() {
  const results = [];
  const seen = new Set();
  const seenEls = new Set();
  const sel = 'input:not([type="hidden"]):not([type="file"]):not([type="submit"])' +
    ':not([type="button"]):not([type="checkbox"]):not([type="radio"]), textarea, select, [role="combobox"], button[aria-haspopup="listbox"]';
  const all = typeof deepQueryAll === 'function' ? deepQueryAll(sel) : [...document.querySelectorAll(sel)];
  all.forEach(el => {
    if (seenEls.has(el)) return;
    seenEls.add(el);
    if (typeof isRendered === 'function' ? !isRendered(el) : !el.offsetParent) return;
    if (el.dataset.vitaFilled || el.dataset.vitaSkipped === '1') return;
    if ((parseInt(el.dataset.vitaTries || '0', 10) || 0) >= 3) { el.dataset.vitaSkipped = '1'; return; }
    // Avoid collecting wrapper [role="combobox"] if its inner <input> is already collected
    if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && el.tagName !== 'SELECT') {
      if (el.querySelector && el.querySelector('input, select')) return;
      const txt = (el.textContent || '').trim().toLowerCase();
      if (txt && !/^(select|choose|--|please select|none)/.test(txt)) return;
    } else if (el.value && el.value.trim()) {
      return;
    }
    const label = getFieldLabelText(el, document.body)
      || (typeof getGenericLabelText === 'function' ? getGenericLabelText(el) : '');
    const key = label || el.name || el.id;
    if (!key || seen.has(key)) return;
    seen.add(key);
    const selector = el.id ? `#${el.id}` : (el.name ? `[name="${CSS.escape(el.name)}"]` : '');
    let section = '';
    try {
      if (typeof findSectionLabel === 'function') section = findSectionLabel(el, '') || '';
    } catch (e) {}
    let eeo = false;
    try {
      if (typeof VITA_TAXONOMY !== 'undefined' && VITA_TAXONOMY.isEEOQuestion) eeo = !!VITA_TAXONOMY.isEEOQuestion(label);
    } catch (e) {}
    const isDd = typeof isDropdownField === 'function' ? isDropdownField(el) : (el.tagName === 'SELECT');
    const entry = {
      el,
      label,
      id: el.id || '',
      name: el.name || '',
      type: isDd ? 'select' : (el.tagName.toLowerCase() === 'select' ? 'select' : (el.type || 'text')),
      isDropdown: isDd,
      selector,
      section: String(section).slice(0, 80),
      required: !!(el.required || el.getAttribute('aria-required') === 'true'),
      eeo,
    };
    if (el.tagName === 'SELECT') {
      entry.options = [...el.options].map(o => o.text.trim()).filter(Boolean);
    } else if (isDd && typeof collectDropdownOptions === 'function') {
      const opts = collectDropdownOptions(el);
      if (opts.length) entry.options = opts.slice(0, 20);
    }
    results.push(entry);
  });
  return results;
}

/** Returns true if the button text indicates final submit (not just Next) */
function isSubmitStep(btn) {
  let text = [btn.textContent, btn.value, btn.getAttribute('title')].filter(Boolean).join(' ');
  // Web-component buttons: the label is slotted from the host, and the
  // wrapper often says what it is (oc-button data-test="footer-submit").
  let node = btn;
  for (let i = 0; i < 3; i++) {
    const host = node.getRootNode && node.getRootNode().host;
    if (!host) break;
    const tagged = host.closest('[data-test], [data-testid]');
    text += ' ' + host.textContent + ' ' + (tagged ? (tagged.getAttribute('data-test') || tagged.getAttribute('data-testid')) : '');
    node = host;
  }
  text = text.toLowerCase();
  return /submit|apply now|send application|finish|complete/i.test(text) && !/next|continue/i.test(text);
}

/** Record completed ATS application in storage */
async function recordATSApplication(atsConfig) {
  const job = {
    id: Date.now(),
    date: new Date().toISOString(),
    title: document.title || 'Unknown Position',
    company: atsConfig.name,
    url: window.location.href,
    ats: atsConfig.id,
    matchScore: currentJobScore,
    resumeUsed: selectedResumeId || null,
  };
  appliedJobs = [...appliedJobs, job];
  appliedCount++;
  await chrome.storage.local.set({ appliedJobs, appliedCount });
  try { chrome.runtime.sendMessage({ type: 'incrementCount' }); } catch (e) {}
  log(` Recorded ATS application: ${job.title}`);
}

/** Use XPath to enumerate all visible, interactable form fields on the page */
function enumerateVisibleFields() {
  if (typeof deepQueryAll === 'function') {
    return deepQueryAll('input:not([type="hidden"]):not([type="file"]):not([type="submit"]):not([type="button"])' +
      ':not([type="reset"]):not([type="image"]):not([type="checkbox"]):not([type="radio"]), textarea, select')
      .filter(el => isRendered(el));
  }
  const xp = document.evaluate(
    '//input[not(@type="hidden") and not(@type="file") and not(@type="submit")' +
    'and not(@type="button") and not(@type="reset") and not(@type="image")' +
    'and not(@type="checkbox") and not(@type="radio")] | //textarea | //select',
    document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null
  );
  const fields = [];
  for (let i = 0; i < xp.snapshotLength; i++) {
    const el = xp.snapshotItem(i);
    if (el.offsetParent) fields.push(el);
  }
  return fields;
}

async function wfRunWholeFormFollowUps(initialRes, knownIds, overrideRes, profile) {
  const exclude = new Set([
    ...((overrideRes && overrideRes.matched) || []),
    ...((overrideRes && overrideRes.skipped) || []),
  ]);
  let totalFilled = 0;
  const allLow = (initialRes && initialRes.lowConfidence ? initialRes.lowConfidence.slice() : []);
  let allAnswers = (initialRes && initialRes.answers ? initialRes.answers.slice() : []);
  let alreadyAnswered = allAnswers.map(a => ({ fieldId: a.fieldId, label: a.label, section: a.section, value: a.value }));
  let stale = false;
  for (let round = 0; round < 2; round++) {
    await wait(600);
    let current = [];
    try { current = typeof vitaScanFields === 'function' ? vitaScanFields() : []; } catch (e) { break; }
    const newIds = new Set();
    for (const f of current) {
      if (!f || !f.el) continue;
      const id = wfEnsureFieldId(f.el);
      if (id && !knownIds.has(id)) newIds.add(id);
    }
    if (!newIds.size) break;
    const sendIds = new Set();
    for (const f of current) {
      if (!f || !f.el) continue;
      const id = wfEnsureFieldId(f.el);
      if (!newIds.has(id)) continue;
      if (f.filled) { knownIds.add(id); continue; }
      const group = [f.el].concat(Array.isArray(f.els) ? f.els : []);
      if (group.some(x => x && x.dataset && x.dataset.vitaUserEdited === '1')) { knownIds.add(id); continue; }
      if (exclude.has(id)) { knownIds.add(id); continue; }
      sendIds.add(id);
    }
    for (const id of newIds) knownIds.add(id);
    if (!sendIds.size) break;
    const res = await runWholeFormAI(current, {
      excludeFieldIds: exclude,
      onlyFieldIds: sendIds,
      alreadyAnswered,
      profile,
      deferLowConfidence: true,
    });
    if (res && res.stale) { stale = true; break; }
    if (!res || res.error) break;
    totalFilled += res.filled || 0;
    if (res.lowConfidence && res.lowConfidence.length) allLow.push(...res.lowConfidence);
    if (res.answers && res.answers.length) {
      allAnswers = allAnswers.concat(res.answers);
      alreadyAnswered = alreadyAnswered.concat(res.answers.map(a => ({
        fieldId: a.fieldId, label: a.label, section: a.section, value: a.value,
      })));
    }
    if (res.empty || !res.answers || !res.answers.length) break;
  }
  if (allLow.length) {
    lastLowConfidence = allLow.slice();
    try { await persistLowConfidence(allLow); } catch (e) {}
    try { if (typeof showLowConfidenceNotice === 'function') showLowConfidenceNotice(allLow); } catch (e) {}
  }
  return { filled: totalFilled, lowConfidence: allLow, answers: allAnswers, stale };
}
function wfMarkCurrentStepObserved() {
  try {
    if (typeof vitaScanFields === 'function') {
      wfLastObservedStepId = wfStepIdFromScanned(vitaScanFields());
    }
  } catch (e) {}
  wfPendingStepRun = false;
}
function wfStepObserverCheck() {
  if (!wfStepObserverEverStarted || wfLoopActive) return;
  if (typeof isConfirmationPage === 'function') {
    try { if (isConfirmationPage()) return; } catch (e) {}
  }
  let fields = [];
  try { fields = typeof vitaScanFields === 'function' ? vitaScanFields() : []; } catch (e) {}
  if (!fields.length) return;
  const stepId = wfStepIdFromScanned(fields);
  if (!wfLastObservedStepId) { wfLastObservedStepId = stepId; return; }
  if (stepId === wfLastObservedStepId) return;
  wfLastObservedStepId = stepId;
  log(' SPA step change detected — running fill on the new step');
  wfLoopActive = true;
  isRunning = true;
  userExplicitlyClickedStart = true;
  awaitingReview = false;
  try { chrome.storage.local.set({ isRunning: true }); } catch (e) {}
  try { chrome.runtime.sendMessage({ type: 'botStarted' }); } catch (e) {}
  Promise.resolve().then(() => runUnknownSiteLoop()).catch(e => {
    wfLoopActive = false;
    log(` SPA step rerun error: ${e.message}`);
  });
}
function wfInstallStepObserver() {
  if (wfStepObserverEverStarted || typeof MutationObserver === 'undefined') return;
  const root = document.body || document.documentElement;
  if (!root) return;
  wfStepObserverEverStarted = true;
  const inVitaUi = (node) => {
    try {
      const el = node && node.nodeType === 1 ? node : (node && node.parentElement);
      return !!(el && el.closest && el.closest('[id^="vita-"], #vita-panel, .vita-panel'));
    } catch (e) { return false; }
  };
  wfStepObserver = new MutationObserver((muts) => {
    let relevant = false;
    for (const m of muts) {
      if (m.type === 'attributes') {
        const name = String(m.attributeName || '');
        if (name.startsWith('data-vita')) continue;
        if (inVitaUi(m.target)) continue;
        relevant = true; break;
      }
      if (m.type === 'childList') {
        if (inVitaUi(m.target)) continue;
        let real = false;
        for (const n of m.addedNodes) {
          if (n.nodeType === 1 || n.nodeType === 3) { real = true; break; }
        }
        if (real) { relevant = true; break; }
      }
    }
    if (!relevant) return;
    if (wfStepObserverTimer) clearTimeout(wfStepObserverTimer);
    wfStepObserverTimer = setTimeout(() => {
      wfStepObserverTimer = null;
      wfStepObserverCheck();
    }, 800);
  });
  wfStepObserver.observe(root, {
    childList: true, subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'aria-expanded', 'aria-selected', 'aria-current', 'disabled', 'role'],
  });
}

/**
 * Multi-step loop for unknown sites.
 * Pass 1: saved custom format + generic label fill.
 * Pass 2: send only remaining unfilled field labels to AI.
 * Shows a live progress bar instead of a manual button.
 */
async function runUnknownSiteLoop() {
  wfLoopActive = true;
  log(' Unknown site: starting multi-step fill');
  if (typeof vitaClearFillReport === 'function') vitaClearFillReport();
  const MAX_STEPS = 15;
  let step = 0;

  let docs = { resume: null, coverLetter: null };
  const docsReady = loadDocsForPage().then(d => { docs = d; }).catch(() => {});
  const loopT0 = Date.now();
  let loopFilledTotal = 0;
  try { window.VITA_ANALYTICS?.track('fill_start', { site: location.hostname, custom: 0 }); } catch (e) {}

  while (isRunning && step < MAX_STEPS) {
    step++;
    updateActivity();
    await wait(1200);

    if (isConfirmationPage()) {
      log(' Confirmation page detected — application complete');
      break;
    }

    const profile = buildProfileForAI();
    const allFields = enumerateVisibleFields();
    const totalFields = allFields.length;

    // Manual overrides replay first: a saved correction for this site wins over
    // a learned custom format, whole-form AI and generic heuristics.
    let overrideRes = { filled: 0, matched: new Set(), skipped: new Set() };
    try {
      const scan0 = typeof vitaScanFields === 'function' ? vitaScanFields() : [];
      overrideRes = await applySiteOverrides(scan0);
      if (overrideRes.filled > 0) {
        log(` override replayed ${overrideRes.filled}`);
        try { window.VITA_ANALYTICS?.track('override_replayed', { site: location.hostname, count: overrideRes.filled }); } catch (e) {}
      }
    } catch (e) { log(` override replay error: ${e.message}`); }

    // Saved custom format (learned / imported) fills what overrides did not.
    let customFilled = 0;
    try {
      const { customFormats = [] } = await chrome.storage.local.get(['customFormats']);
      const saved = findFormatForPage(customFormats, typeof formatKeyForPage === 'function' ? formatKeyForPage() : window.location.hostname);
      if (saved) {
        customFilled = await applyCustomFormat(saved, document.body, profile);
        if (customFilled > 0) {
          log(` Custom format "${saved.name}": ${customFilled} fields (step ${step})`);
          await incrementFormatUseCount(saved.id);
        }
      }
    } catch (e) {}

    let filledThisStep = overrideRes.filled + customFilled;
    const remainingBeforeAI = collectUnfilledFields();
    showFillProgressBar(filledThisStep, remainingBeforeAI.length, Math.max(totalFields, filledThisStep + remainingBeforeAI.length));

    let wholeRes = null;
    let usedWholeForm = false;
    let wholeErrored = false;
    if (remainingBeforeAI.length > 0 && aiFillAvailable()) {
      // Let per-job resume selection settle so the CV text is the right one.
      try { await Promise.race([docsReady, wait(800)]); } catch (e) {}
      updateFillProgressBar(' Running whole-form AI…');
      const scanNow = typeof vitaScanFields === 'function' ? vitaScanFields() : [];
      const knownIds = new Set();
      for (const f of scanNow) if (f && f.el) knownIds.add(wfEnsureFieldId(f.el));
      const excludeIds = new Set([...overrideRes.matched, ...overrideRes.skipped]);
      wholeRes = await runWholeFormAI(scanNow, { excludeFieldIds: excludeIds, profile, deferLowConfidence: true });
      if (wholeRes && wholeRes.stale) {
        log(' Step changed during whole-form AI call — retrying on the new step');
        WF_SESSION.anchor = '';
        WF_SESSION.sentKeys.clear();
        step = Math.max(0, step - 1);
        continue;
      }
      if (wholeRes && !wholeRes.error) {
        usedWholeForm = true;
        filledThisStep += wholeRes.filled || 0;
        const fu = await wfRunWholeFormFollowUps(wholeRes, knownIds, overrideRes, profile);
        filledThisStep += fu.filled || 0;
        if (fu.stale) {
          log(' Step changed during follow-up AI call — retrying on the new step');
          WF_SESSION.anchor = '';
          WF_SESSION.sentKeys.clear();
          step = Math.max(0, step - 1);
          continue;
        }
      } else {
        wholeErrored = true;
        log(' Whole-form AI unavailable — using generic heuristic fallback');
      }
    }

    if (!usedWholeForm && remainingBeforeAI.length > 0) {
      // Fallback path: AI off or whole-form call failed. Deterministic generic
      // patterns and label pass now carry the section-aware / third-party guards.
      const genericFilled = (typeof fillWithGenericFormatPaced === 'function')
        ? await fillWithGenericFormatPaced(profile, pacePause)
        : (typeof fillWithGenericFormat === 'function' ? fillWithGenericFormat(profile) : 0);
      await verifyExperienceDescriptions();
      const labelFilled = await runLabelPass();
      filledThisStep += genericFilled + labelFilled;
      const rest = await fillRemainingWithRescan(`Step ${step}`, { skipAI: wholeErrored });
      filledThisStep += rest.filled || 0;
      if (rest.filled || remainingBeforeAI.length) {
        log(` Pass 2 filled ${rest.filled} more; ${rest.remaining.length} still unfilled`);
      }
    } else if (usedWholeForm) {
      await verifyExperienceDescriptions();
    }
    loopFilledTotal += filledThisStep;

    const remainingAfter = collectUnfilledFields();
    if (filledThisStep || remainingAfter.length) {
      log(` Step ${step}: ${filledThisStep} filled${usedWholeForm ? ' (whole-form AI)' : ''} (${totalFields} total, ${remainingAfter.length} remaining)`);
      showFillProgressBar(filledThisStep, remainingAfter.length, Math.max(totalFields, filledThisStep + remainingAfter.length));
    }

    // EEO fuzzy-decline hard override + loop sections + skills (unknown sites too)
    if (typeof fillLoopSections === 'function') await fillLoopSections(profile);
    if (typeof fillSkillsPicker === 'function') await fillSkillsPicker(profile);
    fillEEODecline(document.body);

    // Iterative learning: harvest ALL page questions (incl. filled + radios)
    // for full-page review + AI normalize. Runs once per page load.
    await learnPageQuestions();

    // Resume + cover letter into visible file inputs (user-attached kept)
    await Promise.race([docsReady, wait(2500)]);
    attachDocsForStep(docs);

    await wait(500);
    wfMarkCurrentStepObserved();

    const submitBtn = (typeof findGenericSubmitButton === 'function') ? findGenericSubmitButton() : null;
    const nextBtn = (typeof findGenericNextButton  === 'function') ? findGenericNextButton()  : null;

    if (submitBtn) {
      // Fill-first policy: user reviews, then decides. Never auto-submit.
      markFillFinished();
      const go = await showSubmitReviewBar(window.location.hostname, 'this application form' + lowConfidenceSummary());
      awaitingReview = false;
      document.getElementById('vita-fill-progress')?.remove();
      try {
        window.VITA_ANALYTICS?.track(go ? 'fill_review_submit' : 'fill_review_manual', { site: window.location.hostname });
      } catch (e) {}
      if (go === 'skip') { log(' User clicked Skip — ending loop (form stays filled)'); break; }
      if (!go) { log(' User chose manual submit — ending loop (form stays filled)'); break; }
      log(` User confirmed — clicking Submit (step ${step})`);
      await click(submitBtn);
      await wait(3000);
      if (isConfirmationPage()) { log(' Application confirmed'); break; }
    } else if (nextBtn) {
      // Unrecognized format: no auto-advance. The user changes pages and clicks
      // the Next/Continue button themselves; the SPA observer catches in-place
      // step changes and fills the next step when it appears.
      log(` Unrecognized format — stopping fill run at step ${step} (no auto-advance). Change pages and click Next yourself.`);
      break;
    } else {
      log(' No Next/Submit found — loop ends at step ' + step);
      break;
    }
  }

  isRunning = false;
  userExplicitlyClickedStart = false;
  awaitingReview = false;
  wfLoopActive = false;
  wfMarkCurrentStepObserved();
  try { await chrome.storage.local.set({ isRunning: false }); } catch (e) {}
  try {
    window.VITA_ANALYTICS?.track('fill_complete',
      { site: location.hostname, custom: 0, fieldsFilled: loopFilledTotal, steps: step, ms: Date.now() - loopT0 });
  } catch (e) {}
  document.getElementById('vita-fill-progress')?.remove();
  try { chrome.runtime.sendMessage({ type: 'botStopped' }); } catch (e) {}
  try { if (typeof vitaPanel !== 'undefined' && vitaPanel.isOpen()) vitaPanel.done(`Done: ${loopFilledTotal} fields filled. Check anything left blank.`); } catch (e) {}
  log(' Unknown-site loop complete');
}

/** Show or update a floating progress bar showing fill status */
function showFillProgressBar(filled, remaining, total) {
  // The floating bar is authoritative: it always renders above panels/overlays.
  const ok = typeof statusColor === 'function' ? statusColor('ok') : '#1e40af';
  const sf = typeof surface === 'function' ? surface() : { bg: '#ffffff', text: '#0f172a', sub: '#475569', border: '#e2e8f0' };
  let bar = document.getElementById('vita-fill-progress');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'vita-fill-progress';
    bar.style.cssText = [
      'position:fixed', 'bottom:24px', 'right:24px', 'z-index:2147483647',
      `background:${sf.bg}`, `color:${sf.text}`, `border:1px solid ${sf.border}`,
      `border-top:3px solid ${ok}`, 'border-radius:10px',
      'padding:10px 16px', 'font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      'box-shadow:0 4px 20px rgba(0,0,0,0.18)', 'min-width:220px',
      'user-select:none',
    ].join(';');
    document.body.appendChild(bar);
    setTimeout(() => bar?.remove(), 60000);
  }

  const pct = total > 0 ? Math.round((filled / total) * 100) : 0;
  bar.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
      <span style="font-size:11px;font-weight:700;letter-spacing:.08em;color:${ok}">VITA · AUTOFILL</span>
      <button data-vita-close style="background:transparent;border:none;color:${sf.sub};cursor:pointer;font-size:15px;padding:0 2px;line-height:1">×</button>
    </div>
    <div style="background:${sf.border};border-radius:4px;height:6px;margin-bottom:8px">
      <div style="background:${ok};height:100%;border-radius:4px;width:${pct}%;transition:width .4s"></div>
    </div>
    <div style="font-size:12px;color:${sf.sub}">
      ${filled} filled · ${remaining} remaining · ${total} total
    </div>
  `;
  bar.querySelector('[data-vita-close]')?.addEventListener('click', () => bar.remove());
}

/** Update just the status text of the progress bar (e.g. during AI pass) */
function updateFillProgressBar(statusText) {
  // Keep the floating bar on top — never route progress away to the panel.
  const txt = String(statusText || '').trim();
  const bar = document.getElementById('vita-fill-progress');
  if (!bar) return;
  const statusEl = bar.querySelector('[data-vita-status]');
  if (statusEl) {
    statusEl.textContent = txt;
  } else {
    const div = document.createElement('div');
    div.dataset.vitaStatus = '1';
    div.style.cssText = 'font-size:11px;opacity:.8;margin-top:4px';
    div.textContent = txt;
    bar.appendChild(div);
  }
}

// Écouter les messages
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  // Handle async operations properly
  (async () => {
    try {
      if (request.action === 'probe') {
        // Lets popup/background pick the frame that actually holds the form.
        try {
          const shown = el => {
            try {
              if (!el || el.disabled) return false;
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
              const l = el.closest('label');
              vis = !!(l && shown(l));
            }
            if (!vis) continue;
            if (el.tagName === 'INPUT' && el.type !== 'radio' && el.type !== 'checkbox' && el.readOnly) continue;
            seen.add(key); fields++;
          }
          let hasSubmit = false;
          try {
            hasSubmit = [...document.querySelectorAll('button, input[type="submit"], [role="button"]')].some(b =>
              shown(b) && /submit|apply|send|finish|complete/i.test((b.textContent || '') + ' ' + (b.value || '') + ' ' + (b.getAttribute('aria-label') || '')));
          } catch (e) {}
          sendResponse({ success: true, fields, hasSubmit, url: location.href, isTop: window === window.top });
        } catch (e) { sendResponse({ success: false, error: e.message }); }
        return;
      }
      if (request.action === 'start') {
        // LinkedIn Easy Apply is off limits, and a LinkedIn rule pack exists, so
        // stop here before any platform detection.
        if (/(^|\.)linkedin\.com$/i.test(location.hostname)) {
          vitaPanel.open();
          vitaPanel.done("Vita doesn't fill LinkedIn Easy Apply. Use Apply on the company's own site, then press Start there.", 'warn');
          sendResponse({ success: true, running: false, message: 'LinkedIn is not supported' });
          return;
        }
        continuedRun = !!request.continued;
        const profileKeys = ['firstName', 'middleName', 'preferredName', 'lastName', 'email', 'phone', 'phoneCountryCode',
          'addressLine1', 'addressLine2', 'city', 'county', 'country', 'state', 'zipCode',
          'currentTitle', 'linkedIn', 'github', 'website',
          'yearsOfExperience', 'expectedSalary',
          'visaSponsorship', 'legallyAuthorized', 'willingToRelocate', 'driversLicense',
          'workRegion', 'visaType', 'visaTypeOther', 'referralSource',
          'workHistory', 'education', 'skills', 'answerBank', 'fillPace', 'vitaPreprodProfileBackup'];
        const syncCfg = await chrome.storage.sync.get(profileKeys);
        const localCfg = await chrome.storage.local.get(profileKeys);
        const backup = localCfg.vitaPreprodProfileBackup || {};
        config = { ...backup, ...localCfg, ...syncCfg };
        if (Array.isArray(localCfg.answerBank) && (!Array.isArray(syncCfg.answerBank) || localCfg.answerBank.length >= syncCfg.answerBank.length)) {
          config.answerBank = localCfg.answerBank;
        }

        // Field-by-field prefs: switched-off fields are blanked at the source.
        if (typeof loadFieldPrefs === 'function') {
          await loadFieldPrefs();
          config = vitaApplyFieldPrefs(config);
        }

        // Charger les compteurs depuis storage
        const local = await chrome.storage.local.get(['appliedCount', 'skippedCount', 'appliedJobs', 'resumeFile', 'resumeFileName', 'resumeFileType']);
        appliedCount = local.appliedCount || 0;
        skippedCount = local.skippedCount || 0;
        appliedJobs = local.appliedJobs || [];

        // Load resume data if available
        resumeFile = local.resumeFile || null;
        resumeFileName = local.resumeFileName || null;
        resumeFileType = local.resumeFileType || null;

        // Load AI config
        const syncData = await chrome.storage.sync.get(['aiConfig']);
        aiConfig = syncData.aiConfig || null;

        if (resumeFile) {
          log(` Resume loaded: ${resumeFileName}`);
        } else {
          log('ℹ No resume uploaded - file upload fields will be skipped');
        }

        log(`Config: ${config.firstName} ${config.lastName}, exp: ${config.yearsOfExperience || 2}`);
        log(`Counters: Applied ${appliedCount}, Skipped ${skippedCount}`);

        // On-page side panel (modules/vita-panel.js)
        try {
          if (typeof vitaPanel !== 'undefined') {
            vitaPanel.open();
            vitaPanel.onStop(async () => {
              isRunning = false;
              userExplicitlyClickedStart = false;
              await chrome.storage.local.set({ isRunning: false });
              vitaPanel.done('Stopped. The form keeps what was filled.', 'err');
              try { chrome.runtime.sendMessage({ type: 'botStopped' }); } catch (e) {}
            });
            if (typeof vitaPanel.onSkip === 'function') {
              vitaPanel.onSkip(() => {
                skipFieldSeq++;
                log(' Skip requested by user');
                try { vitaPanel.activity('Skipping current item…'); } catch (e) {}
              });
            }
          }
        } catch (e) {}

        // SECURITY: Set both protection flags
        awaitingReview = false;
        isRunning = true;
        userExplicitlyClickedStart = true; // CRITICAL: Only set when user clicks Start
        wfResetWholeFormSession();
        wfLoopActive = false;
        try { wfInstallOverrideCapture(); } catch (e) {}

        log(' Bot started by USER');
        log(' Security flags set: isRunning=true, userExplicitlyClickedStart=true');

        // Update storage
        await chrome.storage.local.set({ isRunning: true });

        // Send response before starting main loop
        sendResponse({ success: true, message: 'Bot started' });

        // Notify popup that bot has started
        try {
          chrome.runtime.sendMessage({ type: 'botStarted' });
        } catch (e) {
          // Popup may be closed
        }

        // Route based on detected site type
        const hostname = window.location.hostname;
        try {
          if (typeof loadCustomSiteRules === 'function') await loadCustomSiteRules();
        } catch (e) {}
        const atsConfig = (typeof detectATS === 'function') ? detectATS(hostname) : null;

        if (atsConfig) {
          log(` Detected ATS: ${atsConfig.name} — running ATS filler loop`);
          wfInstallOverrideCapture();
          runATSFillerLoop(atsConfig);
        } else {
          log(` Unknown site (${hostname}) — running whole-form AI fill`);
          wfInstallOverrideCapture();
          wfInstallStepObserver();
          runUnknownSiteLoop();
        }
      } else if (request.action === 'status') {
        sendResponse({ running: isRunning && userExplicitlyClickedStart && !awaitingReview });
      } else if (request.action === 'stop') {
        isRunning = false;
        userExplicitlyClickedStart = false; // Clear security flag
        try { if (typeof vitaPanel !== 'undefined' && vitaPanel.isOpen()) vitaPanel.done('Stopped. The form keeps what was filled.', 'err'); } catch (e) {}
        log(' Bot stopped by user');
        log(' Security flags cleared: isRunning=false, userExplicitlyClickedStart=false');

        // Update storage
        await chrome.storage.local.set({ isRunning: false });

        sendResponse({ success: true, message: 'Bot stopped' });

        // Notify popup that bot has stopped
        try {
          chrome.runtime.sendMessage({ type: 'botStopped' });
        } catch (e) {
          // Popup may be closed
        }
      } else if (request.action === 'capture') {
        // Site template capture mode — no autofill, just snapshot structure.
        try {
          if (typeof loadCustomSiteRules === 'function') await loadCustomSiteRules();
        } catch (e) {}
        if (typeof startCaptureSession === 'function') {
          startCaptureSession();
          sendResponse({ success: true, message: 'Capture session started' });
        } else {
          sendResponse({ success: false, error: 'Capture module not loaded' });
        }
      } else if (request.action === 'exportJobs') {
        // Exporter les jobs en CSV
        sendResponse({ jobs: appliedJobs });
      } else if (request.action === 'resetCounters') {
        appliedCount = 0;
        skippedCount = 0;
        appliedJobs = [];
        await chrome.storage.local.set({ appliedCount: 0, skippedCount: 0, appliedJobs: [] });
        updateAppliedCount();
        updateSkippedCount();
        sendResponse({ success: true, message: 'Counters reset' });
      } else if (request.action === 'clearAppliedJobs') {
        appliedJobs = [];
        await chrome.storage.local.set({ appliedJobs: [] });
        log(' Applied jobs list cleared');
        sendResponse({ success: true, message: 'Applied jobs cleared' });
      } else if (request.action === 'analyzeJD') {
        // One-shot JD analysis: extract JD on this page, score library resumes.
        try {
          if (typeof extractJobDescription !== 'function') {
            sendResponse({ success: false, error: 'JD extractor not loaded — reload and retry.' });
          } else {
            const jd = extractJobDescription() || {};
            const jdText = jd.text || jd.description || '';
            if (!jdText || jdText.trim().length < 50) {
              sendResponse({ success: false, error: 'No job description found on this page.' });
            } else {
              // Same selection rules as Start: selected file, or folder match.
              const ctx = pageJobContext();
              await resolvePerJobDocs(jd.company || ctx.company, jd.title || ctx.title);
              const syncData = await chrome.storage.sync.get(['aiConfig']);
              const cfg = syncData.aiConfig || {};
              if (!cfg.enabled) {
                if (localCVMatch || localCLMatch) {
                  sendResponse({ success: true, bestScore: currentJobScore,
                    resumeName: localCVMatch ? localCVMatch.name : null,
                    allBelowThreshold: false, top: [], localCV: localCVMatch, localCL: localCLMatch });
                } else {
                  sendResponse({ success: false, error: 'No folder match for this job. Enable AI in the dashboard to score your resumes.' });
                }
              } else if (typeof scoreResumesForJob !== 'function') {
                sendResponse({ success: false, error: 'Scorer not loaded — reload and retry.' });
              } else {
                const jdHash = typeof hashJD === 'function' ? hashJD(jdText) : `len${jdText.length}`;
                const result = await scoreResumesForJob(jdText, jdHash, cfg);
                // Scores are shown only; they never change the selected resume.
                if (!localCVMatch) currentJobScore = result.bestScore;
                try {
                  window.VITA_ANALYTICS?.track('score_done', {
                    resumesScored: (result.scores || []).filter(s => !s.fromCache).length,
                    fromCache: (result.scores || []).filter(s => s.fromCache).length,
                  });
                } catch (e) {}
                let labelById = {};
                try {
                  const lib = await chrome.storage.local.get(['resumeLibrary']);
                  for (const r of (lib.resumeLibrary || [])) labelById[r.id] = r.labels || [];
                } catch (e) {}
                const top = (result.scores || []).slice(0, 3).map(s => ({
                  resumeId: s.resumeId, name: s.name || '', score: s.score ?? null,
                  labels: labelById[s.resumeId] || [],
                }));
                sendResponse({ success: true,
                  bestScore: localCVMatch ? localCVMatch.score : result.bestScore,
                  resumeName: localCVMatch ? localCVMatch.name : result.selectedResumeName,
                  allBelowThreshold: localCVMatch ? false : result.allBelowThreshold,
                  top, localCV: localCVMatch, localCL: localCLMatch });
              }
            }
          }
        } catch (e) {
          sendResponse({ success: false, error: e.message });
        }
      }
    } catch (error) {
      log(` Message handler error: ${error.message}`);
      sendResponse({ success: false, error: error.message });
    }
  })();

  // Return true to indicate we will send a response asynchronously
  return true;
});

// SECURITY: Clear ALL running state on page load to prevent auto-start
// Bot will ONLY start when user explicitly clicks "Start" button
(async () => {
  try {
    // CRITICAL: Clear ALL security flags
    isRunning = false;
    userExplicitlyClickedStart = false;

    // PURGE: Clean any residual running state from storage
    await chrome.storage.local.set({ isRunning: false });

    // Load counters and state for display only (don't start bot)
    const state = await chrome.storage.local.get(['appliedCount', 'skippedCount', 'appliedJobs']);
    appliedCount = state.appliedCount || 0;
    skippedCount = state.skippedCount || 0;
    appliedJobs = state.appliedJobs || [];

    console.log('%c BOT STATUS: STOPPED (Waiting for START button)', 'background: #ff9800; color: white; font-weight: bold; padding: 4px 8px; border-radius: 3px;');
    log('ℹ Content script loaded - Bot ready (NOT running)');
    log(' Security initialized: isRunning=false, userExplicitlyClickedStart=false');
    log(` Current stats: Applied ${appliedCount}, Skipped ${skippedCount}`);
    log(' Waiting for user to click START button...');
  } catch (error) {
    log(` Initialization error: ${error.message}`);
  }
})();

} // end window.__vitaContentScript guard
