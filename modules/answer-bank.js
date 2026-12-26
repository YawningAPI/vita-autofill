// AnswerBank — iterative Q&A store for onboarding + learned questions.
// Plain script. Storage: chrome.storage.sync.answerBank (small, synced).
// Learned queue lives in chrome.storage.local.learnedQueue (unbounded-ish).

(function () {
  if (window.__vitaAnswerBank) return;
  window.__vitaAnswerBank = true;

  // ── Curated first-run checklist (~30, mostly yes/no) ───────────────────────
  const CURATED_QUESTIONS = [
    // Work authorization
    { id: 'legally_authorized', question: 'Are you legally authorized to work in the country you are applying in?', type: 'yes_no', category: 'work_auth', answer: '' },
    { id: 'visa_type', question: 'What is your current visa / work authorization type?', type: 'select', options: ['Citizen', 'Permanent Resident / Green Card', 'H-1B', 'F-1 OPT', 'F-1 STEM OPT', 'L-1', 'TN', 'EAD', 'Other work permit', 'No authorization'], category: 'work_auth', answer: '' },
    { id: 'right_to_work_notes', question: 'Right to work / visa details (used verbatim for "what kind of visa or work permit…" questions)', type: 'text', category: 'work_auth', answer: '' },
    // Sponsorship (disambiguated: now vs future)
    { id: 'sponsorship_now', question: 'Do you require visa sponsorship now?', type: 'yes_no', category: 'sponsorship', answer: '' },
    { id: 'sponsorship_future', question: 'Will you require visa sponsorship in the future?', type: 'yes_no', category: 'sponsorship', answer: '' },
    // Logistics
    { id: 'willing_relocate', question: 'Are you willing to relocate for this role?', type: 'yes_no', category: 'logistics', answer: '' },
    { id: 'relocate_locations', question: 'Which locations would you relocate to? (comma-separated)', type: 'text', category: 'logistics', answer: '' },
    { id: 'remote_only', question: 'Are you looking for remote-only roles?', type: 'yes_no', category: 'logistics', answer: '' },
    { id: 'open_to_hybrid', question: 'Are you open to hybrid / on-site roles?', type: 'yes_no', category: 'logistics', answer: '' },
    { id: 'open_to_contract', question: 'Are you open to contract roles?', type: 'yes_no', category: 'logistics', answer: '' },
    { id: 'open_to_parttime', question: 'Are you open to part-time roles?', type: 'yes_no', category: 'logistics', answer: '' },
    { id: 'start_availability', question: 'When can you start? (e.g. Immediately, 2 weeks notice)', type: 'text', category: 'logistics', answer: '' },
    { id: 'notice_period', question: 'What is your notice period?', type: 'select', options: ['Immediately', '1 week', '2 weeks', '1 month', '2 months', '3+ months'], category: 'logistics', answer: '' },
    { id: 'willing_travel', question: 'Are you willing to travel for work?', type: 'yes_no', category: 'logistics', answer: '' },
    { id: 'travel_percent', question: 'What percentage of travel are you willing to do?', type: 'select', options: ['0%', 'Up to 10%', 'Up to 25%', 'Up to 50%', '75%+'], category: 'logistics', answer: '' },
    { id: 'drivers_license', question: "Do you have a valid driver's license?", type: 'yes_no', category: 'logistics', answer: '' },
    { id: 'reliable_commute', question: 'Do you have reliable transportation / commute to the job location?', type: 'yes_no', category: 'logistics', answer: '' },
    { id: 'security_clearance', question: 'Do you hold an active security clearance?', type: 'yes_no', category: 'logistics', answer: '' },
    { id: 'clearance_level', question: 'If yes, what clearance level?', type: 'select', options: ['None', 'Public Trust', 'Confidential', 'Secret', 'Top Secret', 'TS/SCI'], category: 'logistics', answer: '' },
    { id: 'languages', question: 'Which languages do you speak fluently? (comma-separated)', type: 'text', category: 'logistics', answer: '' },
    { id: 'salary_min', question: 'What is your minimum acceptable annual salary? (number only)', type: 'text', category: 'logistics', answer: '' },
    { id: 'over_18', question: 'Are you 18 or over?', type: 'yes_no', category: 'general', answer: '' },
    { id: 'worked_for_company', question: 'Default answer: have you worked for this employer before?', type: 'yes_no', category: 'general', answer: '' },
    { id: 'referred_by', question: 'Default answer: were you referred by an employee?', type: 'yes_no', category: 'general', answer: '' },
    { id: 'referral_name', question: 'Referral contact name (if any)', type: 'text', category: 'general', answer: '' },
    { id: 'referral_source', question: 'How did you hear about us? (e.g. LinkedIn)', type: 'text', category: 'general', answer: 'LinkedIn' },
    { id: 'noncompete', question: 'Are you bound by a non-compete agreement?', type: 'yes_no', category: 'general', answer: '' },
    { id: 'background_check', question: 'Are you willing to undergo a background check / drug screening?', type: 'yes_no', category: 'general', answer: '' },
    { id: 'overtime', question: 'Are you willing to work overtime / shifts if required?', type: 'yes_no', category: 'general', answer: '' },
    // Voluntary disclosure (EEO) — default is DECLINE sentinel, fuzzy-matched at fill time
    { id: 'eeo_gender', question: 'Voluntary: gender identity', type: 'select', options: ['DECLINE (prefer not to answer)', 'Male', 'Female', 'Non-binary', 'Other'], category: 'eeo', answer: 'DECLINE (prefer not to answer)', eeo: true },
    { id: 'eeo_race', question: 'Voluntary: race / ethnicity', type: 'select', options: ['DECLINE (prefer not to answer)'], category: 'eeo', answer: 'DECLINE (prefer not to answer)', eeo: true },
    { id: 'eeo_veteran', question: 'Voluntary: veteran status', type: 'select', options: ['DECLINE (prefer not to answer)', 'Not a veteran', 'Veteran', 'Active duty'], category: 'eeo', answer: 'DECLINE (prefer not to answer)', eeo: true },
    { id: 'eeo_disability', question: 'Voluntary: disability status', type: 'select', options: ['DECLINE (prefer not to answer)', 'No disability', 'Have a disability'], category: 'eeo', answer: 'DECLINE (prefer not to answer)', eeo: true },
  ];

  const DECLINE_SENTINEL = 'DECLINE';

  function isDeclineAnswer(answer) {
    return /decline|prefer not|don't wish|do not wish/i.test(String(answer || ''));
  }

  // ── Storage CRUD ───────────────────────────────────────────────────────────

  const getAnswerBank = () => vitaLoadBank();
  const saveAnswerBank = bank => vitaSaveBank(bank);

  // Seed on first run. The old flat profile keys are not imported: they mostly
  // hold region presets, not answers the user gave.
  // Blank entries seed needs_review — nothing ever pre-selected.
  async function ensureSeeded() {
    let bank = await getAnswerBank();
    if (bank && bank.length > 0) {
      // Questions added in a later version join the saved ones, unanswered.
      const have = new Set(bank.map(q => q.id));
      const fresh = CURATED_QUESTIONS.filter(q => !have.has(q.id) && !q.answer)
        .map(q => ({ ...q, origin: 'curated', status: 'needs_review', updatedAt: Date.now() }));
      if (fresh.length) { bank = [...bank, ...fresh]; await saveAnswerBank(bank); }
      return bank;
    }
    const seed = CURATED_QUESTIONS.map(q => ({
      ...q,
      origin: "curated",
      status: (q.answer && String(q.answer).trim()) ? "answered" : "needs_review",
      updatedAt: Date.now()
    }));
    await saveAnswerBank(seed);
    try { await chrome.storage.sync.set({ answerBankVersion: BANK_VERSION }); } catch (e) {}
    try { await chrome.storage.local.set({ answerBankVersion: BANK_VERSION }); } catch (e) {}
    return seed;
  }

    // One-time v2 migration: clear untouched-looking baked-in defaults.
  // Only curated-origin, non-EEO entries whose answer still equals the old
  // pre-selected default are reset. Fill behavior is unchanged (Profile
  // fallback chain yields the same values); items just re-enter review.
  const BANK_VERSION = 3;
  const OLD_DEFAULTS = {
    legally_authorized: 'yes', sponsorship_now: 'no', sponsorship_future: 'no',
    willing_relocate: 'yes', remote_only: 'no', open_to_hybrid: 'yes',
    open_to_contract: 'yes', open_to_parttime: 'no', start_availability: 'Immediately',
    notice_period: 'Immediately', willing_travel: 'yes', travel_percent: 'Up to 25%',
    drivers_license: 'yes', reliable_commute: 'yes', security_clearance: 'no',
    clearance_level: 'None', languages: 'English', worked_for_company: 'no',
    referred_by: 'no', noncompete: 'no', background_check: 'yes', overtime: 'yes',
  };

  async function migrateBlankDefaults() {
    try {
      const { answerBankVersion = 1 } = await chrome.storage.sync.get(['answerBankVersion']);
      if (answerBankVersion >= BANK_VERSION) return false;
      let bank = await getAnswerBank();
      if (bank) {
        const kept = typeof vitaWithholdPresets === 'function' ? vitaWithholdPresets(bank) : bank;
        let touched = kept.some((q, i) => q !== bank[i]);
        bank = kept;
        for (const item of answerBankVersion < 2 ? bank : []) {
          if ((item.origin || 'curated') !== 'curated' || item.eeo) continue;
          if (item.id in OLD_DEFAULTS && item.answer === OLD_DEFAULTS[item.id]) {
            item.answer = ''; item.status = 'needs_review'; item.updatedAt = Date.now();
            touched = true;
          }
        }
        if (touched) await saveAnswerBank(bank);
      }
      await chrome.storage.sync.set({ answerBankVersion: BANK_VERSION });
      return true;
    } catch (e) { return false; }
  }

  async function upsertAnswer(entry) {
    const bank = (await getAnswerBank()) || await ensureSeeded();
    const i = bank.findIndex(q => q.id === entry.id);
    const stamped = { ...entry, updatedAt: Date.now() };
    if (i >= 0) bank[i] = { ...bank[i], ...stamped };
    else bank.push(stamped);
    await saveAnswerBank(bank);
    if (entry.answer && String(entry.answer).trim()) {
      try {
        const [lq, lcq] = await Promise.all([getLearnedQueue(), getLowConfQueue()]);
        const qNorm = (entry.question || '').toLowerCase().trim();
        const nextLq = lq.filter(q => q.id !== entry.id && (!qNorm || (q.label || '').toLowerCase().trim() !== qNorm));
        const nextLcq = lcq.filter(q => q.id !== entry.id && (!qNorm || (q.label || '').toLowerCase().trim() !== qNorm));
        if (nextLq.length !== lq.length) await chrome.storage.local.set({ learnedQueue: nextLq });
        if (nextLcq.length !== lcq.length) await chrome.storage.local.set({ lowConfidenceQueue: nextLcq });
      } catch (e) {}
    }
    return bank;
  }

  async function deleteAnswer(id) {
    const bank = (await getAnswerBank()) || [];
    await saveAnswerBank(bank.filter(q => q.id !== id));
  }

  function answerBankValue(bank, id) {
    const e = (bank || []).find(q => q.id === id);
    return e ? (e.answer || '') : '';
  }

  // ── AI question top-up ─────────────────────────────────────────────────────

  async function requestAIQuestions(resumeText, aiConfig) {
    const bank = (await getAnswerBank()) || await ensureSeeded();
    const answered = bank.map(q => ({ question: q.question, category: q.category }));
    return new Promise(resolve => {
      try {
        chrome.runtime.sendMessage(
          { type: 'generateQuestions', resumeText, answeredQuestions: answered, aiConfig },
          response => {
            if (chrome.runtime.lastError || !response?.success) {
              resolve({ success: false, error: chrome.runtime.lastError?.message || response?.error || 'AI unavailable' });
              return;
            }
            resolve({ success: true, questions: response.questions || [] });
          });
      } catch (e) {
        resolve({ success: false, error: e.message });
      }
    });
  }

  async function acceptAIQuestions(questions) {
    const bank = (await getAnswerBank()) || await ensureSeeded();
    const added = addNewQuestions(bank, questions, {});
    await saveAnswerBank(bank);
    return { bank, added };
  }

  // Adds only questions the bank doesn't ask yet, in any wording.
  function addNewQuestions(bank, questions, extra) {
    let added = 0;
    for (const q of (questions || [])) {
      if (!q.question || vitaFindQuestion(q.question, bank, { eeo: true, pending: true })) continue;
      bank.push({ ...q, ...extra, status: 'needs_review', updatedAt: Date.now() });
      added++;
    }
    return added;
  }

  // ── Dynamic gap analysis (ambiguity-driven, not static) ────────────────────
  // Prefills from resume + master first; asks ONLY what's missing/ambiguous.
  async function requestGapAnalysis(resumeText, masterSummary, aiConfig) {
    const bank = (await getAnswerBank()) || await ensureSeeded();
    const queue = await getLearnedQueue();
    const bankAnswers = bank.map(q => ({ id: q.id, question: q.question, answer: q.answer }));
    const learnedLabels = queue.map(q => q.label);
    return new Promise(resolve => {
      try {
        chrome.runtime.sendMessage(
          { type: 'gapAnalysis', resumeText, masterSummary, bankAnswers, learnedLabels, aiConfig },
          response => {
            if (chrome.runtime.lastError || !response?.success) {
              resolve({ success: false, error: chrome.runtime.lastError?.message || response?.error || 'AI unavailable' });
              return;
            }
            resolve({ success: true, prefill: response.prefill || [], questions: response.questions || [] });
          });
      } catch (e) {
        resolve({ success: false, error: e.message });
      }
    });
  }

  // Apply gap result: confidence>=0.9 → answered (origin ai-prefill);
  // 0.6–0.9 → needs_review with evidence; questions deduped into review queue.
  async function applyGapResult(prefill, questions) {
    const bank = (await getAnswerBank()) || await ensureSeeded();
    let applied = 0, queued = 0, addedQ = 0;
    const byId = Object.fromEntries(bank.map(q => [q.id, q]));
    for (const p of (prefill || [])) {
      const target = byId[p.id];
      if (!target || target.answer) continue; // never overwrite user answers
      if (p.confidence >= 0.9) {
        target.answer = p.answer; target.status = 'answered'; target.origin = 'ai-prefill';
        target.updatedAt = Date.now(); applied++;
      } else if (p.confidence >= 0.6) {
        target.answer = p.answer; target.status = 'needs_review'; target.origin = 'ai-prefill';
        target.evidence = p.evidence; target.updatedAt = Date.now(); queued++;
      }
    }
    addedQ = addNewQuestions(bank, questions, { origin: 'ai-gap' });
    await saveAnswerBank(bank);
    return { bank, applied, queued, addedQ };
  }

  // ── Learned queue (local) ──────────────────────────────────────────────────

  function isCorruptQueueItem(item) {
    if (!item) return true;
    const label = String(item.label || item.question || '').trim();
    if (!label || label.length < 3 || label.length > 200) return true;
    if (/no location found|different location|locationloading/i.test(label)) return true;
    return false;
  }

  async function getLearnedQueue() {
    const { learnedQueue = [] } = await chrome.storage.local.get(['learnedQueue']);
    const list = Array.isArray(learnedQueue) ? learnedQueue : [];
    const cleaned = list.filter(q => !isCorruptQueueItem(q));
    if (cleaned.length !== list.length) {
      await chrome.storage.local.set({ learnedQueue: cleaned });
    }
    return cleaned;
  }

  async function promoteLearned(id, answer) {
    const queue = await getLearnedQueue();
    const item = queue.find(q => q.id === id);
    if (!item) return null;
    const bank = (await getAnswerBank()) || await ensureSeeded();
    const normLabel = (item.label || item.question || '').toLowerCase().trim();
    const same = bank.find(q => q.id === id) || (vitaFindQuestion(item.label || item.question, bank, { eeo: !!item.eeo }) || {}).q;
    const ansStr = String(answer || '').trim();
    const promotedEntry = {
      id: ('learned_promoted_' + Date.now().toString(36)),
      question: item.label || item.question || '',
      type: item.type === 'select' ? 'select' : (item.type === 'number' ? 'text' : (item.type || 'text')),
      options: item.options || [],
      category: item.eeo ? 'eeo' : 'general',
      answer: ansStr,
      origin: 'learned',
      hostname: item.hostname,
      status: ansStr ? 'answered' : 'needs_review',
      updatedAt: Date.now(),
    };
    // A question already in the bank keeps its wording and options.
    if (same) {
      Object.assign(same, { answer: same.type === 'yes_no' && /^(yes|no)$/i.test(ansStr) ? ansStr.toLowerCase() : ansStr, status: promotedEntry.status, updatedAt: Date.now() });
      vitaAddWording(same, item.label || item.question);
      vitaDropPending(bank, item.label || item.question);
    } else {
      vitaDropPending(bank, promotedEntry.question);
      bank.push(promotedEntry);
    }
    await saveAnswerBank(bank);
    const nextQueue = queue.filter(q => q.id !== id && (q.label || '').toLowerCase().trim() !== normLabel);
    await chrome.storage.local.set({ learnedQueue: nextQueue });
    return bank;
  }

  async function dismissLearned(id) {
    const queue = await getLearnedQueue();
    await vitaDismissQuestions(queue.filter(q => q.id === id).map(q => q.label));
    await chrome.storage.local.set({ learnedQueue: queue.filter(q => q.id !== id) });
  }

  // ── Low-confidence queue (local) ───────────────────────────────────────────
  // Fields autofill AI answered below confidence threshold: left blank on
  // page, surfaced in Profile & Answers with AI's suggestion attached.
  async function getLowConfQueue() {
    const { lowConfidenceQueue = [] } = await chrome.storage.local.get(['lowConfidenceQueue']);
    const list = Array.isArray(lowConfidenceQueue) ? lowConfidenceQueue : [];
    const cleaned = list.filter(q => !isCorruptQueueItem(q));
    if (cleaned.length !== list.length) {
      await chrome.storage.local.set({ lowConfidenceQueue: cleaned });
    }
    return cleaned;
  }

  async function saveLowConfAnswer(id, answer) {
    const queue = await getLowConfQueue();
    const item = queue.find(q => q.id === id);
    if (!item) return null;
    const bank = (await getAnswerBank()) || await ensureSeeded();
    const hasOptions = Array.isArray(item.options) && item.options.length > 0;
    const normLabel = (item.label || item.question || '').toLowerCase().trim();
    const same = bank.find(q => q.id === id) || (vitaFindQuestion(item.label || item.question, bank, { eeo: !!item.eeo }) || {}).q;
    const ansStr = String(answer || '').trim();
    const entry = {
      id: ('lowconf_' + Date.now().toString(36)),
      question: item.label || item.question || '',
      type: hasOptions ? 'select' : 'text',
      options: hasOptions ? item.options.slice(0, 12) : [],
      category: item.eeo ? 'eeo' : 'general',
      priority: item.eeo ? 'non-priority' : 'required',
      required: !item.eeo,
      answer: ansStr,
      origin: 'lowconf',
      hostname: item.hostname,
      status: ansStr ? 'answered' : 'needs_review',
      updatedAt: Date.now(),
    };
    // A question already in the bank keeps its wording and options.
    if (same) {
      Object.assign(same, { answer: same.type === 'yes_no' && /^(yes|no)$/i.test(ansStr) ? ansStr.toLowerCase() : ansStr, status: entry.status, updatedAt: Date.now() });
      vitaAddWording(same, item.label || item.question);
      vitaDropPending(bank, item.label || item.question);
    } else {
      vitaDropPending(bank, entry.question);
      bank.push(entry);
    }
    await saveAnswerBank(bank);
    const nextQueue = queue.filter(q => q.id !== id && (q.label || '').toLowerCase().trim() !== normLabel);
    await chrome.storage.local.set({ lowConfidenceQueue: nextQueue });
    return bank;
  }

  async function dismissLowConf(id) {
    const queue = await getLowConfQueue();
    await vitaDismissQuestions(queue.filter(q => q.id === id).map(q => q.label));
    await chrome.storage.local.set({ lowConfidenceQueue: queue.filter(q => q.id !== id) });
  }

  /** Fold repeats into the questions already saved. Runs when the page opens. */
  async function tidyQuestions() {
    const bank = await getAnswerBank();
    if (!bank) return null;
    if (vitaDedupeBank(bank)) await saveAnswerBank(bank);
    const queue = await getLearnedQueue();
    const kept = vitaPruneQueue(queue, bank);
    if (kept.length !== queue.length) await chrome.storage.local.set({ learnedQueue: kept });
    return bank;
  }

  /** The user agrees an AI-matched wording asks the same question. */
  async function confirmWording(id, wording) {
    const bank = (await getAnswerBank()) || [];
    const q = bank.find(x => x.id === id);
    if (!q || !(q.pendingAliases || []).includes(wording)) return bank;
    q.pendingAliases = q.pendingAliases.filter(a => a !== wording);
    q.aliases = [...(q.aliases || []), wording];
    await saveAnswerBank(bank);
    return bank;
  }

  /** Undo a merge: the wording becomes a question of its own again. */
  async function splitWording(id, wording) {
    const bank = (await getAnswerBank()) || [];
    const q = bank.find(x => x.id === id);
    if (!q || ![...(q.aliases || []), ...(q.pendingAliases || [])].includes(wording)) return bank;
    q.aliases = (q.aliases || []).filter(a => a !== wording);
    q.pendingAliases = (q.pendingAliases || []).filter(a => a !== wording);
    await saveAnswerBank(bank);
    const queue = await getLearnedQueue();
    queue.push({ id: 'learned_' + Date.now().toString(36) + '_split', label: wording, type: q.type || 'text', options: q.options || [], eeo: !!q.eeo,
      hostname: '', status: 'needs_review', createdAt: Date.now(), keepSeparate: true });
    await chrome.storage.local.set({ learnedQueue: queue });
    return bank;
  }

  // ── Question normalize (AI dedupe + clean) ─────────────────────────────────
  // Runs in the background service worker (loads bank + queue, calls AI,
  // applies the merge). Used by the learn flow, AI-question accept, and gap flow.

  async function requestNormalize({ source, newQuestions, aiConfig }) {
    return new Promise(resolve => {
      try {
        chrome.runtime.sendMessage(
          { type: 'normalizeQuestions', source, newQuestions: newQuestions || [], aiConfig },
          response => {
            if (chrome.runtime.lastError || !response?.success) {
              resolve({ success: false, error: chrome.runtime.lastError?.message || response?.error || 'AI unavailable' });
              return;
            }
            resolve({ success: true, noop: !!response.noop, summary: response.summary || {} });
          });
      } catch (e) {
        resolve({ success: false, error: e.message });
      }
    });
  }

  Object.assign(window, {
    VITA_CURATED_QUESTIONS: CURATED_QUESTIONS,
    VITA_DECLINE_SENTINEL: DECLINE_SENTINEL,
    getAnswerBank, saveAnswerBank, ensureSeeded, upsertAnswer, deleteAnswer,
    answerBankValue, isDeclineAnswer, migrateBlankDefaults,
    requestAIQuestions, acceptAIQuestions,
    requestGapAnalysis, applyGapResult,
    getLearnedQueue, promoteLearned, dismissLearned, tidyQuestions, splitWording, confirmWording,
    getLowConfQueue, saveLowConfAnswer, dismissLowConf,
    requestNormalize,
  });
})();
