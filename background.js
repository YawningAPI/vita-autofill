// Service worker — Vita v2.0
// All AI API calls live here (content scripts are CORS-blocked from external APIs).

import { callAI, testConnection, getOllamaModels, getGeminiModels, getOpenAIModels, getCustomModels,
  resolveTaskConfig, resolvePrompt, promptVersionHash, validateScoreResponse } from './modules/ai-router.js';

// ── Install ───────────────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({
    isRunning: false,
    appliedCount: 0,
    skippedCount: 0,
    appliedJobs: [],
    onboardingCompleted: false,
    resumeLibrary: [],
    coverLetterLibrary: [],
    scoreCache: {},
    coverLetterCache: {},
    apiKeys: {},
    aiSessionStats: { apiCalls: 0, cacheHits: 0 },
    currentScoringResult: null,
  });
});

// ── Continue after the apply link opens a new page ───────────────────────────
// Injected scripts die when the tab navigates. Job boards like SmartRecruiters
// open the application form as a new page from the "I'm interested" link, so
// the content script arms a one-shot continuation before clicking it; when the
// tab finishes loading the form we re-inject and start again.
// Keep in sync with the injection list in popup.js handleStart().
const CONTENT_SCRIPT_FILES = [
  'modules/analytics.js', 'modules/safe-click.js', 'modules/jd-extractor.js', 'modules/resume-scorer.js',
  'modules/local-folder-source.js', 'modules/cover-letter.js', 'modules/custom-formats.js',
  'modules/theme.js', 'modules/cv-picker.js', 'modules/vita-panel.js', 'modules/field-taxonomy.js', 'modules/answer-bank.js',
  'modules/field-prefs.js', 'modules/ats-patterns.js', 'modules/field-scanner.js', 'modules/site-rules-db.js', 'modules/work-auth.js',
  'modules/ats-simplify.js', 'modules/site-overrides.js',
  'modules/simplify-profile.js', 'modules/simplify-engine.js',
  'modules/site-capture.js', 'modules/loop-filler.js', 'content-simple.js',
];
// Runs in the page's own JS world (React/jQuery internals); see page-bridge.js.
const PAGE_WORLD_FILES = ['modules/page-bridge.js'];
const CONTINUE_WINDOW_MS = 60 * 1000;
const simplifyRuleCache = {};

// ── Frame targeting for iframe-embedded application forms ───────────────────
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

async function vitaPickFrameForTab(tabId) {
  const target = vitaPickTargetFrame(await vitaProbeFrames(tabId));
  const frameId = target ? target.frameId : 0;
  try { await chrome.storage.session.set({ vitaActiveFrame: { tabId, frameId, ts: Date.now() } }); } catch (e) {}
  return frameId;
}

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete') return;
  let pending;
  try { pending = (await chrome.storage.session.get(['vitaContinue'])).vitaContinue; } catch (e) { return; }
  if (!pending || pending.tabId !== tabId) return;
  if (Date.now() - pending.ts > CONTINUE_WINDOW_MS) {
    await chrome.storage.session.remove(['vitaContinue']);
    return;
  }
  // Only continue on the same site (never follow the run onto another origin).
  try {
    if (new URL(tab.url).hostname.split('.').slice(-2).join('.') !== pending.site) return;
  } catch (e) { return; }
  await chrome.storage.session.remove(['vitaContinue']);
  try {
    for (const file of CONTENT_SCRIPT_FILES) {
      try {
        await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: [file] });
      } catch (e) {
        await chrome.scripting.executeScript({ target: { tabId }, files: [file] }).catch(() => {});
      }
    }
    try {
      await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: PAGE_WORLD_FILES, world: 'MAIN' });
    } catch (e) {
      await chrome.scripting.executeScript({ target: { tabId }, files: PAGE_WORLD_FILES, world: 'MAIN' }).catch(() => {});
    }
    await new Promise(r => setTimeout(r, 1200)); // let the form render
    const frameId = await vitaPickFrameForTab(tabId);
    await chrome.tabs.sendMessage(tabId, { action: 'start', continued: true }, { frameId });
  } catch (e) {
    // No access to the new page (e.g. activeTab revoked): ask the user to press
    // Start once more from the popup.
    chrome.action.setBadgeText({ tabId, text: '▶' }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#1e40af' }).catch(() => {});
  }
});

// ── Message router ────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch(err => sendResponse({ success: false, error: err.message }));
  return true; // keep channel open for async response
});

