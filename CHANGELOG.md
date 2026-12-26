# Changelog — Vita

All notable changes to Vita will be documented in this file.

## [0.9.0 beta] - 2026-12-26

Vita is in beta, and its version numbers restart here. The 4.x and earlier entries below are older than 0.9.0.

The version is set only in `manifest.json` (`version` and `version_name`). Betas are `0.x`; the first stable release will be `1.0.0`.

### Autofill
- **Employer questions are yours to answer** - pre-screening and other custom questions are filled only from an answer you saved. They are never sent to the AI to answer, and answers the AI learned earlier are not replayed. Blank ones are listed in the panel and saved for later
- Fix: saved answers were skipped when whole-form AI filled the page
- Fix: a work-permission question under a heading that names another country no longer gets your general answer
- **Questions no longer pile up** (`modules/question-match.js`) - one matcher decides whether a question is already covered by the profile, a saved question or an earlier wording. AI merges remember the new wording, and it gets the saved answer once you confirm it is the same question; wordings that differ in country, number, time or polarity stay separate. Saved questions list their other wordings under **Also asked as**, each with a **Separate** button. Dismissed questions stay dismissed
- Fix: AI merges were saved to a copy of the question list that was ignored or over the sync size limit, and could overwrite answers saved in the meantime
- **Label pass on every field** (`modules/field-scanner.js`) - site rules are now a speed-up only: after them, every still-empty field is read by its label and filled from the profile, yes/no answers or saved answers. Covers text, selects, comboboxes, radio and checkbox groups, contenteditable, shadow DOM and same-origin iframes. One label reader (aria-labelledby, own label before a fieldset legend, nearest question text); fields are de-duplicated by element, not label text
- **Open questions stay open** - "Describe a role where…", "Why…" and long questions are never filled with profile data (the old `/role/`, `/title/`, `/address/` patterns are anchored to short labels); referee / emergency-contact / manager fields never get the applicant's details
- **Filled means filled** - a field is marked done only after its value reads back; values a site rejects are retried by the next pass or the AI
- **AI sees radios and checkboxes** and runs after the label pass; fields that appear after an answer are rescanned (up to 3 rounds). With AI off, the questions left are listed in the panel
- **Phone numbers** - one formatter for every path (rules, generic, LinkedIn, custom formats, AI): next to a country-code control (select, intl-tel-input, react-phone-number-input, Workday, LinkedIn) the national number without trunk 0 and the control set to your code; otherwise the full `+44 7700900123`, falling back to `07700900123` when the field can't take it. Code from Phone country code, else from your country (45+ countries)
- **Custom formats** - no longer block the AI from new fields; new mappings merge into the saved format; on multi-company boards (Greenhouse, Lever, Ashby…) formats are kept per company path; low-confidence AI answers are never saved
- **Searchable CV / cover-letter picker** (`modules/cv-picker.js`) - replaces the popup dropdowns: suggestions for this job with match score, fuzzy search over name, folder and labels (`gsk swe` → `GSK/Software_Engineer.pdf`), pinned + recent, keyboard navigation. Also in the on-page panel (**Change**) to switch files mid-fill; files Vita attached are replaced, yours never are
- **Details view in the panel** - per field: label read, profile key, source (rule, profile, bank, AI) and why a field was skipped
- **Popup run button fixed** - Start/Stop reads the active tab's real state instead of a global flag, so a stale "Stop" no longer swallows Start; the run counts as finished once the review step shows (the side panel keeps Submit / I'll submit) and the popup flips back to Start
- **Simpler popup** - removed the Analyze JD and Match buttons; with a linked folder, the Auto-match option names this job's matched file (e.g. *Auto-match: Acme_Engineer.pdf*) as soon as the popup opens. The AI match gauge only appears when a LinkedIn run reports a score
- **Two-mode resume + cover letter selection** - each popup dropdown is either *Auto-match from folder* (best fuzzy file-name match against the company/role on the page, from the linked folder only; nothing attached when no file matches) or one uploaded file you pick. Removed: AI doc-guessing, scoring-based resume swaps on LinkedIn, Analyze JD changing your default, and matching against manual uploads
- **User-attached files kept** - upload fields that already hold a file are left alone; cover letters now upload on ATS and unknown sites too
- **Fields page** - switch any of 30 fields off (never filled, never sent to AI) and save aliases that group site-specific labels under one field; "couldn't place" list turns seen labels into aliases in one click
- **Linked folders auto-sync** - on popup open, on Start, and every minute (plus on tab focus) while the dashboard is open; deleted files drop out; library cap raised to 200
- **Multiple file-name templates** - one per line; `{company}`, `{role}`/`{title}`, `*` and free `{name}` wildcards, extension optional; best of all templates and the fuzzy name score wins, so files that follow none still match
- **Folder controls moved to Resumes** - folders, sync and templates sit above the library; folder files are tagged "From folder" and have no default controls
- **Simplified Settings** - Simplify-style grouped rows with switches; advanced AI options collapsed
- Fix: ATS resume uploads failed (data URL passed to `atob`) and re-uploaded on every step

