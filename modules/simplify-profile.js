// Vita profile → Simplify-normalized profile (the keys Simplify rules read:
// first_name, phone_stripped, work_auth, veteran_v2, experience[], …), plus
// the map from Simplify field names to Vita's Fields-page switches.
// Plain script; pure functions. Loaded before simplify-engine.js.

(function () {
  if (window.__vitaSimplifyProfile) return;
  window.__vitaSimplifyProfile = true;

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const pad = n => String(n).padStart(2, '0');
  const yes = v => /^(yes|true|1|y)$/i.test(String(v ?? '').trim());

  // "2021-06", "06/2021", "Jun 2021", "June 2021", "2021" → { y, m } (m 1-12 or null)
  function parseDate(s) {
    const t = String(s || '').trim();
    if (!t || /present|current|now/i.test(t)) return null;
    let m;
    if ((m = t.match(/^(\d{4})[-/.](\d{1,2})/))) return { y: +m[1], m: +m[2] };
    if ((m = t.match(/^(\d{1,2})[-/.](\d{4})$/))) return { y: +m[2], m: +m[1] };
    if ((m = t.match(/^(\d{1,2})[-/.]\d{1,2}[-/.](\d{4})$/))) return { y: +m[2], m: +m[1] };
    if ((m = t.match(/^([A-Za-z]{3,})\.?\s+(\d{4})$/))) {
      const idx = MONTHS.findIndex(x => x.toLowerCase().startsWith(m[1].toLowerCase().slice(0, 3)));
      return { y: +m[2], m: idx >= 0 ? idx + 1 : null };
    }
    if ((m = t.match(/^(\d{4})$/))) return { y: +m[1], m: null };
    return null;
  }

  // All the date spellings Simplify rules ask for, under prefix (start/end/grad).
  function dateKeys(prefix, d) {
    if (!d) return {};
    const mm = d.m ? pad(d.m) : '01', m = d.m || 1, yyyy = String(d.y);
    const name = MONTHS[m - 1];
    return {
      [`${prefix}_year`]: yyyy,
      [`${prefix}_month`]: mm,
      [`${prefix}_month_text`]: name,
      [`${prefix}_month_abbr`]: name.slice(0, 3),
      [`${prefix}_date`]: `${mm}/${yyyy}`,
      [`${prefix}_date_MM`]: mm,
      [`${prefix}_date_D`]: '1',
      [`${prefix}_day`]: '01',
      [`${prefix}_date_slashes_MMDDYYYY`]: `${mm}/01/${yyyy}`,
      [`${prefix}_date_slashes_MDYYYY`]: `${m}/1/${yyyy}`,
      [`${prefix}_date_slashes_MMYYYY`]: `${mm}/${yyyy}`,
      [`${prefix}_date_dashes_YYYYMM`]: `${yyyy}-${mm}`,
      [`${prefix}_date_dashes_YYYYMMDD`]: `${yyyy}-${mm}-01`,
      [`${prefix}_date_dashes_MMYYYY`]: `${mm}-${yyyy}`,
      [`${prefix}_date_dashes_MMMYYYY`]: `${name.slice(0, 3)}-${yyyy}`,
      [`${prefix}_date_MMDDYYYY`]: `${mm}01${yyyy}`,
      [`${prefix}_date_MMYYYY`]: `${mm}${yyyy}`,
      [`${prefix}_date_month_DD_comma_YYYY`]: `${name} 01, ${yyyy}`,
    };
  }

  // Degree text → Simplify highestDegree code (1 Bachelor … 6 Associate).
  function degreeCode(text) {
    const t = String(text || '').toLowerCase();
    if (/mba|business administration/.test(t)) return '3';
    if (/ph\.?\s?d|doctor of philosophy/.test(t)) return '5';
    if (/pharm/.test(t)) return '4';
    if (/doctor|doctorate/.test(t)) return '5';
    if (/master|m\.?s\.?c?\b|m\.?eng|m\.?a\.?\b/.test(t)) return '2';
    if (/associate/.test(t)) return '6';
    if (/bachelor|b\.?s\.?c?\b|b\.?a\.?\b|b\.?tech|b\.?e\.?\b|undergrad/.test(t)) return '1';
    return '';
  }

  function invert(map) {
    const out = {};
    Object.keys(map || {}).forEach(k => { out[String(map[k]).toLowerCase()] = k; });
    return out;
  }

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

  function formatBulletDescription(raw) {
    if (!raw) return '';
    let s = String(raw).replace(/\r\n?/g, '\n').replace(/[\u00a0\t]+/g, ' ');
    // Split inline bullet glyphs jammed on one line (e.g. "Built X • Led Y")
    s = s.replace(/\s*([•●▪▫◦‣⁃])\s*/g, '\n$1 ');
    const rawLines = s.split('\n').map(l => l.replace(/ {2,}/g, ' ').trim()).filter(Boolean);
    const merged = [];
    const bulletStart = /^([*•●▪▫◦‣⁃–—\-]+|\d+[.)])\s+/;
    const justBullet = /^[*•●▪▫◦‣⁃–—\-]+$/;
    const joinEndWords = /\b(and|or|to|for|in|on|with|of|by|from|using|including|such as|via|the|a|an|,|-)$/i;

    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      if (justBullet.test(line)) continue;
      // Strip common PDF page-number artifacts
      if (/^(page\s+\d+(\s+of\s+\d+)?|\d+\s*\/\s*\d+|curriculum vitae)$/i.test(line)) continue;

      const isBullet = bulletStart.test(line);
      if (merged.length > 0 && !isBullet) {
        const prev = merged[merged.length - 1];
        const prevEndsPunct = /[.!?;:]$/.test(prev);
        const prevEndsJoin = joinEndWords.test(prev);

        // 1. Hyphen wrap: "infra-\nstructure"
        if (/[a-zA-Z]-$/.test(prev) && /^[a-zA-Z]/.test(line)) {
          merged[merged.length - 1] = prev.slice(0, -1) + line;
          continue;
        }
        // 2. Previous ends with joining preposition/conjunction/comma
        if (prevEndsJoin) {
          merged[merged.length - 1] = prev + ' ' + line;
          continue;
        }
        // 3. Next line starts with lowercase or continuation symbol
        if (!prevEndsPunct && /^[a-z(,/%0-9]/.test(line)) {
          merged[merged.length - 1] = prev + ' ' + line;
          continue;
        }
        // 4. Wrapped PDF column line without sentence punctuation
        if (!prevEndsPunct && prev.length < 140) {
          merged[merged.length - 1] = prev + ' ' + line;
          continue;
        }
      }
      merged.push(line);
    }
    return merged
      .map(l => l.replace(/^[*•●▪▫◦‣⁃–—\-\s]+/, '').replace(/ {2,}/g, ' ').trim())
      .filter(Boolean)
      .map(l => `* ${l}`)
      .join('\n');
  }

  /**
   * p: Vita profile (buildProfileForAI output, field prefs already applied)
   * maps: Simplify named value maps (_values.json)
   * docs: { resume, coverLetter }
   */
  function buildSimplifyProfile(p, maps, docs) {
    maps = maps || {};
    const countryToCode = Object.assign({}, invert(maps.countryAbbreviationsToNames),
      Object.fromEntries(Object.entries(maps.countryNamesToAbbreviations || {}).map(([k, v]) => [k.toLowerCase(), v])));
    const stateToCode = invert(maps.stateAbbreviationsToNames);
    const country = String(p.country || '').trim();
    const countryCode = country.length <= 3 ? country.toUpperCase() : (countryToCode[country.toLowerCase()] || '');
    const state = String(p.state || '').trim();
    const stateCode = state.length <= 3 ? state.toUpperCase() : (stateToCode[state.toLowerCase()] || state);
    const stateName = (maps.stateAbbreviationsToNames || {})[stateCode] || state;
    const fullName = [p.firstName, p.lastName].filter(Boolean).join(' ');
    const phoneDigits = String(p.phone || '').replace(/\D/g, '');
    // One phone parser for every fill path (ats-patterns.js vitaPhoneParts).
    // phone_stripped sits next to the site's own country-code control, so it
    // is the national number WITHOUT a trunk 0 ("+44" + "7700…", never "07700…").
    let cc, phoneStripped, nationalTrunk0, nationalNoTrunk;
    if (typeof vitaPhoneParts === 'function') {
      const parts = vitaPhoneParts({ phone: p.phone, phoneCountryCode: p.phoneCountryCode, country: countryCode || country });
      cc = parts.cc;
      nationalTrunk0 = parts.nationalTrunk0;
      nationalNoTrunk = parts.nationalNoTrunk;
      phoneStripped = nationalNoTrunk;
    } else {
      cc = String(p.phoneCountryCode || '').replace(/\D/g, '');
      if (!cc) cc = ({ GB: '44', US: '1', CA: '1', IN: '91', AU: '61' })[countryCode] || '';
      let stripped = phoneDigits;
      if (cc && phoneDigits.startsWith(cc) && phoneDigits.length > cc.length + 8) stripped = phoneDigits.slice(cc.length);
      nationalNoTrunk = stripped.replace(/^0+/, '');
      nationalTrunk0 = (cc === '44' || countryCode === 'GB') ? '0' + nationalNoTrunk : stripped;
      phoneStripped = nationalNoTrunk;
    }

    const city = p.city || '';
    const county = p.county || resolveUKCounty(city) || '';
    const stateVal = stateCode || county || undefined;
    const stateFullVal = stateName || county || undefined;
    const websites = [
      p.linkedIn && { key: 'LinkedIn', url: p.linkedIn },
      p.github && { key: 'GitHub', url: p.github },
      p.website && { key: 'Portfolio', url: p.website },
    ].filter(Boolean);

    const experience = (p.workHistory || []).map(w => {
      const s = parseDate(w.start), e = parseDate(w.end);
      const current = !!w.current || /present|current/i.test(String(w.end || ''));
      const formattedDesc = formatBulletDescription(w.description || '');
      return Object.assign({
        company: w.company || '', employer: w.company || '', title: w.title || '',
        description: formattedDesc, description_stripped: formattedDesc,
        currently_working: current ? 'true' : '',
        location: w.location || '', city: w.city || '', state: w.state || '', country: w.country || '',
        start_date: s ? `${pad(s.m || 1)}/${s.y}` : '',
        end_date: current ? '' : (e ? `${pad(e.m || 1)}/${e.y}` : ''),
      }, dateKeys('start', s), current ? {} : dateKeys('end', e));
    });

    const eduList = typeof vitaEducationSorted === 'function'
      ? vitaEducationSorted(p.education || []) : (p.education || []);
    const education = eduList.map(ed => {
      const g = parseDate(ed.gradYear || ed.end || ed.graduation);
      const s = parseDate(ed.start);
      return Object.assign({
        education: ed.school || '', school: ed.school || '', degree: ed.degree || '', major: ed.field || ed.major || '',
        gpa: ed.gpa || '', graduated: g ? 'true' : '', did_graduate: g ? 'true' : '', degree_status: g ? 'Graduated' : '',
        location: ed.location || '',
      }, dateKeys('grad', g), dateKeys('start', s));
    });

    const skills = (p.skills || []).map(s => (typeof s === 'string' ? s : s && s.name)).filter(Boolean);
    const now = new Date();
    const on = id => typeof vitaIsFieldEnabled !== 'function' || vitaIsFieldEnabled(id);
    const eeo = on('eeo');

    return {
      first_name: p.firstName || undefined, first_name_preferred: p.firstName || undefined,
      preferred_first_name: p.firstName || undefined, preferred_name: p.firstName || undefined,
      last_name: p.lastName || undefined, preferred_last_name: p.lastName || undefined,
      full_name: fullName || undefined,
      middle_name: p.middleName || undefined,
      email: p.email || undefined, email_confirm: p.email || undefined,
      // Full international form; the engine re-picks per input (code control
      // next to it → national) via env.phoneFor when content-simple supplies it.
      phone: (cc && nationalNoTrunk ? `+${cc} ${nationalNoTrunk}` : p.phone) || undefined,
      phone_stripped: phoneStripped || undefined,
      phone_national: nationalTrunk0 || undefined,
      phone_national_notrunk: nationalNoTrunk || undefined,
      phone_country: countryCode || undefined,
      phone_country_code: cc || undefined,
      phone_type: p.phone ? 'Mobile' : undefined,
      address: p.addressLine1 || undefined,
      address_2: p.addressLine2 || undefined,
      address_3: p.addressLine3 || undefined,
      country: countryCode || country || undefined,
      county: county || undefined,
      state: stateVal,
      state_full: stateFullVal,
      city: city || undefined,
      postal_code: p.zipCode || undefined,
      location: [city, stateVal || country].filter(Boolean).join(', ') || undefined,
      city_state: [city, stateVal].filter(Boolean).join(', ') || undefined,
      city_state_full: [city, stateFullVal].filter(Boolean).join(', ') || undefined,
      linkedin: p.linkedIn || undefined, github: p.github || undefined,
      portfolio: p.website || undefined, website: p.website || undefined,
      additional_url: p.website || p.github || undefined,
      websites: websites.length ? websites : undefined,
      current_company_name: p.currentCompany || undefined,
      resume: docs && docs.resume ? { filename: docs.resume.name } : undefined,
      coverLetter: docs && docs.coverLetter ? { filename: docs.coverLetter.name } : undefined,
      work_auth: p.legallyAuthorized === '' ? undefined : (yes(p.legallyAuthorized) ? 'true' : ''),
      sponsorship: p.visaSponsorship === '' ? undefined : (yes(p.visaSponsorship) ? 'true' : ''),
      over18: 'true',
      source: p.referralSource || undefined,
      // EEO: Vita always declines. Codes from Simplify's value maps.
      gender: eeo ? '4' : undefined,
      ethnicity: eeo ? 'Decline to State' : undefined,
      veteran_v2: eeo ? '3' : undefined,
      disability_v2: eeo ? '3' : undefined,
      lgbt_v2: eeo ? '3' : undefined,
      // hispanic has no decline value in the rules; Vita's generic EEO pass handles it.
      experience: experience.length ? experience : undefined,
      education: education.length ? education : undefined,
      highestDegree: degreeCode(eduList[0] && eduList[0].degree) || undefined,
      skill: skills.length ? skills.map(s => ({ skill: s })) : undefined,
      skills: skills.length ? skills.map(s => ({ skill: s })) : undefined,
      current_date: `${pad(now.getMonth() + 1)}/${pad(now.getDate())}/${now.getFullYear()}`,
      current_date_MM: pad(now.getMonth() + 1), current_date_YYYY: String(now.getFullYear()),
    };
  }

  // Simplify field name → Vita Fields-page switch id (null = always allowed).
  const FIELD_SWITCH = [
    [/^(first_name|preferred_first_name|first_name_preferred|preferred_name)/, 'firstName'],
    [/^(last_name|preferred_last_name)/, 'lastName'],
    [/^(full_name|middle_name)/, 'fullName'],
    [/^email/, 'email'],
    [/^phone/, 'phone'],
    [/^(city|address|location)/, 'city'],
    [/^state/, 'state'],
    [/^postal_code/, 'zipCode'],
    [/^country/, 'country'],
    [/^linkedin/, 'linkedIn'],
    [/^github/, 'github'],
    [/^(portfolio|website|additional_url|twitter|behance|dribbble)/, 'website'],
    [/^current_company/, 'currentCompany'],
    [/^experience/, 'workHistory'],
    [/^(education|highestDegree)/, 'education'],
    [/^skills?$/, 'skills'],
    [/^work_auth/, 'legallyAuthorized'],
    [/^sponsorship/, 'visaSponsorship'],
    [/^(gender|ethnicity|hispanic|veteran|disability|lgbt)/, 'eeo'],
    [/^resume/, 'resume'],
    [/^coverLetter/, 'coverLetter'],
    [/^source/, 'referralSource'],
  ];

  function simplifyFieldEnabled(field) {
    if (typeof vitaIsFieldEnabled !== 'function') return true;
    const hit = FIELD_SWITCH.find(([re]) => re.test(field));
    return !hit || vitaIsFieldEnabled(hit[1]);
  }

  window.VitaSimplifyProfile = { buildSimplifyProfile, simplifyFieldEnabled, parseDate, degreeCode, formatBulletDescription, UK_CITY_COUNTY, resolveUKCounty };
})();