async function handleMessage(message, sender) {
  switch (message.type) {

    case 'scoreResumes':
      return handleScoreResumes(message);

    case 'generateCoverLetter':
      return handleGenerateCoverLetter(message);

    case 'testConnection':
      return handleTestConnection(message);

    case 'getOllamaModels':
      return handleGetOllamaModels(message);

    case 'generateAutofillMapping':
      return handleGenerateAutofillMapping(message);

    case 'generateWholeFormAutofill':
      return handleGenerateWholeFormAutofill(message);

    case 'getGeminiModels':
      return handleGetGeminiModels(message);

    case 'getOpenAIModels':
      return handleGetOpenAIModels(message);

    case 'getCustomModels':
      return handleGetCustomModels(message);

    case 'generateQuestions':
      return handleGenerateQuestions(message);

    case 'parseMaster':
      return handleParseMaster(message);

    case 'tailorResume':
      return handleTailorResume(message);

    case 'parseSiteTemplate':
      return handleParseSiteTemplate(message);

    case 'gapAnalysis':
      return handleGapAnalysis(message);

    case 'normalizeQuestions':
      return handleNormalizeQuestions(message);

    case 'matchDocuments':
      return handleMatchDocuments(message);

    case 'incrementCount': {
      const { appliedCount = 0 } = await chrome.storage.local.get(['appliedCount']);
      await chrome.storage.local.set({ appliedCount: appliedCount + 1 });
      return { success: true };
    }

    case 'incrementSkippedCount': {
      const { skippedCount = 0 } = await chrome.storage.local.get(['skippedCount']);
      await chrome.storage.local.set({ skippedCount: skippedCount + 1 });
      return { success: true };
    }

    case 'setRunning':
      await chrome.storage.local.set({ isRunning: message.value });
      return { success: true };

    case 'getSimplifyRule': {
      // Full per-platform rule + named value maps, loaded on demand (the
      // always-injected index stays small). Cached for the worker's lifetime.
      const id = String(message.id || '').replace(/[^a-z0-9_]/g, '');
      if (!id) return { success: false };
      simplifyRuleCache[id] = simplifyRuleCache[id] || fetch(chrome.runtime.getURL(`rules/simplify/${id}.json`)).then(r => r.json());
      simplifyRuleCache._values = simplifyRuleCache._values || fetch(chrome.runtime.getURL('rules/simplify/_values.json')).then(r => r.json());
      try {
        const [rule, values] = await Promise.all([simplifyRuleCache[id], simplifyRuleCache._values]);
        return { success: true, inputSelectors: rule.inputSelectors, values };
      } catch (e) {
        delete simplifyRuleCache[id];
        return { success: false, error: e.message };
      }
    }

    case 'armContinue': {
      const tabId = sender && sender.tab && sender.tab.id;
      if (tabId == null) return { success: false };
      let site = '';
      try { site = new URL(sender.tab.url).hostname.split('.').slice(-2).join('.'); } catch (e) {}
      await chrome.storage.session.set({ vitaContinue: { tabId, site, ts: Date.now() } });
      return { success: true };
    }

    case 'log': {
      const { vitaLogs = [] } = await chrome.storage.local.get(['vitaLogs']);
      vitaLogs.push({ ts: Date.now(), msg: message.msg || '' });
      if (vitaLogs.length > 300) vitaLogs.splice(0, vitaLogs.length - 300);
      await chrome.storage.local.set({ vitaLogs });
      // Broadcast to popup if open
      chrome.runtime.sendMessage({ type: 'logEntry', ts: Date.now(), msg: message.msg || '' }).catch(() => {});
      return { success: true };
    }

    default:
      return { success: false, error: `Unknown message type: ${message.type}` };
  }
}

// ── AI handlers ───────────────────────────────────────────────────────────────

// Resolve per-task provider credentials + custom prompt override.
function taskCallParams(aiConfig, task) {
  const t = resolveTaskConfig(aiConfig, task);
  const promptKey = { scoring: 'score', autofill: 'autofill', coverLetter: 'cover_letter',
    questions: 'questions', tailor: 'tailor', masterParse: 'masterParse' }[task] || task;
  const customPrompt = aiConfig.prompts && aiConfig.prompts[promptKey] && aiConfig.prompts[promptKey].custom;
  return {
    provider: t.provider,
    model: t.model,
    endpoint: t.endpoint,
    baseURL: aiConfig.customBaseURL || t.endpoint || '',
    preset: aiConfig.customPreset || '',
    customPrompt: (customPrompt && customPrompt.trim()) || undefined,
  };
}