- **On-page side panel** - Simplify-style panel (status, progress, chosen documents, questions that need you, activity, Submit review, Stop) in an isolated shadow root; docks left when the Simplify Jobs panel is on the page
- **Autofill no longer waits on documents** - Start no longer blocks on folder sync; document matching runs in parallel and the upload step waits at most 2.5s
- **Web-component forms (SmartRecruiters)** - XPath rules with `/shadow-root/` steps now evaluate (previously matched nothing), fields/labels/uploads/buttons inside shadow roots are found, fill events are `composed`
- **Apply links that open a new page** - Vita arms a one-shot continuation and resumes filling on the form page (same site only, within 60s); shows a ▶ badge if it can't reach the new page

- **Simplify-format rule engine** (`modules/simplify-engine.js`) - runs each platform's full rule the way Simplify does: XPath templates (incl. shadow roots), value maps, `valuePath`/`valuePathMap` option paths, ordered `actions` (wait for element / until removed, conditions, delays, allowFailure), fill methods (default, click, selectCheckboxOrRadio, select, upload, react, reactClick, reactSetValue, jQuery, scrollListboxToOption…), repeated sections (add / confirm / remove-extra rows), containers and same-origin embedded frames, URL exclusions. Typing uses `execCommand('insertText')` with a native-setter fallback
- **Page-world bridge** (`modules/page-bridge.js`) for React/jQuery widgets, injected with `world: 'MAIN'`
- **Full-fidelity rule pack** - `tools/convert-simplify-config.py` regenerates a 64 KB index (`modules/ats-simplify.js`) plus per-platform rules in `rules/simplify/` loaded on demand by the background worker. The previous pack had dropped 366 action sequences, 210 option paths, all fill methods and 98 repeated sections
- **Simplify profile mapping** (`modules/simplify-profile.js`) - Vita profile → Simplify keys (phone variants, country/state codes, work-auth, EEO decline codes, experience/education with every date format, degree codes); Fields-page switches apply
- **Your attached files win over rules** - rules that start by removing the attached resume (e.g. Greenhouse) are skipped when a file is already there

- **Fill speed** (Settings → Autofill: Fast / Natural / Careful) - short random pauses between fields, rule actions, repeated rows, generic and AI fills, plus scroll-into-view before each field. Fast matches Simplify's fixed 40 ms; a rule's own interval is always the floor

### Analytics + privacy
- New allow-listed events: `docs_matched`, `upload_kept_user_file`, `folder_sync`, `field_prefs_changed` (counts only)
- Fix: `fill_captcha_handoff` was emitted but missing from the allow-list, so it was always dropped
- Unknown-site fills now emit `fill_start` / `fill_complete`
- `PRIVACY.md` and `docs/privacy-policy.html` rewritten: accurate opt-out wording, full event table, AI providers, linked folders, `cloud.umami.is` permission

## [v4.0.1] - 2026-09-17

### Analytics live on Umami Cloud
- **Website ID baked in as default** (Settings override still wins; self-host URL override supported)
- **Rule-origin tracking** - `custom: 1/0` on fill events distinguishes AI/dev-authored custom rules from built-in ones; per-site usage via hostname, per-template via rule id in URL path
- Note: the `<script src="https://cloud.umami.is/script.js">` website tag must NOT be used in the extension (MV3 remote-code ban) — the bundled `fetch()` sender is the compliant path

## [v4.0.0] - 2026-09-17

