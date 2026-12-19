// ATS platform detection and form-filling patterns
// Hardcoded selectors for known ATS systems; AI fallback handled by tryAIAutofillFallback()

(function () {
  if (window.__vitaAtsPatterns) return;
  window.__vitaAtsPatterns = true;

const ATS_REGISTRY = [
  {
    id: 'workday',
    name: 'Workday',
    hostPatterns: [/\.myworkdayjobs\.com$/, /\.myworkday\.com$/, /workday\.com\/wday\//],
    // Workday uses data-automation-id attributes
    fields: [
      { autoId: 'legalName-firstName',              profileKey: 'firstName' },
      { autoId: 'legalName-lastName',               profileKey: 'lastName' },
      { autoId: 'email',                            profileKey: 'email' },
      { autoId: 'phone-number',                     profileKey: 'phone' },
      { autoId: 'addressSection-city',              profileKey: 'city' },
      { autoId: 'addressSection-countryRegion',     profileKey: 'country' },
      { autoId: 'addressSection-postalCode',        profileKey: 'zipCode' },
      { autoId: 'addressSection-stateProvince',     profileKey: 'state' },
      { autoId: 'linkedIn',                         profileKey: 'linkedIn' },
      { autoId: 'portfolioUrl',                     profileKey: 'website' },
      { autoId: 'gitHub',                           profileKey: 'github' },
      { autoId: 'currentJobTitle',                  profileKey: 'currentTitle' },
      { autoId: 'jobTitle',                         profileKey: 'currentTitle' },
      { autoId: 'howDidYouHear',                    profileKey: null }, // skip
    ],
    // Yes/No selectors for common dropdowns
    yesNoPatterns: [
      { autoId: 'legallyAuthorized',     profileKey: 'legallyAuthorized' },
      { autoId: 'requireSponsorship',    profileKey: 'visaSponsorship', invert: true },
    ],
    fileInput: 'input[type="file"]',
    nextBtn: '[data-automation-id="bottom-navigation-next-button"]',
    submitBtn: '[data-automation-id="bottom-navigation-footer-button"], [data-automation-id="SubmitTaskContainerStepFooter"] button',
    doneIndicator: '[data-automation-id="confirmation-page"]',
  },
  {
    id: 'greenhouse',
    name: 'Greenhouse',
    hostPatterns: [/boards\.greenhouse\.io$/, /job-boards\.greenhouse\.io$/, /\.greenhouse\.io$/],
    fields: [
      { selector: '#first_name',                profileKey: 'firstName' },
      { selector: '#last_name',                 profileKey: 'lastName' },
      { selector: '#email',                     profileKey: 'email' },
      { selector: '#phone',                     profileKey: 'phone' },
      { selector: 'input[name="job_application[location]"]', profileKey: 'city' },
      { selector: '#linkedin_profile, input[name*="linkedin" i]', profileKey: 'linkedIn' },
      { selector: 'input[name*="website" i], input[name*="portfolio" i]', profileKey: 'website' },
      { selector: 'input[name*="github" i]',    profileKey: 'github' },
    ],
    textareaPatterns: [
      { selector: '#cover_letter_text',         profileKey: 'coverLetter' },
    ],
    fileInput: '#resume, input[name="job_application[resume]"]',
    submitBtn: 'input[type="submit"]#submit_app, button[type="submit"]',
    doneIndicator: '.application-confirmation, h1:contains("Thank")',
    isMultiStep: false, // Greenhouse is single-page
  },
  {
    id: 'lever',
    name: 'Lever',
    hostPatterns: [/jobs\.lever\.co$/, /hire\.lever\.co$/],
    fields: [
      { selector: 'input[name="name"]',              profileKey: 'firstName', transform: 'fullName' },
      { selector: 'input[name="email"]',             profileKey: 'email' },
      { selector: 'input[name="phone"]',             profileKey: 'phone' },
      { selector: 'input[name="org"]',               profileKey: 'currentCompany' },
      { selector: 'input[name="urls[LinkedIn]"]',    profileKey: 'linkedIn' },
      { selector: 'input[name="urls[GitHub]"]',      profileKey: 'github' },
      { selector: 'input[name="urls[Portfolio]"]',   profileKey: 'website' },
      { selector: 'input[name="urls[Twitter]"]',     profileKey: null },
      { selector: 'input[name="urls[Other]"]',       profileKey: null },
    ],
    textareaPatterns: [
      { selector: 'textarea[name="comments"]',  profileKey: 'coverLetter' },
    ],
    // Lever's location field is an autocomplete: text alone is not enough —
    // a suggestion must be clicked so the hidden selectedLocation is set.
    locationInput: 'input.location-input',
    locationDropdown: '.dropdown-results .dropdown-location, .dropdown-results a, .dropdown-results li',
    fileInput: 'input[type="file"][name="resume"]',
    submitBtn: '.postings-btn, .template-btn-submit, #btn-submit, button.btn-primary[type="submit"]',
    doneIndicator: '.confirmation-message, .confirmation-page, h2.callout',
    isMultiStep: false,
  },
  {
    id: 'smartrecruiters',
    name: 'SmartRecruiters',
    hostPatterns: [/jobs\.smartrecruiters\.com$/, /\.smartrecruiters\.com$/],
    fields: [
      { selector: 'input[name="firstName"], input[id="firstName"]',  profileKey: 'firstName' },
      { selector: 'input[name="lastName"], input[id="lastName"]',    profileKey: 'lastName' },
      { selector: 'input[name="email"], input[id="email"]',          profileKey: 'email' },
      { selector: 'input[name="phoneNumber"], input[id="phone"]',    profileKey: 'phone' },
      { selector: 'input[name="location.city"]',                     profileKey: 'city' },
      { selector: 'input[name="location.country"]',                  profileKey: 'country' },
      { selector: 'input[name*="linkedin" i]',                       profileKey: 'linkedIn' },
      { selector: 'input[name*="website" i], input[name*="portfolio" i]', profileKey: 'website' },
      { selector: 'input[name*="title" i]',                          profileKey: 'currentTitle' },
    ],
    fileInput: 'input[type="file"]',
    nextBtn: 'button[data-ui="continue-btn"], button.btn-primary:not([type="button"])',
    submitBtn: 'button[name="submit-btn"], button[data-ui="submit-btn"]',
    doneIndicator: '.thank-you-page, [data-ui="confirmation"]',
  },
  {
    id: 'bamboohr',
    name: 'BambooHR',
    hostPatterns: [/\.bamboohr\.com$/],
    fields: [
      { selector: '#first_name, input[name="firstName"]', profileKey: 'firstName' },
      { selector: '#last_name, input[name="lastName"]',   profileKey: 'lastName' },
      { selector: '#email, input[name="email"]',          profileKey: 'email' },
      { selector: '#phone, input[name="phone"]',          profileKey: 'phone' },
      { selector: 'input[name="address"]',                profileKey: 'city' },
    ],
    fileInput: 'input[type="file"]',
    submitBtn: 'button[type="submit"], input[type="submit"]',
    doneIndicator: '.BambooHR-ApplicationSuccess',
    isMultiStep: false,
  },
  {
    id: 'icims',
    name: 'iCIMS',
    hostPatterns: [/\.icims\.com$/],
    fields: [
      { selector: 'input[id*="firstname" i], input[name*="firstName" i]', profileKey: 'firstName' },
      { selector: 'input[id*="lastname" i], input[name*="lastName" i]',   profileKey: 'lastName' },
      { selector: 'input[id*="email" i], input[name*="email" i]',         profileKey: 'email' },
      { selector: 'input[id*="phone" i], input[name*="phone" i]',         profileKey: 'phone' },
      { selector: 'input[id*="city" i], input[name*="city" i]',           profileKey: 'city' },
    ],
    fileInput: 'input[type="file"]',
    nextBtn: 'a.iCIMS_Button[title*="Next" i], input[value*="Next" i]',
    submitBtn: 'a.iCIMS_Button[title*="Submit" i], input[value*="Submit" i]',
    doneIndicator: '.iCIMS_Submission_Thank_You',
  },
  {
    id: 'taleo',
    name: 'Taleo',
    hostPatterns: [/\.taleo\.net$/, /\.oraclecloud\.com\/hcmUI\/CandidateExperience\//],
    fields: [
      { selector: 'input[id*="firstName" i]', profileKey: 'firstName' },
      { selector: 'input[id*="lastName" i]',  profileKey: 'lastName' },
      { selector: 'input[id*="email" i]',     profileKey: 'email' },
      { selector: 'input[id*="phone" i]',     profileKey: 'phone' },
      { selector: 'input[id*="city" i]',      profileKey: 'city' },
    ],
    fileInput: 'input[type="file"]',
    nextBtn: 'button[id*="next" i], a[id*="next" i]',
    submitBtn: 'button[id*="submit" i], a[id*="submit" i]',
    doneIndicator: '.ftlSubmitCandidacy',
  },
  {
    id: 'ashby',
    name: 'Ashby',
    hostPatterns: [/jobs\.ashbyhq\.com$/, /\.ashby\.io$/],
    fields: [
      { selector: 'input[name="name"]',   profileKey: 'firstName', transform: 'fullName' },
      { selector: 'input[name="email"]',  profileKey: 'email' },
      { selector: 'input[name="phone"]',  profileKey: 'phone' },
      { selector: 'input[name="resume_text"]', profileKey: 'coverLetter' },
    ],
    fileInput: 'input[type="file"]',
    submitBtn: 'button[type="submit"]',
    doneIndicator: '[data-ui="success"]',
    isMultiStep: false,
  },
  {
    id: 'jobvite',
    name: 'Jobvite',
    hostPatterns: [/jobs\.jobvite\.com$/, /\.jobvite\.com\/jobs\//],
    fields: [
      { selector: 'input#jv-first-name, input[name="firstName"]', profileKey: 'firstName' },
      { selector: 'input#jv-last-name, input[name="lastName"]',   profileKey: 'lastName' },
      { selector: 'input#jv-email, input[name="email"]',          profileKey: 'email' },
      { selector: 'input#jv-phone, input[name="phone"]',          profileKey: 'phone' },
    ],
    fileInput: 'input[type="file"]',
    submitBtn: 'button.jv-btn-apply, input[value*="Submit" i]',
    doneIndicator: '.jv-apply-confirmation',
    isMultiStep: false,
  },
];

/**
 * Returns the ATS config for the current hostname, or null if unknown.
 * @param {string} hostname
 * @returns {object|null}
 */
function detectATS(hostname) {
  // Dev/AI-authored custom site rules win over the built-in registry.
  for (const ats of (window.VITA_CUSTOM_SITE_RULES || [])) {
    try {
      if ((ats.hostPatterns || []).some(pat => pat.test(hostname))) return ats;
    } catch (e) {}
  }
  // Simplify-format rules beat the legacy CSS registry (unless this URL is
  // one the rule excludes, e.g. a job-board search page).
  const href = (typeof location !== 'undefined' && location.href) || '';
  for (const ats of (window.VITA_SIMPLIFY_RULES || [])) {
    try {
      if ((ats.urlsExcludedRe || []).some(re => re.test(href))) continue;
      if ((ats.hostPatterns || []).some(pat => pat.test(hostname))) return ats;
      if ((ats.urlPatternsRe || []).some(re => re.test(href))) return ats;
    } catch (e) {}
  }
  for (const ats of ATS_REGISTRY) {
    if (ats.hostPatterns.some(pat => pat.test(hostname))) {
      return ats;
    }
  }
  // DOM-signal platforms (embedded forms with no stable hostname): match by
  // page markers. Evaluated lazily and cheaply — first signal only.
  for (const ats of (window.VITA_SIMPLIFY_RULES || [])) {
    if (!ats.domSignals || !ats.domSignals.length) continue;
    try {
      if (evaluateXPath(ats.domSignals[0])) return ats;
    } catch (e) {}
  }
  return null;
}

/** All known ATS hostname substrings — used in popup.js for fast URL check */
const KNOWN_ATS_SUBSTRINGS = [
  'myworkdayjobs.com',
  'myworkday.com',
  'boards.greenhouse.io',
  'job-boards.greenhouse.io',
  'jobs.lever.co',
  'hire.lever.co',
  'jobs.smartrecruiters.com',
  'smartrecruiters.com',
  'bamboohr.com',
  'icims.com',
  'taleo.net',
  'jobs.ashbyhq.com',
  'ashby.io',
  'jobs.jobvite.com',
  'jobvite.com',
];

const UK_CITY_COUNTY = {
  'manchester': 'Greater Manchester', 'salford': 'Greater Manchester', 'bolton': 'Greater Manchester',
  'stockport': 'Greater Manchester', 'oldham': 'Greater Manchester', 'rochdale': 'Greater Manchester',
  'wigan': 'Greater Manchester', 'bury': 'Greater Manchester', 'trafford': 'Greater Manchester',
  'london': 'Greater London', 'birmingham': 'West Midlands', 'coventry': 'West Midlands',
  'wolverhampton': 'West Midlands', 'leeds': 'West Yorkshire', 'bradford': 'West Yorkshire',
  'sheffield': 'South Yorkshire', 'liverpool': 'Merseyside', 'bristol': 'Bristol',
  'newcastle': 'Tyne and Wear', 'sunderland': 'Tyne and Wear', 'nottingham': 'Nottinghamshire',
  'leicester': 'Leicestershire', 'hull': 'East Riding of Yorkshire', 'cardiff': 'South Glamorgan',
  'edinburgh': 'City of Edinburgh', 'glasgow': 'Glasgow City', 'belfast': 'County Antrim',
  'reading': 'Berkshire', 'southampton': 'Hampshire', 'portsmouth': 'Hampshire',
  'oxford': 'Oxfordshire', 'cambridge': 'Cambridgeshire', 'derby': 'Derbyshire',
  'stoke': 'Staffordshire', 'plymouth': 'Devon', 'norwich': 'Norfolk', 'swansea': 'West Glamorgan',
  'aberdeen': 'Aberdeenshire', 'dundee': 'Dundee City', 'milton keynes': 'Buckinghamshire',
  'northampton': 'Northamptonshire', 'luton': 'Bedfordshire', 'swindon': 'Wiltshire',
  'york': 'North Yorkshire', 'peterborough': 'Cambridgeshire', 'brighton': 'East Sussex',
  'bournemouth': 'Dorset', 'middlesbrough': 'North Yorkshire', 'blackpool': 'Lancashire'
};

function resolveUKCounty(cityName) {
  if (!cityName) return '';
  return UK_CITY_COUNTY[String(cityName).toLowerCase().trim()] || '';
}

function resolveCounty(profile) {
  const p = profile || {};
  return p.county || resolveUKCounty(p.city) || '';
}

function vitaFlashFilled(el) {
  if (!el || typeof document === 'undefined') return;
  try {
    if (!document.getElementById('vita-fill-styles')) {
      const style = document.createElement('style');
      style.id = 'vita-fill-styles';
      style.textContent = `
        @keyframes vitaFillPulse {
          0% {
            outline: 2px solid #22c55e !important;
            box-shadow: 0 0 0 4px rgba(34, 197, 94, 0.35) !important;
            background-color: rgba(34, 197, 94, 0.14) !important;
          }
          70% {
            outline: 2px solid #22c55e !important;
            box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.2) !important;
            background-color: rgba(34, 197, 94, 0.05) !important;
          }
          100% {
            outline: none;
            box-shadow: none;
            background-color: transparent;
          }
        }
        .vita-filling-flash {
          animation: vitaFillPulse 1.4s cubic-bezier(0.4, 0, 0.2, 1) forwards !important;
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    }
    const targets = [el];
    const rn = el.getRootNode ? el.getRootNode() : null;
    if (rn && rn.host && rn.host !== el) targets.push(rn.host);
    targets.forEach(t => {
      try {
        t.classList.remove('vita-filling-flash');
        void t.offsetWidth;
        t.classList.add('vita-filling-flash');
        setTimeout(() => {
          try { t.classList.remove('vita-filling-flash'); } catch (e) {}
        }, 1500);
      } catch (e) {}
    });
  } catch (e) {}
}

// ─── Phone numbers ──────────────────────────────────────────────────────────
// Rule: a form with its own country-code control gets the national number
// (no trunk 0) and the code control is set to the profile's code; a form with
// no code control gets the full international number ("+44 7700900123").

// ISO country → international dialling code.
const VITA_DIAL_CODES = {
  GB: '44', US: '1', CA: '1', IN: '91', AU: '61', IE: '353', DE: '49', FR: '33',
  ES: '34', IT: '39', NL: '31', BE: '32', CH: '41', AT: '43', SE: '46', NO: '47',
  DK: '45', FI: '358', PL: '48', PT: '351', NZ: '64', SG: '65', HK: '852', AE: '971',
  ZA: '27', BR: '55', MX: '52', JP: '81', CN: '86', KR: '82', PK: '92', BD: '880',
  LK: '94', NG: '234', KE: '254', PH: '63', MY: '60', ID: '62', IL: '972', SA: '966',
  CZ: '420', RO: '40', GR: '30', HU: '36', TR: '90', EG: '20', AR: '54', CL: '56', CO: '57',
};
// Country names / aliases → ISO (profile.country may hold either).
const VITA_COUNTRY_NAME_TO_ISO = {
  'UNITED KINGDOM': 'GB', UK: 'GB', 'GREAT BRITAIN': 'GB', BRITAIN: 'GB', ENGLAND: 'GB', SCOTLAND: 'GB', WALES: 'GB',
  'NORTHERN IRELAND': 'GB', 'UNITED STATES': 'US', 'UNITED STATES OF AMERICA': 'US', USA: 'US', AMERICA: 'US',
  CANADA: 'CA', INDIA: 'IN', AUSTRALIA: 'AU', IRELAND: 'IE', GERMANY: 'DE', FRANCE: 'FR', SPAIN: 'ES',
  ITALY: 'IT', NETHERLANDS: 'NL', 'THE NETHERLANDS': 'NL', BELGIUM: 'BE', SWITZERLAND: 'CH', AUSTRIA: 'AT',
  SWEDEN: 'SE', NORWAY: 'NO', DENMARK: 'DK', FINLAND: 'FI', POLAND: 'PL', PORTUGAL: 'PT', 'NEW ZEALAND': 'NZ',
  SINGAPORE: 'SG', 'HONG KONG': 'HK', 'UNITED ARAB EMIRATES': 'AE', UAE: 'AE', 'SOUTH AFRICA': 'ZA',
  BRAZIL: 'BR', MEXICO: 'MX', JAPAN: 'JP', CHINA: 'CN', 'SOUTH KOREA': 'KR', KOREA: 'KR', PAKISTAN: 'PK',
  BANGLADESH: 'BD', 'SRI LANKA': 'LK', NIGERIA: 'NG', KENYA: 'KE', PHILIPPINES: 'PH', MALAYSIA: 'MY',
  INDONESIA: 'ID', ISRAEL: 'IL', 'SAUDI ARABIA': 'SA', 'CZECH REPUBLIC': 'CZ', CZECHIA: 'CZ', ROMANIA: 'RO',
  GREECE: 'GR', HUNGARY: 'HU', TURKEY: 'TR', 'TÜRKIYE': 'TR', EGYPT: 'EG', ARGENTINA: 'AR', CHILE: 'CL', COLOMBIA: 'CO',
};
// Countries whose national format starts with a trunk 0 (07700… in the UK).
const VITA_TRUNK0_CODES = new Set(['44', '353', '49', '33', '31', '32', '41', '43', '46', '358', '64', '61', '91',
  '27', '234', '254', '92', '880', '94', '63', '60', '62', '972', '966', '81', '82', '86', '90', '20', '30', '36', '420', '40']);

function vitaCountryIso(country) {
  const c = String(country || '').trim().toUpperCase();
  if (!c) return '';
  if (VITA_DIAL_CODES[c]) return c;
  if (c === 'UK') return 'GB';
  return VITA_COUNTRY_NAME_TO_ISO[c] || '';
}

// Dial code for a profile: phoneCountryCode first, else from the country.
function vitaDialCodeFor(profile) {
  const p = profile || {};
  const cc = String(p.phoneCountryCode || '').replace(/\D/g, '');
  if (cc) return cc;
  return VITA_DIAL_CODES[vitaCountryIso(p.country)] || '';
}

function vitaPhoneParts(profile) {
  const p = profile || {};
  const digits = String(p.phone || '').replace(/\D/g, '');
  const cc = vitaDialCodeFor(p);
  const iso = vitaCountryIso(p.country);
  let national = digits;
  // "+44 7700…" / "0044 7700…" / "447700…" stored in the profile: drop the
  // code. Without a "+" only strip when the number is too long to be national
  // (a US number may itself start with 1, an Indian one with 91).
  if (cc) {
    const raw = String(p.phone || '').trim();
    let d = digits;
    const explicit = raw.startsWith('+') || d.startsWith('00' + cc);
    if (d.startsWith('00' + cc)) d = d.slice(2);
    if (d.startsWith(cc) && (explicit || (cc === '1' ? d.length === 11 : d.length > cc.length + 8))) {
      national = d.slice(cc.length);
    }
  }
  const isUK = cc === '44' || iso === 'GB';
  const trunk = VITA_TRUNK0_CODES.has(cc);
  // Italy keeps its leading 0 in international form.
  const nationalNoTrunk = cc === '39' ? national : national.replace(/^0+/, '');
  const nationalTrunk0 = trunk ? (national.startsWith('0') ? national : '0' + nationalNoTrunk) : national;

  let area = '', prefix = '', line = '';
  if (nationalNoTrunk.length === 10 && (cc === '1' || !cc)) {
    area = nationalNoTrunk.slice(0, 3);
    prefix = nationalNoTrunk.slice(3, 6);
    line = nationalNoTrunk.slice(6, 10);
  } else if (nationalTrunk0.length === 11 && isUK) {
    area = nationalTrunk0.slice(0, 5);
    prefix = nationalTrunk0.slice(5, 8);
    line = nationalTrunk0.slice(8, 11);
  } else if (nationalNoTrunk.length === 10) {
    area = nationalNoTrunk.slice(0, 3);
    prefix = nationalNoTrunk.slice(3, 6);
    line = nationalNoTrunk.slice(6, 10);
  }
  const e164 = cc ? `+${cc}${nationalNoTrunk}` : (digits ? `+${digits}` : '');
  const full = cc ? `+${cc} ${nationalNoTrunk}` : String(p.phone || '').trim();
  return { digits, cc, iso, national, nationalTrunk0, nationalNoTrunk, area, prefix, line, e164, full, isUK };
}

const PHONE_CC_TEXT_RE = /country\s*(?:phone\s*)?code|dial(?:l?ing)?\s*code|calling\s*code|phone\s*country|country\s*\/\s*region|phone\s*prefix|indicatif|prefijo|vorwahl|ländervorwahl/i;
const PHONE_CC_WIDGET_SEL = '.iti__flag-container, .iti__selected-flag, .iti__selected-country, .PhoneInputCountry, ' +
  '[data-automation-id="countryPhoneCode"], [data-automation-id*="countryPhoneCode" i], select[id*="phoneNumber-country" i], ' +
  'select[name*="phoneNumber-country" i], select[id*="phone-country" i]';
const PLUS_CODE_RE = /(?:^|[\s(])\+\s?\d{1,3}\b/;

function _phoneCtrlText(c) {
  let label = '';
  try {
    label = typeof vitaReadLabel === 'function' ? (vitaReadLabel(c).label || '') : (typeof readGenericLabelText === 'function' ? readGenericLabelText(c) : '');
  } catch (e) {}
  return [label, c.name, c.id, c.getAttribute && c.getAttribute('aria-label'),
    c.getAttribute && c.getAttribute('data-automation-id'), c.getAttribute && c.getAttribute('title')].filter(Boolean).join(' ');
}

// A <select> whose options mostly look like "+44" / "United Kingdom (+44)".
function _isPlusCodeSelect(sel) {
  if (!sel || sel.tagName !== 'SELECT') return false;
  const opts = [...sel.options].map(o => o.text.trim()).filter(Boolean);
  if (opts.length < 2) return false;
  const hits = opts.filter(t => PLUS_CODE_RE.test(t) || /^\+?\d{1,3}$/.test(t)).length;
  return opts.length < 3 ? hits === opts.length : hits / opts.length >= 0.5;
}

/**
 * The phone field's own country-code control, or null: a select / input /
 * combobox labelled "country code" etc., a select of "+NN" options, or a known
 * widget (intl-tel-input, react-phone-number-input, Workday, LinkedIn).
 * Looks in the field's nearest containers, up to 4 ancestors.
 */
function findPhoneCountryControl(el) {
  if (!el || !el.parentElement) return null;
  let node = el.parentElement;
  for (let depth = 0; depth < 4 && node && node !== document.body; depth++, node = node.parentElement) {
    let widget = null;
    try { widget = node.querySelector(PHONE_CC_WIDGET_SEL); } catch (e) {}
    if (widget && widget !== el && !widget.contains(el)) {
      // react-phone-number-input wraps a real <select> inside the country box.
      const inner = widget.matches && widget.matches('select') ? widget : widget.querySelector && widget.querySelector('select');
      return inner || widget;
    }
    const controls = [...node.querySelectorAll('select, input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), [role="combobox"], button[aria-haspopup="listbox"]')]
      .filter(c => c !== el && !c.contains(el) && !el.contains(c));
    // Once the container is the whole form, stop: the code control is not "next to" the phone.
    if (controls.length > 6) break;
    for (const c of controls) {
      const text = _phoneCtrlText(c);
      if (PHONE_CC_TEXT_RE.test(text)) return c;
      if (_isPlusCodeSelect(c)) return c;
    }
  }
  return null;
}

// Option text/value that stands for this dial code (and, for shared codes
// like +1, this country).
function _ccOptionScore(text, value, parts) {
  const t = String(text || '').trim();
  const v = String(value || '').trim();
  const cc = parts.cc;
  if (!cc) return 0;
  const codeRe = new RegExp(`(^|[^\\d])\\+?\\s?${cc}(?!\\d)`);
  const hasCode = codeRe.test(t) || v === cc || v === '+' + cc || new RegExp(`(^|[^\\d])\\+${cc}(?!\\d)`).test(v);
  const iso = parts.iso;
  const upperT = t.toUpperCase();
  const nameHit = iso && (v.toUpperCase() === iso || new RegExp(`\\b${iso}\\b`).test(upperT) ||
    Object.keys(VITA_COUNTRY_NAME_TO_ISO).some(n => VITA_COUNTRY_NAME_TO_ISO[n] === iso && n.length > 3 && upperT.includes(n)));
  if (hasCode && nameHit) return 3;
  if (hasCode) return 2;
  if (nameHit && !PLUS_CODE_RE.test(t)) return 1; // ISO-valued selects (react-phone-number-input)
  return 0;
}

function _ccControlAlreadySet(ctrl, parts) {
  if (ctrl.tagName === 'SELECT') {
    const o = ctrl.options[ctrl.selectedIndex];
    return !!o && _ccOptionScore(o.text, o.value, parts) >= (parts.cc === '1' && parts.iso ? 3 : 1);
  }
  const shown = [ctrl.value, ctrl.getAttribute && ctrl.getAttribute('title'), ctrl.getAttribute && ctrl.getAttribute('aria-label'), ctrl.textContent].filter(Boolean).join(' ');
  return new RegExp(`\\+\\s?${parts.cc}(?!\\d)`).test(shown);
}

/**
 * Set the phone's country-code control to the profile's code. Overwrites a
 * different site default (+1 etc.): the profile code is the applicant's.
 * Returns a Promise<boolean>.
 */
async function vitaSetPhoneCountryControl(ctrl, parts) {
  if (!ctrl || !parts || !parts.cc) return false;
  try {
    if (_ccControlAlreadySet(ctrl, parts)) return true;
    if (ctrl.tagName === 'SELECT') {
      let best = null, bestScore = 0;
      for (const o of ctrl.options) {
        const s = _ccOptionScore(o.text, o.value, parts);
        if (s > bestScore) { best = o; bestScore = s; }
      }
      if (!best) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (setter) setter.call(ctrl, best.value); else ctrl.value = best.value;
      ctrl.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      ctrl.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return true;
    }
    // intl-tel-input: open the flag list and click the matching country.
    const iti = ctrl.closest && ctrl.closest('.iti');
    if (iti) {
      const trigger = iti.querySelector('.iti__selected-flag, .iti__selected-country, button[aria-haspopup]') || ctrl;
      trigger.click();
      await new Promise(r => setTimeout(r, 150));
      const list = (iti.querySelector('.iti__country-list') || document.querySelector('.iti__country-list, .iti--container .iti__country-list'));
      if (list) {
        const items = [...list.querySelectorAll('[data-dial-code]')].filter(li => li.getAttribute('data-dial-code') === parts.cc);
        const pick = items.find(li => (li.getAttribute('data-country-code') || '').toUpperCase() === parts.iso) || items[0];
        if (pick) { pick.click(); return true; }
      }
      try { document.body.click(); } catch (e) {}
      return false;
    }
    // Plain text code input.
    if (ctrl.tagName === 'INPUT' && !(typeof isDropdownField === 'function' && isDropdownField(ctrl))) {
      const want = /\+/.test(ctrl.placeholder || '') || !ctrl.maxLength || ctrl.maxLength < 0 || ctrl.maxLength > parts.cc.length ? `+${parts.cc}` : parts.cc;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (setter) setter.call(ctrl, want); else ctrl.value = want;
      ctrl.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      ctrl.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return true;
    }
    // Combobox / custom listbox: pick by option text.
    if (typeof selectCustomDropdownOption === 'function') {
      const countryName = Object.keys(VITA_COUNTRY_NAME_TO_ISO).find(n => VITA_COUNTRY_NAME_TO_ISO[n] === parts.iso && n.length > 3) || '';
      return !!(await selectCustomDropdownOption(ctrl, { value: `+${parts.cc}`, label: `${countryName} +${parts.cc}`.trim() }));
    }
  } catch (e) {}
  return false;
}

// Does the field accept this value (maxLength, pattern)?
function _phoneFits(el, value) {
  if (!value) return false;
  const max = el.maxLength;
  if (max && max > 0 && value.length > max) return false;
  const pat = el.getAttribute && el.getAttribute('pattern');
  if (pat) {
    try { if (!new RegExp(`^(?:${pat})$`, 'u').test(value)) return false; } catch (e) {}
  }
  return true;
}

/**
 * The phone value for this input. Split fields (area / prefix / line /
 * extension / code) get their piece. Otherwise: country-code control next to
 * it → national number without trunk 0 (and the control is set); none →
 * full "+44 7700900123", or the national number if the input can't take "+".
 * Records the national fallback on the element so vitaCheckPhoneValidity()
 * can swap it in if the page rejects the full number.
 */
function pickPhoneFormat(el, profile) {
  const parts = vitaPhoneParts(profile);
  if (!parts.digits) return '';
  if (!el) return parts.full || parts.national;

  const attrText = [el.name, el.id, el.placeholder, el.getAttribute ? el.getAttribute('aria-label') : ''].filter(Boolean).join(' ').toLowerCase();

  // Extension field — leave blank
  if (/\bext(?:ension)?\b|^x$|\bx\b/i.test(attrText)) return '';

  // Split fields, by name first: area code / 3-digit prefix / 4-digit line.
  if (/area\s*code|acode|\barea\b/i.test(attrText)) return parts.area;
  if (/prefix|central\s*office|\bexchange\b/i.test(attrText) && !PHONE_CC_TEXT_RE.test(attrText)) return parts.prefix;
  if (/line\s*number|line\s*no|\bline\b|suffix/i.test(attrText)) return parts.line;
  // Unnamed split boxes: 3-3-4 maxlength inputs side by side.
  if ((el.maxLength === 3 || el.maxLength === 4) && parts.area && !/country/i.test(attrText) && el.parentElement) {
    const box = el.closest('fieldset, [role="group"]') || el.parentElement.parentElement || el.parentElement;
    const split = [...box.querySelectorAll('input')].filter(i => i.maxLength === 3 || i.maxLength === 4);
    if (split.length >= 2) {
      const threes = split.filter(i => i.maxLength === 3);
      if (el.maxLength === 4) return parts.line;
      return threes.indexOf(el) === 0 ? parts.area : parts.prefix;
    }
  }

  // This input IS the country code
  if (PHONE_CC_TEXT_RE.test(attrText)) {
    return parts.cc ? (el.maxLength > 0 && el.maxLength <= parts.cc.length ? parts.cc : `+${parts.cc}`) : '';
  }

  const ph = (el.placeholder || '').trim();
  const ctrl = findPhoneCountryControl(el);
  try { el.dataset.vitaPhone = '1'; } catch (e) {}

  if (ctrl) {
    // Separate code control: national digits only, set the code if needed.
    if (parts.cc) { vitaSetPhoneCountryControl(ctrl, parts).catch(() => {}); }
    try { delete el.dataset.vitaPhoneAlt; } catch (e) {}
    if (parts.cc === '1' && parts.area && /[()\-]/.test(ph)) return `(${parts.area}) ${parts.prefix}-${parts.line}`;
    return parts.nationalNoTrunk || parts.national;
  }

  // No code control. Placeholders that clearly ask for a national format win.
  if (parts.cc === '1' && parts.area && /^\(?\d{3}\)?[\s-]?\d{3}-\d{4}$|\(\d{3}\)|x{3}-x{4}/i.test(ph)) {
    return `(${parts.area}) ${parts.prefix}-${parts.line}`;
  }
  if (/^0\d/.test(ph) && parts.nationalTrunk0) return parts.nationalTrunk0;
  if (ph.startsWith('+') && !/\s/.test(ph) && _phoneFits(el, parts.e164)) {
    el.dataset.vitaPhoneAlt = parts.nationalTrunk0;
    return parts.e164;
  }

  const full = parts.full;
  if (!parts.cc) return full || parts.national;
  if (!_phoneFits(el, full)) {
    if (_phoneFits(el, parts.e164)) { el.dataset.vitaPhoneAlt = parts.nationalTrunk0; return parts.e164; }
    return parts.nationalTrunk0;
  }
  el.dataset.vitaPhoneAlt = parts.nationalTrunk0;
  return full;
}

// After a phone fill: if the page flags the full number as invalid, refill
// with the national number. Returns true if it swapped the value.
function vitaCheckPhoneValidity(el) {
  try {
    if (!el || !el.dataset || el.dataset.vitaPhone !== '1') return false;
    const alt = el.dataset.vitaPhoneAlt;
    if (!alt || el.value === alt) return false;
    const v = el.validity;
    const bad = v && (v.patternMismatch || v.typeMismatch || v.tooLong);
    if (!bad) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(el, alt); else el.value = alt;
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    delete el.dataset.vitaPhoneAlt;
    return true;
  } catch (e) { return false; }
}

// Does this element hold a phone number (by label / name / type)?
function vitaIsPhoneField(el, labelText) {
  if (!el || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return false;
  if (el.type === 'tel') return true;
  const t = `${labelText || ''} ${el.name || ''} ${el.id || ''} ${el.getAttribute && el.getAttribute('autocomplete') || ''}`;
  if (PHONE_CC_TEXT_RE.test(t) && !/number/i.test(t)) return false;
  return /\b(phone|mobile|cell|telephone|tel)\b|téléphone|telefono|telefon|móvil|cellulare|portable/i.test(t);
}

// ─── Generic label → profile key mappings ───────────────────────────────────
// Tried first on unknown sites before calling AI. Order matters: more specific first.

const GENERIC_LABEL_MAPPINGS = [
  // Name variants
  { patterns: [/first\s*name/i, /given\s*name/i, /forename/i, /fname/i],            profileKey: 'firstName' },
  { patterns: [/last\s*name/i,  /family\s*name/i, /surname/i,  /lname/i],           profileKey: 'lastName' },
  { patterns: [/full\s*name/i,  /your\s*name/i,   /^name$/i],                        profileKey: 'firstName', transform: 'fullName' },

  // Contact
  { patterns: [/e[\s-]?mail/i], profileKey: 'email' },
  { patterns: [/phone/i, /mobile/i, /cell/i, /tel(?:ephone)?/i], profileKey: 'phone', transform: 'smartPhone' },

  // Location
  { patterns: [/address\s*(?:line\s*2|2)|apt|suite|unit|flat/i], profileKey: 'addressLine2' },
  { patterns: [/^((street|home|mailing|postal|residential)\s+)?address(?:\s*(?:line\s*1|1))?$/i, /^street(?:\s*address)?$/i], profileKey: 'addressLine1' },
  { patterns: [/county/i], profileKey: 'county', transform: 'county' },
  { patterns: [/city|town|locality/i], profileKey: 'city' },
  { patterns: [/country|nation/i], profileKey: 'country' },
  { patterns: [/state|province|region/i], profileKey: 'state', transform: 'stateOrCounty' },
  { patterns: [/zip/i, /postal/i, /post\s*code/i], profileKey: 'zipCode' },

  // Professional
  { patterns: [/current\s*(job\s*)?title/i, /^job\s*title/i, /^current\s*(position|role)$/i, /^(your\s+)?title$/i], profileKey: 'currentTitle' },
  { patterns: [/years.*experience/i, /experience.*years/i, /how\s+many\s+years/i],  profileKey: 'yearsOfExperience' },
  { patterns: [/salary/i, /compensation/i, /desired\s*pay/i, /expected.*pay/i],     profileKey: 'expectedSalary' },

  // URLs / social
  { patterns: [/linkedin/i],                                                           profileKey: 'linkedIn' },
  { patterns: [/github/i],                                                             profileKey: 'github' },
  { patterns: [/website/i, /portfolio/i, /personal\s*url/i, /^url$/i],               profileKey: 'website' },
];

/**
 * Extract the best label text for a visible input/textarea/select.
 * Works in any page context (no access to modal). Used by generic fill and AI fallback.
 */
function getGenericLabelText(el) {
  // One label reader for every pass (field-scanner.js); this file's own
  // reader stays as the fallback when the scanner isn't loaded.
  let raw = '';
  try { if (typeof vitaReadLabel === 'function') raw = vitaReadLabel(el).label || ''; } catch (e) {}
  if (!raw) raw = readGenericLabelText(el);
  return typeof vitaCanonicalLabel === 'function' ? vitaCanonicalLabel(raw) : raw;
}

function readGenericLabelText(el) {
  // aria-label / aria-labelledby (highest priority — explicit semantic)
  if (el.getAttribute('aria-label')) return el.getAttribute('aria-label').trim();
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy.split(/\s+/).map(id => document.getElementById(id)?.textContent?.trim()).filter(Boolean).join(' ');
    if (text) return text;
  }
  // <label for="id"> — looked up in the field's own tree (page or shadow root)
  const tree = (el.getRootNode && el.getRootNode().querySelector) ? el.getRootNode() : document;
  if (el.id) {
    const lbl = tree.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (lbl) return lbl.textContent.trim();
  }
  // Web component host label (SmartRecruiters spl-input label="LinkedIn")
  if (tree !== document && tree.host) {
    const h = tree.host;
    const hl = h.getAttribute('label') || h.getAttribute('aria-label');
    if (hl) return hl.trim();
  }
  // parent <label>
  const parentLbl = el.closest('label');
  if (parentLbl) return parentLbl.textContent.trim();
  // traverse up to 5 ancestor levels looking for a sibling label element
  let ancestor = el.parentElement;
  for (let i = 0; i < 5; i++) {
    if (!ancestor) break;
    const lbl = ancestor.querySelector('label, legend');
    if (lbl && !lbl.contains(el)) {
      const t = lbl.textContent.trim();
      if (t) return t;
    }
    ancestor = ancestor.parentElement;
  }
  // nearest wrapper for .label / [class*="label"] selectors — climb a few
  // ancestors so sibling label blocks are found too (e.g. Lever custom
  // questions: .application-label and .application-field are siblings inside
  // the question div, not nested in a <label>).
  let wrap = el.parentElement;
  for (let i = 0; i < 4 && wrap; i++, wrap = wrap.parentElement) {
    const lbl = wrap.querySelector('.application-label, .label, [class*="label"], [class*="title"], .text');
    if (lbl && !lbl.contains(el)) {
      const t = lbl.textContent.trim();
      if (t) return t;
    }
  }
  // placeholder last — may be an example value not a field name
  if (el.placeholder) return el.placeholder.trim();
  // name / id as last resort
  return el.name || el.id || '';
}

/**
 * Fill all visible unfilled text inputs/textareas using generic label → profile key mapping.
 * Returns number of fields filled.
 * @param {object} profile - from buildProfileForAI()
 */
// Resolve the generic label -> profile mapping for a piece of text (field
// label, placeholder, or raw input name / id). Returns the mapping or null.
// Broad patterns (role / title / position / address / city…) only count on a
// short label: "Describe a role where…" is a custom question, not a job title.
const GENERIC_BROAD_KEYS = new Set(['currentTitle', 'addressLine1', 'addressLine2', 'city', 'country', 'state', 'county', 'firstName', 'expectedSalary', 'website']);
function genericMappingFor(text, section) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (typeof vitaIsThirdPartyContext === 'function' && vitaIsThirdPartyContext(t, section || '')) return null;
  if (typeof vitaIsOpenQuestion === 'function' ? vitaIsOpenQuestion(t) : /^(why|describe|tell us|explain|please describe)/i.test(t)) return null;
  const words = t.split(/\s+/).length;
  for (const mapping of GENERIC_LABEL_MAPPINGS) {
    if (GENERIC_BROAD_KEYS.has(mapping.profileKey) && words > 5) continue;
    if (mapping.patterns.some(p => p.test(t))) {
      if (mapping.transform === 'fullName' && typeof vitaIsFieldEnabled === 'function' && !vitaIsFieldEnabled('fullName')) return null;
      return mapping;
    }
  }
  return null;
}

// Format work experience description: ensure `* ` bullet per line,
// collapse extra spaces, strip blank lines, rejoin PDF-wrapped lines.
function vitaFormatBulletDescription(raw) {
  if (!raw) return '';
  let s = String(raw).replace(/\r\n?/g, '\n').replace(/[\u00a0\t]+/g, ' ');
  s = s.replace(/\s*([•●▪▫◦‣⁃])\s*/g, '\n$1 ');
  const rawLines = s.split('\n').map(l => l.replace(/ {2,}/g, ' ').trim()).filter(Boolean);
  const merged = [];
  const bulletStart = /^([*•●▪▫◦‣⁃–—-]|\d+[.)])\s+/;
  const justBullet = /^[*•●▪▫◦‣⁃–—-]+$/;
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (justBullet.test(line)) continue;
    if (merged.length > 0 && !bulletStart.test(line)) {
      const prev = merged[merged.length - 1];
      if (/[a-zA-Z]-$/.test(prev) && /^[a-z]/.test(line)) {
        merged[merged.length - 1] = prev.slice(0, -1) + line;
        continue;
      }
      if (!/[.!?;:)]$/.test(prev) && /^[a-z(,/%0-9]/.test(line)) {
        merged[merged.length - 1] = prev + ' ' + line;
        continue;
      }
    }
    merged.push(line);
  }
  return merged
    .map(l => l.replace(/^[*•●▪▫◦‣⁃–—-]+\s*/, '').replace(/ {2,}/g, ' ').trim())
    .filter(Boolean)
    .map(l => `* ${l}`)
    .join('\n');
}

// Detect whether a form element is a dropdown / combobox / autocomplete widget
// (including web-component shadow hosts like SmartRecruiters spl-autocomplete).
function isDropdownField(el) {
  if (!el || !el.tagName) return false;
  if (el.tagName === 'SELECT') return true;
  if (el.tagName === 'TEXTAREA') return false;
  const role = (el.getAttribute('role') || '').toLowerCase();
  if (role === 'combobox' || role === 'listbox') return true;
  const haspopup = (el.getAttribute('aria-haspopup') || '').toLowerCase();
  if (haspopup && haspopup !== 'false') return true;
  const ac = (el.getAttribute('aria-autocomplete') || '').toLowerCase();
  if (ac && ac !== 'none') return true;
  if (el.hasAttribute('list')) return true;
  const uxi = (el.getAttribute('data-uxi-widget-type') || '').toLowerCase();
  if (uxi === 'selectinput' || uxi === 'multiselect') return true;
  if (el.closest && el.closest(
    '[role="combobox"], [role="listbox"], [aria-haspopup="listbox"], ' +
    '.select2-container, .react-select__control, .ant-select, .fab-Select, ' +
    '[data-uxi-widget-type="selectinput"], [data-automation-id*="dropdown" i], ' +
    'spl-autocomplete, spl-dropdown, spl-multiselect-autocomplete'
  )) return true;
  let cur = el;
  for (let i = 0; i < 4 && cur; i++) {
    const rn = cur.getRootNode ? cur.getRootNode() : null;
    if (!rn || !rn.host) break;
    const h = rn.host;
    if (/^(SPL-AUTOCOMPLETE|SPL-DROPDOWN|SPL-MULTISELECT-AUTOCOMPLETE|SDF-SELECT-SIMPLE|OJ-SELECT-SINGLE)$/i.test(h.tagName)) return true;
    const hr = (h.getAttribute('role') || '').toLowerCase();
    if (hr === 'combobox' || hr === 'listbox') return true;
    if ((h.getAttribute('aria-haspopup') || '').toLowerCase() === 'listbox') return true;
    cur = h;
  }
  return false;
}

const DROPDOWN_OPT_SEL = 'spl-select-option, [role="option"], [role="menuitem"], option, li[data-selectable], .fab-MenuOption, .react-select__option, .select2-results__option, .ant-select-item-option, [data-automation-label]';

function _queryDeepDropdownOpts(root, out, seen) {
  if (!root || !root.querySelectorAll) return;
  try {
    for (const o of root.querySelectorAll(DROPDOWN_OPT_SEL)) {
      if (!seen.has(o)) { seen.add(o); out.push(o); }
    }
    for (const c of root.querySelectorAll('*')) {
      if (c.shadowRoot) _queryDeepDropdownOpts(c.shadowRoot, out, seen);
    }
  } catch (e) {}
}

function _dropdownOptText(o) {
  return (o.getAttribute('label') || o.getAttribute('data-automation-label') || o.textContent || o.getAttribute('aria-label') || o.value || '').replace(/\s+/g, ' ').trim();
}

function collectDropdownOptionElements(el) {
  const out = [];
  const seen = new Set();
  if (!el) return out;
  if (el.tagName === 'SELECT') {
    return [...el.options].filter(o => o.value !== '' || o.text.trim());
  }
  const listId = el.getAttribute('list');
  if (listId) {
    const dl = document.getElementById(listId);
    if (dl) _queryDeepDropdownOpts(dl, out, seen);
  }
  for (const attr of ['aria-controls', 'aria-owns']) {
    for (const id of (el.getAttribute(attr) || '').split(/\s+/).filter(Boolean)) {
      const target = (el.ownerDocument || document).getElementById(id);
      if (target) _queryDeepDropdownOpts(target, out, seen);
    }
  }
  let cur = el;
  for (let hop = 0; hop < 4 && cur; hop++) {
    const hostWrap = cur.closest ? cur.closest('spl-autocomplete, spl-dropdown, spl-multiselect-autocomplete, [role="combobox"], .fab-Select, .select2-container, .ant-select, .react-select__control') : null;
    if (hostWrap) {
      _queryDeepDropdownOpts(hostWrap, out, seen);
      if (hostWrap.shadowRoot) _queryDeepDropdownOpts(hostWrap.shadowRoot, out, seen);
    }
    const rn = cur.getRootNode ? cur.getRootNode() : null;
    if (rn && rn.host) {
      _queryDeepDropdownOpts(rn, out, seen);
      if (/^(SPL-AUTOCOMPLETE|SPL-DROPDOWN|SPL-MULTISELECT-AUTOCOMPLETE)$/i.test(rn.host.tagName)) {
        _queryDeepDropdownOpts(rn.host, out, seen);
        if (rn.host.shadowRoot) _queryDeepDropdownOpts(rn.host.shadowRoot, out, seen);
      }
      cur = rn.host;
    } else break;
  }
  for (const box of document.querySelectorAll('[role="listbox"], .select2-results, .fab-Menu, .ant-select-dropdown:not(.ant-select-dropdown-hidden), .react-select__menu, [data-automation-activepopup="true"]')) {
    if (isRendered(box)) _queryDeepDropdownOpts(box, out, seen);
  }
  return out;
}

function collectDropdownOptions(el) {
  return collectDropdownOptionElements(el)
    .map(_dropdownOptText)
    .filter(t => t && !/^(select|choose|--|please select|none selected)/i.test(t));
}

async function openAndCollectDropdown(el) {
  let optEls = collectDropdownOptionElements(el);
  if (!optEls.length) {
    try {
      el.focus();
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      el.click();
    } catch (e) {}
    await new Promise(r => setTimeout(r, 240));
    optEls = collectDropdownOptionElements(el);
  }
  return optEls;
}

async function inspectDropdownOptions(el) {
  let texts = collectDropdownOptions(el);
  if (texts.length) return texts;
  if (!el || el.tagName === 'SELECT') return texts;
  const optEls = await openAndCollectDropdown(el);
  texts = optEls.map(_dropdownOptText).filter(t => t && !/^(select|choose|--|please select|none selected)/i.test(t));
  try {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
    el.blur();
  } catch (e) {}
  return texts;
}

function isYesNoOptionSet(texts) {
  if (!Array.isArray(texts) || texts.length < 2 || texts.length > 5) return false;
  const norm = texts.map(t => String(t || '').trim().toLowerCase());
  const hasYes = norm.some(t => /^(yes|oui|s[íi]|ja|y|true)\b/i.test(t));
  const hasNo = norm.some(t => /^(no|non|nein|n|false)\b/i.test(t));
  return hasYes && hasNo;
}

function isYesNoQuestion(label, texts) {
  if (isYesNoOptionSet(texts)) return true;
  const q = String(label || '').trim().toLowerCase();
  if (!q) return false;
  if (/^(do|are|is|will|have|can|would|should|did|does|were|was)\s/i.test(q)) return true;
  if (/\b(yes\s*(\/|or)\s*no)\b/i.test(q)) return true;
  return false;
}

function _matchOptionElement(optEls, { value, label, profile, isEEO }) {
  const items = optEls
    .map(el => ({ el, text: _dropdownOptText(el) }))
    .filter(x => x.text && !/^(select|choose|--|please select|none selected)/i.test(x.text));
  if (!items.length) return null;
  const texts = items.map(x => x.text);

  if (isEEO && typeof window.VITA_TAXONOMY !== 'undefined' && window.VITA_TAXONOMY.matchDeclineOption) {
    const idx = window.VITA_TAXONOMY.matchDeclineOption(texts);
    if (idx >= 0) return items[idx];
  }
  if (label && profile) {
    const isYesNo = isYesNoQuestion(label, texts);
    if (isYesNo) {
      let yn = null;
      const qType = detectQuestionType(label);
      if (qType) yn = resolveYesNoAnswer(qType, profile);
      if (!yn) {
        if (/require.*sponsor|need.*sponsor|support.*visa|sponsorship/i.test(label)) {
          yn = String(profile.visaSponsorship || 'no').toLowerCase();
        } else if (/valid.*(visa|permit|authori)|right\s+to\s+work|authori[sz]|eligible|share\s+code/i.test(label)) {
          yn = String(profile.legallyAuthorized || 'yes').toLowerCase();
        } else if (/student/i.test(label)) {
          yn = profile.visaType === 'student' ? 'yes' : 'no';
        }
      }
      if (yn) {
        const hit = items.find(x => matchYesNoOption(x.text, yn));
        if (hit) return hit;
      }
    } else if (/visa|permit|status|authori[sz]|citizen|resident|sponsor|right\s+to\s+work|eligibility/i.test(label) && typeof vitaMatchVisaStatusOption === 'function') {
      const pick = vitaMatchVisaStatusOption(label, texts, {
        region: profile.workRegion,
        visaType: profile.visaType,
        visaTypeOther: profile.visaTypeOther,
        statusLabel: profile.visaStatusLabel,
      });
      if (pick) {
        const hit = items.find(x => x.text === pick);
        if (hit) return hit;
      }
    }

    if (/county|state|province|region/i.test(label)) {
      const county = resolveCounty(profile).toLowerCase();
      const state = String(profile.state || '').toLowerCase();
      const city = String(profile.city || '').toLowerCase();
      let hit = null;
      if (county) {
        hit = items.find(x => x.text.toLowerCase() === county || x.text.toLowerCase().includes(county));
      }
      if (!hit && state) {
        hit = items.find(x => x.text.toLowerCase() === state || x.text.toLowerCase().startsWith(state));
      }
      if (!hit && city) {
        hit = items.find(x => x.text.toLowerCase() === city || x.text.toLowerCase().includes(city));
      }
      if (hit) return hit;
    }
  }
  if (value) {
    const norm = s => String(s).toLowerCase().replace(/['’]/g, '').trim();
    const w = norm(value);
    if (w) {
      let hit = items.find(x => norm(x.text) === w)
        || items.find(x => norm(x.text).startsWith(w))
        || items.find(x => norm(x.text).includes(w));
      if (!hit && w.length <= 80) {
        hit = items.find(x => w.includes(norm(x.text)) && norm(x.text).length >= 2);
      }
      if (!hit && w.length > 20) {
        const words = w.split(/[^a-z0-9]+/).filter(t => t.length >= 3);
        let best = null, bestScore = 0;
        for (const it of items) {
          const ot = norm(it.text);
          const score = words.filter(t => ot.includes(t)).length;
          if (score > bestScore) { bestScore = score; best = it; }
        }
        if (bestScore >= 1) hit = best;
      }
      if (hit) return hit;
    }
  }
  return null;
}

async function selectCustomDropdownOption(el, opts) {
  if (!el || el.dataset.vitaSkipped === '1') return false;
  if (el.tagName === 'SELECT') {
    const optEls = [...el.options];
    const hit = _matchOptionElement(optEls, opts || {});
    if (!hit) return false;
    el.value = hit.el.value;
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    el.dataset.vitaFilled = '1';
    return true;
  }
  const optEls = await openAndCollectDropdown(el);
  const hit = _matchOptionElement(optEls, opts || {});
  if (hit) {
    try { hit.el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
    try {
      hit.el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      hit.el.click();
    } catch (e) {}
    await new Promise(r => setTimeout(r, 80));
    try {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
      el.blur();
    } catch (e) {}
    el.dataset.vitaFilled = '1';
    vitaFlashFilled(el);
    return true;
  }
  try {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
    el.blur();
  } catch (e) {}
  return false;
}

async function fillCustomDropdownsAsync(container, profile) {
  let filled = 0;
  try {
    const candidates = deepQueryAll(
      'input:not([type="hidden"]):not([type="file"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"]), ' +
      '[role="combobox"], button[aria-haspopup="listbox"]'
    );
    const seen = new Set();
    for (const el of candidates) {
      if (seen.has(el)) continue;
      seen.add(el);
      if (!isRendered(el) || el.dataset.vitaFilled || el.dataset.vitaSkipped === '1') continue;
      if ((parseInt(el.dataset.vitaTries || '0', 10) || 0) >= 3) { el.dataset.vitaSkipped = '1'; continue; }
      if (!isDropdownField(el)) continue;
      if (el.tagName === 'INPUT' && el.value && el.value.trim()) continue;
      const label = getGenericLabelText(el);
      if (!label) continue;
      const section = (typeof vitaSectionFor === 'function' ? vitaSectionFor(el) : '') || '';
      if (typeof vitaIsThirdPartyContext === 'function' && vitaIsThirdPartyContext(label, section)) continue;
      const isEEO = typeof window.VITA_TAXONOMY !== 'undefined' && window.VITA_TAXONOMY.isEEOQuestion && window.VITA_TAXONOMY.isEEOQuestion(label);
      const qType = detectQuestionType(label);
      const isVisa = /visa|permit|status|authori[sz]|citizen|resident|sponsor|right\s+to\s+work|eligibility/i.test(label);
      const isRegion = /county|state|province|region/i.test(label);
      if (!isEEO && !qType && !isVisa && !isRegion) continue;
      if (isEEO && typeof vitaIsFieldEnabled === 'function' && !vitaIsFieldEnabled('eeo')) continue;
      const ok = await selectCustomDropdownOption(el, { label, profile, isEEO });
      if (ok) filled++;
    }
  } catch (e) {}
  return filled;
}

// Text fields the generic label mapping would fill: [{ el, value }].
function genericFillPlan(profile) {
  const plan = [];
  const inputs = deepQueryAll(
    'input:not([type="hidden"]):not([type="file"]):not([type="submit"])' +
    ':not([type="button"]):not([type="checkbox"]):not([type="radio"]), textarea'
  );
  for (const input of inputs) {
    if (!isRendered(input)) continue;       // hidden
    if (input.dataset.vitaFilled || input.dataset.vitaSkipped === '1') continue;
    if ((parseInt(input.dataset.vitaTries || '0', 10) || 0) >= 3) { input.dataset.vitaSkipped = '1'; continue; }
    if (input.value?.trim()) continue;       // already has a value
    const dropdown = isDropdownField(input);
    const labelText = getGenericLabelText(input);
    if (!labelText) continue;
    let section = '';
    try { section = (typeof vitaSectionFor === 'function' ? vitaSectionFor(input) : '') || ''; } catch (e) {}
    if (typeof vitaIsThirdPartyContext === 'function' && vitaIsThirdPartyContext(labelText, section)) continue;
    let planned = false;
    let mapping = genericMappingFor(labelText, section);
    if (!mapping) {
      const attrText = [input.name, input.id].filter(Boolean).join(' ');
      mapping = attrText ? genericMappingFor(attrText, section) : null;
    }
    if (mapping && !dropdown) {
      const value = resolveProfileValue(mapping, profile, '', input);
      if (value) { plan.push({ el: input, value: String(value) }); planned = true; }
    }
    if (!planned && !dropdown) {
      const edu = Array.isArray(profile.education) ? profile.education : [];
      const attrText2 = [input.name, input.id].filter(Boolean).join(' ');
      const eduText = `${labelText} ${attrText2}`;
      const eduField = {
        label: eduText, section, help: '', occurrence: 1,
      };
      const entry = typeof vitaEducationEntryFor === 'function' ? vitaEducationEntryFor(eduField, edu) : (edu[0] || null);
      let eduValue = '';
      if (/school|university|college|institut|academy/i.test(eduText) && entry && entry.school) eduValue = entry.school;
      else if (/degree|diploma|qualification|post.?graduate|master|m\.?sc|b\.eng|gpa|mba/i.test(eduText) && entry && entry.degree) eduValue = entry.degree;
      else if (/field of study|fieldofstudy|specialization|major|field/i.test(eduText) && entry && (entry.field || entry.major)) eduValue = entry.field || entry.major;
      else if (/year|graduat|grad/i.test(eduText) && entry && (entry.gradYear || entry.year)) eduValue = entry.gradYear || entry.year;
      if (eduValue) { plan.push({ el: input, value: String(eduValue) }); planned = true; }
    }
    // Work-auth free-text (visa / work permit details) — ONLY for real text inputs/textareas, NEVER dropdowns/comboboxes.
    if (!planned && !dropdown && profile.rightToWorkText && isRightToWorkTextQuestion(labelText)) {
      plan.push({ el: input, value: profile.rightToWorkText });
    }
  }
  return plan;
}

/**
 * Fill all visible unfilled text inputs/textareas using generic label → profile key mapping.
 * Returns number of fields filled.
 * @param {object} profile - from buildProfileForAI()
 */
function fillWithGenericFormat(profile) {
  const plan = genericFillPlan(profile);
  plan.forEach(({ el, value }) => fillElement(el, value));
  const stuck = plan.filter(({ el }) => el.dataset.vitaFilled).length;
  // Also handle yes/no radios and selects using detectQuestionType
  return stuck + _fillYesNoGeneric(profile);
}

/** Same as fillWithGenericFormat, pausing between fields (pause() → Promise). */
async function fillWithGenericFormatPaced(profile, pause) {
  const plan = genericFillPlan(profile);
  for (const { el, value } of plan) {
    if (el.dataset.vitaFilled || el.value?.trim()) continue;
    try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) {}
    fillElement(el, value);
    if (pause) await pause();
  }
  const stuck = plan.filter(({ el }) => el.dataset.vitaFilled).length;
  const dd = await fillCustomDropdownsAsync(document.body, profile);
  return stuck + dd + _fillYesNoGeneric(profile);
}

function _fillYesNoGeneric(profile) {
  let filled = 0;
  // Radios — grouped by name (covers fieldset and bare <ul> groups alike)
  filled += fillRadioGroupsByName(document, profile);
  // Selects
  document.querySelectorAll('select').forEach(sel => {
    if (!sel.offsetParent || sel.dataset.vitaFilled || sel.dataset.vitaSkipped === '1' || (sel.value && sel.selectedIndex > 0)) return;
    if ((parseInt(sel.dataset.vitaTries || '0', 10) || 0) >= 3) { sel.dataset.vitaSkipped = '1'; return; }
    const qLabel = getGenericLabelText(sel);
    const qSection = (typeof vitaSectionFor === 'function' ? vitaSectionFor(sel) : '') || '';
    if (typeof vitaIsThirdPartyContext === 'function' && vitaIsThirdPartyContext(qLabel, qSection)) return;
    const qType = detectQuestionType(qLabel);
    const answer = qType ? resolveYesNoAnswer(qType, profile) : null;
    if (!answer) return;
    const match = [...sel.options].find(o => matchYesNoOption(o.text, answer));
    if (match) { sel.value = match.value; sel.dispatchEvent(new Event('change', { bubbles: true })); filled++; }
  });
  return filled;
}

/**
 * Find a generic "Next / Continue" button on any page.
 */
function findGenericNextButton() {
  return [...document.querySelectorAll('button, input[type="submit"], a[role="button"]')]
    .find(el => el.offsetParent &&
      /\b(next|continue|proceed|forward|weiter|suivant|siguiente)\b/i
        .test(el.textContent + el.value + (el.getAttribute('aria-label') || ''))
    ) || null;
}

/**
 * Find a generic "Submit / Apply" button on any page.
 */
function findGenericSubmitButton() {
  return [...document.querySelectorAll('button, input[type="submit"]')]
    .find(el => el.offsetParent &&
      /\b(submit|apply|send|finish|complete|review.*submit|einreichen)\b/i
        .test(el.textContent + el.value + (el.getAttribute('aria-label') || '')) &&
      !/next|continue/i.test(el.textContent + el.value)
    ) || null;
}

/**
 * Returns true if current page looks like a submission confirmation.
 */
function isConfirmationPage() {
  const text = document.body.innerText.toLowerCase();
  return /thank\s*you.*(?:application|applying|submitt)|application.*(?:received|submitted|complete)|successfully\s*(?:applied|submitted)/i.test(text);
}

// ─── Shared question-type detection ─────────────────────────────────────────
// Used by both fillATSForm (ATS loop) and LinkedIn modal radio/select handlers.

/**
 * Classify a form question label into a profile key category.
 * Returns: 'visaSponsorship' | 'legallyAuthorized' | 'willingToRelocate' |
 *          'securityClearance' | 'driversLicense' | null
 */
function detectQuestionType(text) {
  const q = text.toLowerCase().trim();

  // Work authorization — check first, it's more specific than generic visa mentions.
  // Includes UK spelling (authorised/authorisation, right to live, share code)
  // and CA tokens (PGWP, open work permit) alongside US phrasing.
  if (q.match(
    /legal(?:ly)?\s*authoriz|authoriz(?:ed)?\s*(?:to\s*)?work|authoris|right\s+to\s+work|right\s+to\s+live|share\s+code|eligible\s+to\s+work|permitted\s+to\s+work|lawful(?:ly)?\s*authoriz|work\s+without\s*(?:visa\s*)?sponsor|currently\s*authoriz|already\s*authoriz|authorization\s*to\s*work|us\s*citizen\s*or|permanent\s*resident|citizen\s*or\s*national|pgwp|open\s+work\s+permit|graduate\s+(?:route|visa)|uk\s+work\s+eligib|can\s+work\s+in/
  )) {
    return 'legallyAuthorized';
  }

  // Future sponsorship — check before generic sponsorship (more specific)
  if (q.match(
    /future.*sponsor|sponsor.*future|will.*(require|need).*sponsor.*future|employment.*(end|expire|expiration)|now\s+or\s+in\s+the\s+future/
  )) {
    return 'sponsorshipFuture';
  }

  // Visa sponsorship / require sponsorship
  if (q.match(
    /require.*(?:visa|sponsor|work\s*permit|employ.*authoriz|immigration)|(?:visa|sponsor(?:ship)?|work\s*permit|h[- ]?1[ab]|h1[ab]\b|opt\b|ead\b|green\s*card).*(?:requir|need|support|provid|future|status)|sponsor.*(?:now|future|current|employ)|employ.*visa\s*status|immigration\s*(?:status|sponsor)|will\s+(?:you|i)\s+.*(?:require|need).*sponsor|now\s+or\s+in\s+the\s+future|future.*work\s*authoriz/
  )) {
    return 'visaSponsorship';
  }

  // Remote-only preference
  if (q.match(/remote\s*(only|work|position)|work\s*from\s*home|wfh/i)) {
    return 'remoteOnly';
  }

  // Catch remaining standalone visa/sponsor phrases
  if (q.match(/visa\s*sponsor|sponsor(?:ship)?\s*(?:for|to|visa|work|employ)|work\s*permit\s*(?:requir|needed)/)) {
    return 'visaSponsorship';
  }

  // Relocation
  if (q.match(/\brelocat|\bwilling\s*(?:to\s*)?(?:move|relocat)|open\s*to\s*(?:re)?locat|move\s*(?:to|for)\s*(?:the\s*)?(?:position|role|job)|commut/)) {
    return 'willingToRelocate';
  }

  // Security clearance
  if (q.match(/security\s*clearance|hold\s*(?:a\s*)?clearance|classified\s*access|secret\s*clearance|top\s*secret|dod\s*clearance/)) {
    return 'securityClearance';
  }

  // Driver's license
  if (q.match(/driver['’s]*\s*licen[sc]e|driving\s*licen[sc]e|valid\s*licen[sc]e|licen[sc]e.*driv/)) {
    return 'driversLicense';
  }

  // Public-administration / public-sector roles (common "No")
  if (q.match(/public\s+(administration|sector|office|service)|government\s+(role|position|office|employee)|civil\s+serv/)) {
    return 'publicOfficeRole';
  }

  return null;
}

/**
 * True when the label describes a free-text work-authorization / visa question
 * (as opposed to a yes/no sponsorship question). These must be answered from
 * the user's configured profile text, never invented.
 */
function isRightToWorkTextQuestion(text) {
  const q = String(text || '').toLowerCase().trim();
  if (!q) return false;
  if (/^(do|are|is|will|have|can|would|should|did|does|were|was)\s/i.test(q)) return false;
  if (/\b(yes\s*(\/|or)\s*no)\b/i.test(q)) return false;
  return /what\s+(kind|type|sort)\s+of\s+(visa|work\s+permit|permit|status)|(visa|work\s+permit|permit)s?\s+(you\s+)?(hold|have|allows?|lets?)\s+(details|type|status)|work\s+authorization\s+(details|status)|(visa|immigration)\s+(details|status|type)|share\s+code/i.test(q);
}

/**
 * Match an option's text to a yes/no answer using a prefix test, so that
 * options like "Yes, I would need support from the employer" and "No, I do not"
 * resolve correctly (exact-equality matching misses these).
 */
function matchYesNoOption(optionText, answer) {
  const t = String(optionText || '').trim().toLowerCase();
  if (answer === 'yes') return /^(yes|oui|s[íi]|ja|y|true)\b/.test(t) || /^(yes|oui|s[íi]|ja)\b/.test(t);
  if (answer === 'no') return /^(no|non|nein|n|false)\b/.test(t);
  return false;
}

/**
 * True when the page presents a human-verification challenge. Bot must not
 * loop trying to submit through it — fill the form and hand off to the user.
 */
function hasCaptchaChallenge() {
  try {
    if (document.querySelector(
      'iframe[src*="hcaptcha"], iframe[src*="recaptcha"], iframe[title*="captcha" i],' +
      ' .h-captcha, #h-captcha, .g-recaptcha, [data-sitekey], .cf-turnstile'
    )) return true;
    return /hcaptcha|recaptcha|i'?m not a robot|verify you are human/i.test(document.body?.innerText || '');
  } catch (e) {
    return false;
  }
}

/**
 * Given a question type and user profile, return 'yes' or 'no'.
 */
function resolveYesNoAnswer(questionType, profile) {
  if (typeof vitaIsQuestionTypeEnabled === 'function' && !vitaIsQuestionTypeEnabled(questionType)) return null;
  const pick = (val, fallback) => String(val !== undefined && val !== null && val !== '' ? val : fallback).toLowerCase();
  switch (questionType) {
    case 'visaSponsorship':   return pick(profile.visaSponsorship, 'no');
    case 'sponsorshipFuture': return pick(profile.sponsorshipFuture, profile.visaSponsorship || 'no');
    case 'legallyAuthorized': return pick(profile.legallyAuthorized, 'yes');
    case 'willingToRelocate': return pick(profile.willingToRelocate, 'no');
    case 'securityClearance': return pick(profile.securityClearance, 'no');
    case 'driversLicense':    return pick(profile.driversLicense, 'yes');
    case 'publicOfficeRole':  return pick(profile.publicOfficeRole, 'no');
    case 'remoteOnly':        return pick(profile.remoteOnly, null);
    default:                  return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

// ─── XPath layer (Simplify-derived static pack) ─────────────────────────────
// The converted pack stores XPath selectors (lossless from Simplify). These
// helpers evaluate them and fill with values-map semantics:
//   values: { true: "Yes…", false: "No…" } picks display text from the profile
//   boolean; profileKey "__eeo__" always fills a decline-to-answer option.

// XPath with Simplify-style "/shadow-root/" steps. Native document.evaluate
// can't enter shadow trees, so the path is split at each "shadow-root" step:
// evaluate a segment, hop into every match's shadowRoot, evaluate the next
// segment relative to that root. Plain paths take the fast native route.
function xpathSnapshot(expr, context, limit) {
  const out = [];
  try {
    const res = document.evaluate(expr, context, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    const n = Math.min(res.snapshotLength, limit);
    for (let i = 0; i < n; i++) out.push(res.snapshotItem(i));
  } catch (e) {}
  return out;
}

function evaluateXPathDeep(xpath, limit) {
  const max = limit || 5;
  const parts = String(xpath).split(/\/shadow-root(?=\/|$)/);
  let contexts = [document];
  for (let i = 0; i < parts.length; i++) {
    let seg = parts[i];
    let ctxs = contexts;
    if (i > 0) {
      // Chrome won't evaluate with a ShadowRoot as context node, so run the
      // segment from each top-level child of the root instead:
      // "//x" → "descendant-or-self::x", "/x" → "self::x", "" → "self::node()".
      const rest = seg.replace(/^\/+/, '');
      seg = seg === '' ? 'self::node()'
        : /^[a-z-]+::/.test(rest) ? rest // explicit axis, e.g. "/descendant-or-self::button"
        : seg.startsWith('//') ? 'descendant-or-self::' + rest
        : 'self::' + rest;
      ctxs = [];
      contexts.forEach(sr => { for (const c of sr.children) ctxs.push(c); });
    }
    const last = i === parts.length - 1;
    const next = [];
    for (const ctx of ctxs) {
      for (const node of xpathSnapshot(seg, ctx, last ? max : 50)) {
        if (last) { if (next.indexOf(node) === -1) next.push(node); }
        else if (node && node.shadowRoot) next.push(node.shadowRoot);
      }
      if (last && next.length >= max) break;
    }
    contexts = next;
    if (!contexts.length) break;
  }
  return contexts.slice(0, max);
}

function evaluateXPath(xpath) {
  if (String(xpath).indexOf('shadow-root') !== -1) return evaluateXPathDeep(xpath, 1)[0] || null;
  try {
    const res = document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
    return res.singleNodeValue || null;
  } catch (e) {
    return null;
  }
}

function evaluateXPathAll(xpath, limit) {
  if (String(xpath).indexOf('shadow-root') !== -1) return evaluateXPathDeep(xpath, limit || 5);
  return xpathSnapshot(xpath, document, limit || 5);
}

// All elements matching `selector` in the page and inside open shadow roots.
function deepQueryAll(selector, root) {
  const out = [];
  const walk = r => {
    try { r.querySelectorAll(selector).forEach(el => out.push(el)); } catch (e) { return; }
    r.querySelectorAll('*').forEach(el => { if (el.shadowRoot) walk(el.shadowRoot); });
  };
  walk(root || document);
  return out;
}

// Rendered on screen (works inside shadow trees, where offsetParent can lie).
function isRendered(el) {
  return !!(el && el.getClientRects && el.getClientRects().length);
}

function resolveXPathBoolean(mapping, profile) {
  const raw = profile ? profile[mapping.profileKey] : '';
  let b = raw === true || raw === 1 || raw === '1' ||
    String(raw || '').toLowerCase() === 'yes' || String(raw || '').toLowerCase() === 'true';
  if (mapping.invert) b = !b;
  return b;
}

function pickValuesDisplay(mapping, profile) {
  if (!mapping.values || mapping.values.ref) return '';
  const b = resolveXPathBoolean(mapping, profile);
  return String((b ? mapping.values.true : mapping.values.false) || '');
}

function fillSelectByPrefix(sel, display) {
  const want = String(display || '').trim().toLowerCase();
  if (!want) return false;
  const opts = [...sel.options];
  const m = opts.find(o => o.text.trim().toLowerCase().startsWith(want)) ||
            opts.find(o => o.text.trim().toLowerCase().includes(want)) ||
            opts.find(o => String(o.value || '').trim().toLowerCase() === want);
  if (!m) return false;
  sel.value = m.value;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  sel.dataset.vitaFilled = '1';
  return true;
}

// Minimal country alias table for country selects (full names vs codes).
const VITA_COUNTRY_ALIASES = {
  us: ['united states', 'usa', 'us'], uk: ['united kingdom', 'uk', 'great britain', 'britain', 'england'],
  ca: ['canada', 'ca'], eu: ['european union'], in: ['india'], au: ['australia'],
  de: ['germany'], fr: ['france'], nl: ['netherlands'], ie: ['ireland'], es: ['spain'], it: ['italy'],
};

function fillCountrySelect(sel, value) {
  const want = String(value || '').trim().toLowerCase();
  if (!want) return false;
  const cands = new Set([want]);
  for (const list of Object.values(VITA_COUNTRY_ALIASES)) {
    if (list.includes(want)) list.forEach(a => cands.add(a));
  }
  const opts = [...sel.options];
  for (const c of cands) {
    const m = opts.find(o => o.text.trim().toLowerCase() === c) ||
              opts.find(o => o.text.trim().toLowerCase().startsWith(c));
    if (m) {
      sel.value = m.value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      sel.dataset.vitaFilled = '1';
      return true;
    }
  }
  return fillSelectByPrefix(sel, value);
}

function fillEEOElement(el) {
  if (!el || !isRendered(el) || el.dataset.vitaFilled || el.dataset.vitaSkipped === '1') return false;
  if ((parseInt(el.dataset.vitaTries || '0', 10) || 0) >= 3) { el.dataset.vitaSkipped = '1'; return false; }
  if (typeof vitaIsFieldEnabled === 'function' && !vitaIsFieldEnabled('eeo')) return false;
  const DECLINE = /prefer not|wish not|not wish|decline|don't wish|do not wish|choose not|rather not|i do not wish|opt out/i;
  if (el.tagName === 'SELECT') {
    const texts = [...el.options].map(o => o.text);
    let idx = (typeof VITA_TAXONOMY !== 'undefined' && VITA_TAXONOMY.matchDeclineOption)
      ? VITA_TAXONOMY.matchDeclineOption(texts) : -1;
    if (idx < 0) idx = [...el.options].findIndex(o => DECLINE.test(o.text));
    if (idx < 0) {
      const tries = (parseInt(el.dataset.vitaTries || '0', 10) || 0) + 1;
      el.dataset.vitaTries = String(tries);
      if (tries >= 3) el.dataset.vitaSkipped = '1';
      return false;
    }
    el.selectedIndex = idx;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dataset.vitaFilled = '1';
    return true;
  }
  if (el.type === 'radio' || el.type === 'checkbox') {
    if (el.checked) return false;
    const lbl = el.closest('label') || (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
    const t = ((lbl ? lbl.textContent : el.value) || '').trim();
    if (!DECLINE.test(t)) return false;
    lbl ? lbl.click() : el.click();
    return true;
  }
  return false;
}

// Fill one element found via XPath with a resolved display value.
function fillXPathElement(el, value, mapping, profile) {
  if (!el || !isRendered(el) || el.dataset.vitaFilled) return false;
  if (mapping.profileKey === '__eeo__') return fillEEOElement(el);
  if (el.tagName === 'SELECT') {
    if (el.value && el.selectedIndex > 0) return false;
    if (mapping.profileKey === 'country') return fillCountrySelect(el, value);
    return fillSelectByPrefix(el, value);
  }
  if (el.type === 'radio' || el.type === 'checkbox') {
    if (el.checked) return false;
    const lbl = el.closest('label') || (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
    const t = ((lbl ? lbl.textContent : el.value) || '').trim().toLowerCase();
    const want = String(value).trim().toLowerCase();
    if (!want || !(t.startsWith(want) || t.includes(want))) return false;
    lbl ? lbl.click() : el.click();
    return true;
  }
  if (el.value && String(el.value).trim()) return false;
  fillElement(el, String(value));
  return true;
}

// Static XPath field pass. Returns number of fields filled.
function fillStaticXPathFields(atsConfig, profile, coverLetter) {
  let filled = 0;
  for (const mapping of (atsConfig.fields || [])) {
    if (!mapping.xpath || !mapping.xpath.length) continue;
    const isEEO = mapping.profileKey === '__eeo__';
    let value = '';
    if (!isEEO) {
      value = (mapping.values && !mapping.values.ref)
        ? pickValuesDisplay(mapping, profile)
        : resolveProfileValue(mapping, profile, coverLetter);
      if (!value) continue;
    }
    let done = false;
    for (const xp of mapping.xpath) {
      if (isEEO) {
        for (const el of evaluateXPathAll(xp, 4)) {
          if (fillEEOElement(el)) { filled++; done = true; break; }
        }
      } else {
        const el = evaluateXPath(xp);
        if (el && fillXPathElement(el, value, mapping, profile)) { filled++; done = true; }
      }
      if (done) break;
    }
  }
  return filled;
}

/**
 * Fill a single ATS form step using hardcoded selectors + smart yes/no logic.
 * @param {object} atsConfig
 * @param {object} profile - from buildProfileForAI() or config
 * @param {string|null} coverLetter
 * @returns {number} count of fields filled
 */
function fillATSForm(atsConfig, profile, coverLetter) {
  let filled = 0;
  const container = document.body;

  // 0. Static XPath pass (Simplify-derived pack): field xpaths + values maps.
  try {
    filled += fillStaticXPathFields(atsConfig, profile, coverLetter);
  } catch (e) {}

  // 1. Fill standard text/input fields
  for (const mapping of (atsConfig.fields || [])) {
    const value = resolveProfileValue(mapping, profile, coverLetter);
    if (!value) continue;

    const selectors = mapping.selector
      ? mapping.selector.split(', ')
      : [`[data-automation-id="${mapping.autoId}"]`];

    for (const sel of selectors) {
      try {
        const els = container.querySelectorAll(sel);
        for (const el of els) {
          if (!el.offsetParent) continue;
          fillElement(el, value);
          filled++;
          break;
        }
      } catch (e) {}
    }
  }

  // 2. Fill textareas (cover letter etc.)
  for (const mapping of (atsConfig.textareaPatterns || [])) {
    const value = mapping.profileKey === 'coverLetter' ? coverLetter : profile[mapping.profileKey];
    if (!value) continue;
    try {
      const el = container.querySelector(mapping.selector);
      if (el && el.offsetParent) { fillElement(el, value); filled++; }
    } catch (e) {}
  }

  // 3. Handle explicit yes/no dropdowns in ATS config (e.g. Workday data-automation-id)
  for (const ynMap of (atsConfig.yesNoPatterns || [])) {
    const raw = profile[ynMap.profileKey];
    if (raw === undefined || raw === null) continue;
    let answer = raw === true || raw === 'yes' || raw === '1' || raw === 1;
    if (ynMap.invert) answer = !answer;
    try {
      const el = container.querySelector(`[data-automation-id="${ynMap.autoId}"]`);
      if (el && el.offsetParent) { fillElement(el, answer ? 'Yes' : 'No'); filled++; }
    } catch (e) {}
  }

  // 4. Radio groups — grouped by input name. Universal: covers fieldset-based
  //    forms AND bare <ul> groups (e.g. Lever's data-qa="multiple-choice"),
  //    which the old fieldset-only scan silently skipped.
  filled += fillRadioGroupsByName(container, profile);

  // 5. Work-authorization free-text (visa / work permit details) — answer from
  //    the user's configured text. Never invented.
  if (profile.rightToWorkText) {
    const textInputs = container.querySelectorAll('input[type="text"], input:not([type])');
    for (const el of textInputs) {
      if (!el.offsetParent || el.dataset.vitaFilled || isDropdownField(el)) continue;
      if (el.value && el.value.trim()) continue;
      const label = getGenericLabelText(el);
      if (isRightToWorkTextQuestion(label)) {
        fillElement(el, profile.rightToWorkText);
        filled++;
      }
    }
  }

  // 6. Generic yes/no selects — scan visible selects not already filled
  const selects = [...container.querySelectorAll('select')];
  for (const sel of selects) {
    if (!sel.offsetParent) continue;
    if (sel.value && sel.selectedIndex > 0) continue; // already chosen

    const labelEl = sel.id ? container.querySelector(`label[for="${sel.id}"]`) : null;
    const labelText = (
      sel.getAttribute('aria-label') || sel.getAttribute('name') ||
      (labelEl ? labelEl.textContent : '') ||
      (sel.closest('label') || {}).textContent || ''
    );
    const qType = detectQuestionType(labelText);
    let answer = qType ? resolveYesNoAnswer(qType, profile) : null;
    if (answer) {
      const opts = [...sel.options];
      const match = opts.find(o => matchYesNoOption(o.text, answer));
      if (match) {
        sel.value = match.value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        filled++;
      }
      continue;
    }

    // Visa / work-permit status dropdowns (not yes/no): match the user's
    // derived status against the offered option texts (work-auth.js).
    if (typeof matchVisaStatusOption === 'function' &&
        /visa|permit|status|authori[sz]|citizen|resident|sponsor/i.test(labelText)) {
      try {
        const pick = matchVisaStatusOption(labelText, [...sel.options].map(o => o.text), {
          region: profile.workRegion || '',
          visaType: profile.visaType || '',
          visaTypeOther: profile.visaTypeOther || '',
          statusLabel: profile.visaStatusLabel || '',
        });
        if (pick) {
          const opt = [...sel.options].find(o => o.text === pick);
          if (opt) {
            sel.value = opt.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            sel.dataset.vitaFilled = '1';
            filled++;
          }
        }
      } catch (e) {}
    }
  }

  return filled;
}

// ─── Radio grouping helpers (shared by ATS + generic fill) ───────────────────

/** Group visible radios by their name attribute (falls back to nearest block). */
function groupRadiosByName(container) {
  const groups = new Map();
  container.querySelectorAll('input[type="radio"]').forEach(r => {
    if (!r.offsetParent) return;
    let key = r.name;
    if (!key) {
      const wrap = r.closest('ul, fieldset, [role="radiogroup"], .form-group, .field-group, li');
      key = wrap ? (wrap.getAttribute('data-qa') || wrap.className || 'group') : 'group';
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });
  return [...groups.values()];
}

/** Best-effort question text for a radio group. */
function questionTextForGroup(radios) {
  const first = radios[0];
  if (!first) return '';
  const wrap = first.closest('.application-question, fieldset, [role="radiogroup"], .form-group, .field-group, li');
  if (wrap) {
    const lbl = wrap.querySelector('.application-label, legend, .field-label, [class*="label"], [class*="title"], .text');
    if (lbl && !lbl.contains(first)) {
      const t = lbl.textContent.trim();
      if (t) return t;
    }
  }
  return getGenericLabelText(first);
}

/** Resolve one radio group's answer (yes/no, or referral source) and click it. */
function fillRadioGroupsByName(container, profile) {
  let filled = 0;
  for (const radios of groupRadiosByName(container)) {
    if (radios.length === 0) continue;
    if (radios.some(r => r.checked)) continue; // already answered
    const questionText = questionTextForGroup(radios);
    if (!questionText) continue;
    if (typeof vitaIsThirdPartyContext === 'function') {
      const rSection = (typeof vitaSectionFor === 'function' ? vitaSectionFor(radios[0]) : '') || '';
      if (vitaIsThirdPartyContext(questionText, rSection)) continue;
    }

    const labelFor = (r) => r.closest('label') || (r.id ? container.querySelector(`label[for="${r.id}"]`) : null);
    const textFor = (r) => {
      const lbl = labelFor(r);
      return (lbl ? lbl.textContent : r.value || '').trim();
    };

    const qType = detectQuestionType(questionText);
    const answer = qType ? resolveYesNoAnswer(qType, profile) : null;

    if (answer) {
      for (const r of radios) {
        if (matchYesNoOption(textFor(r), answer)) {
          const lbl = labelFor(r);
          lbl ? lbl.click() : r.click();
          filled++;
          break;
        }
      }
      continue;
    }

    // Referral / "how did you hear about us" → match configured source.
    if (/how\s+did\s+you\s+(find|hear|learn)|where\s+did\s+you\s+(find|hear)|referral\s+source|how\s+did\s+you\s+come\s+across/i.test(questionText)) {
      const want = String(profile.referralSource || 'LinkedIn').toLowerCase();
      const target = radios.find(r => textFor(r).toLowerCase().includes(want));
      if (target) {
        const lbl = labelFor(target);
        lbl ? lbl.click() : target.click();
        filled++;
      }
    }
  }
  return filled;
}

/**
 * Attempt to upload a resume file to the ATS file input.
 * @param {object} atsConfig
 * @param {string} base64 - base64-encoded file content
 * @param {string} fileName
 * @param {string} mimeType
 */
function uploadResumeToATS(atsConfig, base64, fileName, mimeType) {
  if (!base64) return false;
  if (typeof vitaIsFieldEnabled === 'function' && !vitaIsFieldEnabled('resume')) return false;
  // Simplify-pack file input (XPath) first, then legacy CSS selector.
  const candidates = [];
  if (atsConfig.fileInputXpath && atsConfig.fileInputXpath.length) {
    for (const xp of atsConfig.fileInputXpath) {
      try { candidates.push(evaluateXPath(xp)); } catch (e) {}
    }
  }
  if (atsConfig.fileInput) {
    try { candidates.push(document.querySelector(atsConfig.fileInput)); } catch (e) {}
  }
  for (const input of candidates) {
    if (!input || !isFileInputShown(input)) continue;
    // A file the user attached (or one we placed on an earlier step) wins.
    if (hasAttachedFile(input)) return false;
    if (isCoverLetterFileInput(input)) continue;
    if (uploadFileToInput(input, base64, fileName, mimeType)) return true;
  }
  return false;
}

// ─── File inputs: attached-state detection + resume / cover letter routing ──

const COVER_LETTER_RE = /cover.?letter|covering|lettre.*motivation|motivationsschreiben|carta.*presentaci/;
const RESUME_RE = /resume|résumé|\bcv\b|curriculum|vitae|lebenslauf/;
const OTHER_DOC_RE = /transcript|portfolio|writing.?sample|reference|certificat|diploma|photo|picture|image|avatar|passport|identity|\bid\b|additional|\bother\b|supporting/;

const FILE_BOX_SELECTOR = '.field, .form-group, .application-question, fieldset, li, ' +
  '[class*="upload" i], [class*="dropzone" i], [class*="attachment" i], [class*="file-input" i], [class*="fileinput" i], ' +
  '[data-test*="upload" i], [data-testid*="upload" i]';

/** Smallest wrapper around a file input that holds no other file input.
 *  Inputs inside a web component (e.g. SmartRecruiters' spl-dropzone) are
 *  boxed by the component host's own wrapper in the page. */
function fileInputBox(input) {
  let box = input.closest(FILE_BOX_SELECTOR);
  if (!box) {
    const root = input.getRootNode && input.getRootNode();
    if (root && root.host) box = root.host.closest(FILE_BOX_SELECTOR) || root.host;
  }
  if (box && box.querySelectorAll('input[type="file"]').length > 1) box = null;
  return box || input.parentElement;
}

/** File inputs are often hidden behind a styled button; the wrapper counts. */
function isFileInputShown(input) {
  if (input.disabled) return false;
  if (isRendered(input)) return true;
  const box = fileInputBox(input);
  return !!(isRendered(box));
}

function fileInputLabel(input) {
  let text = [input.getAttribute('aria-label'), input.name, input.id].filter(Boolean).join(' ');
  if (input.id) {
    try {
      const l = document.querySelector(`label[for="${CSS.escape(input.id)}"]`);
      if (l) text += ' ' + l.textContent;
    } catch (e) {}
  }
  const parentLabel = input.closest('label');
  if (parentLabel) text += ' ' + parentLabel.textContent;
  const root = input.getRootNode && input.getRootNode();
  if (root && root.host) {
    const h = root.host;
    text += ' ' + [h.getAttribute('label'), h.getAttribute('aria-label'), h.getAttribute('data-test'), h.id].filter(Boolean).join(' ');
  }
  const box = fileInputBox(input);
  if (box) text += ' ' + (box.innerText || box.textContent || '').slice(0, 300);
  return text.toLowerCase();
}

function isCoverLetterFileInput(input) {
  return COVER_LETTER_RE.test(fileInputLabel(input));
}

/**
 * True when the input already carries a document: its FileList is non-empty,
 * Vita placed one earlier, or the widget shows an attached filename / remove
 * control (many ATS clear the <input> after upload and render the name).
 */
function hasAttachedFile(input) {
  if (!input) return false;
  if (input.dataset.vitaUploaded) return true;
  if (input.files && input.files.length > 0) return true;
  const box = fileInputBox(input);
  if (!box) return false;
  const text = (box.innerText || '').slice(0, 2000);
  if (/[\w)\]-]\.(pdf|docx?|rtf|txt|odt|pages)\b/i.test(text)) return true;
  const ctl = box.querySelector('[aria-label*="remove" i], [aria-label*="delete" i], [title*="remove" i], ' +
    '[class*="filename" i], [class*="file-name" i], [data-testid*="file-name" i], [data-testid*="remove" i], ' +
    '[data-test*="delete" i], [data-test*="remove" i]');
  return !!(isRendered(ctl));
}

/**
 * Route resume + cover letter to every visible file input in `root`. Inputs
 * that already hold a file are left alone. Docs: {fileBase64, name, mimeType}.
 * Returns { resume, coverLetter, kept } counts for logging.
 */
function attachDocsToFileInputs(resumeDoc, coverDoc, root) {
  const out = { resume: 0, coverLetter: 0, kept: [] };
  if (typeof vitaIsFieldEnabled === 'function') {
    if (!vitaIsFieldEnabled('resume')) resumeDoc = null;
    if (!vitaIsFieldEnabled('coverLetter')) coverDoc = null;
  }
  deepQueryAll('input[type="file"]', root || document).forEach(input => {
    if (!isFileInputShown(input)) return;
    if (hasAttachedFile(input)) {
      if (!input.dataset.vitaUploaded && !input.dataset.vitaKept) {
        input.dataset.vitaKept = '1';
        out.kept.push(isCoverLetterFileInput(input) ? 'cover letter' : 'resume');
      }
      return;
    }
    const label = fileInputLabel(input);
    let doc = null, kind = '';
    if (COVER_LETTER_RE.test(label)) { doc = coverDoc; kind = 'coverLetter'; }
    else if (RESUME_RE.test(label) || !OTHER_DOC_RE.test(label)) { doc = resumeDoc; kind = 'resume'; }
    if (!doc || !doc.fileBase64) return;
    if (uploadFileToInput(input, doc.fileBase64, doc.name || doc.fileName, doc.mimeType || doc.fileType)) out[kind]++;
  });
  return out;
}

/** Shared DataTransfer upload into a resolved file input. Accepts raw base64
 *  or a data: URL (library entries store data URLs). */
function uploadFileToInput(input, base64, fileName, mimeType) {
  try {
    const byteStr = atob(String(base64).split(',').pop());
    const arr = new Uint8Array(byteStr.length);
    for (let i = 0; i < byteStr.length; i++) arr[i] = byteStr.charCodeAt(i);
    const blob = new Blob([arr], { type: mimeType || 'application/pdf' });
    const file = new File([blob], fileName || 'resume.pdf', { type: mimeType || 'application/pdf' });

    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    input.dataset.vitaUploaded = '1';
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * Find the Next button for the current ATS step.
 * Returns the element or null.
 */
function findATSNextButton(atsConfig) {
  for (const xp of (atsConfig.nextBtnXpaths || [])) {
    try {
      const el = evaluateXPath(xp);
      if (isRendered(el)) return el;
    } catch (e) {}
  }
  if (atsConfig.nextBtn) {
    try {
      const el = document.querySelector(atsConfig.nextBtn);
      if (isRendered(el)) return el;
    } catch (e) {}
  }
  // Generic fallback
  const candidates = [...document.querySelectorAll('button, input[type="submit"], a.btn')];
  return candidates.find(el =>
    el.offsetParent &&
    /next|continue|proceed/i.test(el.textContent + el.value + (el.getAttribute('title') || ''))
  ) || null;
}

/**
 * Find the Submit button for the current ATS form.
 */
function findATSSubmitButton(atsConfig) {
  for (const xp of (atsConfig.submitBtnXpaths || [])) {
    try {
      const el = evaluateXPath(xp);
      if (isRendered(el)) return el;
    } catch (e) {}
  }
  if (atsConfig.submitBtn) {
    try {
      for (const sel of atsConfig.submitBtn.split(', ')) {
        const el = document.querySelector(sel.trim());
        if (isRendered(el)) return el;
      }
    } catch (e) {}
  }
  const candidates = [...document.querySelectorAll('button, input[type="submit"]')];
  return candidates.find(el =>
    el.offsetParent &&
    /submit|apply|send/i.test(el.textContent + el.value + (el.getAttribute('title') || ''))
  ) || null;
}

/**
 * Find the board-level "start apply" control (job page → application form).
 * Simplify pack applyButtonPaths feed this; falls back to generic apply links.
 */
function findATSApplyButton(atsConfig) {
  for (const xp of (atsConfig.applyBtnXpaths || [])) {
    try {
      const el = evaluateXPath(xp);
      if (isRendered(el)) return el;
    } catch (e) {}
  }
  return [...document.querySelectorAll('a, button')].find(el =>
    el.offsetParent &&
    /apply\s*(now|for this job|to this|$)/i.test((el.textContent || '').trim().slice(0, 60))
  ) || null;
}

/**
 * Check whether a Workday-style done/confirmation page is showing.
 */
function isATSDone(atsConfig) {
  for (const xp of (atsConfig.doneXpaths || [])) {
    try {
      if (evaluateXPath(xp)) return true;
    } catch (e) {}
  }
  if (!atsConfig.doneIndicator) return false;
  try {
    return !!document.querySelector(atsConfig.doneIndicator);
  } catch (e) {
    return false;
  }
}

// --- Helpers (mirrors of helpers in content-simple.js, safe to duplicate here) ---

function resolveProfileValue(mapping, profile, coverLetter, el) {
  if (mapping.transform === 'fullName') {
    return [profile.firstName, profile.lastName].filter(Boolean).join(' ');
  }
  if (mapping.transform === 'smartPhone') {
    return pickPhoneFormat(el, profile);
  }
  if (mapping.transform === 'county') {
    return resolveCounty(profile);
  }
  if (mapping.transform === 'stateOrCounty') {
    return profile.state || resolveCounty(profile) || '';
  }
  if (mapping.profileKey === 'coverLetter') return coverLetter || '';
  return profile[mapping.profileKey] || '';
}

function fillElement(el, value) {
  try {
    if (el.tagName === 'SELECT') {
      const opt = [...el.options].find(o =>
        o.text.trim().toLowerCase() === value.toLowerCase() ||
        o.value.toLowerCase() === value.toLowerCase()
      );
      if (opt) {
        el.value = opt.value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return;
    }
    // React-compatible native setter
    const nativeSetter = Object.getOwnPropertyDescriptor(
      el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
      'value'
    )?.set;
    if (nativeSetter) {
      nativeSetter.call(el, value);
    } else {
      el.value = value;
    }
    // composed: lets the event leave a web component's shadow tree so the
    // host app (Angular/React wrapper around spl-input etc.) sees the change.
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
    vitaCheckPhoneValidity(el);
    // Mark filled only once the value actually stuck (controlled inputs can
    // reject it); otherwise count a try so later passes / the AI retry it.
    if (String(el.value || '').trim()) {
      el.dataset.vitaFilled = '1';
      vitaFlashFilled(el);
    } else {
      const tries = (parseInt(el.dataset.vitaTries || '0', 10) || 0) + 1;
      el.dataset.vitaTries = String(tries);
      if (tries >= 3) el.dataset.vitaSkipped = '1';
    }
  } catch (e) {}
}

  // Expose all functions to content script scope
  Object.assign(window, {
    vitaFlashFilled,
    vitaPhoneParts,
    pickPhoneFormat,
    vitaCheckPhoneValidity,
    vitaIsPhoneField,
    vitaDialCodeFor,
    vitaCountryIso,
    findPhoneCountryControl,
    vitaSetPhoneCountryControl,
    VITA_DIAL_CODES,
    UK_CITY_COUNTY,
    resolveUKCounty,
    resolveCounty,
    isYesNoOptionSet,
    isYesNoQuestion,
    detectATS,
    fillATSForm,
    uploadResumeToATS,
    hasAttachedFile,
    uploadFileToInput,
    isCoverLetterFileInput,
    attachDocsToFileInputs,
    findATSNextButton,
    findATSSubmitButton,
    findATSApplyButton,
    isATSDone,
    detectQuestionType,
    resolveYesNoAnswer,
    isRightToWorkTextQuestion,
    matchYesNoOption,
    hasCaptchaChallenge,
    fillRadioGroupsByName,
    fillWithGenericFormat,
    fillWithGenericFormatPaced,
    getGenericLabelText,
    findGenericNextButton,
    findGenericSubmitButton,
    isConfirmationPage,
    evaluateXPath,
    evaluateXPathAll,
    deepQueryAll,
    isRendered,
    fillStaticXPathFields,
    fillSelectByPrefix,
    fillEEOElement,
    vitaFormatBulletDescription,
    isDropdownField,
    collectDropdownOptions,
    inspectDropdownOptions,
    selectCustomDropdownOption,
    fillCustomDropdownsAsync,
    KNOWN_ATS_SUBSTRINGS,
    ATS_REGISTRY,
    GENERIC_LABEL_MAPPINGS,
  });
})();