async function apiKeyFor(provider, apiKeys) {
  if (provider === 'ollama') return '';
  if (provider === 'custom') return apiKeys.custom || '';
  return apiKeys[provider] || '';
}

async function handleScoreResumes({ jdText, jdHash, resumes, aiConfig }) {
  const apiKeys = await loadApiKeys();
  const tp = taskCallParams(aiConfig, 'scoring');
  const promptHash = promptVersionHash(resolvePrompt('score', aiConfig));
  const scores = [];

  for (const resume of resumes) {
    const retry = async (nudge) => callAI({
      provider: tp.provider,
      resumeText: resume.textContent,
      jdText,
      apiKey: await apiKeyFor(tp.provider, apiKeys),
      model: tp.model,
      endpoint: tp.endpoint,
      baseURL: tp.baseURL,
      preset: tp.preset,
      customPrompt: nudge ? `${tp.customPrompt || ''}\nRespond with ONLY valid JSON.` : tp.customPrompt,
      task: 'score',
    });
    try {
      let raw;
      try {
        raw = await retry(false);
      } catch (e) {
        // Guardrail: one retry with a JSON-only nudge before giving up.
        raw = await retry(true);
      }
      const checked = validateScoreResponse(raw);
      if (!checked.ok) throw new Error('Model returned malformed score JSON');
      scores.push({ resumeId: resume.id, name: resume.name, promptHash, ...checked.value });
      await incrementStat('apiCalls');
    } catch (e) {
      console.error(`[Vita BG] Scoring error for ${resume.name}:`, e.message);
      scores.push({ resumeId: resume.id, name: resume.name, score: 0, promptHash, error: e.message });
    }
  }

  return { success: true, scores };
}