### Renamed to Vita
- **New name everywhere** - UI strings, docs, code identifiers (`VITA_*`, `vita-*`), log prefixes, export filenames
- **Clean storage migration** - one-time, idempotent: `aamLogs` copied to `vitaLogs` (backup retained), API keys re-encrypted from legacy salt to new salt; background keeps permanent read-fallback so old keys never break
- **Version 4.0.0**, store title recommendation: "Vita — Job Application Autofill"

## [v3.3.0] - 2026-09-17

### UI: zero emoji, status language, dark theme
- **No emojis anywhere** - ~600 hits removed across UI strings, console logs, overlays, toasts, and docs (text arrows retained)
- **Color-coded text status** - single taxonomy (ok/warn/err/info/muted) with subtle hexes; overlays use eyebrow-label + title + accent-border pattern
- **Light/dark themes** - CSS-variable themes, persisted toggle in popup header + fullpage sidebar, follows prefers-color-scheme; injected overlays follow the stored theme
- **Text controls** - Show/Hide key buttons, Default badges, plain region names, labeled toasts

## [v3.2.0] - 2026-09-17

### Analytics goes hosted + opt-out
- **Umami Cloud (free tier) backend** - bundled `fetch()` sender (`POST /api/send`), no remote SDK (MV3-safe); `https://cloud.umami.is/*` host perm; per-site + per-country dashboards server-side
- **Opt-out with pre-collection notice** - first-run banner discloses before ANY event fires; default ON after dismissal; Settings toggle off purges the buffer
- **Local-first until configured** - events buffer on-device (500 cap) until the Umami Website ID is pasted in Settings; Website ID + self-host URL override supported
- **Schema enforcement unchanged** - free-text keys still dropped; synthetic URL paths (`/workable`) instead of real URLs; no cookies/identifiers
- **PRIVACY.md** updated (processor, data list, opt-out path)

## [v3.1.0] - 2026-09-17

### New Features
- **Site template capture** - "Capture Site Template" button snapshots single/multi-page form structure (labels, selectors, buttons, framework signals) into one JSON per site; floating capture bar, download/copy, upload, full-page Site Templates section; PII-scrubbed (values never captured, emails/phones/cards/SSNs masked)
- **AI-parse to rule** - captured template → validated `customSiteRules` entry (profileKey allow-list, host-regex compile check); custom rules win in `detectATS`
- **Anonymous analytics (opt-in, off by default)** - counts + registrable domains only, schema-enforced, 500-event cap; per-site usage, coarse on-device region (tz+locale, no IP); local-only with manual JSON export; disable purges; `PRIVACY.md` for store listings
- **Smart review (dynamic checklist)** - gap analysis prefills from resume + Master (≥0.9 auto, 0.6–0.9 needs-review with evidence, never overwrites user answers) and asks only missing/ambiguous questions (cap 8, deduped); static list remains first-run seed
- **Bundled pdf.js v3.11.174** (`vendor/`, UMD, offline, verified load) wired into popup + full page; README updated

### Guardrails
- Template rule validation; gap confidence gating; analytics event allow-list drops free text; secret rejection unchanged

## [v3.0.0] - 2026-09-17

### New Features
- **55-platform rule DB** - extended `site-rules-db.js` (+46: ADP, Avature, Dayforce, SuccessFactors, Phenom, Workable, Breezy, Indeed, Google/Microsoft/Amazon/Meta/Apple portals, plus job boards); central `field-taxonomy.js` (keyword → regex layers)
- **Fill-first policy** - bot fills + shows review bar; user confirms Submit on ATS, unknown-site, and LinkedIn Easy Apply flows (no more silent auto-submit)
- **Loop filler** - multi-entry work history / education via Add-Another buttons (`loop-filler.js`) + skills-picker best-effort, driven by structured `workHistory/education/skills` profile
- **Per-task AI models** - scoring, autofill, cover letter, question-gen, tailoring each pick provider+model; global default fallback preserved
- **Custom providers** - OpenRouter / OpenCode Zen / any OpenAI-compatible endpoint with presets, key storage, model discovery, `:free`-friendly budgets
- **AnswerBank onboarding** - 30-question curated checklist (sponsorship now-vs-future split, visa type, logistics, EEO) on full-page "My Answers", AI top-up, learned-question queue from unfilled fields, discrepancy review
- **EEO fuzzy-decline** - never exact-matches; selects "Prefer not to answer"-style options across selects/radios as a hard post-AI override
- **Master Doc** - Word/PDF import → AI structure pass → skills/experience/projects truth store with exclusions; resumes as presets; JD tailor builder outputting structured text + copy
- **Custom prompt overrides** - per-task prompt editors with secret rejection, versioning, and prompt-versioned score-cache keys

