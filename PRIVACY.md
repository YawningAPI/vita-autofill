# Privacy Policy — Vita

**Last updated:** 2026-10-22

## Short version

- Your profile, answers, resumes, cover letters, API keys and job history stay in your browser (`chrome.storage`). We run no server that holds your data.
- Anonymous usage stats are **on by default, opt-out**. A first-run notice explains them **before anything is recorded**, and you can turn them off at any time in Settings.
- Stats are counts and site domains only. No personal data, ever — see the exact list below.

## What is stored locally (always, on your device only)

| Data | Where | Purpose |
|---|---|---|
| Personal info, answers, work history, education, skills | `chrome.storage.sync` | Autofill |
| Field preferences (fields switched off, field-name aliases) | `chrome.storage.sync` | Autofill |
| Resumes, cover letters, score cache, site templates, custom rules | `chrome.storage.local` | Matching, filling, templates |
| Linked folder handles (resume / cover-letter folders you choose) | IndexedDB (extension origin) | Importing new files from those folders |
| API keys (AES-GCM encrypted) | `chrome.storage.local` | AI provider calls you configure |
| Applied jobs log | `chrome.storage.local` | History + CSV export |

**Linked folders.** When you choose a resume or cover-letter folder, Chrome grants Vita read access to that folder only. Vita lists the PDF/Word files in it and copies new ones into your local library. Nothing from the folder is uploaded anywhere except into the job application forms you start Vita on.

**AI providers.** AI calls go directly from the extension to the provider **you** configure (OpenAI, Anthropic, Gemini, Ollama, OpenRouter, OpenCode Zen, or a custom endpoint). We operate no AI backend and see none of that traffic. Basic fields (name, email, phone, address) are filled from your profile without any AI call.

## Anonymous usage stats

**Consent.** A first-run notice in the popup describes stats collection. Nothing is recorded until you dismiss it with *Keep on* or *Turn off*. You can switch stats off later in **Settings → Privacy & appearance → Share anonymous usage stats**; turning them off deletes the local buffer.

**Processor.** Events are sent to **Umami Cloud** (`cloud.umami.is`). Umami is cookie-free and derives country/region server-side from the request; we send no client-side location, cookies, device IDs or user IDs.

**Exactly what is sent.** Every event is checked against a fixed allow-list in `modules/analytics.js`. Anything not on the list — including all free text — is dropped before it is stored or sent. Site is reduced to the registrable domain (e.g. `greenhouse.io`), and the page path is replaced with the job-site rule id (e.g. `/greenhouse`), never the real URL.

| Event | Fields sent |
|---|---|
| `fill_start` | site, job-site rule id, custom rule (1/0) |
| `fill_complete` | site, job-site rule id, custom rule (1/0), fields filled, steps, duration (ms) |
| `fill_review_submit` / `fill_review_manual` | site, job-site rule id |
| `fill_captcha_handoff` | site, job-site rule id |
| `ai_fallback_used` | site, number of fields sent to AI |
| `loop_rows_added` | site, kind (work / education), rows added |
| `eeo_decline_used` | site, number of fields answered "prefer not to say" |
| `score_done` | resumes scored, cache hit (1/0) |
| `template_captured` | site, pages, fields |
| `rule_parsed` | site, fields |
| `docs_matched` | site, resume match score (0–100), cover letter matched (1/0), default used (1/0) |
| `upload_kept_user_file` | site, number of upload fields left alone because you had already attached a file |
| `folder_sync` | resume files added / removed, cover-letter files added / removed |
| `field_prefs_changed` | number of fields switched off, number of aliases saved |

**Never collected:** full URLs, page content, form labels, field values, answers, alias text, file names, resume or cover-letter content, job descriptions, company names, API keys, names, emails, phone numbers, precise location.

**Buffer.** Events are kept in `chrome.storage.local` (newest 500) and sent in small batches; if you are offline they wait until the next send. You can view and export them in **Settings → Stats details**.

## Permissions rationale (store listings)

- `storage`, `unlimitedStorage` — the local data above (resume libraries can be large).
- `activeTab`, `scripting` — fill the job page you explicitly press Start on. Nothing runs on a page until you do.
- `host_permissions`:
  - `linkedin.com` — LinkedIn Easy Apply.
  - `api.openai.com`, `api.anthropic.com`, `generativelanguage.googleapis.com`, `openrouter.ai`, `zen.opencode.ai`, `localhost` / `127.0.0.1` (Ollama) — direct calls to the AI provider you choose.
  - `cloud.umami.is` — anonymous usage stats described above.

## Your choices

- **Stop stats:** Settings → turn off *Share anonymous usage stats* (deletes the local buffer).
- **Delete local stats:** Settings → Stats details → *Clear*.
- **Delete everything:** remove the extension. All local data goes with it. There is no remote copy of your profile, resumes or answers to request or delete.

## Changes

Material changes bump the *Last updated* date and are noted in `CHANGELOG.md`.