async function handleGenerateCoverLetter({ jdText, resumeText, aiConfig }) {
  const apiKeys = await loadApiKeys();
  const tp = taskCallParams(aiConfig, 'coverLetter');
  try {
    const result = await callAI({
      provider: tp.provider,
      resumeText,
      jdText,
      apiKey: await apiKeyFor(tp.provider, apiKeys),
      model: tp.model,
      endpoint: tp.endpoint,
      baseURL: tp.baseURL,
      preset: tp.preset,
      customPrompt: tp.customPrompt,
      task: 'cover_letter',
    });
    await incrementStat('apiCalls');
    if (!result || typeof result.content !== 'string' || !result.content.trim()) {
      throw new Error('Model returned an empty cover letter');
    }
    return { success: true, content: result.content };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function handleGenerateQuestions({ resumeText, answeredQuestions, aiConfig }) {
  const apiKeys = await loadApiKeys();
  const tp = taskCallParams(aiConfig, 'questions');
  try {
    const result = await callAI({
      provider: tp.provider,
      resumeText,
      apiKey: await apiKeyFor(tp.provider, apiKeys),
      model: tp.model,
      endpoint: tp.endpoint,
      baseURL: tp.baseURL,
      preset: tp.preset,
      customPrompt: tp.customPrompt,
      task: 'questions',
      answeredQuestions,
      regionSummary: await workRegionSummary(),
    });
    await incrementStat('apiCalls');
    // Guardrail: sanitize + cap AI-suggested questions; nothing auto-answered.
    const clean = (result.questions || []).slice(0, 10).map((q, i) => ({
      id: `ai_${Date.now().toString(36)}_${i}`,
      question: String(q.question || '').slice(0, 300),
      type: ['yes_no', 'select', 'text'].includes(q.type) ? q.type : 'yes_no',
      options: Array.isArray(q.options) ? q.options.map(String).slice(0, 12) : [],
      category: ['work_auth', 'sponsorship', 'logistics', 'eeo', 'general'].includes(q.category) ? q.category : 'general',
      answer: '',
      origin: 'ai',
      status: 'needs_review',
      updatedAt: Date.now(),
    })).filter(q => q.question);
    return { success: true, questions: clean };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function handleParseMaster({ resumeText, aiConfig }) {
  const apiKeys = await loadApiKeys();
  const tp = taskCallParams(aiConfig, 'tailor');
  try {
    const result = await callAI({
      provider: tp.provider,
      resumeText,
      apiKey: await apiKeyFor(tp.provider, apiKeys),
      model: tp.model,
      endpoint: tp.endpoint,
      baseURL: tp.baseURL,
      preset: tp.preset,
      customPrompt: tp.customPrompt,
      task: 'masterParse',
    });
    await incrementStat('apiCalls');
    return { success: true, master: result };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function handleTailorResume({ masterJson, selection, jdText, aiConfig }) {
  const apiKeys = await loadApiKeys();
  const tp = taskCallParams(aiConfig, 'tailor');
  try {
    const result = await callAI({
      provider: tp.provider,
      resumeText: '',
      jdText,
      apiKey: await apiKeyFor(tp.provider, apiKeys),
      model: tp.model,
      endpoint: tp.endpoint,
      baseURL: tp.baseURL,
      preset: tp.preset,
      customPrompt: tp.customPrompt,
      task: 'tailor',
      masterJson,
      selection,
    });
    await incrementStat('apiCalls');
    if (!result || typeof result !== 'object') throw new Error('Model returned malformed tailor JSON');
    return { success: true, tailored: result };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

const SITE_RULE_PROFILE_KEYS = new Set(['firstName', 'lastName', 'email', 'phone', 'city',
  'country', 'state', 'zipCode', 'currentTitle', 'currentCompany', 'linkedIn', 'github', 'website',
  'yearsOfExperience', 'expectedSalary', 'visaSponsorship', 'legallyAuthorized',
  'willingToRelocate', 'driversLicense', 'sponsorshipFuture', 'visaType', 'visaTypeOther',
  'workRegion', 'rightToWorkText', 'referralSource', 'coverLetter']);

async function handleParseSiteTemplate({ template, aiConfig }) {
  const apiKeys = await loadApiKeys();
  const tp = taskCallParams(aiConfig, 'autofill');
  try {
    if (!template || !Array.isArray(template.pages)) throw new Error('Invalid template JSON');
    const result = await callAI({
      provider: tp.provider,
      apiKey: await apiKeyFor(tp.provider, apiKeys),
      model: tp.model,
      endpoint: tp.endpoint,
      baseURL: tp.baseURL,
      preset: tp.preset,
      customPrompt: (aiConfig.prompts && aiConfig.prompts.templateParse && aiConfig.prompts.templateParse.custom) || undefined,
      task: 'templateParse',
      masterJson: template,
    });
    // Guardrail: validate + sanitize the authored rule before persisting.
    const rule = {
      id: String(result.id || ('custom_' + Date.now().toString(36))).toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40),
      name: String(result.name || template.siteName || 'Custom site').slice(0, 60),
      hostSources: Array.isArray(result.hostSources) ? result.hostSources.map(String).slice(0, 5) : [],
      fields: (result.fields || []).filter(f => f && f.selector && SITE_RULE_PROFILE_KEYS.has(f.profileKey))
        .map(f => ({ selector: String(f.selector).slice(0, 300), profileKey: f.profileKey })).slice(0, 80),
      textareaPatterns: (result.textareaPatterns || []).filter(f => f && f.selector && SITE_RULE_PROFILE_KEYS.has(f.profileKey)).slice(0, 10),
      fileInput: String(result.fileInput || 'input[type="file"]').slice(0, 200),
      nextBtn: result.nextBtn ? String(result.nextBtn).slice(0, 300) : null,
      submitBtn: result.submitBtn ? String(result.submitBtn).slice(0, 300) : null,
      doneIndicator: result.doneIndicator ? String(result.doneIndicator).slice(0, 300) : null,
      notes: String(result.notes || '').slice(0, 300),
      fromTemplate: template.siteName || '',
      createdAt: Date.now(),
    };
    if (rule.hostSources.length === 0 || rule.fields.length === 0) {
      throw new Error('AI returned an empty rule (no hosts or fields) — try capturing more steps');
    }
    // Validate host regexes compile
    for (const src of rule.hostSources) new RegExp(src);
    const { customSiteRules = [] } = await chrome.storage.local.get(['customSiteRules']);
    const idx = customSiteRules.findIndex(r => r.id === rule.id);
    if (idx >= 0) customSiteRules[idx] = rule; else customSiteRules.push(rule);
    await chrome.storage.local.set({ customSiteRules });
    await incrementStat('apiCalls');
    return { success: true, rule };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function handleGapAnalysis({ resumeText, masterSummary, bankAnswers, learnedLabels, aiConfig }) {
  const apiKeys = await loadApiKeys();
  const tp = taskCallParams(aiConfig, 'questions');
  try {
    const result = await callAI({
      provider: tp.provider,
      resumeText,
      apiKey: await apiKeyFor(tp.provider, apiKeys),
      model: tp.model,
      endpoint: tp.endpoint,
      baseURL: tp.baseURL,
      preset: tp.preset,
      customPrompt: (aiConfig.prompts && aiConfig.prompts.gapAnalysis && aiConfig.prompts.gapAnalysis.custom) || undefined,
      task: 'gapAnalysis',
      answeredQuestions: bankAnswers,
      masterJson: masterSummary,
      selection: learnedLabels,
      regionSummary: await workRegionSummary(),
    });
    await incrementStat('apiCalls');
    return { success: true, prefill: result.prefill || [], questions: result.questions || [] };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

// ── Question normalize: merge NEW raw questions into the AnswerBank ─────────
// source 'learned' → NEW are learnedQueue items newer than lastNormalizeTs.
// other sources → NEW come from the caller (AI suggestions, gap questions).
// Answers are never invented or overwritten; only wording/options/priority merge.
async function handleNormalizeQuestions({ source, newQuestions, aiConfig }) {
  const src = String(source || 'learned');
  const { answerBank = null } = await chrome.storage.sync.get(['answerBank']);
  if (!Array.isArray(answerBank)) {
    return { success: false, error: 'AnswerBank not initialized — open Profile & Answers once.' };
  }
  let { learnedQueue = [] } = await chrome.storage.local.get(['learnedQueue']);
  const { lastNormalizeTs = 0 } = await chrome.storage.local.get(['lastNormalizeTs']);

  let NEW;
  if (src === 'learned') {
    NEW = learnedQueue.filter(q => (q.createdAt || 0) > lastNormalizeTs).slice(0, 30);
  } else {
    NEW = (Array.isArray(newQuestions) ? newQuestions : []).slice(0, 30).map((q, i) => ({
      tempId: q.tempId || q.id || ('n' + i),
      label: q.label || q.question || '',
      type: q.type || 'text',
      options: Array.isArray(q.options) ? q.options : [],
      required: !!q.required,
      eeo: !!q.eeo,
      hostname: q.hostname || '',
    }));
  }
  if (NEW.length === 0) {
    return { success: true, noop: true, summary: { merged: 0, added: 0, mergedExisting: 0, discarded: 0, conflicts: [] } };
  }
  // Learned items already carry queue ids as identity.
  if (src === 'learned') NEW = NEW.map(q => ({ ...q, tempId: q.id }));

  const existing = answerBank.slice(0, 80).map(q => ({
    id: q.id, question: q.question, type: q.type, category: q.category,
    priority: q.priority, answer: q.answer ? 'answered' : '',
  }));
  const apiKeys = await loadApiKeys();
  const tp = taskCallParams(aiConfig, 'questions');
  let result;
  try {
    result = await callAI({
      provider: tp.provider,
      resumeText: '',
      apiKey: await apiKeyFor(tp.provider, apiKeys),
      model: tp.model,
      endpoint: tp.endpoint,
      baseURL: tp.baseURL,
      preset: tp.preset,
      customPrompt: tp.customPrompt,
      task: 'normalizeQuestions',
      answeredQuestions: existing,
      masterJson: { regionSummary: await workRegionSummary(), newQuestions: NEW.map(q => ({
        tempId: q.tempId, label: q.label, type: q.type,
        options: (q.options || []).slice(0, 12), required: !!q.required,
        eeo: !!q.eeo, hostname: q.hostname || '',
      })) },
    });
    await incrementStat('apiCalls');
  } catch (e) {
    return { success: false, error: e.message };
  }

  const summary = { merged: 0, added: 0, mergedExisting: 0, discarded: 0, conflicts: [] };
  const consumedTempIds = new Set();
  const REWRITABLE_ORIGINS = new Set(['learned', 'ai-gap', 'learned-clean', 'ai-suggest', 'lowconf']);
  const byId = Object.fromEntries(answerBank.map(q => [q.id, q]));
  const stamp = Date.now().toString(36);

  for (const c of (result.canonical || [])) {
    (c.sourceNewIds || []).forEach(id => consumedTempIds.add(String(id)));
    const target = c.matchesExistingId ? byId[c.matchesExistingId] : null;
    if (target) {
      // Merge into existing: canonical wording only for non-curated origins;
      // curated wording is hand-written and stays. Never touch the answer.
      if (REWRITABLE_ORIGINS.has(target.origin) && c.question && target.question !== c.question) {
        target.question = c.question;
      }
      if (target.type === 'select' && (!target.options || !target.options.length) && c.options.length) {
        target.options = c.options;
      }
      if (!target.priority) target.priority = c.priority;
      if (target.required === undefined) target.required = (c.priority === 'required');
      target.updatedAt = Date.now();
      summary.merged++;
    } else {
      const srcItem = NEW.find(q => String(q.tempId) === String((c.sourceNewIds || [])[0]));
      answerBank.push({
        id: 'nq_' + stamp + '_' + summary.added,
        question: c.question,
        type: c.type,
        options: c.options,
        category: c.category,
        priority: c.priority,
        required: c.priority === 'required',
        answer: '',
        origin: src === 'learned' ? 'learned-clean' : src,
        hostname: (srcItem && srcItem.hostname) || '',
        status: 'needs_review',
        updatedAt: Date.now(),
      });
      summary.added++;
    }
    // Existing↔existing duplicates: merge only when safe.
    for (const dupeId of (c.duplicateExistingIds || [])) {
      const dupe = byId[dupeId];
      const keep = target || answerBank.find(q => q.id === c.matchesExistingId);
      if (!dupe || !keep || dupe.id === keep.id) continue;
      const dupeAns = String(dupe.answer || '').trim().toLowerCase();
      const keepAns = String(keep.answer || '').trim().toLowerCase();
      if (!dupeAns) {
        answerBank.splice(answerBank.indexOf(dupe), 1);
        delete byId[dupe.id];
        summary.mergedExisting++;
      } else if (!keepAns) {
        keep.answer = dupe.answer; keep.status = 'answered';
        answerBank.splice(answerBank.indexOf(dupe), 1);
        delete byId[dupe.id];
        summary.mergedExisting++;
      } else if (dupeAns === keepAns) {
        answerBank.splice(answerBank.indexOf(dupe), 1);
        delete byId[dupe.id];
        summary.mergedExisting++;
      } else {
        summary.conflicts.push({ question: keep.question, answers: [keep.answer, dupe.answer] });
      }
    }
  }
  for (const d of (result.discarded || [])) {
    consumedTempIds.add(String(d.sourceNewId));
    summary.discarded++;
  }

  // Consume matched/discarded queue items (learned flow) and drop queue items
  // whose label is now covered by a canonical question (other flows).
  const canonicalLabels = new Set((result.canonical || []).map(c => (c.question || '').toLowerCase()));
  const before = learnedQueue.length;
  learnedQueue = learnedQueue.filter(q => {
    if (consumedTempIds.has(String(q.id))) return false;
    if (src !== 'learned' && q.label && canonicalLabels.has(q.label.toLowerCase())) {
      summary.merged++;
      return false;
    }
    return true;
  });

  await chrome.storage.sync.set({ answerBank });
  await chrome.storage.local.set({ learnedQueue });
  if (src === 'learned') await chrome.storage.local.set({ lastNormalizeTs: Date.now() });
  return { success: true, summary, queueRemoved: before - learnedQueue.length };
}

async function handleMatchDocuments({ company, title, cvFiles, clFiles, aiConfig }) {  const allowCV = new Set(Array.isArray(cvFiles) ? cvFiles : []);
  const allowCL = new Set(Array.isArray(clFiles) ? clFiles : []);
  const cacheKey = 'm_' + promptVersionHash(`${company || ''}::${title || ''}`) + '_' + (allowCV.size + allowCL.size);
  const { matchCache = {} } = await chrome.storage.local.get(['matchCache']);
  if (matchCache[cacheKey] && matchCache[cacheKey].exp > Date.now()) {
    return { success: true, ...matchCache[cacheKey].value, fromCache: true };
  }
  try {
    const apiKeys = await loadApiKeys();
    const tp = taskCallParams(aiConfig, 'autofill'); // cheap routing task; dedicated model override optional
    const result = await callAI({
      provider: tp.provider,
      resumeText: company || '',
      jdText: title || '',
      apiKey: await apiKeyFor(tp.provider, apiKeys),
      model: tp.model,
      endpoint: tp.endpoint,
      baseURL: tp.baseURL,
      preset: tp.preset,
      customPrompt: tp.customPrompt,
      task: 'matchDocs',
      masterJson: { cvFiles: [...allowCV].slice(0, 60), clFiles: [...allowCL].slice(0, 60) },
    });
    await incrementStat('apiCalls');
    // Guardrail: only accept names that actually exist in the libraries.
    const cv = result.cv && allowCV.has(result.cv) ? result.cv : null;
    const cl = result.cl && allowCL.has(result.cl) ? result.cl : null;
    const value = {
      cv, cl,
      cvConfidence: cv ? (result.cvConfidence || 0) : 0,
      clConfidence: cl ? (result.clConfidence || 0) : 0,
    };
    matchCache[cacheKey] = { value, exp: Date.now() + 24 * 60 * 60 * 1000 };
    // Trim cache to ~100 entries.
    const keys = Object.keys(matchCache);
    if (keys.length > 100) {
      keys.sort((a, b) => (matchCache[b].exp || 0) - (matchCache[a].exp || 0));
      keys.slice(100).forEach(k => delete matchCache[k]);
    }
    await chrome.storage.local.set({ matchCache });
    return { success: true, ...value };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function handleGetCustomModels({ apiKey, baseURL, preset }) {
  try {
    const models = await getCustomModels({ apiKey, baseURL, preset });
    return { success: true, models };
  } catch (e) {
    return { success: false, error: e.message, models: [] };
  }
}

async function handleTestConnection({ provider, apiKey, model, endpoint, baseURL, preset }) {
  // For cloud providers: use the provided key (it comes from popup, already decrypted there)
  // For Ollama: no key needed
  try {
    await testConnection({ provider, apiKey: apiKey || '', model, endpoint, baseURL, preset });
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function handleGetOllamaModels({ endpoint }) {
  try {
    const models = await getOllamaModels(endpoint);
    return { success: true, models };
  } catch (e) {
    return { success: false, error: e.message, models: [] };
  }
}

async function handleGenerateWholeFormAutofill({ payload, userProfile, cvText, answerBank, overrides, job, hostname, aiConfig, alreadyAnswered }) {
  const apiKeys = await loadApiKeys();
  const tp = taskCallParams(aiConfig, 'autofill');
  try {
    const safePayload = payload && typeof payload === 'object' ? payload : {};
    const fields = Array.isArray(safePayload.fields) ? safePayload.fields : [];
    if (!fields.length) return { ok: true, success: true, answers: [], truncated: false, chunks: 0, model: tp.model || '' };
    const CHUNK = 60;
    const all = [];
    const prior = (Array.isArray(alreadyAnswered) ? alreadyAnswered : []).map(a => ({ fieldId: a.fieldId, value: a.value }));
    const labelById = new Map(fields.map(f => [f.fieldId, { label: f.label || '', section: f.section || '' }]));
    let truncated = false, chunks = 0;
    const withTimeout = (p, ms) => new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Whole-form AI timed out after ${Math.round(ms / 1000)}s`)), ms);
      p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
    });
    for (let i = 0; i < fields.length; i += CHUNK) {
      const chunk = fields.slice(i, i + CHUNK);
      const already = prior.map(a => {
        const meta = labelById.get(a.fieldId) || {};
        return { fieldId: a.fieldId, label: a.label || meta.label || '', section: a.section || meta.section || '', value: a.value };
      });
      const wholeForm = {
        payload: { ...safePayload, fields: chunk },
        profile: userProfile || {},
        cvText: typeof cvText === 'string' ? cvText : '',
        answerBank: Array.isArray(answerBank) ? answerBank : [],
        overrides: Array.isArray(overrides) ? overrides : [],
        job: job || safePayload.job || {},
        alreadyAnswered: already,
      };
      const result = await withTimeout(callAI({
        provider: tp.provider,
        task: 'autofill_form',
        wholeForm,
        apiKey: await apiKeyFor(tp.provider, apiKeys),
        model: tp.model,
        endpoint: tp.endpoint,
        baseURL: tp.baseURL,
        preset: tp.preset,
        customPrompt: tp.customPrompt,
      }), 60000);
      chunks++;
      truncated = truncated || !!result.truncated;
      for (const a of (result.answers || [])) {
        all.push(a);
        prior.push({ fieldId: a.fieldId, value: a.value });
      }
      await incrementStat('apiCalls');
    }
    return { ok: true, success: true, answers: all, truncated, chunks, model: tp.model || tp.provider || '' };
  } catch (e) {
    return { ok: false, success: false, error: e.message };
  }
}

async function handleGenerateAutofillMapping({ fieldDescriptions, userProfile, answerBank, hostname, extra, aiConfig }) {
  const apiKeys = await loadApiKeys();
  const tp = taskCallParams(aiConfig, 'autofill');
  try {
    const result = await callAI({
      provider: tp.provider,
      task: 'autofill',
      fieldDescriptions,
      userProfile,
      answeredQuestions: Array.isArray(answerBank) ? answerBank.slice(0, 80) : [],
      extra: extra && typeof extra === 'object' ? extra : null,
      apiKey: await apiKeyFor(tp.provider, apiKeys),
      model: tp.model,
      endpoint: tp.endpoint,
      baseURL: tp.baseURL,
      preset: tp.preset,
      customPrompt: tp.customPrompt,
    });
    await incrementStat('apiCalls');
    const mappings = result.mappings || [];
    return {
      success: true,
      mappings,
      format: {
        id: 'fmt_' + Date.now(),
        name: `${hostname} (AI)`,
        hostname,
        fieldMappings: mappings.map(m => ({
          label: m.label,
          selector: m.selector || '',
          profileKey: m.profileKey || null,
          customValue: m.profileKey ? '' : (m.value || ''),
        })),
      },
    };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

async function handleGetGeminiModels({ apiKey }) {
  try {
    const models = await getGeminiModels(apiKey);
    return { success: true, models };
  } catch (e) {
    return { success: false, error: e.message, models: [] };
  }
}

async function handleGetOpenAIModels({ apiKey }) {
  try {
    const models = await getOpenAIModels(apiKey);
    return { success: true, models };
  } catch (e) {
    return { success: false, error: e.message, models: [] };
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

// Company-agnostic region/status line for AI prompts (gap + normalize).
async function workRegionSummary() {
  try {
    const { workRegion = '', visaType = '', visaTypeOther = '' } =
      await chrome.storage.sync.get(['workRegion', 'visaType', 'visaTypeOther']);
    if (!workRegion && !visaType && !visaTypeOther) return '';
    return `workRegion=${workRegion || '?'}, visaType=${visaType || '?'}, ` +
      `visaTypeOther=${visaTypeOther ? String(visaTypeOther).slice(0, 160) : '(none)'}. ` +
      `Use region vocabulary (UK: right to work/authorised/Graduate; US: authorized/H-1B/OPT; CA: eligible/PGWP).`;
  } catch (e) {
    return '';
  }
}

function getModel(aiConfig) {
  // Legacy single-provider lookup (kept for migration fallback).
  const map = {
    openai: aiConfig.openaiModel,
    anthropic: aiConfig.anthropicModel,
    gemini: aiConfig.geminiModel,
    ollama: aiConfig.ollamaModel,
    custom: aiConfig.customModel,
  };
  return map[aiConfig.provider] || '';
}

async function loadApiKeys() {
  // Keys are encrypted in storage. Decrypt here in background context.
  const { apiKeys = {} } = await chrome.storage.local.get(['apiKeys']);
  const result = {};
  for (const [provider, encrypted] of Object.entries(apiKeys)) {
    result[provider] = await decryptApiKey(encrypted);
  }
  return result;
}

// AES-GCM decryption — mirrors crypto-utils.js (duplicated here for service worker context)
// Pre-rebrand (v3.x) salt retained permanently as read fallback; popup-side
// migrateCryptoSalt() re-encrypts entries to the new salt when possible.
const SALT = new TextEncoder().encode('vita-salt-v1');
const OLD_SALT = new TextEncoder().encode('autoapplymax-salt-v1');
async function _deriveKey(salt, tag) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(chrome.runtime.id + (tag || '_VITA_2026')),
    { name: 'PBKDF2' }, false, ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt || SALT, iterations: 100000, hash: 'SHA-256' },
    keyMaterial, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}
async function decryptApiKey(stored) {
  if (!stored) return '';
  const bytes = Uint8Array.from(atob(stored), c => c.charCodeAt(0));
  for (const [salt, tag] of [[SALT, '_VITA_2026'], [OLD_SALT, '_AAM_2026']]) {
    try {
      const key = await _deriveKey(salt, tag);
      const plaintext = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12)
      );
      return new TextDecoder().decode(plaintext);
    } catch { /* try next salt */ }
  }
  return '';
}

async function incrementStat(field) {
  const { aiSessionStats = { apiCalls: 0, cacheHits: 0 } } = await chrome.storage.local.get(['aiSessionStats']);
  aiSessionStats[field] = (aiSessionStats[field] || 0) + 1;
  await chrome.storage.local.set({ aiSessionStats });
}
