// Central field taxonomy — single source of truth for static matching layers.
// Layer order in the rule engine: static selector → keyword → regex → AI.
// Plain script (no modules): loaded by popup, content script, and full page.

(function () {
  if (window.__vitaFieldTaxonomy) return;
  window.__vitaFieldTaxonomy = true;

  // ── Field categories: ordered specific → generic ───────────────────────────
  // Each category maps to a profileKey (or answerBank key) plus keyword + regex.
  const FIELD_CATEGORIES = [
    { key: 'firstName', keywords: ['first name', 'given name', 'forename', 'fname'],
      regex: /first\s*name|given\s*name|forename|\bfname\b/i },
    { key: 'lastName', keywords: ['last name', 'family name', 'surname', 'lname'],
      regex: /last\s*name|family\s*name|surname|\blname\b/i },
    { key: 'fullName', keywords: ['full name', 'your name'],
      regex: /full\s*name|your\s*name|^name$/i, profileKey: 'firstName', transform: 'fullName' },
    { key: 'email', keywords: ['email', 'e-mail'],
      regex: /e[\s-]?mail/i },
    { key: 'phone', keywords: ['phone', 'mobile', 'cell', 'telephone'],
      regex: /phone|mobile|\bcell\b|tel(?:ephone)?/i },
    { key: 'city', keywords: ['city', 'town', 'location'],
      regex: /\bcity\b|\btown\b|location/i },
    { key: 'country', keywords: ['country', 'nation'],
      regex: /country|nation/i },
    { key: 'state', keywords: ['state', 'province', 'region'],
      regex: /state|province|region/i },
    { key: 'zipCode', keywords: ['zip', 'postal', 'post code'],
      regex: /zip|postal|post\s*code/i },
    { key: 'address', keywords: ['address', 'street'],
      regex: /address|street/i, profileKey: 'city' },
    { key: 'currentTitle', keywords: ['current title', 'job title', 'position', 'role'],
      regex: /current\s*title|job\s*title|position|\brole\b|\btitle\b/i },
    { key: 'company', keywords: ['company', 'employer', 'organization', 'organisation'],
      regex: /company|employer|organi[sz]ation|firme|empresa|unternehmen/i, workHistory: true },
    { key: 'yearsOfExperience', keywords: ['years of experience', 'experience years'],
      regex: /years.*experience|experience.*years|how\s+many\s+years|années|años|jahre/i },
    { key: 'expectedSalary', keywords: ['salary', 'compensation', 'desired pay'],
      regex: /salary|compensation|desired\s*pay|expected.*pay|salaire|rémunération/i },
    { key: 'linkedIn', keywords: ['linkedin'],
      regex: /linkedin/i },
    { key: 'github', keywords: ['github'],
      regex: /github/i },
    { key: 'website', keywords: ['website', 'portfolio', 'personal url'],
      regex: /website|portfolio|personal\s*url|^url$/i },
    { key: 'startDate', keywords: ['start date', 'available from', 'earliest start'],
      regex: /start.*date|available.*from|earliest.*start|von|depuis|desde/i },
    { key: 'school', keywords: ['school', 'university', 'college'],
      regex: /school|university|college|institut|universidad/i, education: true },
    { key: 'degree', keywords: ['degree', 'diploma'],
      regex: /degree|diploma|diplôme|certificado/i, education: true },
    // ── Work-auth / sponsorship (answerBank-backed, disambiguated) ──
    { key: 'rightToWorkText', keywords: ['right to work', 'visa details', 'work permit details'],
      regex: /what\s+(kind|type|sort)\s+of\s+(visa|work\s+permit)|visa\s+or\s+work\s+permit|right\s+to\s+work|allows?\s+you\s+to\s+work|work\s+authorization\s+(details|status)/i, answerBank: true },
    { key: 'sponsorshipNow', keywords: ['sponsorship now', 'require sponsorship', 'need sponsorship'],
      regex: /sponsor(?:ship)?(?:\s+(?:now|currently|at\s+this\s+time))?|require.*sponsor|need.*sponsor/i, answerBank: true },
    { key: 'sponsorshipFuture', keywords: ['future sponsorship', 'sponsorship in the future'],
      regex: /future.*sponsor|sponsor.*future|will.*require.*sponsor|now\s+or\s+(in\s+the\s+)?future/i, answerBank: true },
    { key: 'legallyAuthorized', keywords: ['legally authorized', 'authorized to work', 'eligible to work'],
      regex: /authori[sz]ed.*work|eligible.*work|legal.*work|permit.*work/i, answerBank: true },
    { key: 'visaType', keywords: ['visa type', 'visa status', 'work permit type'],
      regex: /visa\s*(type|status|category)|work\s*permit\s*type|immigration\s*status/i, answerBank: true },
    { key: 'willingToRelocate', keywords: ['relocate', 'relocation', 'willing to move'],
      regex: /relocat|willing.*move|move.*locat/i, answerBank: true },
    { key: 'driversLicense', keywords: ["driver's license", 'driving licence'],
      regex: /driver.*licen[sc]e/i, answerBank: true },
    { key: 'securityClearance', keywords: ['security clearance', 'clearance'],
      regex: /security.*clearance|clearance/i, answerBank: true, defaultAnswer: 'no' },
    { key: 'remoteOnly', keywords: ['remote only', 'remote work'],
      regex: /remote\s*(only|work|position)/i, answerBank: true },
  ];

  // ── Yes/No question routing (legacy + answerBank keys) ─────────────────────
  const YES_NO_ROUTING = [
    { match: /sponsor/i, answerKey: 'sponsorshipNow', invert: false },
    { match: /authori[sz]ed|eligible.*work|legal.*work/i, answerKey: 'legallyAuthorized' },
    { match: /relocat|willing.*move/i, answerKey: 'willingToRelocate' },
    { match: /driver.*licen[sc]e/i, answerKey: 'driversLicense' },
    { match: /security.*clearance/i, answerKey: 'securityClearance' },
    { match: /remote/i, answerKey: 'remoteOnly' },
    { match: /veteran/i, answerKey: 'eeoVeteran', eeo: true },
    { match: /disabilit/i, answerKey: 'eeoDisability', eeo: true },
  ];

  // ── EEO / voluntary disclosure ─────────────────────────────────────────────
  // These questions are effectively mandatory-to-dismiss: pages block progress
  // until answered, and option text varies per ATS. Always fuzzy-match the
  // decline option — never exact-match, never leave blank by default.
  const EEO_DECLINE_PATTERNS = [
    /prefer\s+not/i,
    /\bdecline\b/i,
    /don'?t\s+wish/i,
    /do\s+not\s+wish/i,
    /choose\s+not/i,
    /rather\s+not/i,
    /not\s+wish\s+to\s+(disclose|answer|identify|specify|provide|say|state)/i,
    /i\s+don'?t\s+want\s+to\s+(answer|disclose|say)/i,
    /wish\s+not(?:\s+to)?/i,
    /opt\s+out/i,
  ];

  const EEO_CATEGORIES = [
    { key: 'eeoGender', match: /\bgender\b|\bsex\s*\(/i },
    { key: 'eeoRace', match: /\brac(e|ial)\b|\bethnic/i },
    { key: 'eeoVeteran', match: /veteran/i },
    { key: 'eeoDisability', match: /disabilit|equality\s*act/i },
  ];

  /**
   * Fuzzy-match the "decline to answer" option among select/radio options.
   * @param {string[]} optionTexts visible option labels
   * @returns {number} index of the decline option, or -1
   */
  function matchDeclineOption(optionTexts) {
    const scored = [];
    (optionTexts || []).forEach((t, i) => {
      const text = String(t || '');
      let hits = 0;
      for (const pat of EEO_DECLINE_PATTERNS) {
        // Reset lastIndex for safety (patterns are non-global, but be defensive)
        pat.lastIndex = 0;
        if (pat.test(text)) hits++;
      }
      if (hits > 0) scored.push({ i, hits, len: text.length });
    });
    if (scored.length === 0) return -1;
    // Exactly one fuzzy hit → use it. Multiple → prefer the shortest label
    // mentioning decline (usually the canonical "Prefer not to answer").
    scored.sort((a, b) => b.hits - a.hits || a.len - b.len);
    if (scored.length > 1 && scored[0].hits === scored[1].hits && scored[0].len === scored[1].len) return -1;
    return scored[0].i;
  }

  function isEEOQuestion(labelText) {
    const t = String(labelText || '');
    return EEO_CATEGORIES.some(c => c.match.test(t));
  }

  function eeoCategoryFor(labelText) {
    const t = String(labelText || '');
    const found = EEO_CATEGORIES.find(c => c.match.test(t));
    return found ? found.key : null;
  }

  // Expose
  window.VITA_TAXONOMY = {
    FIELD_CATEGORIES, YES_NO_ROUTING, EEO_DECLINE_PATTERNS, EEO_CATEGORIES,
    matchDeclineOption, isEEOQuestion, eeoCategoryFor,
  };
})();
