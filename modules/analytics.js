// Opt-out usage analytics via Umami Cloud (free hosted tier). No PII by construction.
// - Default ON, but NOTHING fires until the first-run notice is shown and
//   dismissed (disclosure precedes collection; Chrome consent requirement).
// - One-click opt-out in Settings; disabling purges the local buffer.
// - Events contain COUNTS and site domains only: no URLs, labels, values,
//   resumes, JDs, keys, or free text of any kind. Schema-enforced.
// - Country/per-site breakdowns come from Umami server-side (IP-derived geo).
//   No client-side geo, cookies, or persistent identifiers.
// - MV3-safe: plain fetch() sender, no remote SDK. Host perm required for the
//   Umami endpoint (see manifest.json).
// - Setup: paste your Umami Cloud Website ID below (or in Settings). Until it
//   is set, events buffer locally only and nothing leaves the device.
// - Chrome + Firefox: uses `chrome` with `browser` namespace fallback.
// - Firefox submission also needs browser_specific_settings.gecko
//   data_collection_permissions declared per Extension Workshop docs.

(function () {
  if (window.__vitaAnalytics) return;
  window.__vitaAnalytics = true;

  const ext = (typeof chrome !== 'undefined' && chrome.storage) ? chrome
    : (typeof browser !== 'undefined' && browser.storage ? browser : null);

  // ── Backend config ─────────────────────────────────────────────────────────
  const UMAMI_HOST = 'https://cloud.umami.is';
  const UMAMI_WEBSITE_ID = 'a85e0744-ea5f-4336-bece-678494a65f4e'; // Umami Cloud website "Vita" (domain vita.extension); override via umamiWebsiteId in sync storage

  const MAX_EVENTS = 500;
  const FLUSH_BATCH = 20;

  // Allowed event names + allowed numeric/string-enum fields. Anything else is dropped.
  const EVENT_SCHEMA = {
    fill_start: ['site', 'ats', 'custom'],
    fill_complete: ['site', 'ats', 'custom', 'fieldsFilled', 'steps', 'ms'],
    fill_review_submit: ['site', 'ats'],
    fill_review_manual: ['site', 'ats'],
    ai_fallback_used: ['site', 'fieldsSent'],
    loop_rows_added: ['site', 'kind', 'rows'],
    eeo_decline_used: ['site', 'count'],
    score_done: ['resumesScored', 'fromCache'],
    template_captured: ['site', 'pages', 'fields'],
    rule_parsed: ['site', 'fields'],
    fill_captcha_handoff: ['site', 'ats'],
    docs_matched: ['site', 'cvScore', 'clMatched', 'usedDefault'],
    upload_kept_user_file: ['site', 'count'],
    folder_sync: ['cvAdded', 'cvRemoved', 'clAdded', 'clRemoved'],
    field_prefs_changed: ['fieldsOff', 'aliases'],
  };

  function registrableDomain(hostname) {
    const h = String(hostname || '').toLowerCase();
    const parts = h.split('.').filter(Boolean);
    if (parts.length <= 2) return h;
    const last2 = parts.slice(-2).join('.');
    if (/^(co|com|org|net|gov|ac|edu|ne)\.[a-z]{2}$/.test(last2) && parts.length > 2) {
      return parts.slice(-3).join('.');
    }
    return last2;
  }

  // On-device coarse region (fallback for the local summary view only;
  // authoritative geo comes from Umami server-side). No network, no IP.
  function coarseRegion() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      const locale = (typeof navigator !== 'undefined' && navigator.language) || '';
      const m = locale.match(/[-_]([A-Za-z]{2})(?:[-_]|$)/);
      const regionGuess = m ? m[1].toUpperCase() : '';
      return { tz, locale, regionGuess };
    } catch (e) {
      return { tz: '', locale: '', regionGuess: '' };
    }
  }

  async function backendConfig() {
    let websiteId = UMAMI_WEBSITE_ID;
    let host = UMAMI_HOST;
    try {
      const s = await ext.storage.sync.get(['umamiWebsiteId', 'umamiHost']);
      if (s.umamiWebsiteId) websiteId = s.umamiWebsiteId;
      if (s.umamiHost) host = s.umamiHost; // self-hosted Umami later
    } catch (e) {}
    return { websiteId, host };
  }

  // Notice gate: no collection before the first-run notice is dismissed.
  async function noticeSeen() {
    try {
      if (!ext) return false;
      const { analyticsNoticeSeen = false } = await ext.storage.sync.get(['analyticsNoticeSeen']);
      return !!analyticsNoticeSeen;
    } catch (e) { return false; }
  }

  async function markNoticeSeen() {
    try { if (ext) await ext.storage.sync.set({ analyticsNoticeSeen: true }); } catch (e) {}
  }

  async function isEnabled() {
    try {
      if (!ext) return false;
      if (!(await noticeSeen())) return false;
      const { analyticsOptIn = true } = await ext.storage.sync.get(['analyticsOptIn']);
      return analyticsOptIn !== false; // default ON (opt-out)
    } catch (e) { return false; }
  }

  async function setEnabled(on) {
    if (!ext) return;
    await ext.storage.sync.set({ analyticsOptIn: !!on });
    if (!on) {
      // Disabling purges all locally held analytics.
      await ext.storage.local.remove(['analyticsEvents', 'analyticsUsage']);
    }
  }

  function sanitize(ev, data) {
    const allowed = EVENT_SCHEMA[ev];
    if (!allowed) return null;
    const out = { t: Date.now(), ev };
    for (const k of allowed) {
      const v = data[k];
      if (v === undefined || v === null) continue;
      if (k === 'site') out.site = registrableDomain(v);
      else if (k === 'ats') out.ats = String(v).slice(0, 40);
      else if (k === 'kind') out.kind = String(v).slice(0, 20);
      else if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(v);
      // strings other than site/ats/kind are dropped (no free text, no PII)
    }
    return out;
  }

  function toUmamiPayload(clean, websiteId) {
    // Synthetic path carries the ATS id (no real URLs ever leave the device).
    const url = '/' + (clean.ats || 'generic');
    const eventData = {};
    for (const [k, v] of Object.entries(clean)) {
      if (k === 't' || k === 'ev' || k === 'site' || k === 'ats') continue;
      if (typeof v === 'number') eventData[k] = v;
    }
    return {
      type: 'event',
      payload: {
        website: websiteId,
        hostname: clean.site || '(unknown)',
        url,
        event_name: clean.ev,
        event_data: eventData,
      },
    };
  }

  let flushInFlight = false;

  async function flushQueue() {
    if (flushInFlight || !ext) return;
    const { websiteId, host } = await backendConfig();
    if (!websiteId) return; // local-only mode until Website ID is configured
    const { analyticsEvents = [] } = await ext.storage.local.get(['analyticsEvents']);
    if (analyticsEvents.length === 0) return;
    flushInFlight = true;
    try {
      const batch = analyticsEvents.slice(0, FLUSH_BATCH);
      let sent = 0;
      for (const clean of batch) {
        try {
          const resp = await fetch(`${host.replace(/\/$/, '')}/api/send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(toUmamiPayload(clean, websiteId)),
          });
          if (resp.ok) sent++;
          else break;
        } catch (e) { break; }
      }
      if (sent > 0) {
        await ext.storage.local.set({ analyticsEvents: analyticsEvents.slice(sent) });
      }
    } catch (e) {} finally {
      flushInFlight = false;
    }
  }

  async function track(ev, data) {
    try {
      if (!(await isEnabled())) return;
      if (!ext) return;
      const clean = sanitize(ev, data || {});
      if (!clean) return;
      const store = await ext.storage.local.get(['analyticsEvents', 'analyticsUsage']);
      const events = store.analyticsEvents || [];
      events.push(clean);
      const usage = store.analyticsUsage || { sites: {}, events: {}, firstUsed: Date.now() };
      if (clean.site) usage.sites[clean.site] = (usage.sites[clean.site] || 0) + 1;
      usage.events[ev] = (usage.events[ev] || 0) + 1;
      usage.lastUsed = Date.now();
      if (!usage.region && (ev === 'fill_start' || ev === 'fill_complete')) usage.region = coarseRegion();
      await ext.storage.local.set({
        analyticsEvents: events.slice(-MAX_EVENTS),
        analyticsUsage: usage,
      });
      // Fire-and-forget flush (offline buffer survives until Website ID set / online).
      flushQueue();
    } catch (e) {}
  }

  async function getSummary() {
    if (!ext) return null;
    const { analyticsUsage = null, analyticsEvents = [] } = await ext.storage.local.get(['analyticsUsage', 'analyticsEvents']);
    const { websiteId } = await backendConfig();
    return { usage: analyticsUsage, recentCount: analyticsEvents.length, pending: analyticsEvents.length, configured: !!websiteId };
  }

  async function exportPayload() {
    const enabled = await isEnabled();
    const store = ext ? await ext.storage.local.get(['analyticsEvents', 'analyticsUsage']) : {};
    const { websiteId } = await backendConfig();
    return {
      exportedAt: Date.now(),
      optOut: !enabled,
      backend: 'Umami Cloud (free tier)',
      backendConfigured: !!websiteId,
      extension: 'Vita',
      usage: store.analyticsUsage || null,
      region: (store.analyticsUsage && store.analyticsUsage.region) || coarseRegion(),
      events: store.analyticsEvents || [],
      privacy: 'No PII: counts + registrable domains only. No URLs, labels, values, resumes, or JDs.',
    };
  }

  async function clearAll() {
    if (!ext) return;
    await ext.storage.local.remove(['analyticsEvents', 'analyticsUsage']);
  }

  Object.assign(window, {
    VITA_ANALYTICS: { track, isEnabled, setEnabled, getSummary, exportPayload, clearAll, coarseRegion, registrableDomain, noticeSeen, markNoticeSeen, flushQueue, backendConfig },
  });
})();
