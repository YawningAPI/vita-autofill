// Work authorization — region-aware eligibility, composers, status matcher.
// Plain script, no dependencies. Loaded in fullpage, popup-injected content
// contexts, and anywhere buildProfileForAI() runs. Explicit user choices
// (stored Profile / AnswerBank values) always win over derived defaults.
//
// Naming: functions are prefixed `vita` to avoid collisions with page scripts.

(function () {
  if (window.__vitaWorkAuth) return;
  window.__vitaWorkAuth = true;

  const REGION_META = {
    us:    { code: 'US', place: 'the United States', wording: 'authorized to work in the United States' },
    uk:    { code: 'GB', place: 'the UK',            wording: 'right to work in the UK' },
    ca:    { code: 'CA', place: 'Canada',            wording: 'eligible to work in Canada' },
    eu:    { code: 'EU', place: 'the EU',            wording: 'authorized to work in the EU' },
    in:    { code: 'IN', place: 'India',             wording: 'authorized to work in India' },
    au:    { code: 'AU', place: 'Australia',         wording: 'authorized to work in Australia' },
    other: { code: '',   place: 'the country of the role', wording: 'authorized to work' },
    '':    { code: '',   place: 'the country of the role', wording: 'authorized to work' },
  };

  // Status code -> { label, authorized, sponsorship, explain? }
  // sponsorship: 'yes' (needs it now) | 'no' | 'future' (ok now, needs it later)
  //   | 'now-no' (ok now; the permit ends, so later is for the user to say)
  const STATUS = {
    us_citizen: { label: 'US Citizen', authorized: 'yes', sponsorship: 'no' },
    green_card: { label: 'US Green Card holder', authorized: 'yes', sponsorship: 'no' },
    h1b:  { label: 'H-1B visa', authorized: 'yes', sponsorship: 'yes', explain: true },
    opt:  { label: 'F-1 OPT work authorization', authorized: 'yes', sponsorship: 'future', explain: true },
    o1:   { label: 'O-1 visa', authorized: 'yes', sponsorship: 'yes', explain: true },
    tn:   { label: 'TN visa', authorized: 'yes', sponsorship: 'yes', explain: true },
    uk_citizen: { label: 'British citizen', authorized: 'yes', sponsorship: 'no' },
    ilr:  { label: 'Indefinite Leave to Remain (settled status)', authorized: 'yes', sponsorship: 'no' },
    skilled:  { label: 'Skilled Worker visa', authorized: 'yes', sponsorship: 'yes', explain: true },
    student:  { label: 'Student visa', authorized: 'yes', sponsorship: 'future', explain: true },
    graduate: { label: 'Graduate visa route', authorized: 'yes', sponsorship: 'now-no', explain: true },
    eu_citizen: { label: 'EU citizen', authorized: 'yes', sponsorship: 'no' },
    blue_card:  { label: 'EU Blue Card', authorized: 'yes', sponsorship: 'yes', explain: true },
    national:   { label: 'National work permit', authorized: 'yes', sponsorship: 'yes', explain: true },
    ca_citizen: { label: 'Canadian citizen', authorized: 'yes', sponsorship: 'no' },
    pr:   { label: 'Permanent resident', authorized: 'yes', sponsorship: 'no' },
    pgwp: { label: 'Post-Graduation Work Permit', authorized: 'yes', sponsorship: 'future', explain: true },
    employer: { label: 'Employer-specific work permit', authorized: 'yes', sponsorship: 'yes', explain: true },
    open: { label: 'Open work permit', authorized: 'yes', sponsorship: 'now-no', explain: true },
    in_citizen: { label: 'Indian citizen', authorized: 'yes', sponsorship: 'no' },
    oci:  { label: 'OCI status', authorized: 'yes', sponsorship: 'no' },
    employment: { label: 'Employment visa', authorized: 'yes', sponsorship: 'yes', explain: true },
    au_citizen: { label: 'Australian citizen', authorized: 'yes', sponsorship: 'no' },
    tss:  { label: 'TSS 482 visa', authorized: 'yes', sponsorship: 'yes', explain: true },
    other: { label: '', authorized: '', sponsorship: '', explain: true },
    '':    { label: '', authorized: '', sponsorship: '', explain: true },
  };

  const VISA_PHRASES = {
    us_citizen: 'I am a US citizen', green_card: 'I hold a US Green Card (permanent resident)',
    h1b: 'I hold an H-1B visa', opt: 'I hold F-1 OPT work authorization', o1: 'I hold an O-1 visa',
    tn: 'I hold a TN visa', uk_citizen: 'I am a British citizen',
    ilr: 'I hold Indefinite Leave to Remain (settled status)',
    skilled: 'I hold a Skilled Worker visa', student: 'I hold a Student visa with work permission',
    graduate: 'I hold (or am eligible for) the UK Graduate visa route',
    eu_citizen: 'I am an EU citizen', blue_card: 'I hold an EU Blue Card',
    national: 'I hold a national work permit', ca_citizen: 'I am a Canadian citizen',
    pr: 'I am a permanent resident', pgwp: 'I hold a Post-Graduation Work Permit',
    employer: 'I hold an employer-specific work permit', open: 'I hold an open work permit',
    in_citizen: 'I am an Indian citizen', oci: 'I hold OCI status',
    employment: 'I hold an employment visa', au_citizen: 'I am an Australian citizen',
    tss: 'I hold a TSS 482 visa',
  };

  // Region-aware visa option lists for the Profile dropdown (superset of the
  // old US-only list). Fullpage uses these when available.
  function vitaVisaOptionsForRegion(region) {
    switch (region) {
      case 'us': return [['us_citizen', 'US Citizen'], ['green_card', 'Green Card'], ['h1b', 'H-1B'], ['opt', 'F-1 OPT / STEM OPT'], ['o1', 'O-1'], ['tn', 'TN'], ['other', 'Other…']];
      case 'uk': return [['uk_citizen', 'British Citizen'], ['ilr', 'ILR / Settled'], ['skilled', 'Skilled Worker'], ['student', 'Student'], ['graduate', 'Graduate visa'], ['other', 'Other…']];
      case 'eu': return [['eu_citizen', 'EU Citizen'], ['blue_card', 'EU Blue Card'], ['national', 'National work permit'], ['other', 'Other…']];
      case 'ca': return [['ca_citizen', 'Canadian Citizen'], ['pr', 'Permanent Resident'], ['pgwp', 'PGWP'], ['employer', 'Employer-specific permit'], ['open', 'Open work permit'], ['other', 'Other…']];
      case 'in': return [['in_citizen', 'Indian Citizen'], ['oci', 'OCI'], ['employment', 'Employment Visa'], ['other', 'Other…']];
      case 'au': return [['au_citizen', 'Australian Citizen'], ['pr', 'Permanent Resident'], ['tss', 'TSS 482'], ['student', 'Student'], ['other', 'Other…']];
      default: return [['other', 'Other…']];
    }
  }

  // AnswerBank `visa_type` option lists per region (human labels).
  function vitaBankVisaOptions(region) {
    switch (region) {
      case 'uk': return ['British Citizen', 'ILR / Settled', 'Skilled Worker', 'Student', 'Graduate visa', 'Other work permit', 'No authorization'];
      case 'ca': return ['Canadian Citizen', 'Permanent Resident', 'PGWP', 'Employer-specific permit', 'Open work permit', 'Other work permit', 'No authorization'];
      case 'eu': return ['EU Citizen', 'EU Blue Card', 'National work permit', 'Other work permit', 'No authorization'];
      case 'in': return ['Indian Citizen', 'OCI', 'Employment Visa', 'Other work permit', 'No authorization'];
      case 'au': return ['Australian Citizen', 'Permanent Resident', 'TSS 482', 'Student', 'Other work permit', 'No authorization'];
      default: return ['Citizen', 'Permanent Resident / Green Card', 'H-1B', 'F-1 OPT', 'F-1 STEM OPT', 'L-1', 'TN', 'EAD', 'Other work permit', 'No authorization'];
    }
  }

  /**
   * Derive eligibility from region + visa status. Explicit overrides win;
   * blanks fall back to status-aware defaults ('' when truly unknown).
   */
  function vitaDeriveWorkAuth({ workRegion, visaType, visaTypeOther,
      sponsorshipOverride, sponsorshipFutureOverride, authorizedOverride }) {
    const st = STATUS[visaType] || STATUS.other;
    const clean = v => (v === undefined || v === null) ? '' : String(v).trim().toLowerCase();
    const sNow = clean(sponsorshipOverride), sFut = clean(sponsorshipFutureOverride), auth = clean(authorizedOverride);
    const legallyAuthorized = auth || st.authorized || '';
    let sponsorshipNow = '';
    if (sNow === 'yes' || sNow === 'no') sponsorshipNow = sNow;
    else if (st.sponsorship === 'yes') sponsorshipNow = 'yes';
    else if (/^(no|future|now-no)$/.test(st.sponsorship)) sponsorshipNow = 'no';
    let sponsorshipFuture = '';
    if (sFut === 'yes' || sFut === 'no') sponsorshipFuture = sFut;
    else if (st.sponsorship === 'future' || st.sponsorship === 'yes') sponsorshipFuture = 'yes';
    else if (st.sponsorship === 'no') sponsorshipFuture = sponsorshipNow === 'yes' ? 'yes' : 'no';
    const requiresExplanation = !!(st.explain || visaType === 'other' || !workRegion ||
      (visaTypeOther && String(visaTypeOther).trim()));
    return {
      legallyAuthorized, sponsorshipNow, sponsorshipFuture,
      statusLabel: st.label || '',
      requiresExplanation,
      explanation: (visaTypeOther && String(visaTypeOther).trim()) || '',
    };
  }

  function vitaSponsorshipClause(sponsorship) {
    if (sponsorship === 'yes') return 'and will require employer visa sponsorship';
    if (sponsorship === 'future') return 'and will require employer sponsorship in the future';
    if (sponsorship === 'no') return 'and do not require employer visa sponsorship';
    return '';
  }

  /**
   * Compose the free-text right-to-work sentence. Priority: user's own bank
   * wording → their free-text visa description → region+status phrase →
   * neutral fallback. Sponsorship wording always follows the resolved value —
   * never hardcoded.
   */
  function vitaComposeRightToWorkText({ bankText, visaTypeOther, workRegion, visaType,
      visaSponsorship, sponsorshipFuture, legallyAuthorized, country }) {
    if (bankText && String(bankText).trim()) return String(bankText).trim();
    if (visaTypeOther && String(visaTypeOther).trim()) return String(visaTypeOther).trim();
    const meta = REGION_META[workRegion] || REGION_META.other;
    const place = meta.place === REGION_META.other.place && country ? country : meta.place;
    if (String(legallyAuthorized || '').toLowerCase() === 'no') {
      return `I am not currently authorized to work in ${place}.`;
    }
    const phrase = VISA_PHRASES[visaType];
    if (!phrase && String(legallyAuthorized || '').toLowerCase() !== 'yes') return ''; // nothing known
    const spons = visaSponsorship === 'yes' ? 'yes'
      : (sponsorshipFuture === 'yes' && visaSponsorship !== 'no' ? 'future' : visaSponsorship);
    const wantsFuture = String(sponsorshipFuture || '').toLowerCase() === 'yes' && spons !== 'yes';
    let clause = vitaSponsorshipClause(spons);
    if (wantsFuture && spons === 'no') {
      clause = 'and do not require employer visa sponsorship now, but will require sponsorship in the future';
    } else if (wantsFuture && !spons) {
      clause = 'and will require employer sponsorship in the future';
    }
    if (phrase) return clause ? `${phrase}, ${clause} to work in ${place}.` : `${phrase} to work in ${place}.`;
    if (clause) return `I currently hold the right to work in ${place} ${clause}.`;
    return `I currently hold the right to work in ${place}.`;
  }

  // ── Visa/status dropdown matcher ──────────────────────────────────────────
  // Scores offered option texts against the user's derived status + free-text
  // explanation, so a UK Student/Graduate profile picks "Graduate visa" (or
  // "Student visa") and never a US-only token on a UK form.

  const STATUS_ALIASES = {
    graduate: ['graduate route', 'graduate visa', 'psw', 'post-study', 'post study', '2-year graduate', 'two-year graduate', '2 year graduate'],
    student: ['student visa', 'tier 4', 'student route'],
    skilled: ['skilled worker', 'tier 2'],
    ilr: ['ilr', 'settled', 'settlement', 'indefinite leave'],
    uk_citizen: ['british citizen', 'uk citizen', 'british passport'],
    h1b: ['h-1b', 'h1b', 'h1-b'],
    opt: ['stem opt', ' f-1 ', 'f-1 opt', 'optional practical'],
    green_card: ['green card', 'permanent resident'],
    us_citizen: ['us citizen', 'u.s. citizen', 'american citizen'],
    o1: ['o-1'], tn: ['tn visa', 'nafta'],
    eu_citizen: ['eu citizen', 'european citizen'],
    blue_card: ['blue card'], national: ['national work permit', 'national permit'],
    ca_citizen: ['canadian citizen'], pr: ['permanent resident'],
    pgwp: ['pgwp', 'post-graduation', 'post graduation'],
    employer: ['employer-specific', 'employer specific', 'closed work permit', 'lmia'],
    open: ['open work permit'],
    in_citizen: ['indian citizen'], oci: ['oci'],
    employment: ['employment visa'], au_citizen: ['australian citizen'], tss: ['tss', '482'],
  };

  // Tokens exclusive to another region — picking them is always wrong.
  const REGION_EXCLUSIVE = {
    uk: [/\bh-?1b\b/, /\bopt\b/, /green card/, /\bus citizen/, /\btn\b/, /\bead\b/, /pgwp/, /canadian citizen/],
    us: [/\bilr\b/, /settled/, /graduate route/, /graduate visa/, /skilled worker/, /pgwp/, /british citizen/, /blue card/],
    ca: [/\bh-?1b\b/, /\bilr\b/, /skilled worker/, /blue card/, /british citizen/, /\bus citizen/],
    eu: [/\bh-?1b\b/, /\bilr\b/, /skilled worker/, /pgwp/, /green card/],
    in: [/\bh-?1b\b/, /\bilr\b/, /skilled worker/, /pgwp/, /green card/],
    au: [/\bh-?1b\b/, /\bilr\b/, /skilled worker/, /green card/],
    other: [], '': [],
  };

  function vitaMatchVisaStatusOption(questionText, optionTexts, ctx) {
    const c = ctx || {};
    const region = c.region || '';
    const q = String(questionText || '').toLowerCase();
    // Binary yes/no sponsorship questions belong to the yes/no path, not here.
    if (/sponsor|require|need/.test(q) && Array.isArray(optionTexts) && optionTexts.length <= 4 &&
        optionTexts.every(o => /^(yes|no|y|n|true|false)\b/i.test(String(o || '').trim()))) {
      return null;
    }
    const expl = String(c.visaTypeOther || '').toLowerCase();
    const label = String(c.statusLabel || '').toLowerCase();
    const keys = new Set();
    for (const a of (STATUS_ALIASES[c.visaType] || [])) keys.add(a);
    expl.split(/[^a-z0-9]+/).filter(w => w.length > 3).forEach(w => keys.add(w));
    label.split(/[^a-z0-9]+/).filter(w => w.length > 3).forEach(w => keys.add(w));
    const exclusives = REGION_EXCLUSIVE[region] || [];
    let best = null, bestScore = 0;
    for (const raw of (optionTexts || [])) {
      const t = String(raw || '');
      const o = t.toLowerCase();
      if (!o.trim() || /^(please )?select|choose an option|^-/.test(o.trim())) continue;
      let score = 0;
      if (exclusives.some(rx => rx.test(o))) score -= 100;
      if (label && o.includes(label)) score += 5;
      for (const k of keys) {
        if (k && o.includes(k)) score += (k.length > 5 ? 4 : 3);
      }
      if (/no authori|not authori|no work auth/.test(o)) score -= 5;
      if (score > bestScore) { bestScore = score; best = t; }
    }
    return bestScore > 0 ? best : null;
  }

  // ── Job-country routing ───────────────────────────────────────────────────
  // Prefer the posting's country over the profile default when both are known.

  const COUNTRY_TO_REGION = { US: 'us', GB: 'uk', UK: 'uk', CA: 'ca', IN: 'in', AU: 'au' };
  const EU_COUNTRIES = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']);

  function vitaRegionForCountry(countryCode) {
    const c = String(countryCode || '').toUpperCase();
    if (COUNTRY_TO_REGION[c]) return COUNTRY_TO_REGION[c];
    if (EU_COUNTRIES.has(c)) return 'eu';
    return '';
  }

  function vitaResolveWorkAuthForQuestion(questionText, { profile, jobCountry }) {
    const p = profile || {};
    const jobRegion = vitaRegionForCountry(jobCountry);
    const region = jobRegion || p.workRegion || '';
    const d = vitaDeriveWorkAuth({
      workRegion: region,
      visaType: p.visaType || '',
      visaTypeOther: p.visaTypeOther || '',
      sponsorshipOverride: p.visaSponsorship || '',
      sponsorshipFutureOverride: p.sponsorshipFuture || '',
      authorizedOverride: p.legallyAuthorized || '',
    });
    return {
      region,
      jobRegion,
      regionMismatch: !!(jobRegion && p.workRegion && jobRegion !== p.workRegion),
      ...d,
      text: vitaComposeRightToWorkText({
        bankText: '', visaTypeOther: p.visaTypeOther || p.rightToWorkText || '',
        workRegion: region, visaType: p.visaType || '',
        visaSponsorship: d.sponsorshipNow || p.visaSponsorship || '',
        sponsorshipFuture: d.sponsorshipFuture || '',
        legallyAuthorized: d.legallyAuthorized || p.legallyAuthorized || '',
        country: p.country || '',
      }),
    };
  }

  Object.assign(window, {
    VITA_REGION_META: REGION_META,
    VITA_VISA_STATUS: STATUS,
    vitaVisaOptionsForRegion,
    vitaBankVisaOptions,
    vitaDeriveWorkAuth,
    vitaSponsorshipClause,
    vitaComposeRightToWorkText,
    vitaMatchVisaStatusOption,
    vitaRegionForCountry,
    vitaResolveWorkAuthForQuestion,
    // Back-compat alias used by the fill engine hook.
    matchVisaStatusOption: vitaMatchVisaStatusOption,
  });
})();
