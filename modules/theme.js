// Shared theme + status palette. Plain script, no dependencies.
// Themes: light / dark via data-theme on documentElement, persisted in sync.
// Status language is text + subtle color only — no emoji, no icons.

(function () {
  if (window.__vitaTheme) return;
  window.__vitaTheme = true;

  // Status colors, mirrored in theme-tokens.css variables.
  const STATUS = {
    light: { ok: '#1e40af', warn: '#b45309', err: '#dc2626', info: '#1e3a8a', fill: '#16a34a', muted: '#64748b' },
    dark: { ok: '#3b82f6', warn: '#fbbf24', err: '#f87171', info: '#93c5fd', fill: '#22c55e', muted: '#94a3b8' },
  };

  const SURFACE = {
    light: { bg: '#ffffff', text: '#0f172a', sub: '#475569', border: '#e2e8f0' },
    dark: { bg: '#0f172a', text: '#e2e8f0', sub: '#94a3b8', border: '#334155' },
  };

  let current = 'light';

  function systemTheme() {
    try {
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch (e) { return 'light'; }
  }

  async function initTheme() {
    try {
      const { theme = '' } = await chrome.storage.sync.get(['theme']);
      current = theme === 'dark' || theme === 'light' ? theme : systemTheme();
    } catch (e) {
      current = systemTheme();
    }
    applyTheme(current, false);
    return current;
  }

  function applyTheme(name, persist = true) {
    current = name === 'dark' ? 'dark' : 'light';
    try { document.documentElement.setAttribute('data-theme', current); } catch (e) {}
    if (persist) {
      try { chrome.storage.sync.set({ theme: current }); } catch (e) {}
    }
    try {
      document.querySelectorAll('[data-theme-label]').forEach(el => {
        el.textContent = current === 'dark' ? 'Light theme' : 'Dark theme';
      });
    } catch (e) {}
    return current;
  }

  async function toggleTheme() {
    return applyTheme(current === 'dark' ? 'light' : 'dark', true);
  }

  function statusColor(kind) {
    return (STATUS[current] || STATUS.light)[kind] || STATUS.light.info;
  }

  function surface() {
    return SURFACE[current] || SURFACE.light;
  }

  // Eyebrow + title header block for injected overlays (replaces emoji headers).
  // kind: ok | warn | err | info
  function overlayHeader(kind, eyebrow, title, subtitle) {
    const c = statusColor(kind);
    const s = surface();
    return `<div style="margin-bottom:14px;border-top:3px solid ${c};padding-top:12px;">
      <p class="eyebrow" style="color:${c};">${eyebrow}</p>
      <h3 style="margin:4px 0 0 0;font-size:16px;color:${s.text};font-weight:700;">${title}</h3>
      ${subtitle ? `<p style="margin:4px 0 0 0;font-size:12px;color:${s.sub};">${subtitle}</p>` : ''}
    </div>`;
  }

  function getTheme() { return current; }

  Object.assign(window, {
    VITA_STATUS: STATUS,
    initTheme, applyTheme, toggleTheme, getTheme, statusColor, surface, overlayHeader,
  });
})();
