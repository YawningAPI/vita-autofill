// Resume scoring orchestrator — runs in content script context.
// Sends scoring requests to background.js (which makes the actual AI API calls).
// Handles caching, threshold checking, and resume selection.

(function () {
  if (window.__vitaResumeScorer) return;
  window.__vitaResumeScorer = true;

  const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

  async function scoreResumesForJob(jdText, jdHash, aiConfig) {
    const { resumeLibrary = [] } = await chrome.storage.local.get(['resumeLibrary']);

    const scorableResumes = resumeLibrary.filter(r => r.textExtractionStatus === 'success');

    if (scorableResumes.length === 0) {
      return buildResult([], resumeLibrary, aiConfig.scoreThreshold || 70);
    }

    // Check cache first
    const { scoreCache = {} } = await chrome.storage.local.get(['scoreCache']);
    const now = Date.now();

    const toScore = [];
    const cachedScores = [];

    // Prompt-versioned cache keys: a custom scoring prompt legitimately
    // changes results, so hash the effective prompt into the key.
    const promptHash = (aiConfig && aiConfig.prompts && aiConfig.prompts.score && aiConfig.prompts.score.custom)
      ? simpleHash(aiConfig.prompts.score.custom) : 'default';

    for (const r of scorableResumes) {
      // Legacy keys (no prompt suffix) still hit for the default prompt.
      const key = promptHash === 'default' ? `${jdHash}_${r.id}` : `${jdHash}_${r.id}_p${promptHash}`;
      const cached = scoreCache[key] || (promptHash === 'default' ? null : scoreCache[`${jdHash}_${r.id}`]);
      if (cached && (now - cached.timestamp) < CACHE_TTL_MS) {
        cachedScores.push({ resumeId: r.id, name: r.name, fromCache: true, ...cached });
      } else {
        toScore.push({ id: r.id, name: r.name, textContent: r.textContent });
      }
    }

    // Fetch uncached scores via background.js
    let freshScores = [];
    if (toScore.length > 0) {
      try {
        const response = await sendToBackground({
          type: 'scoreResumes',
          jdText,
          jdHash,
          resumes: toScore,
          aiConfig,
        });
        if (response?.success) {
          freshScores = response.scores;
          // Persist to cache (prompt-versioned keys)
          for (const s of freshScores) {
            const key = promptHash === 'default' ? `${jdHash}_${s.resumeId}` : `${jdHash}_${s.resumeId}_p${promptHash}`;
            scoreCache[key] = {
              score: s.score,
              matchedKeywords: s.matchedKeywords,
              missingKeywords: s.missingKeywords,
              strengths: s.strengths,
              improvements: s.improvements,
              promptHash,
              timestamp: now,
            };
          }
          // Prune entries older than 7 days
          for (const k of Object.keys(scoreCache)) {
            if ((now - scoreCache[k].timestamp) > 7 * 24 * 60 * 60 * 1000) delete scoreCache[k];
          }
          await chrome.storage.local.set({ scoreCache });
        }
      } catch (e) {
        log(`[Scorer] AI scoring error: ${e.message}`);
      }
    }

    const allScores = [...cachedScores, ...freshScores];

    try {
      window.VITA_ANALYTICS?.track('score_done', {
        resumesScored: freshScores.length, fromCache: cachedScores.length,
      });
    } catch (e) {}

    // Add name for fresh scores from library
    const nameMap = Object.fromEntries(resumeLibrary.map(r => [r.id, r.name]));
    allScores.forEach(s => { if (!s.name) s.name = nameMap[s.resumeId] || 'Unknown'; });

    return buildResult(allScores, resumeLibrary, aiConfig.scoreThreshold || 70);
  }

  function buildResult(scores, library, threshold) {
    const sorted = [...scores].sort((a, b) => b.score - a.score);
    const best = sorted[0] || null;
    const allBelowThreshold = !best || best.score < threshold;

    const defaultResume = library.find(r => r.isDefault) || library[0] || null;
    const selectedResumeId = best?.resumeId || defaultResume?.id || null;
    const selectedResumeName = library.find(r => r.id === selectedResumeId)?.name || '';

    return {
      scores: sorted,
      selectedResumeId,
      selectedResumeName,
      bestScore: best?.score ?? null,
      allBelowThreshold,
      hasScoredResumes: scores.length > 0,
    };
  }

  function sendToBackground(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, response => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
          } else {
            resolve(response);
          }
        });
      } catch (e) {
        reject(e);
      }
    });
  }

  function log(msg) {
    console.log('[Vita]', msg);
  }

  function simpleHash(str) {
    let hash = 2166136261;
    str = String(str || '');
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = (hash * 16777619) >>> 0;
    }
    return hash.toString(16);
  }

  // Expose to content script scope
  window.scoreResumesForJob = scoreResumesForJob;
})();
