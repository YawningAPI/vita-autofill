// Extracts job description text from the LinkedIn job detail panel.
// Runs in content script context (injected into LinkedIn tab).

(function () {
  if (window.__vitaJdExtractor) return;
  window.__vitaJdExtractor = true;

  function extractJobDescription() {
    const textSelectors = [
      '.jobs-description-content__text',
      '.jobs-box__html-content',
      '.jobs-description__content .jobs-description-content',
      '#job-details',
      '.job-details-jobs-unified-top-card__job-description',
      '[class*="description-container"]',
      '.jobs-description',
    ];

    let bodyText = '';
    for (const sel of textSelectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent.trim().length > 100) {
        bodyText = el.textContent.trim();
        break;
      }
    }

    const titleSelectors = [
      '.job-details-jobs-unified-top-card__job-title h1',
      '.jobs-unified-top-card__job-title h1',
      '.job-details-jobs-unified-top-card__job-title',
      '.jobs-unified-top-card__job-title',
      'h1.t-24',
    ];
    let title = '';
    for (const sel of titleSelectors) {
      const el = document.querySelector(sel);
      if (el?.textContent?.trim()) { title = el.textContent.trim(); break; }
    }

    const companySelectors = [
      '.job-details-jobs-unified-top-card__company-name',
      '.jobs-unified-top-card__company-name',
      '.job-details-jobs-unified-top-card__subtitle-link',
      '.jobs-unified-top-card__subtitle-primary-grouping a',
    ];
    let company = '';
    for (const sel of companySelectors) {
      const el = document.querySelector(sel);
      if (el?.textContent?.trim()) { company = el.textContent.trim(); break; }
    }

    const jobIdMatch = window.location.href.match(/currentJobId=(\d+)|\/jobs\/view\/(\d+)/);
    const jobId = jobIdMatch ? (jobIdMatch[1] || jobIdMatch[2]) : null;

    const fullText = [title, company, bodyText].filter(Boolean).join('\n\n');
    return { text: fullText, title, company, jobId };
  }

  // FNV-1a 32-bit hash — fast, no crypto API, runs in content script
  function hashJD(str) {
    let hash = 2166136261;
    for (let i = 0; i < Math.min(str.length, 5000); i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash.toString(16);
  }

  // Best-effort posting country (ISO-ish code + raw location text). Used to
  // route work-auth answers: jobCountry beats the profile default region.
  // Runs on any page (LinkedIn selectors first, then generic fallbacks).
  var COUNTRY_HINTS = [
    [/united states|\bu\.?s\.?\b|usa\b/i, 'US'],
    [/united kingdom|\bu\.?k\.?\b|britain|england|london|manchester|edinburgh|birmingham|leeds|glasgow/i, 'GB'],
    [/canada|toronto|vancouver|montreal|calgary|ottawa/i, 'CA'],
    [/india|bengaluru|bangalore|mumbai|delhi|hyderabad|chennai|pune/i, 'IN'],
    [/australia|sydney|melbourne|brisbane|perth/i, 'AU'],
    [/germany|berlin|munich|deutschland/i, 'DE'],
    [/france|paris\b/i, 'FR'],
    [/netherlands|amsterdam/i, 'NL'],
    [/ireland|dublin/i, 'IE'],
    [/spain|madrid|barcelona/i, 'ES'],
    [/italy|milan|rome\b/i, 'IT'],
  ];

  function extractJobCountry() {
    var raw = '';
    var sels = [
      '.job-details-jobs-unified-top-card__primary-description',
      '.jobs-unified-top-card__primary-description',
      '.job-details-jobs-unified-top-card__tertiary-description',
      '[class*="top-card__primary-description"]',
    ];
    for (var i = 0; i < sels.length; i++) {
      try {
        var el = document.querySelector(sels[i]);
        if (el && el.textContent && el.textContent.trim()) { raw = el.textContent.trim(); break; }
      } catch (e) {}
    }
    if (!raw) {
      try {
        var m = document.querySelector('meta[property="og:locality"], meta[name="job-location"], meta[property="job:location"]');
        if (m && m.content) raw = m.content;
      } catch (e) {}
    }
    var code = '';
    if (raw) {
      for (var j = 0; j < COUNTRY_HINTS.length; j++) {
        if (COUNTRY_HINTS[j][0].test(raw)) { code = COUNTRY_HINTS[j][1]; break; }
      }
    }
    return { jobCountry: code, jobLocation: raw.slice(0, 160) };
  }

  window.extractJobDescription = extractJobDescription;
  window.extractJobCountry = extractJobCountry;
  window.hashJD = hashJD;
})();
