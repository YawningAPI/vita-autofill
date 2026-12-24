// Field-by-field autofill preferences: per-field on/off + user aliases.
// Plain script, no imports. Loaded by the content script (before
// ats-patterns.js) and by the full page. Storage: chrome.storage.sync
// `fieldPrefs` = { disabled: [fieldId], aliases: { fieldId: [phrase] } }.
//
// Aliases group the many ways sites name one field ("Contact number",
// "WhatsApp", "Mobile no.") under a canonical label. Label readers pass their
// text through vitaCanonicalLabel(), so every existing matcher understands an
// alias without knowing about it.

(function () {
  if (window.__vitaFieldPrefs) return;
  window.__vitaFieldPrefs = true;

  // id: stable key (profile key where one exists). keys: profile/config keys
  // blanked when the field is off. canonical: label every built-in matcher
  // recognises. synonyms: built-in names, shown in the UI and used to tell
  // which field a label belongs to. qtypes: yes/no question types it gates.
  const FIELDS = [
    { id: 'firstName', group: 'Personal', label: 'First name', keys: ['firstName'], canonical: 'First name',
      synonyms: ['first name', 'given name', 'forename', 'fname'] },
    { id: 'lastName', group: 'Personal', label: 'Last name', keys: ['lastName'], canonical: 'Last name',
      synonyms: ['last name', 'family name', 'surname', 'lname'] },
    { id: 'fullName', group: 'Personal', label: 'Full name', keys: [], canonical: 'Full name',
      synonyms: ['full name', 'your name', 'legal name'] },

    { id: 'email', group: 'Contact', label: 'Email', keys: ['email'], canonical: 'Email',
      synonyms: ['email', 'e-mail', 'email address'] },
    { id: 'phone', group: 'Contact', label: 'Phone', keys: ['phone', 'phoneCountryCode'], canonical: 'Phone',
      synonyms: ['phone', 'mobile', 'cell', 'telephone', 'phone number'] },

    { id: 'city', group: 'Location', label: 'City', keys: ['city'], canonical: 'City',
      synonyms: ['city', 'town', 'location', 'locality'] },
    { id: 'address', group: 'Location', label: 'Street address', keys: ['addressLine1', 'addressLine2'], canonical: 'Street address',
      synonyms: ['address', 'street', 'street address', 'address line 1', 'address line 2'] },
    { id: 'county', group: 'Location', label: 'County', keys: ['county'], canonical: 'County',
      synonyms: ['county'] },
    { id: 'state', group: 'Location', label: 'State / province', keys: ['state'], canonical: 'State',
      synonyms: ['state', 'province', 'region'] },
    { id: 'zipCode', group: 'Location', label: 'Zip / postal code', keys: ['zipCode'], canonical: 'Zip code',
      synonyms: ['zip', 'postal code', 'post code', 'postcode'] },
    { id: 'country', group: 'Location', label: 'Country', keys: ['country'], canonical: 'Country',
      synonyms: ['country', 'nation'] },

    { id: 'linkedIn', group: 'Links', label: 'LinkedIn', keys: ['linkedIn'], canonical: 'LinkedIn profile',
      synonyms: ['linkedin'] },
    { id: 'github', group: 'Links', label: 'GitHub', keys: ['github'], canonical: 'GitHub',
      synonyms: ['github'] },
    { id: 'website', group: 'Links', label: 'Website / portfolio', keys: ['website'], canonical: 'Website',
      synonyms: ['website', 'portfolio', 'personal url', 'personal site'] },

    { id: 'currentTitle', group: 'Professional', label: 'Current title', keys: ['currentTitle'], canonical: 'Current title',
      synonyms: ['current title', 'job title', 'position', 'role', 'title'] },
    { id: 'currentCompany', group: 'Professional', label: 'Current company', keys: ['currentCompany'], canonical: 'Current company',
      synonyms: ['current company', 'current employer', 'company', 'employer'] },
    { id: 'yearsOfExperience', group: 'Professional', label: 'Years of experience', keys: ['yearsOfExperience'], canonical: 'Years of experience',
      synonyms: ['years of experience', 'experience years', 'how many years'] },
    { id: 'expectedSalary', group: 'Professional', label: 'Expected salary', keys: ['expectedSalary'], canonical: 'Expected salary',
      synonyms: ['salary', 'compensation', 'desired pay', 'expected pay'] },
    { id: 'referralSource', group: 'Professional', label: 'How did you hear about us', keys: ['referralSource'], canonical: 'How did you hear about us',
      synonyms: ['how did you hear', 'referral source', 'where did you find'] },

    { id: 'legallyAuthorized', group: 'Work authorization', label: 'Authorized to work', keys: ['legallyAuthorized'],
      canonical: 'Are you legally authorized to work', qtypes: ['legallyAuthorized', 'authorizedNoSponsor'],
      synonyms: ['authorized to work', 'eligible to work', 'right to work'] },
    { id: 'visaSponsorship', group: 'Work authorization', label: 'Visa sponsorship (now / future)', keys: ['visaSponsorship', 'sponsorshipFuture'],
      canonical: 'Will you require visa sponsorship', qtypes: ['visaSponsorship', 'sponsorshipFuture'],
      synonyms: ['sponsorship', 'require sponsorship', 'visa sponsorship'] },
    { id: 'visaType', group: 'Work authorization', label: 'Visa type / work permit details', keys: ['visaType', 'visaTypeOther', 'visaStatusLabel', 'rightToWorkText'],
      canonical: 'Visa type', synonyms: ['visa type', 'visa status', 'work permit', 'immigration status'] },
    { id: 'willingToRelocate', group: 'Work authorization', label: 'Willing to relocate', keys: ['willingToRelocate'],
      canonical: 'Are you willing to relocate', qtypes: ['willingToRelocate'], synonyms: ['relocate', 'relocation'] },
    { id: 'driversLicense', group: 'Work authorization', label: "Driver's license", keys: ['driversLicense'],
      canonical: "Do you have a driver's license", qtypes: ['driversLicense'], synonyms: ["driver's license", 'driving licence'] },
    { id: 'securityClearance', group: 'Work authorization', label: 'Security clearance', keys: ['securityClearance'],
      canonical: 'Security clearance', qtypes: ['securityClearance'], synonyms: ['security clearance', 'clearance'] },
    { id: 'remoteOnly', group: 'Work authorization', label: 'Remote preference', keys: ['remoteOnly'],
      canonical: 'Remote work', qtypes: ['remoteOnly'], synonyms: ['remote', 'work from home'] },

    { id: 'workHistory', group: 'Experience', label: 'Work history entries', keys: ['workHistory'], list: true,
      synonyms: ['employment history', 'work experience'] },
    { id: 'education', group: 'Experience', label: 'Education entries', keys: ['education'], list: true,
      synonyms: ['school', 'university', 'degree'] },
    { id: 'skills', group: 'Experience', label: 'Skills', keys: ['skills'], list: true, synonyms: ['skills'] },

    { id: 'resume', group: 'Documents', label: 'Resume upload', keys: [], synonyms: ['resume', 'cv'] },
    { id: 'coverLetter', group: 'Documents', label: 'Cover letter upload', keys: [], synonyms: ['cover letter'] },
    { id: 'eeo', group: 'Voluntary disclosures', label: 'Gender, race, veteran, disability (always "prefer not to say")', keys: [],
      synonyms: ['gender', 'race', 'ethnicity', 'veteran', 'disability'] },
  ];
  const BY_ID = Object.fromEntries(FIELDS.map(f => [f.id, f]));

  let prefs = { disabled: [], aliases: {} };
  let disabledSet = new Set();

  function setPrefs(p) {
    prefs = {
      disabled: Array.isArray(p && p.disabled) ? p.disabled.filter(id => BY_ID[id]) : [],
      aliases: (p && typeof p.aliases === 'object' && p.aliases) || {},
    };
    disabledSet = new Set(prefs.disabled);
    return prefs;
  }

  async function loadFieldPrefs() {
    try {
      const { fieldPrefs } = await chrome.storage.sync.get(['fieldPrefs']);
      return setPrefs(fieldPrefs);
    } catch (e) { return prefs; }
  }

  async function saveFieldPrefs(next) {
    setPrefs(next);
    await chrome.storage.sync.set({ fieldPrefs: prefs });
    // Counts only — alias text never leaves the device.
    try {
      const aliasCount = Object.values(prefs.aliases).reduce((n, list) => n + (list || []).length, 0);
      window.VITA_ANALYTICS?.track('field_prefs_changed', { fieldsOff: prefs.disabled.length, aliases: aliasCount });
    } catch (e) {}
    return prefs;
  }

  function norm(s) {
    return ' ' + String(s || '').toLowerCase()
      .replace(/[*:?()[\]{}"“”]/g, ' ')
      .replace(/[^\p{L}\p{N}'\s+-]/gu, ' ')
      .replace(/\s+/g, ' ').trim() + ' ';
  }

  // Whole-phrase containment: "phone" hits "Phone number *", not "iphone".
  function hasPhrase(normLabel, phrase) {
    const p = norm(phrase).trim();
    return p.length > 0 && normLabel.indexOf(' ' + p + ' ') !== -1;
  }

  // User alias for this label → field id (longest alias wins), else null.
  function aliasFieldFor(label) {
    const n = norm(label);
    let best = null, bestLen = 0;
    for (const id of Object.keys(prefs.aliases)) {
      if (!BY_ID[id]) continue;
      for (const a of prefs.aliases[id] || []) {
        const len = String(a).length;
        if (len > bestLen && hasPhrase(n, a)) { best = id; bestLen = len; }
      }
    }
    return best;
  }

  // Which field a label belongs to: user aliases first, then the longest
  // built-in synonym. Returns a field id or null.
  function fieldForLabel(label) {
    const viaAlias = aliasFieldFor(label);
    if (viaAlias) return viaAlias;
    const n = norm(label);
    let best = null, bestLen = 0;
    for (const f of FIELDS) {
      for (const s of f.synonyms || []) {
        if (s.length > bestLen && hasPhrase(n, s)) { best = f.id; bestLen = s.length; }
      }
    }
    return best;
  }

  // Rewrite a label that matches a user alias to the field's canonical label.
  function canonicalLabel(label) {
    const id = aliasFieldFor(label);
    return id && BY_ID[id].canonical ? BY_ID[id].canonical : label;
  }

  function isFieldEnabled(id) { return !disabledSet.has(id); }

  function isQuestionTypeEnabled(qtype) {
    for (const id of disabledSet) {
      const f = BY_ID[id];
      if (f.qtypes && f.qtypes.indexOf(qtype) !== -1) return false;
    }
    return true;
  }

  // Label of a form field belongs to a switched-off field?
  function isLabelDisabled(label) {
    if (!disabledSet.size) return false;
    const id = fieldForLabel(label);
    return !!(id && disabledSet.has(id));
  }

  // Copy of a profile/config with switched-off fields blanked.
  function applyFieldPrefs(obj) {
    if (!obj || !disabledSet.size) return obj;
    const out = Object.assign({}, obj);
    for (const id of disabledSet) {
      const f = BY_ID[id];
      for (const k of f.keys || []) out[k] = f.list ? [] : '';
    }
    return out;
  }

  window.VITA_FIELDS = FIELDS;
  Object.assign(window, {
    loadFieldPrefs, saveFieldPrefs,
    vitaFieldPrefs: () => prefs,
    vitaFieldForLabel: fieldForLabel,
    vitaCanonicalLabel: canonicalLabel,
    vitaIsFieldEnabled: isFieldEnabled,
    vitaIsQuestionTypeEnabled: isQuestionTypeEnabled,
    vitaIsLabelDisabled: isLabelDisabled,
    vitaApplyFieldPrefs: applyFieldPrefs,
  });
})();