### Guardrails
- Strict score-JSON schema validation + one JSON-nudge retry; injection delimiters (`<UNTRUSTED>`) on all prompts; `[verify]` flags on tailored output; API-call stats unchanged

## [v1.5.0] - 2026-01-15

### New Features
- **LinkedIn Collections Support** - Now works on `/jobs/collections/` pages (saved jobs, recommended jobs, etc.) with infinite scroll
- **Smart Resume Selection** - Now selects existing/previously uploaded CV instead of re-uploading for each application. Only uploads once (first application), then reuses the CV.

### Bug Fixes
- Removed redundant "Welcome aboard!" toast message after onboarding
- Fixed fadeOut animation for onboarding overlay closure
- Fixed resume being uploaded for every single application (now uploads once, then selects existing)

### Technical Improvements
- Collections support uses conditional selectors (only on collections pages, doesn't affect search pages)
- Infinite scroll pagination for collections pages
- Standard pagination preserved for search pages

## [v1.0.0] - 2024-10-28

### Initial Release

#### Features
- **Automated LinkedIn Easy Apply** - One-click job applications
- **Smart Form Filling** - Automatically fills application forms
- **Human-like Behavior** - Random delays and natural interactions
- **Blacklist System** - Skip jobs with unwanted keywords
- **Daily Limit Detection** - Automatically stops when LinkedIn limit is reached
- **Session Persistence** - Resume where you left off after browser restart
- **Application Tracking** - Real-time statistics (applied/skipped/errors)
- **CSV Export** - Download applied jobs data
- **Applied Jobs Tab** - View application history in extension popup

#### UI/UX
- Clean, modern interface with LinkedIn color scheme
- Discord community card with direct link
- Three tabs: Personal Info, Settings, Applied Jobs
- Gradient button colors:
  - **Save Config**: Light blue (#e8f4f8 → #d4e9f2)
  - **Stop**: Light red (#fee2e2 → #fecaca)
  - **Export**: Light green (#d1fae5 → #a7f3d0)
  - **Reset**: Light orange (#fed7aa → #fdba74)
- Job cards with company, location, and time ago
- Empty state for no applications

#### Automation
- Multi-selector element detection (XPath + CSS)
- Retry mechanism (up to 3 attempts)
- Automatic stuck detection (2-minute timeout)
- Form intelligence for various LinkedIn form types
- Error recovery and continuation

#### Security & Privacy
- 100% local data storage
- No external servers
- LinkedIn-only permissions
- Open source and transparent

#### Community
- Community-driven development
- Feature voting and feedback

#### Documentation
- Professional README with roadmap
- Installation guide
- Usage guide
- Troubleshooting section
- Contributing guidelines
- Icon generation guide
- Next steps guide
- Google Sheets integration guide (future)

### Bug Fixes
- Fixed daily limit detection with multiple message patterns
- Improved button state synchronization
- Better error handling for failed applications

### Coming Soon (Roadmap)

#### v1.1.0 - AI Integration
- AI-powered job matching
- Google Sheets auto-export
- Success rate tracking

#### v1.2.0 - CV & Cover Letters
- Dynamic CV adaptation for each job
- AI-generated cover letters
- Multi-format resume support

#### v1.3.0 - Multi-Platform
- Indeed support
- Glassdoor support
- Company career page auto-apply

#### v1.4.0 - Advanced Analytics
- Application success rates
- Response time tracking
- Industry insights
- A/B testing features

---

## Version History

- **v1.0.0** - 2024-10-28 - Initial release 

---

## Upgrade Guide

### From Nothing to v1.0.0
Fresh install - follow [Installation Guide](README.md#installation)

---

## Breaking Changes

None yet - this is the first release!

---

## Contributors

- Initial development and design
- Community feedback and testing

**Want to contribute?** See [CONTRIBUTING.md](CONTRIBUTING.md)

---

## Links

- [GitHub repo](https://github.com/YawningAPI/vita-autofill)
