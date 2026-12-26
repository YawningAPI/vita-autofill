// Service worker — Vita
// All AI API calls live here (content scripts are CORS-blocked from external APIs).

import { callAI, testConnection, getOllamaModels, getGeminiModels, getOpenAIModels, getCustomModels,
  resolveTaskConfig, resolvePrompt, promptVersionHash, validateScoreResponse } from './modules/ai-router.js';
import './modules/facts.js';
import './modules/question-match.js';

// ── Install ───────────────────────────────────────────────────────────────────

const STORAGE_DEFAULTS = {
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
};

// Also fires on every update and developer reload, so only fill in what is
// missing: the user's CVs, keys and history must survive.
chrome.runtime.onInstalled.addListener(async () => {
  const saved = await chrome.storage.local.get(Object.keys(STORAGE_DEFAULTS));
  const missing = Object.fromEntries(Object.entries(STORAGE_DEFAULTS).filter(([k]) => saved[k] === undefined));
  await chrome.storage.local.set({ ...missing, isRunning: false });
});

const simplifyRuleCache = {};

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
// source 'learned' → NEW are learnedQueue items the AI has not settled in two tries.
// other sources → NEW come from the caller (AI suggestions, gap questions).
// Answers are never invented or overwritten; only wording/options/priority merge.
async function handleNormalizeQuestions({ source, newQuestions, aiConfig }) {
  const src = String(source || 'learned');
  let answerBank = await vitaLoadBank();
  if (!Array.isArray(answerBank)) {
    return { success: false, error: 'AnswerBank not initialized — open Profile & Answers once.' };
  }
  let { learnedQueue = [] } = await chrome.storage.local.get(['learnedQueue']);

  let NEW;
  if (src === 'learned') {
    NEW = learnedQueue.filter(q => !q.keepSeparate && (q.tries || 0) < 2).slice(0, 30);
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

  // Likely matches first, in case the list has to be cut to fit the prompt.
  const words = vitaTokens(NEW.map(q => q.label).join(' '));
  const overlap = q => [...vitaTokens(q.question)].filter(w => words.has(w)).length;
  const existing = answerBank.map(q => [overlap(q), q]).sort((a, b) => b[0] - a[0]).slice(0, 150).map(([, q]) => ({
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

  // The user may have saved answers while the AI was working.
  answerBank = (await vitaLoadBank()) || answerBank;
  ({ learnedQueue = [] } = await chrome.storage.local.get(['learnedQueue']));

  const summary = { merged: 0, added: 0, mergedExisting: 0, discarded: 0, conflicts: [] };
  const consumed = new Set();
  const REWRITABLE_ORIGINS = new Set(['learned', 'ai-gap', 'learned-clean', 'ai-suggest', 'lowconf']);
  const stamp = Date.now().toString(36);
  const newById = new Map(NEW.map(q => [String(q.tempId), q]));

  const addQuestion = (question, c, item) => {
    const q = {
      id: 'nq_' + stamp + '_' + summary.added,
      question, type: c.type, options: c.options, category: c.category, priority: c.priority,
      required: c.priority === 'required', answer: '',
      origin: src === 'learned' ? 'learned-clean' : src,
      hostname: (item && item.hostname) || '', status: 'needs_review', updatedAt: Date.now(),
    };
    answerBank.push(q);
    summary.added++;
    return q;
  };

  for (const c of (result.canonical || [])) {
    const items = c.sourceNewIds.map(id => newById.get(String(id))).filter(q => q && q.label && !consumed.has(String(q.tempId)));
    let target = answerBank.find(q => q.id === c.matchesExistingId) || null;
    const found = !target && vitaFindQuestion(c.question, answerBank, { eeo: true, pending: true });
    if (found) target = found.q;
    for (const item of items) {
      consumed.add(String(item.tempId));
      // The AI's match counts only if both ask about the same country, number,
      // time and polarity. Otherwise the question stays separate. The user
      // confirms the wording before it gets the saved answer.
      const eeo = target && !!(target.eeo || target.category === 'eeo');
      if (target && eeo === !!item.eeo && vitaCanMergeQuestions(item.label, target.question)) {
        vitaAddWording(target, item.label, true);
        summary.merged++;
        continue;
      }
      const same = vitaFindQuestion(item.label, answerBank, { eeo: true, pending: true });
      if (same) { summary.merged++; continue; }
      const clean = vitaCanMergeQuestions(item.label, c.question);
      const q = addQuestion(clean ? c.question : item.label, c, item);
      if (clean) { vitaAddWording(q, item.label, true); target = target || q; }
    }
    if (!target) continue;
    // Taken before the AI's wording is applied, so it can't vouch for itself.
    const before = { question: target.question, aliases: [...(target.aliases || [])] };
    // Tidy the wording only while there is no answer that belongs to the old one.
    if (REWRITABLE_ORIGINS.has(target.origin) && !target.answer && c.question && vitaCanMergeQuestions(target.question, c.question)) {
      const old = target.question;
      // A real rewording: earlier wordings have to be confirmed against it.
      if (!vitaFindQuestion(c.question, [{ question: old }], { eeo: true })) {
        target.pendingAliases = [...(target.pendingAliases || []), ...(target.aliases || [])];
        target.aliases = [];
      }
      target.question = c.question;
      vitaAddWording(target, old, true);
    }
    if (target.type === 'select' && !(target.options || []).length && c.options.length) target.options = c.options;
    if (!target.priority) target.priority = c.priority;
    if (target.required === undefined) target.required = c.priority === 'required';
    for (const dupeId of (c.duplicateExistingIds || [])) {
      const dupe = answerBank.find(q => q.id === dupeId);
      if (!dupe || dupe === target || !answerBank.includes(target)) continue;
      const answers = [target.answer, dupe.answer];
      const sure = vitaFindQuestion(dupe.question, [before], { eeo: true });
      const outcome = sure ? vitaMergeQuestion(answerBank, target, dupe) : vitaMergeProposed(answerBank, target, dupe);
      if (outcome === 'merged') summary.mergedExisting++;
      if (outcome === 'conflict') summary.conflicts.push({ question: target.question, answers });
    }
  }
  const discarded = (result.discarded || []).map(d => newById.get(String(d.sourceNewId))).filter(q => q && !consumed.has(String(q.tempId)));
  discarded.forEach(q => consumed.add(String(q.tempId)));
  summary.discarded = discarded.length;
  if (src === 'learned') await vitaDismissQuestions(discarded.map(q => q.label));

  const before = learnedQueue.length;
  const sent = new Set(NEW.map(q => String(q.tempId)));
  learnedQueue = learnedQueue.filter(q => !consumed.has(String(q.id)))
    .map(q => (sent.has(String(q.id)) ? { ...q, tries: (q.tries || 0) + 1 } : q));
  learnedQueue = vitaPruneQueue(learnedQueue, answerBank);

  await vitaSaveBank(answerBank);
  await chrome.storage.local.set({ learnedQueue });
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
