// Facts and meanings: countries, counties and standard application questions.
// Answers one question for every matcher: "which of these options means the
// same as the user's answer?" No match means no answer; nothing here guesses.
(function () {
  if (globalThis.vitaCountry) return; // also loaded by the service worker

  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/['’.]/g, '').replace(/[^a-z0-9+]+/g, ' ').trim();

  // name|ISO2|ISO3|dial code|nationality words|other names
  const COUNTRY_ROWS = `
United Kingdom|GB|GBR|44|British,UK|UK,Great Britain,Britain,United Kingdom of Great Britain and Northern Ireland,GB and NI
United States|US|USA|1|American,US|USA,United States of America,America,The United States
Canada|CA|CAN|1|Canadian|
Ireland|IE|IRL|353|Irish|Republic of Ireland,Eire
India|IN|IND|91|Indian|
Australia|AU|AUS|61|Australian|
New Zealand|NZ|NZL|64|New Zealander|Aotearoa
Afghanistan|AF|AFG|93|Afghan|
Albania|AL|ALB|355|Albanian|
Algeria|DZ|DZA|213|Algerian|
Andorra|AD|AND|376|Andorran|
Angola|AO|AGO|244|Angolan|
Antigua and Barbuda|AG|ATG|1268|Antiguan,Barbudan|
Argentina|AR|ARG|54|Argentine,Argentinian|
Armenia|AM|ARM|374|Armenian|
Austria|AT|AUT|43|Austrian|
Azerbaijan|AZ|AZE|994|Azerbaijani|
Bahamas|BS|BHS|1242|Bahamian|The Bahamas
Bahrain|BH|BHR|973|Bahraini|
Bangladesh|BD|BGD|880|Bangladeshi|
Barbados|BB|BRB|1246|Barbadian|
Belarus|BY|BLR|375|Belarusian|
Belgium|BE|BEL|32|Belgian|
Belize|BZ|BLZ|501|Belizean|
Benin|BJ|BEN|229|Beninese|
Bhutan|BT|BTN|975|Bhutanese|
Bolivia|BO|BOL|591|Bolivian|Plurinational State of Bolivia
Bosnia and Herzegovina|BA|BIH|387|Bosnian|Bosnia
Botswana|BW|BWA|267|Botswanan,Motswana|
Brazil|BR|BRA|55|Brazilian|
Brunei|BN|BRN|673|Bruneian|Brunei Darussalam
Bulgaria|BG|BGR|359|Bulgarian|
Burkina Faso|BF|BFA|226|Burkinabe|
Burundi|BI|BDI|257|Burundian|
Cambodia|KH|KHM|855|Cambodian|
Cameroon|CM|CMR|237|Cameroonian|
Cape Verde|CV|CPV|238|Cape Verdean|Cabo Verde
Central African Republic|CF|CAF|236|Central African|
Chad|TD|TCD|235|Chadian|
Chile|CL|CHL|56|Chilean|
China|CN|CHN|86|Chinese|People's Republic of China,Mainland China
Colombia|CO|COL|57|Colombian|
Comoros|KM|COM|269|Comorian|
Congo|CG|COG|242|Congolese (Congo)|Republic of the Congo,Congo Brazzaville
Democratic Republic of the Congo|CD|COD|243|Congolese|DR Congo,Congo Kinshasa,Congo the Democratic Republic of the
Costa Rica|CR|CRI|506|Costa Rican|
Croatia|HR|HRV|385|Croatian|
Cuba|CU|CUB|53|Cuban|
Cyprus|CY|CYP|357|Cypriot|
Czech Republic|CZ|CZE|420|Czech|Czechia
Denmark|DK|DNK|45|Danish|
Djibouti|DJ|DJI|253|Djiboutian|
Dominica|DM|DMA|1767|Dominican (Dominica)|
Dominican Republic|DO|DOM|1809|Dominican|
Ecuador|EC|ECU|593|Ecuadorian|
Egypt|EG|EGY|20|Egyptian|
El Salvador|SV|SLV|503|Salvadoran|
Equatorial Guinea|GQ|GNQ|240|Equatorial Guinean|
Eritrea|ER|ERI|291|Eritrean|
Estonia|EE|EST|372|Estonian|
Eswatini|SZ|SWZ|268|Swazi|Swaziland
Ethiopia|ET|ETH|251|Ethiopian|
Fiji|FJ|FJI|679|Fijian|
Finland|FI|FIN|358|Finnish|
France|FR|FRA|33|French|
Gabon|GA|GAB|241|Gabonese|
Gambia|GM|GMB|220|Gambian|The Gambia
Georgia|GE|GEO|995|Georgian|
Germany|DE|DEU|49|German|
Ghana|GH|GHA|233|Ghanaian|
Greece|GR|GRC|30|Greek|
Grenada|GD|GRD|1473|Grenadian|
Guatemala|GT|GTM|502|Guatemalan|
Guinea|GN|GIN|224|Guinean|
Guinea-Bissau|GW|GNB|245|Bissau-Guinean|
Guyana|GY|GUY|592|Guyanese|
Haiti|HT|HTI|509|Haitian|
Honduras|HN|HND|504|Honduran|
Hong Kong|HK|HKG|852|Hong Konger|Hong Kong SAR,Hong Kong SAR China
Hungary|HU|HUN|36|Hungarian|
Iceland|IS|ISL|354|Icelandic,Icelander|
Indonesia|ID|IDN|62|Indonesian|
Iran|IR|IRN|98|Iranian|Islamic Republic of Iran,Iran Islamic Republic of
Iraq|IQ|IRQ|964|Iraqi|
Israel|IL|ISR|972|Israeli|
Italy|IT|ITA|39|Italian|
Ivory Coast|CI|CIV|225|Ivorian|Cote d'Ivoire
Jamaica|JM|JAM|1876|Jamaican|
Japan|JP|JPN|81|Japanese|
Jordan|JO|JOR|962|Jordanian|
Kazakhstan|KZ|KAZ|7|Kazakh,Kazakhstani|
Kenya|KE|KEN|254|Kenyan|
Kiribati|KI|KIR|686|I-Kiribati|
Kosovo|XK|XKX|383|Kosovan,Kosovar|
Kuwait|KW|KWT|965|Kuwaiti|
Kyrgyzstan|KG|KGZ|996|Kyrgyz|
Laos|LA|LAO|856|Lao,Laotian|Lao People's Democratic Republic
Latvia|LV|LVA|371|Latvian|
Lebanon|LB|LBN|961|Lebanese|
Lesotho|LS|LSO|266|Basotho|
Liberia|LR|LBR|231|Liberian|
Libya|LY|LBY|218|Libyan|
Liechtenstein|LI|LIE|423|Liechtensteiner|
Lithuania|LT|LTU|370|Lithuanian|
Luxembourg|LU|LUX|352|Luxembourgish,Luxembourger|
Macau|MO|MAC|853|Macanese|Macao
Madagascar|MG|MDG|261|Malagasy|
Malawi|MW|MWI|265|Malawian|
Malaysia|MY|MYS|60|Malaysian|
Maldives|MV|MDV|960|Maldivian|
Mali|ML|MLI|223|Malian|
Malta|MT|MLT|356|Maltese|
Marshall Islands|MH|MHL|692|Marshallese|
Mauritania|MR|MRT|222|Mauritanian|
Mauritius|MU|MUS|230|Mauritian|
Mexico|MX|MEX|52|Mexican|
Micronesia|FM|FSM|691|Micronesian|Federated States of Micronesia
Moldova|MD|MDA|373|Moldovan|Republic of Moldova
Monaco|MC|MCO|377|Monegasque|
Mongolia|MN|MNG|976|Mongolian|
Montenegro|ME|MNE|382|Montenegrin|
Morocco|MA|MAR|212|Moroccan|
Mozambique|MZ|MOZ|258|Mozambican|
Myanmar|MM|MMR|95|Burmese,Myanma|Burma
Namibia|NA|NAM|264|Namibian|
Nauru|NR|NRU|674|Nauruan|
Nepal|NP|NPL|977|Nepali,Nepalese|
Netherlands|NL|NLD|31|Dutch|The Netherlands,Holland
Nicaragua|NI|NIC|505|Nicaraguan|
Niger|NE|NER|227|Nigerien|
Nigeria|NG|NGA|234|Nigerian|
North Korea|KP|PRK|850|North Korean|Democratic People's Republic of Korea
North Macedonia|MK|MKD|389|Macedonian|Macedonia
Norway|NO|NOR|47|Norwegian|
Oman|OM|OMN|968|Omani|
Pakistan|PK|PAK|92|Pakistani|
Palau|PW|PLW|680|Palauan|
Palestine|PS|PSE|970|Palestinian|State of Palestine,Palestinian Territories
Panama|PA|PAN|507|Panamanian|
Papua New Guinea|PG|PNG|675|Papua New Guinean|
Paraguay|PY|PRY|595|Paraguayan|
Peru|PE|PER|51|Peruvian|
Philippines|PH|PHL|63|Filipino,Philippine|The Philippines
Poland|PL|POL|48|Polish|
Portugal|PT|PRT|351|Portuguese|
Puerto Rico|PR|PRI|1787|Puerto Rican|
Qatar|QA|QAT|974|Qatari|
Romania|RO|ROU|40|Romanian|
Russia|RU|RUS|7|Russian|Russian Federation
Rwanda|RW|RWA|250|Rwandan|
Saint Kitts and Nevis|KN|KNA|1869|Kittitian|St Kitts and Nevis
Saint Lucia|LC|LCA|1758|Saint Lucian|St Lucia
Saint Vincent and the Grenadines|VC|VCT|1784|Vincentian|St Vincent and the Grenadines
Samoa|WS|WSM|685|Samoan|
San Marino|SM|SMR|378|Sammarinese|
Sao Tome and Principe|ST|STP|239|Sao Tomean|
Saudi Arabia|SA|SAU|966|Saudi,Saudi Arabian|Kingdom of Saudi Arabia
Senegal|SN|SEN|221|Senegalese|
Serbia|RS|SRB|381|Serbian|
Seychelles|SC|SYC|248|Seychellois|
Sierra Leone|SL|SLE|232|Sierra Leonean|
Singapore|SG|SGP|65|Singaporean|
Slovakia|SK|SVK|421|Slovak|Slovak Republic
Slovenia|SI|SVN|386|Slovenian,Slovene|
Solomon Islands|SB|SLB|677|Solomon Islander|
Somalia|SO|SOM|252|Somali|
South Africa|ZA|ZAF|27|South African|
South Korea|KR|KOR|82|South Korean,Korean|Korea,Republic of Korea,Korea Republic of
South Sudan|SS|SSD|211|South Sudanese|
Spain|ES|ESP|34|Spanish|
Sri Lanka|LK|LKA|94|Sri Lankan|
Sudan|SD|SDN|249|Sudanese|
Suriname|SR|SUR|597|Surinamese|
Sweden|SE|SWE|46|Swedish|
Switzerland|CH|CHE|41|Swiss|
Syria|SY|SYR|963|Syrian|Syrian Arab Republic
Taiwan|TW|TWN|886|Taiwanese|Taiwan Province of China
Tajikistan|TJ|TJK|992|Tajik|
Tanzania|TZ|TZA|255|Tanzanian|United Republic of Tanzania,Tanzania United Republic of
Thailand|TH|THA|66|Thai|
Timor-Leste|TL|TLS|670|Timorese|East Timor
Togo|TG|TGO|228|Togolese|
Tonga|TO|TON|676|Tongan|
Trinidad and Tobago|TT|TTO|1868|Trinidadian,Tobagonian|
Tunisia|TN|TUN|216|Tunisian|
Turkey|TR|TUR|90|Turkish|Turkiye
Turkmenistan|TM|TKM|993|Turkmen|
Tuvalu|TV|TUV|688|Tuvaluan|
Uganda|UG|UGA|256|Ugandan|
Ukraine|UA|UKR|380|Ukrainian|
United Arab Emirates|AE|ARE|971|Emirati|UAE,The United Arab Emirates
Uruguay|UY|URY|598|Uruguayan|
Uzbekistan|UZ|UZB|998|Uzbek|
Vanuatu|VU|VUT|678|Ni-Vanuatu|
Vatican City|VA|VAT|379|Vatican|Holy See
Venezuela|VE|VEN|58|Venezuelan|Bolivarian Republic of Venezuela
Vietnam|VN|VNM|84|Vietnamese|Viet Nam
Yemen|YE|YEM|967|Yemeni|
Zambia|ZM|ZMB|260|Zambian|
Zimbabwe|ZW|ZWE|263|Zimbabwean|`;

  const COUNTRIES = COUNTRY_ROWS.trim().split('\n').map(r => {
    const [name, iso, iso3, dial, people, also] = r.split('|');
    return { name, iso, iso3, dial, people: people.split(','), also: also ? also.split(',') : [] };
  });
  const NATIONS = { england: 'England', scotland: 'Scotland', wales: 'Wales', 'northern ireland': 'Northern Ireland' };
  const byName = new Map(), byCode = new Map(), byPeople = new Map();
  for (const c of COUNTRIES) {
    [c.name, ...c.also].forEach(n => byName.set(norm(n), c));
    [c.iso, c.iso3].forEach(n => byCode.set(norm(n), c));
    c.people.forEach(n => byPeople.set(norm(n), c));
  }
  byName.set('us', byCode.get('us')); // "US" is written as a name; other codes are not
  const GB = byCode.get('gb');

  // "United Kingdom (+44)", "🇬🇧 United Kingdom", "GB - United Kingdom" → the name part.
  const bare = t => norm(String(t || '').replace(/\([^)]*\)/g, ' ').replace(/\+\s*\d[\d\s-]*/g, ' ').replace(/^\s*[A-Z]{2,3}\s*[-–:]\s+/, ''));

  /** The country a text names, or null. Codes count only when asked for. */
  function vitaCountry(text, o) {
    const t = bare(text);
    if (!t) return null;
    if (NATIONS[t]) return { country: GB, nation: NATIONS[t] };
    const c = byName.get(t) || ((o && o.codes) && byCode.get(t)) || ((o && o.people) && byPeople.get(t));
    return c ? { country: c, nation: '' } : null;
  }

  // ── Counties, regions and states ──────────────────────────────────────────
  // region | nation | counties
  const COUNTY_ROWS = `
North West|England|Greater Manchester,Lancashire,Merseyside,Cheshire,Cumbria
North East|England|Tyne and Wear,Northumberland,Durham
Yorkshire and the Humber|England|West Yorkshire,South Yorkshire,North Yorkshire,East Riding of Yorkshire
East Midlands|England|Derbyshire,Leicestershire,Lincolnshire,Northamptonshire,Nottinghamshire,Rutland
West Midlands|England|West Midlands,Staffordshire,Warwickshire,Worcestershire,Herefordshire,Shropshire
East of England|England|Bedfordshire,Cambridgeshire,Essex,Hertfordshire,Norfolk,Suffolk
London|England|Greater London,City of London
South East|England|Berkshire,Buckinghamshire,East Sussex,West Sussex,Hampshire,Kent,Oxfordshire,Surrey,Isle of Wight
South West|England|Bristol,Cornwall,Devon,Dorset,Gloucestershire,Somerset,Wiltshire
Scotland|Scotland|City of Edinburgh,Glasgow City,Aberdeenshire,Dundee City,Fife,Highland,Midlothian,East Lothian,West Lothian,Renfrewshire,North Lanarkshire,South Lanarkshire,Stirling,Falkirk,Moray,Angus,Perth and Kinross,Scottish Borders,Dumfries and Galloway,Argyll and Bute
Wales|Wales|South Glamorgan,West Glamorgan,Mid Glamorgan,Gwent,Dyfed,Gwynedd,Clwyd,Powys
Northern Ireland|Northern Ireland|County Antrim,County Armagh,County Down,County Fermanagh,County Londonderry,County Tyrone`;
  const COUNTY = new Map();
  COUNTY_ROWS.trim().split('\n').forEach(r => {
    const [region, nation, list] = r.split('|');
    list.split(',').forEach(name => COUNTY.set(norm(name), { name, region, nation }));
  });
  const COUNTY_ALSO = { 'greater london': ['London'], 'tyne and wear': ['Tyneside'], durham: ['County Durham'], 'east riding of yorkshire': ['East Yorkshire', 'East Riding'],
    'city of edinburgh': ['Edinburgh'], 'glasgow city': ['Glasgow'], 'dundee city': ['Dundee'], bristol: ['City of Bristol'], shropshire: ['Salop'] };
  const REGION_ALSO = { 'yorkshire and the humber': ['Yorkshire and Humber', 'Yorkshire'], 'east of england': ['East', 'East Anglia', 'Eastern'] };
  const CITY_ROWS = {
    'Greater Manchester': 'manchester,salford,bolton,stockport,oldham,rochdale,wigan,bury,trafford,altrincham,sale,ashton under lyne',
    'Greater London': 'london,croydon,bromley,ealing,wembley,romford,ilford,kingston upon thames,richmond',
    'West Midlands': 'birmingham,coventry,wolverhampton,solihull,walsall,dudley,west bromwich', 'West Yorkshire': 'leeds,bradford,wakefield,huddersfield,halifax',
    'South Yorkshire': 'sheffield,rotherham,doncaster,barnsley', Merseyside: 'liverpool,birkenhead,st helens,southport,wirral', Bristol: 'bristol',
    'Tyne and Wear': 'newcastle,newcastle upon tyne,sunderland,gateshead', Nottinghamshire: 'nottingham,mansfield', Leicestershire: 'leicester,loughborough',
    'East Riding of Yorkshire': 'hull,kingston upon hull', 'South Glamorgan': 'cardiff', 'City of Edinburgh': 'edinburgh', 'Glasgow City': 'glasgow',
    'County Antrim': 'belfast,lisburn', Berkshire: 'reading,slough,bracknell,windsor', Hampshire: 'southampton,portsmouth,basingstoke,winchester', Oxfordshire: 'oxford,banbury',
    Cambridgeshire: 'cambridge,peterborough', Derbyshire: 'derby,chesterfield', Staffordshire: 'stoke,stoke on trent,stafford', Devon: 'plymouth,exeter', Norfolk: 'norwich',
    'West Glamorgan': 'swansea', Gwent: 'newport', Aberdeenshire: 'aberdeen', 'Dundee City': 'dundee', Buckinghamshire: 'milton keynes,aylesbury,high wycombe',
    Northamptonshire: 'northampton', Bedfordshire: 'luton,bedford', Wiltshire: 'swindon,salisbury', 'North Yorkshire': 'york,middlesbrough,harrogate,scarborough',
    'East Sussex': 'brighton,hove,eastbourne', 'West Sussex': 'crawley,worthing', Dorset: 'bournemouth,poole', Lancashire: 'blackpool,preston,blackburn,burnley,lancaster',
    Cheshire: 'chester,warrington,crewe,macclesfield', Cumbria: 'carlisle', Kent: 'canterbury,maidstone', Surrey: 'guildford,woking', Essex: 'chelmsford,colchester,southend on sea',
    Hertfordshire: 'watford,st albans,stevenage', Suffolk: 'ipswich', Somerset: 'bath,taunton', Gloucestershire: 'gloucester,cheltenham', Worcestershire: 'worcester', Lincolnshire: 'lincoln',
  };
  const CITY_COUNTY = {};
  Object.entries(CITY_ROWS).forEach(([county, cities]) => cities.split(',').forEach(c => { CITY_COUNTY[c] = county; }));
  // Traditional counties, offered to the user as a suggestion and never filled.
  const HISTORIC = { 'greater manchester': 'Lancashire', merseyside: 'Lancashire', 'greater london': 'Middlesex', 'south yorkshire': 'Yorkshire', 'west yorkshire': 'Yorkshire' };
  const HISTORIC_CITY = { stockport: 'Cheshire', altrincham: 'Cheshire', sale: 'Cheshire', trafford: 'Cheshire', birkenhead: 'Cheshire', wirral: 'Cheshire',
    birmingham: 'Warwickshire', coventry: 'Warwickshire', solihull: 'Warwickshire', wolverhampton: 'Staffordshire', walsall: 'Staffordshire', newcastle: 'Northumberland', sunderland: 'Durham', gateshead: 'Durham' };

  const STATES = ('AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,' +
    'IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,' +
    'NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,' +
    'SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming,' +
    'AB Alberta,BC British Columbia,MB Manitoba,NB New Brunswick,NL Newfoundland and Labrador,NS Nova Scotia,ON Ontario,PE Prince Edward Island,QC Quebec,SK Saskatchewan,' +
    'NSW New South Wales,VIC Victoria,QLD Queensland,TAS Tasmania').split(',').map(s => { const i = s.indexOf(' '); return [s.slice(0, i), s.slice(i + 1)]; });

  const cityOf = p => norm(p.city);
  function countyFor(p) {
    if (p.county) return COUNTY.get(norm(p.county)) || { name: p.county, region: '', nation: '' };
    const c = CITY_COUNTY[cityOf(p)];
    const home = p.country ? vitaCountry(p.country, { codes: true }) : { country: GB };
    return c && home && home.country === GB ? COUNTY.get(norm(c)) : null;
  }
  function nationFor(p) {
    const named = p.country && vitaCountry(p.country, { codes: true });
    return (named && named.nation) || (countyFor(p) || {}).nation || '';
  }

  // ── Which option means the same ───────────────────────────────────────────
  const findExact = (texts, wanted) => {
    const w = new Set(wanted.filter(Boolean).map(norm));
    return texts.findIndex(t => w.has(norm(t)) || w.has(bare(t)));
  };

  function countryOption(texts, values, want, nation) {
    const read = (t, v) => vitaCountry(t, { people: true, codes: true }) || (v ? vitaCountry(v, { codes: true }) : null);
    const hits = texts.map((t, i) => read(t, values && values[i]));
    let i = hits.findIndex(h => h && h.country === want && !h.nation);
    if (i < 0 && nation) i = hits.findIndex(h => h && h.nation === nation);
    return i;
  }

  /** Index of the option that means the user's place, or -1.
   *  kind: country | nationality | birth | county | state */
  function vitaPlaceOption(kind, texts, values, profile) {
    const p = profile || {};
    if (kind === 'country') {
      const home = vitaCountry(p.country, { codes: true });
      return home ? countryOption(texts, values, home.country, nationFor(p)) : findExact(texts, [p.country]);
    }
    if (kind === 'nationality') {
      const n = vitaCountry(p.nationality, { people: true, codes: true });
      return n ? countryOption(texts, values, n.country, n.nation) : findExact(texts, [p.nationality]);
    }
    if (kind !== 'county' && kind !== 'state') return -1;
    if (p.state) {
      const s = STATES.find(([code, name]) => norm(code) === norm(p.state) || norm(name) === norm(p.state));
      const i = findExact(texts, s ? [s[1], s[0]] : [p.state]);
      if (i >= 0) return i;
      const j = values ? findExact(values, s ? [s[1], s[0]] : [p.state]) : -1;
      if (j >= 0) return j;
    }
    const c = countyFor(p);
    if (!c) return -1;
    const k = norm(c.name);
    let i = findExact(texts, [c.name, ...(COUNTY_ALSO[k] || []), `${c.name} county`]);
    if (i < 0 && !p.county) i = findExact(texts, [p.city]);
    if (i < 0 && c.region) i = findExact(texts, [c.region, `${c.region} England`, ...(REGION_ALSO[norm(c.region)] || [])]);
    if (i < 0 && c.nation) i = findExact(texts, [c.nation]);
    return i;
  }

  /** What to type in a text box for this kind of place. */
  function vitaPlaceText(kind, profile, label) {
    const p = profile || {};
    if (kind === 'country') { const c = vitaCountry(p.country, { codes: true }); return c ? c.country.name : (p.country || ''); }
    if (kind === 'nationality') {
      const n = vitaCountry(p.nationality, { people: true, codes: true });
      return !n ? (p.nationality || '') : /country/i.test(label || '') ? n.country.name : n.country.people[0];
    }
    if (kind === 'state') return p.state || (countyFor(p) || {}).name || '';
    if (kind === 'county') return (countyFor(p) || {}).name || p.state || '';
    return '';
  }

  /** A hint for the user when no option matched; never filled. */
  function vitaPlaceSuggestion(kind, texts, profile) {
    const p = profile || {};
    if ((kind !== 'county' && kind !== 'state') || p.county) return '';
    const c = countyFor(p);
    const old = HISTORIC_CITY[cityOf(p)] || (c && HISTORIC[norm(c.name)]);
    return old && (!texts || !texts.length || findExact(texts, [old]) >= 0) ? `${old} (historic county)` : '';
  }

  /** Does this list offer countries or nationalities? */
  function vitaIsCountryList(texts, values) {
    const real = (texts || []).filter(t => norm(t) && !/^(select|choose|please|none)/i.test(String(t).trim()));
    if (!real.length) return false;
    const named = real.filter(t => vitaCountry(t)).length;
    if (named >= Math.max(1, real.length / 2)) return true;
    const codes = new Set([...real, ...(values || [])].map(norm));
    return codes.has('us') && (codes.has('gb') || codes.has('uk'));
  }

  // ── Standard questions ────────────────────────────────────────────────────
  const STANDARD = [
    ['notice_period', /\bnotice\s+period\b|\bhow\s+much\s+notice\b|\blength\s+of\s+(your\s+)?notice\b|\bperiod\s+of\s+notice\b/i],
    ['over_18', /\b(over|at\s+least|above)\s+(the\s+age\s+of\s+)?(18|eighteen)\b(?!\s*\+?\s*(months?|hours?|weeks?|days?|years?\s+(of\s+)?(?!of\b|old\b|age\b)\w+))|\b(18|eighteen)\s+(years?\s*(old|of\s+age)?\s*)?(or|and)\s+(over|older|above)\b|\blegal\s+working\s+age\b/i],
    ['worked_for_company', /\b(have|did|do|are|were)\s+you\b.*\b(ever|previously|before|formerly|former|currently\s+or\s+previously)\b.*\b(work(ed)?|employ(ed|ee|ment)?)\b|\bhave\s+you\s+(ever\s+)?(worked|been\s+employed)\b.*\b(for|at|by|with)\b.*\bbefore\b|\bpreviously\s+(worked|employed)\s+(for|at|by|with)\b/i],
    ['willing_travel', /\b(willing|able|happy|prepared)\s+to\s+travel\b/i],
    ['background_check', /\bbackground\s+(check|screening)\b|\bdrug\s+(test|screen)/i],
    ['noncompete', /\bnon-?\s?compete\b/i],
    ['referred_by', /\b(were|are)\s+you\s+(being\s+)?referred\b/i],
    ['overtime', /\b(willing|able|happy|prepared)\s+to\s+work\s+(overtime|shifts|weekends)\b/i],
    ['start_availability', /\bwhen\s+(can|could|are)\s+you\b.*\bstart\b|\bearliest\s+(possible\s+)?start\b|\bavailab(le|ility)\s+to\s+start\b/i],
  ];
  // The standard answer is about being willing or eligible. "Has your licence
  // ever been revoked?" is about the same thing and needs the opposite answer.
  const TOPIC = /licen[cs]e|background\s+(check|screening)|drug\s+(test|screen)|\bvisa\b|permit|sponsor|authori[sz]|right\s+to\s+(work|live)|eligible|relocat|clearance|\b(18|eighteen)\b|non-?\s?compete/i;
  const ADVERSE = /\b(revoked|refused|suspended|failed|denied|rejected|disqualified|cancelled|withdrawn|breached|violated|unable|cannot|unwilling)\b|\bcan['’]?t\b|\bnot\s+(able|willing|authori[sz]ed|eligible|permitted)\b|\b(have|has|had)\b.*\bever\b|\bunder\s+(the\s+age\s+of\s+)?(18|eighteen)\b/i;
  const vitaIsAdverseQuestion = label => TOPIC.test(label || '') && ADVERSE.test(label || '');

  /** Is "worked for …" about the employer whose form this is? */
  function namesThisEmployer(t) {
    if (/\b(for|at|by|with|of)\s+(us\b|our\b|(this|the)\s+(company|organi[sz]ation|employer|firm|business|group)\b)|\bworked\s+here\b/i.test(t)) return true;
    const m = t.match(/\b(?:for|at|by|of)\s+(?!an?\b|any\b)([^?,(]+)/i);
    if (!m) return /\b(current|former|previous)\s+employee\b/i.test(t);
    const words = v => String(v).toLowerCase().split(/[^\p{L}\p{N}]+/u);
    const word = words(m[1]).find(w => w.length >= 3 && w !== 'the');
    const site = document.querySelector('meta[property="og:site_name"]');
    return !!word && words(`${location.href} ${document.title} ${site ? site.content : ''}`).includes(word);
  }

  const EXTRA = {
    worked_for_company: namesThisEmployer,
    background_check: t => !/\b(have|has|did)\s+you\b/i.test(t),
    noncompete: t => !/\b(willing|agree|prepared|happy|able|sign)\b/i.test(t),
  };

  const UK_NAMES = /\bU\.?K\b\.?|\b(United Kingdom|Great Britain|Britain|England|Scotland|Wales|Northern Ireland)\b/gi;
  const US_NAMES = /\bU\.S\.(A\.)?|\bUSA?\b|\b[Uu]nited [Ss]tates( of America)?\b/g; // case matters: "join us"
  /** ISO codes of the countries a question names; 'EU' for the bloc. */
  function vitaCountriesIn(text) {
    const out = new Set();
    let t = String(text || '');
    t = t.replace(UK_NAMES, () => { out.add('GB'); return ' | '; }).replace(US_NAMES, () => { out.add('US'); return ' | '; })
      .replace(/\bEU\b|\bEEA\b|\bEuropean (Union|Economic Area)\b/g, () => { out.add('EU'); return ' | '; });
    const words = t.split(/[^\p{L}'|-]+/u).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      for (let n = 4; n > 0; n--) {
        const phrase = words.slice(i, i + n).join(' ');
        const c = phrase.length > 3 && /^\p{Lu}/u.test(phrase) && vitaCountry(phrase);
        if (c) { out.add(c.country.iso); i += n - 1; break; }
      }
    }
    return out;
  }

  /** A work-permission question (text or its field) about a country the user's status doesn't cover. */
  function vitaLegalCountryMismatch(target, profile) {
    let text = target;
    if (target && target.nodeType === 1) {
      const box = target.closest('fieldset, [role="radiogroup"], [role="group"]');
      const head = box && box.querySelector('legend, label, [class*="label"]');
      text = `${getGenericLabelText(target) || ''} ${head ? head.textContent.slice(0, 300) : ''}`;
    }
    text = String(text || '');
    if (!/visa|sponsor|authori[sz]|right\s+to\s+(work|live)|eligible|permit|lawful|legal/i.test(text)) return false;
    const named = vitaCountriesIn(text);
    if (!named.size) return false;
    const p = profile || {};
    const home = (vitaCountry(p.country, { codes: true }) || { country: {} }).country.iso || '';
    const mine = p.workRegion || vitaRegionForCountry(home);
    return [...named].some(iso => {
      const region = iso === 'EU' ? 'eu' : vitaRegionForCountry(iso);
      if (!region) return iso !== home;
      if (region !== mine) return true;
      return region === 'eu' && iso !== home && !/citizen/.test(p.visaType || ''); // a permit covers one member state
    });
  }

  /**
   * Older versions copied region presets into four answers when the list was
   * first made. Those still carry the list's creation time; an answer the user
   * chose has a later one. Blank them until the user picks again.
   */
  const PRESET_IDS = ['sponsorship_now', 'legally_authorized', 'willing_relocate', 'drivers_license'];
  function vitaWithholdPresets(bank) {
    if (!Array.isArray(bank)) return bank;
    const made = Math.min(...bank.filter(q => q && (q.origin || 'curated') === 'curated' && q.updatedAt).map(q => q.updatedAt));
    return bank.map(q => (q && PRESET_IDS.includes(q.id) && q.answer && q.origin === 'curated' && (!q.updatedAt || q.updatedAt - made < 1000)
      ? { ...q, previousAnswer: q.answer, answer: '', status: 'needs_review' } : q));
  }

  const NEGATED = /\b(not|unable|cannot|cant|under\s+(the\s+age\s+of\s+)?(18|eighteen)|never|unwilling|without)\b|n['’]t\b/i;

  /** Id of the standard question this label asks, or ''. */
  function vitaStandardQuestion(label) {
    const t = String(label || '');
    if (!t || t.length > 220 || NEGATED.test(t) || vitaIsAdverseQuestion(t)) return '';
    const hit = STANDARD.find(([id, re]) => re.test(t) && (!EXTRA[id] || EXTRA[id](t)));
    return hit ? hit[0] : '';
  }

  const UNIT = { day: 1, week: 7, month: 30 };
  const WORDS = { one: 1, a: 1, two: 2, three: 3, four: 4, six: 6 };
  /** [min, max] days that a notice text means, or null. */
  function noticeDays(text) {
    const t = String(text || '').toLowerCase().replace(/\b(one|two|three|four|six)\b/g, w => WORDS[w]).replace(/\ba (day|week|month)\b/g, '1 $1');
    if (/\b(immediate|immediately|none|no notice|available now|asap)\b/.test(t)) return [0, 0];
    const unit = t.match(/\b(day|week|month)/);
    const nums = (t.match(/\d+/g) || []).map(Number);
    if (!unit || !nums.length) return null;
    const u = UNIT[unit[1]];
    if (nums.length > 1) return [nums[0] * u, nums[nums.length - 1] * u];
    if (/\+|more|over|or longer|at least/.test(t)) return [nums[0] * u, Infinity];
    if (/less|under|up to|within/.test(t)) return [0, nums[0] * u];
    return [nums[0] * u, nums[0] * u];
  }

  /** Index of the option meaning this standard answer, or -1. */
  function vitaStandardOption(id, answer, texts) {
    const same = findExact(texts, [answer]);
    if (same >= 0) return same;
    if (id === 'notice_period') {
      const want = noticeDays(answer);
      if (!want) return -1;
      const all = texts.map(noticeDays);
      const near = (a, b) => a === b || Math.abs(a - b) <= 3;
      let i = all.findIndex(d => d && near(d[0], want[0]) && near(d[1], want[1]));
      if (i < 0 && want[0] === want[1]) {
        const inside = all.map((d, k) => (d && d[0] !== d[1] && d[0] < want[0] && want[0] < d[1] ? k : -1)).filter(k => k >= 0);
        if (inside.length === 1) i = inside[0];
      }
      return i;
    }
    if (/^(yes|no)$/i.test(answer)) {
      const re = /^yes$/i.test(answer) ? /^(yes|y|true)\b/i : /^(no|n|false)\b/i;
      return texts.findIndex(t => re.test(String(t).trim()));
    }
    return -1;
  }

  /** The answer as text for a text or number box, or '' when it doesn't fit. */
  function vitaStandardText(id, answer, el, label) {
    const a = String(answer || '').trim();
    if (!a) return '';
    if (el && el.type === 'number') {
      if (id !== 'notice_period') return /^\d+(\.\d+)?$/.test(a) ? a : '';
      const d = noticeDays(a), unit = (String(label || '').toLowerCase().match(/\b(day|week|month)/) || [])[1];
      if (!d || !unit || d[0] !== d[1]) return '';
      const own = (a.toLowerCase().match(/(day|week|month)/) || [])[1];
      if (own === unit) return String(parseInt(a.match(/\d+/) || d[0], 10));
      const n = d[0] / UNIT[unit];
      return String(Math.abs(n - Math.round(n)) < 0.35 ? Math.round(n) : '');
    }
    if (el && /^(date|month|week)$/.test(el.type)) return '';
    return /^(yes|no)$/i.test(a) ? a[0].toUpperCase() + a.slice(1).toLowerCase() : a;
  }

  Object.assign(globalThis, {
    VITA_COUNTRIES: COUNTRIES, VITA_COUNTIES: [...COUNTY.values()].map(c => c.name).sort(), VITA_CITY_COUNTY: CITY_COUNTY,
    vitaCountry, vitaCountyFor: countyFor, vitaPlaceOption, vitaPlaceText, vitaPlaceSuggestion, vitaIsCountryList, vitaCountryOption: countryOption,
    vitaIsAdverseQuestion, vitaCountriesIn, vitaLegalCountryMismatch, vitaWithholdPresets,
    vitaStandardQuestion, vitaStandardOption, vitaStandardText,
  });
})();
