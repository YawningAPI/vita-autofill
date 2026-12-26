// One matcher for "is this the same question?", used when a question is seen
// on a form, saved, merged by the AI, and answered. Plain script: runs in
// pages and in the service worker. Needs facts.js at call time.
(function () {
  const g = globalThis;
  if (g.vitaFindQuestion) return;

  const MAX_ALIASES = 12;
  const STOP = new Set(('a an the and or of to in for on at by with your you are is do does did be have has will would ' +
    'can could this that what which please our us we if any as from it its there their them i me my yes no').split(' '));
  function tokens(s) {
    return new Set(String(s || '').toLowerCase().replace(/\([^)]*\)/g, ' ')
      .replace(/\bhow many (?=(years?|months?)\b)/g, ' ') // "how many languages" is not "which languages"
      .replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
      .filter(w => w.length >= 3 && !STOP.has(w)).map(w => w.replace(/(ing|ed|es|s)$/, '')));
  }

  // Words that don't change what is being asked. Any other word found on one
  // side only ("Java" / "Python", "now" / "future") makes it another question.
  const FILLER = tokens('current currently role position job company employer work working professional relevant please select choose enter many much ' +
    'total any country apply applying application applicant legally team here there tell provide give state specify describe need would like best level using');
  const sameWords = (a, b) => [...a].every(w => b.has(w) || FILLER.has(w)) && [...b].every(w => a.has(w) || FILLER.has(w));

  const plain = s => String(s || '').toLowerCase().replace(/[*✱]/g, ' ').replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();
  const NEGATIVE = /\b(not|never|unable|cannot|unwilling|without|except)\b|n['’]t\b/i;
  const FUTURE = /\bfuture\b|\blater\b|\bat any (time|point)\b/i;
  const EEO = [['gender', /\bgender\b|\bsex\b/i], ['race', /\brace\b|\bethnic/i], ['veteran', /\bveteran|\bmilitary\b/i], ['disability', /\bdisabilit|\bdisabled\b/i],
    ['orientation', /\borientation\b/i], ['religion', /\breligio/i], ['trans', /\btransgender\b/i]];
  const eeoTopic = t => EEO.filter(([, re]) => re.test(t)).map(([k]) => k).join();
  const isEeo = q => !!(q && (q.eeo || q.category === 'eeo'));

  /** Differences that always make two wordings separate questions. */
  function facets(text) {
    const t = String(text || ''); // brackets count: "(in the US)" changes the question
    const numbers = t.replace(/\(e\.g\.[^)]*\)/gi, ' ').match(/\d+/g); // except in examples
    return [[...g.vitaCountriesIn(t)].sort().join(), (numbers || []).sort().join(), NEGATIVE.test(t), g.vitaIsAdverseQuestion(t), FUTURE.test(t), eeoTopic(t)].join('|');
  }
  const canMerge = (a, b) => facets(a) === facets(b);

  /** 0–1: how surely two wordings ask the same thing. */
  function score(a, b) {
    if (plain(a) && plain(a) === plain(b)) return 1;
    const x = tokens(a), y = tokens(b);
    if (!x.size || !y.size || !sameWords(x, y) || !canMerge(a, b)) return 0;
    let shared = 0;
    x.forEach(w => { if (y.has(w)) shared++; });
    if (shared < Math.min(2, x.size)) return 0;
    // Dice, or every content word of the shorter question present (≥2 words).
    const cover = shared >= 2 && shared === Math.min(x.size, y.size) ? 0.6 + 0.1 * Math.min(shared, 3) / 3 : 0;
    return Math.max((2 * shared) / (x.size + y.size), cover);
  }

  // pendingAliases were matched by the AI, from text a web page supplied. They
  // stop repeats, but get no answer until the user confirms them.
  const list = v => (Array.isArray(v) ? v : []);
  const confirmed = q => [q.question || q.label, ...list(q.aliases)].filter(Boolean);
  const wordings = q => [...confirmed(q), ...list(q.pendingAliases)];

  /** The saved question that asks what `label` asks, or null: { q, score }.
   *  opts.answered: only answered ones. opts.eeo: include voluntary questions.
   *  opts.pending: also match unconfirmed AI wordings. Only for skipping
   *  repeats, never for reading or saving an answer. */
  function findQuestion(label, saved, opts) {
    const o = opts || {};
    let best = null, top = 0;
    for (const q of saved || []) {
      if (!q || (o.answered && !String(q.answer || '').trim()) || (!o.eeo && isEeo(q))) continue;
      for (const w of o.pending ? wordings(q) : confirmed(q)) {
        const s = score(label, w);
        if (s > top) { top = s; best = q; }
      }
    }
    if (top < 0.6 && o.eeo && eeoTopic(label)) {
      best = (saved || []).find(q => q && /^eeo_/.test(q.id || '') && eeoTopic(q.question) === eeoTopic(label)) || null;
      return best && { q: best, score: 0.6 };
    }
    return top >= 0.6 ? { q: best, score: Math.round(top * 100) / 100 } : null;
  }

  /** Remember another wording of a question, unless it already matches. */
  function addWording(q, text, pending) {
    const t = String(text || '').replace(/\s*[*✱]+\s*$/, '').trim().slice(0, 200);
    if (!t || wordings(q).some(w => score(t, w) >= 0.6)) return false;
    const key = pending ? 'pendingAliases' : 'aliases';
    q[key] = [...list(q[key]), t].slice(-MAX_ALIASES);
    return true;
  }

  /** The user answered this wording directly, so nothing is left to confirm. */
  function dropPending(bank, text) {
    for (const q of bank) if (q.pendingAliases) q.pendingAliases = q.pendingAliases.filter(w => plain(w) !== plain(text));
  }

  // Built-in questions are looked up by id, so they are never merged away.
  const isBuiltIn = q => !/^(nq_|learned|lowconf|gap_|ai)/.test(String(q.id || ''));

  /** Fold `dupe` into `keep` when no answer is lost: 'merged' | 'conflict' | ''. */
  function mergeQuestion(bank, keep, dupe) {
    if (isBuiltIn(dupe) && !isBuiltIn(keep)) [keep, dupe] = [dupe, keep];
    if (keep === dupe || isBuiltIn(dupe) || isEeo(keep) !== isEeo(dupe) || !canMerge(keep.question, dupe.question)) return '';
    const mine = String(keep.answer || '').trim(), theirs = String(dupe.answer || '').trim();
    if (mine && theirs && mine.toLowerCase() !== theirs.toLowerCase()) return 'conflict';
    if (!mine && theirs) {
      const fits = keep.type === 'yes_no' ? /^(yes|no)$/i.test(theirs)
        : keep.type !== 'select' || !(keep.options || []).length || keep.options.includes(theirs);
      if (!fits) return '';
      keep.answer = keep.type === 'yes_no' ? theirs.toLowerCase() : theirs;
      keep.status = dupe.status || 'answered';
    }
    confirmed(dupe).forEach(w => addWording(keep, w));
    list(dupe.pendingAliases).forEach(w => addWording(keep, w, true));
    keep.updatedAt = Date.now();
    bank.splice(bank.indexOf(dupe), 1);
    return 'merged';
  }

  /** A merge only the AI proposes: never moves an answer, wording stays pending. */
  function mergeProposed(bank, keep, dupe) {
    if (isBuiltIn(dupe) || String(dupe.answer || '').trim() || isEeo(keep) !== isEeo(dupe) || !canMerge(keep.question, dupe.question)) return '';
    wordings(dupe).forEach(w => addWording(keep, w, true));
    bank.splice(bank.indexOf(dupe), 1);
    return 'merged';
  }

  /** Merge saved questions that repeat another one. Returns how many went. */
  function dedupeBank(bank) {
    let gone = 0;
    for (const q of bank.slice()) {
      if (isBuiltIn(q) || !bank.includes(q)) continue;
      const hit = findQuestion(q.question, bank.filter(x => x !== q), { eeo: isEeo(q) });
      if (hit && mergeQuestion(bank, hit.q, q) === 'merged') gone++;
    }
    return gone;
  }

  /** Queue items that are not already covered by the bank or by each other. */
  function pruneQueue(queue, bank) {
    const kept = [];
    for (const item of queue || []) {
      if (findQuestion(item.label, bank, { eeo: true, pending: true }) || findQuestion(item.label, kept, { eeo: true })) continue;
      kept.push(item);
    }
    return kept;
  }

  // ── Storage ──────────────────────────────────────────────────────────────
  // Local storage is the main copy; sync holds only 8 KB per item, so a large
  // bank may never reach it and the sync copy goes stale.
  const answered = b => b.filter(q => q && q.answer && String(q.answer).trim()).length;
  async function loadBank() {
    const l = await chrome.storage.local.get(['answerBank', 'answerBankBackup', 'answerBankLastSaved', 'answerBankSyncFailed']);
    let s = {};
    try { s = await chrome.storage.sync.get(['answerBank', 'answerBankSavedAt']); } catch (e) {}
    const has = b => Array.isArray(b) && b.length > 0;
    const local = has(l.answerBank) ? l.answerBank : has(l.answerBankBackup) ? l.answerBankBackup : null;
    const sync = has(s.answerBank) ? s.answerBank : null;
    if (!local || !sync) return local || sync;
    if (s.answerBankSavedAt) return s.answerBankSavedAt > (l.answerBankLastSaved || 0) ? sync : local;
    return l.answerBankSyncFailed || answered(local) >= answered(sync) ? local : sync;
  }
  async function saveBank(bank) {
    if (!Array.isArray(bank)) return;
    const now = Date.now();
    await chrome.storage.local.set({ answerBank: bank, answerBankBackup: bank, answerBankLastSaved: now });
    let failed = false;
    try { await chrome.storage.sync.set({ answerBank: bank, answerBankSavedAt: now }); } catch (e) { failed = true; }
    await chrome.storage.local.set({ answerBankSyncFailed: failed });
  }

  // Dismissed questions stay dismissed when a form asks them again.
  async function dismissQuestions(labels) {
    const { dismissedQuestions = [] } = await chrome.storage.local.get(['dismissedQuestions']);
    const next = dismissedQuestions.concat((labels || []).filter(Boolean).map(l => ({ label: String(l).slice(0, 200) })));
    await chrome.storage.local.set({ dismissedQuestions: next.slice(-300) });
  }

  Object.assign(g, {
    vitaTokens: tokens, vitaFindQuestion: findQuestion, vitaCanMergeQuestions: canMerge, vitaAddWording: addWording, vitaDropPending: dropPending,
    vitaMergeQuestion: mergeQuestion, vitaMergeProposed: mergeProposed, vitaDedupeBank: dedupeBank, vitaPruneQueue: pruneQueue,
    vitaLoadBank: loadBank, vitaSaveBank: saveBank, vitaDismissQuestions: dismissQuestions,
  });
})();
