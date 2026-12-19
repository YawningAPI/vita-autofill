// Cover letter generation + page-injected panel UI.
// Runs in content script context.

(function () {
  if (window.__vitaCoverLetter) return;
  window.__vitaCoverLetter = true;

  async function generateCoverLetter(jdText, jdHash, selectedResumeId, aiConfig) {
    const { coverLetterCache = {} } = await chrome.storage.local.get(['coverLetterCache']);
    const cacheKey = `${jdHash}_${selectedResumeId}`;
    if (coverLetterCache[cacheKey]) {
      return coverLetterCache[cacheKey].content;
    }

    const { resumeLibrary = [] } = await chrome.storage.local.get(['resumeLibrary']);
    const resume = resumeLibrary.find(r => r.id === selectedResumeId);
    if (!resume || !resume.textContent) return null;

    try {
      const response = await sendToBackground({
        type: 'generateCoverLetter',
        jdText,
        resumeText: resume.textContent,
        aiConfig,
      });

      if (!response?.success) return null;
      const content = response.content;

      coverLetterCache[cacheKey] = { content, resumeId: selectedResumeId, timestamp: Date.now() };
      await chrome.storage.local.set({ coverLetterCache });
      return content;
    } catch (e) {
      log(`[CoverLetter] Generation error: ${e.message}`);
      return null;
    }
  }

  function showCoverLetterPanel(coverLetter, resumeName, score) {
    removeCoverLetterPanel();

    const info = typeof statusColor === 'function' ? statusColor('info') : '#1e3a8a';
    const s = typeof surface === 'function' ? surface() : { bg: '#ffffff', text: '#1e293b', sub: '#475569', border: '#e2e8f0' };
    const head = typeof overlayHeader === 'function'
      ? overlayHeader('info', 'Cover letter', 'Generated cover letter', `Resume: ${escapeHtml(resumeName)}${score !== null ? ` · Match: ${score}%` : ''}`)
      : `<h3>Generated Cover Letter</h3>`;

    const panel = document.createElement('div');
    panel.id = 'vita-cover-letter-panel';
    panel.style.cssText = `
      position: fixed; bottom: 20px; right: 20px; z-index: 99999;
      width: 380px; max-height: 520px;
      background: ${s.bg}; color: ${s.text}; border-radius: 12px;
      box-shadow: 0 8px 32px rgba(0,0,0,0.18);
      border: 1px solid ${s.border}; font-family: -apple-system, sans-serif;
      display: flex; flex-direction: column; overflow: hidden;
    `;

    panel.innerHTML = `
      <div style="padding:14px 14px 0 14px;">
        ${head}
        <div style="text-align:right;margin-top:-6px;">
          <button id="vita-cl-close" style="background:none;border:none;color:${s.sub};cursor:pointer;font-size:18px;line-height:1;" title="Close">×</button>
        </div>
      </div>
      <textarea id="vita-cl-text" style="
        flex:1; margin:0; padding:12px 14px; border:none; resize:none;
        font-size:12px; line-height:1.6; color:${s.text}; background:${s.bg}; outline:none;
        font-family:-apple-system,sans-serif; min-height:240px;
      ">${escapeHtml(coverLetter)}</textarea>
      <div style="padding:10px 14px; display:flex; gap:8px; border-top:1px solid ${s.border};">
        <button id="vita-cl-copy" style="
          flex:1; padding:8px; background:${info}; color:#fff; border:none;
          border-radius:6px; font-size:12px; font-weight:600; cursor:pointer;
        ">Copy to Clipboard</button>
        <button id="vita-cl-dismiss" style="
          padding:8px 12px; background:transparent; color:${s.sub}; border:1px solid ${s.border};
          border-radius:6px; font-size:12px; cursor:pointer;
        ">Dismiss</button>
      </div>
    `;

    document.body.appendChild(panel);

    document.getElementById('vita-cl-close').addEventListener('click', removeCoverLetterPanel);
    document.getElementById('vita-cl-dismiss').addEventListener('click', removeCoverLetterPanel);
    document.getElementById('vita-cl-copy').addEventListener('click', async () => {
      const text = document.getElementById('vita-cl-text').value;
      await navigator.clipboard.writeText(text);
      document.getElementById('vita-cl-copy').textContent = 'Copied';
      setTimeout(() => {
        const btn = document.getElementById('vita-cl-copy');
        if (btn) btn.textContent = 'Copy to Clipboard';
      }, 2000);
    });
  }

  function removeCoverLetterPanel() {
    document.getElementById('vita-cover-letter-panel')?.remove();
  }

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

  function escapeHtml(str) {
    const d = document.createElement('div');
    d.textContent = String(str);
    return d.innerHTML;
  }

  function log(msg) { console.log('[Vita]', msg); }

  window.generateCoverLetter = generateCoverLetter;
  window.showCoverLetterPanel = showCoverLetterPanel;
  window.removeCoverLetterPanel = removeCoverLetterPanel;
})();
