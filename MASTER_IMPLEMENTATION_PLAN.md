# Vita — Master Implementation Plan (Full Rethink)

**Date:** June 2, 2026 | **Status:** Planning | **Model:** Sonnet 4.6

---

## Critical Issues Found in Previous Plan (Now Fixed Here)

1. **API calls CANNOT come from content-simple.js** — MV3 content scripts have strict CORS. All AI calls must route through `background.js` via `chrome.runtime.sendMessage`. Previous plan missed this entirely.

2. **PDF text extraction was missing** — AI scoring requires text, not a base64 file blob. Need pdf.js or equivalent bundled to extract resume text at upload time. No extraction = no AI scoring.

3. **JD extraction timing was wrong** — Previous plan scored resumes inside the Easy Apply modal. The JD lives in the job detail panel BEFORE clicking Easy Apply. Must extract JD at job card click, not in the modal step.

4. **Popup may be closed during bot run** — Low-score warning cannot be a popup modal (popup closes when user navigates). Warning must be injected as an overlay on the LinkedIn page by content-simple.js.

5. **Selected resume must be communicated back to content script** — Currently the bot uses whatever single resume is in storage. With multi-resume + scoring, content-simple.js needs to know which resume ID was selected, then load that specific one for upload.

6. **Score cache expiry was missing** — JD text can be updated by employers. Cache must expire (24-hour TTL).

7. **Ollama CORS requirement** — Ollama server needs `OLLAMA_ORIGINS=chrome-extension://*` set. Must document this, and route calls through background.js anyway (which bypasses CORS since background runs in extension context).

8. **manifest.json needs new host_permissions** — No permissions exist for OpenAI, Anthropic, Gemini, or localhost:11434. Extension will silently fail to fetch without these declared.

9. **Storage quota planning** — chrome.storage.local has 10MB default. 5 resumes × ~1.3MB base64 each = ~6.5MB + extracted text + cache = tight. Need `"unlimitedStorage"` permission in manifest.

10. **The CWS banner, feedback card, Discord/Twitter links, external review links** all need to be removed as part of "remove login workflows" cleanup.

11. **Cover letter UX** — LinkedIn Easy Apply rarely has a text cover letter field. The generated cover letter needs a different delivery: display in a page-injected panel for copy/paste, not auto-injection. File-as-PDF injection is too complex and unreliable.

12. **5-tab layout is too wide** — Chrome popups max at ~400-600px. Tab labels at 5 tabs will truncate. Need icon+text tabs or collapsible navigation.

---

## Full Architecture

### Component Map

```
Vita/

 manifest.json                 MODIFY  — new permissions + host_permissions

 popup.html                    MODIFY  — 5-tab layout, remove banners/feedback/external links
 popup.css                     MODIFY  — styles for new tabs/components
 popup.js                      MODIFY  — route to new tab modules, orchestrate
 popup-improvements.js         MODIFY  — minor: remove CWS onboarding references

 background.js                 MODIFY  — add AI proxy handlers (all fetch to AI APIs lives here)

 content-simple.js             MODIFY  — add JD extraction, scoring trigger, resume selection,
                                            cover letter overlay, score warning overlay

 modules/                      NEW DIR
    resume-manager.js         NEW  — CRUD for resume library (upload, list, delete, default)
    resume-scorer.js          NEW  — orchestrates scoring across all resumes for a given JD
    cover-letter.js           NEW  — cover letter generation + overlay injection
    ai-settings.js            NEW  — AI provider config UI, test connection, save/load keys
    ai-router.js              NEW  — in background.js context: routes calls to correct provider
    pdf-extractor.js          NEW  — wraps pdf.js to extract text from uploaded PDF/DOC
    jd-extractor.js           NEW  — scrapes JD text from LinkedIn job detail panel

 vendor/
    pdf.min.js                NEW  — bundled pdf.js (Mozilla, MIT license)

 icons/                        KEEP AS IS
```

---

## Storage Architecture

### chrome.storage.local (large data, not synced)

```javascript
{
  // — existing keys (unchanged) —
  appliedCount: 0,
  skippedCount: 0,
  appliedJobs: [],              // will gain resumeId + matchScore fields (see Applied Jobs section)
  isRunning: false,
  onboardingCompleted: false,

  // — new: resume library —
  resumeLibrary: [
    {
      id: 'uuid-v4',
      name: 'Senior_Dev_Resume.pdf',
      fileBase64: 'data:application/pdf;base64,...',  // used for upload
      textContent: 'John Doe\nSenior Software Engineer...',  // used for AI scoring
      textExtractionStatus: 'success' | 'failed' | 'pending',
      mimeType: 'application/pdf',
      uploadDate: 1717334400000,  // unix ms
      isDefault: true,
      fileSizeBytes: 102400,
    }
  ],

  // — new: score cache (keyed by jdHash + resumeId) —
  scoreCache: {
    'sha256_abc123_resumeId_uuid1': {
      score: 85,
      matchedKeywords: ['Python', 'React', 'AWS'],
      missingKeywords: ['Kubernetes', 'GraphQL'],
      strengths: ['5+ yrs Python experience', 'AWS certified'],
      improvements: ['Add Kubernetes examples'],
      timestamp: 1717334400000,  // for 24h expiry
    }
  },

  // — new: cover letter cache —
  coverLetterCache: {
    'sha256_abc123': {
      content: 'Dear Hiring Manager,...',
      resumeIdUsed: 'uuid-v4',
      timestamp: 1717334400000,
    }
  },

  // — new: current session scoring state —
  // Used to pass scoring results from background.js → content-simple.js
  currentScoringResult: {
    jobId: 'linkedin-job-id-123',
    jdHash: 'sha256_abc123',
    scores: [
      { resumeId: 'uuid-v4', score: 85, name: 'Senior_Dev.pdf' },
      { resumeId: 'uuid-v5', score: 61, name: 'Generic_Resume.pdf' }
    ],
    selectedResumeId: 'uuid-v4',
    allBelowThreshold: false,
    timestamp: 1717334400000,
  },

  // — new: API keys (separate from config, encrypted) —
  apiKeys: {
    openai: 'encrypted_key_string',
    anthropic: 'encrypted_key_string',
    gemini: 'encrypted_key_string',
  }
}
```

### chrome.storage.sync (small data, synced across devices)

```javascript
{
  // — existing (unchanged) —
  firstName, lastName, email, phone, phoneCountryCode, city,
  yearsOfExperience, maxYearsRequired, blacklistKeywords,
  autoNextPage, expectedSalary,
  visaSponsorship, legallyAuthorized, willingToRelocate, driversLicense,

  // — new: AI config (no keys here — keys in local) —
  aiConfig: {
    enabled: true,
    provider: 'openai',         // 'openai' | 'anthropic' | 'gemini' | 'ollama'
    scoreThreshold: 70,          // warn if all below this (user-configurable)
    autoSkipBelowThreshold: false, // if true, skip jobs where all resumes < threshold
    generateCoverLetter: false,  // auto-generate cover letter per job
    ollamaEndpoint: 'http://localhost:11434',
    ollamaModel: 'llama3.2',
    openaiModel: 'gpt-4o-mini',
    anthropicModel: 'claude-haiku-4-5-20251001',
    geminiModel: 'gemini-1.5-flash',
  }
}
```

---

## Manifest Changes

```json
{
  "manifest_version": 3,
  "name": "Vita",
  "version": "2.0.0",
  "description": "AI-powered LinkedIn Easy Apply automation with resume scoring",
  "permissions": [
    "storage",
    "unlimitedStorage",
    "activeTab",
    "scripting"
  ],
  "host_permissions": [
    "https://www.linkedin.com/*",
    "https://api.openai.com/*",
    "https://api.anthropic.com/*",
    "https://generativelanguage.googleapis.com/*",
    "http://localhost/*",
    "http://127.0.0.1/*"
  ],
  "background": {
    "service_worker": "background.js",
    "type": "module"
  },
  "web_accessible_resources": [
    {
      "resources": ["vendor/pdf.min.js"],
      "matches": ["<all_urls>"]
    }
  ]
}
```

**Why these host_permissions:**
- `openai.com`, `anthropic.com`, `googleapis.com` — for cloud AI providers
- `localhost/*` and `127.0.0.1/*` — for Ollama local server
- `unlimitedStorage` — multiple resumes easily exceed 10MB default local quota

---

## Revised Application Flow (Step by Step)

```
STARTUP:
1. User fills Personal Info, uploads resumes, configures AI provider

BOT START (user clicks "Start"):
2. Content script injected into LinkedIn tab
3. Config + aiConfig loaded from storage into content-simple.js
4. Resume library loaded (IDs + names only, not file data — loaded on demand)

FOR EACH JOB CARD:
5. Click job card in list
6. Wait 800ms for detail panel to render

7. [JD EXTRACTION]
   jd-extractor.js scrapes text from:
   - .jobs-description-content__text
   - .jobs-box__html-content
   - .job-details-jobs-unified-top-card__job-title (title)
   - .job-details-jobs-unified-top-card__company-name (company)
   Computes SHA-256 hash of JD text

8. [SCORING GATE] — only if aiConfig.enabled === true AND resumeLibrary.length > 0
   a. For each resume in library:
      - Check score cache: scoreCache[`${jdHash}_${resumeId}`]
      - If cached AND age < 24h: use cached score
      - If not cached: queue AI scoring request

   b. Send pending scoring requests to background.js via:
      chrome.runtime.sendMessage({
        type: 'scoreResumes',
        jdText: '...',
        jdHash: 'sha256...',
        resumes: [{ id, textContent, name }, ...]
      })

   c. background.js calls AI provider API for each uncached resume
      - Calls are sequential per resume, not parallel (rate limit protection)
      - Saves results to scoreCache in storage

   d. Content script receives all scores back
      - Finds highest score
      - Saves currentScoringResult to local storage

9. [THRESHOLD CHECK]
   IF all scores < aiConfig.scoreThreshold:
     - Inject warning overlay on LinkedIn page (NOT popup modal)
     - Overlay shows: resume names + scores, threshold, options:
         [Use Best Match] [Skip This Job] [Stop Bot]
     - Bot PAUSES (while loop suspended via Promise)
     - User responds → promise resolves with user choice
     - If user says Skip: increment skippedCount, continue to next job
     - If user says Stop: call stop flow
     - If user says Use Best: proceed with best resume

10. [RESUME SELECTION]
    currentScoringResult.selectedResumeId is now known
    Store selectedResumeId in chrome.storage.local.currentScoringResult

11. [OPTIONAL COVER LETTER]
    If aiConfig.generateCoverLetter:
      - Check coverLetterCache[jdHash]
      - If cached: use it
      - If not: send to background.js → AI → cache result
      - Inject cover letter panel on page (floating panel, user can copy)

12. [EASY APPLY CLICK]
    Existing flow: find Easy Apply button, click it

13. [FORM FILL — resume selection]
    When file upload step detected in modal:
    - Load selected resume from storage by ID (resumeLibrary.find(r => r.id === selectedResumeId))
    - Use that resume's fileBase64 for upload
    - OR select from LinkedIn's stored resumes list if available

14. [FORM FILL — all other fields]
    Existing logic (text fields, dropdowns, radio, checkbox)
    No changes needed here

15. [SUBMIT + TRACK]
    After submit:
    - appliedJobs.push({ ..., resumeId: selectedResumeId, matchScore: score })
    - Save to storage

IF aiConfig.enabled === false (or no AI configured):
    Steps 7-11 are SKIPPED entirely
    Bot uses default resume (first isDefault=true in library, or falls back to legacy single resumeFile)
    Rest of flow is identical to current behaviour
```

---

## UI Changes: Tab Layout

### New 5-Tab Structure

```

  Vita                                  v2.0 

  Status:  Running    Applied: 12    Skipped: 3     
                                AI Score: 87%       

 Info  Resumes  Settings  AI  Applied            

```

**Tab abbreviations to fit popup width (~400px):**
- Info (Personal Info)
- Resumes
- Settings
- AI
- Applied

Each tab button is ~72px wide × 5 = 360px — fits within 400px popup.

---

## Tab-by-Tab UI Changes

### Tab 1: Info (Personal Info) — MODIFIED

**Remove:**
- Single resume upload section (moved to Resumes tab)
- CWS install banner
- Feedback card (CWS review link, Discord link)
- Footer "Follow @Azo92i on Twitter"
- CWS banner dismiss button

**Keep:**
- First name, last name, email, phone, country code, city, years of experience
- Auto-save indicator

**Add:**
- Compact "Active Resume" row showing which resume is selected:
  ```
  Resume: [Senior_Dev.pdf ]  Score: 87%
  ```
  Clicking opens Resumes tab

---

### Tab 2: Resumes — NEW TAB

```
 Resumes 
                                                    
  [+ Upload Resume] (PDF/DOC/DOCX, max 5MB each)  
  Storage used: 3.2MB / unlimited                  
                                                    
   
    Senior_Dev_Resume.pdf                       
     Uploaded 3 days ago · 245KB                
     Text extracted                            
     [Set Default] [Preview] [Delete]            
   
   
     Generic_Resume.pdf                          
     Uploaded today · 180KB                      
     Text extracted                            
     [Set Default] [Preview] [Delete]            
   
   
     Marketing_Resume.pdf                        
     Uploaded 1 week ago · 203KB                
      Text extraction failed (image PDF)       
     AI scoring unavailable for this file.       
     [Set Default] [Delete]                      
   
                                                    
  Max 10 resumes. Drag to reorder priority.        

```

**Behaviour:**
- Upload triggers pdf-extractor.js, stores textContent alongside base64
- File marked with textExtractionStatus: 'success' | 'failed' | 'pending'
- textExtractionStatus 'failed' → warning badge, AI scoring won't work for that file
- Drag-to-reorder changes priority (lower index = higher priority in tiebreakers)
- Default resume () is used when AI is disabled or scoring produces a tie
- Preview: opens a simple text preview of extracted resume text (not the PDF itself — too complex to render in popup)
- Max 10 resumes enforced on upload attempt

---

### Tab 3: Settings — MODIFIED

**Remove:**
- Nothing functional removed

**Add:**
- Score threshold moved here? → No, stays in AI tab for coherence

**Keep exactly as is:**
- Blacklist keywords
- Max years of experience required
- Expected salary
- Common questions (visa, legal auth, relocate, license)
- Auto next page toggle

---

### Tab 4: AI — NEW TAB

```
 AI Settings 
                                                    
  AI Features    Enabled               
                                                    
   Provider  
   Ollama (Local)    OpenAI    Anthropic    Gemini
                                                    
  [Ollama panel — shown when Ollama selected]       
  Endpoint: [http://localhost:11434        ]        
  Model:    [llama3.2                     ]       
  Available models: llama3.2, mistral, qwen2 ...   
  [Test Connection]   Connected                  
                                                    
  [OpenAI panel — shown when OpenAI selected]       
  API Key: [••••••••••••••••••••••]  [Show]        
  Model:   [gpt-4o-mini              ]            
  [Test Connection]   not tested                  
                                                    
   Scoring  
  Score threshold:  [70]% (warn if all resumes     
                    score below this)               
  If all below threshold:                          
    Warn and pause     Auto-skip job             
                                                    
  Auto-generate cover letters:   Off       
                                                    
   Status  
  Provider: OpenAI gpt-4o-mini   Connected        
  Calls this session: 14  |  Cache hits: 31        

```

**Provider panels are mutually exclusive (radio-controlled show/hide)**

**Ollama-specific:**
- Endpoint field (default http://localhost:11434)
- Auto-detect models: on "Test Connection", hits `/api/tags` to list installed models
- Populated dropdown of available models

**Cloud providers (OpenAI/Anthropic/Gemini):**
- API key field with show/hide toggle
- Model dropdown (hardcoded list, appropriate per provider)
- "Test Connection" sends a minimal request to verify key validity
- Connection status:  Connected /  Error: invalid key /  Not tested

**AI session stats** (read from storage):
- API calls made this session
- Cache hits (avoided API calls)
- Useful for users monitoring token usage

---

### Tab 5: Applied — MODIFIED

**Add columns:**
- Resume Used: short name of resume that was selected
- AI Score: the match score (0-100 or "N/A" if AI disabled)
- Cover Letter:  icon to view generated cover letter (if generated)

**Applied job card:**
```

  Senior Frontend Engineer            2h ago      
  Acme Corp · San Francisco                       
  Resume: Senior_Dev.pdf  ·  Score: 87%          
  [View on LinkedIn]  [View Cover Letter]         

```

**CSV export** gains two new columns: `Resume Used`, `Match Score`

---

### Status Card — MODIFIED

Add AI score indicator to existing status card:

```

  Status: Running   Applied: 12   Skipped: 3     
  AI: Scoring...   Best: 87% (Senior_Dev.pdf)    

```

States:
- `AI: Ready` — configured but no current job
- `AI: Scoring...` — active API call in progress
- `AI: 87% ` — just scored, best match shown
- `AI:  65%` — best match below threshold
- `AI: Off` — AI features disabled

---

### Page-Injected Warning Overlay (by content-simple.js)

This is injected directly onto the LinkedIn page — not inside the popup:

```

    Vita — Low Resume Match              
                                                    
  All resumes score below your 70% threshold:      
                                                    
  Senior_Dev.pdf          65%           
  Generic_Resume.pdf      48%           
  Marketing_Resume.pdf    N/A  (no text extracted)  
                                                    
  Job: Senior ML Engineer — DeepMind               
                                                    
  [Use Best (65%)]  [Skip This Job]  [Stop Bot]    

```

**Implementation:** Injected as a fixed-position `<div>` into the LinkedIn page DOM by content-simple.js. Styled with inline styles to avoid LinkedIn CSS conflicts. Resolves via a Promise the bot is waiting on.

---

### Cover Letter Floating Panel (by content-simple.js)

Also injected on the LinkedIn page:

```

   Vita — Generated Cover Letter   [×]   
                                                    
   
   Dear Hiring Manager,                          
                                                 
   I am writing to express my strong interest    
   in the Senior ML Engineer role at DeepMind... 
                                                 
   [editable text area]                          
   
                                                    
  Resume used: Senior_Dev.pdf (Score: 65%)         
  [Copy to Clipboard]                   [Dismiss]  

```

Shown when `aiConfig.generateCoverLetter === true`. User can edit before copying. Bot does NOT pause for this — it's informational. Bot continues with form filling.

---

## Files: Detailed Change List

### manifest.json — Changes

```diff
+ "unlimitedStorage",               // in permissions array
+ "https://api.openai.com/*",       // in host_permissions
+ "https://api.anthropic.com/*",
+ "https://generativelanguage.googleapis.com/*",
+ "http://localhost/*",
+ "http://127.0.0.1/*",
+ "web_accessible_resources": [{ "resources": ["vendor/pdf.min.js"], "matches": ["<all_urls>"] }]
```

---

### popup.html — Changes

**Remove:**
```html
<!-- DELETE entire CWS Install Banner block -->
<div id="cws-banner" ...>...</div>

<!-- DELETE feedback card -->
<div class="feedback-card">...</div>

<!-- DELETE footer -->
<div class="footer">...</div>
```

**Modify tabs:**
```html
<!-- Current 3 tabs → New 5 tabs -->
<div class="tabs">
  <button class="tab active" data-tab="personal">Info</button>
  <button class="tab" data-tab="resumes">Resumes</button>
  <button class="tab" data-tab="settings">Settings</button>
  <button class="tab" data-tab="ai">AI</button>
  <button class="tab" data-tab="applied">Applied</button>
</div>
```

**Modify status card:**
```html
<div class="status-card">
  <div class="status-item">
    <span class="status-label">Status</span>
    <span id="status" class="status-value stopped">Stopped</span>
  </div>
  <div class="status-item">
    <span class="status-label">Applied</span>
    <span id="applied-count" class="status-number">0</span>
  </div>
  <div class="status-item">
    <span class="status-label">Skipped</span>
    <span id="skipped-count" class="status-number">0</span>
  </div>
  <!-- NEW -->
  <div class="status-item" id="ai-score-item" style="display:none">
    <span class="status-label">AI Match</span>
    <span id="ai-score" class="status-number">—</span>
  </div>
</div>
```

**Remove resume upload from Personal Info tab:**
```html
<!-- DELETE from personal-tab -->
<div class="form-group">
  <label>Resume / CV Upload</label>
  ...
</div>
```

**Add to Personal Info tab (active resume indicator):**
```html
<div class="form-group" id="active-resume-row">
  <label>Active Resume</label>
  <div class="active-resume-display">
    <span id="activeResumeName">No resume uploaded</span>
    <button type="button" id="manageResumesBtn" class="btn-link">Manage →</button>
  </div>
</div>
```

**Add new Resumes tab content:**
```html
<div id="resumes-tab" class="tab-content">
  <div class="resumes-header">
    <div class="storage-indicator">
      <span id="storageUsed">0 MB</span> used
    </div>
    <button type="button" id="uploadResumeBtn" class="btn-upload">
      + Upload Resume
    </button>
    <input type="file" id="resumeFileInput" accept=".pdf,.doc,.docx" 
           style="display:none" multiple>
  </div>
  <div id="resume-list" class="resume-list">
    <!-- Populated by resume-manager.js -->
  </div>
  <p class="hint-text">Max 10 resumes · Drag to reorder priority</p>
</div>
```

**Add new AI tab content:**
```html
<div id="ai-tab" class="tab-content">
  <div class="toggle-group">
    <label class="toggle">
      <input type="checkbox" id="aiEnabled">
      <span class="toggle-slider"></span>
      <span class="toggle-label">Enable AI Features</span>
    </label>
  </div>

  <div id="ai-config-section">
    <!-- Provider Selection -->
    <div class="form-group">
      <label>AI Provider</label>
      <div class="provider-selector">
        <label class="provider-option">
          <input type="radio" name="aiProvider" value="ollama"> Ollama (Local)
        </label>
        <label class="provider-option">
          <input type="radio" name="aiProvider" value="openai"> OpenAI
        </label>
        <label class="provider-option">
          <input type="radio" name="aiProvider" value="anthropic"> Anthropic
        </label>
        <label class="provider-option">
          <input type="radio" name="aiProvider" value="gemini"> Gemini
        </label>
      </div>
    </div>

    <!-- Provider-specific panels (show/hide via JS) -->
    <div id="panel-ollama" class="provider-panel">
      <div class="form-group">
        <label>Ollama Endpoint</label>
        <input type="text" id="ollamaEndpoint" value="http://localhost:11434">
      </div>
      <div class="form-group">
        <label>Model</label>
        <select id="ollamaModel">
          <option value="">Click "Test" to load models</option>
        </select>
      </div>
      <button id="testOllamaBtn" class="btn-test">Test Connection</button>
      <span id="ollamaStatus" class="provider-status"></span>
    </div>

    <div id="panel-openai" class="provider-panel hidden">
      <div class="form-group">
        <label>API Key</label>
        <div class="api-key-row">
          <input type="password" id="openaiKey" placeholder="sk-...">
          <button type="button" id="toggleOpenaiKey" class="btn-eye"></button>
        </div>
      </div>
      <div class="form-group">
        <label>Model</label>
        <select id="openaiModel">
          <option value="gpt-4o-mini">gpt-4o-mini (fast, cheap)</option>
          <option value="gpt-4o">gpt-4o (best)</option>
          <option value="gpt-4-turbo">gpt-4-turbo</option>
        </select>
      </div>
      <button id="testOpenaiBtn" class="btn-test">Test Connection</button>
      <span id="openaiStatus" class="provider-status"></span>
    </div>

    <div id="panel-anthropic" class="provider-panel hidden">
      <div class="form-group">
        <label>API Key</label>
        <div class="api-key-row">
          <input type="password" id="anthropicKey" placeholder="sk-ant-...">
          <button type="button" id="toggleAnthropicKey" class="btn-eye"></button>
        </div>
      </div>
      <div class="form-group">
        <label>Model</label>
        <select id="anthropicModel">
          <option value="claude-haiku-4-5-20251001">claude-haiku (fast)</option>
          <option value="claude-sonnet-4-6">claude-sonnet (balanced)</option>
          <option value="claude-opus-4-7">claude-opus (best)</option>
        </select>
      </div>
      <button id="testAnthropicBtn" class="btn-test">Test Connection</button>
      <span id="anthropicStatus" class="provider-status"></span>
    </div>

    <div id="panel-gemini" class="provider-panel hidden">
      <div class="form-group">
        <label>API Key</label>
        <div class="api-key-row">
          <input type="password" id="geminiKey" placeholder="AIza...">
          <button type="button" id="toggleGeminiKey" class="btn-eye"></button>
        </div>
      </div>
      <div class="form-group">
        <label>Model</label>
        <select id="geminiModel">
          <option value="gemini-1.5-flash">gemini-1.5-flash (fast)</option>
          <option value="gemini-1.5-pro">gemini-1.5-pro (best)</option>
        </select>
      </div>
      <button id="testGeminiBtn" class="btn-test">Test Connection</button>
      <span id="geminiStatus" class="provider-status"></span>
    </div>

    <!-- Scoring Settings -->
    <div style="border-top: 1px solid #e5e7eb; margin-top: 16px; padding-top: 16px;">
      <h3 class="section-title">Resume Scoring</h3>
      <div class="form-row">
        <div class="form-group">
          <label>Score Threshold</label>
          <div class="input-suffix-row">
            <input type="number" id="scoreThreshold" value="70" min="0" max="100">
            <span class="input-suffix">%</span>
          </div>
          <small>Warn if all resumes score below this</small>
        </div>
      </div>
      <div class="form-group">
        <label>When below threshold:</label>
        <div class="radio-group">
          <label><input type="radio" name="belowThreshold" value="warn"> Warn and pause</label>
          <label><input type="radio" name="belowThreshold" value="skip"> Auto-skip job</label>
        </div>
      </div>
      <div class="toggle-group">
        <label class="toggle">
          <input type="checkbox" id="generateCoverLetter">
          <span class="toggle-slider"></span>
          <span class="toggle-label">Auto-generate cover letters</span>
        </label>
      </div>
    </div>

    <!-- Session Stats -->
    <div id="ai-stats" style="border-top: 1px solid #e5e7eb; margin-top: 16px; padding-top: 12px;">
      <div class="stats-row">
        <span class="stat">API calls: <strong id="stat-api-calls">0</strong></span>
        <span class="stat">Cache hits: <strong id="stat-cache-hits">0</strong></span>
      </div>
    </div>
  </div>
</div>
```

**Modify Applied tab — add score column to job cards:**
```html
<!-- Applied job card template (in popup.js) -->
<div class="job-card">
  <div class="job-card-header">
    <div class="job-card-meta">
      <h4>${escapeHtml(job.title)}</h4>
      <p>${escapeHtml(job.company)}</p>
      ${job.matchScore ? `<span class="score-chip ${job.matchScore >= 70 ? 'good' : 'warn'}">${job.matchScore}%</span>` : ''}
      ${job.resumeName ? `<p class="resume-used"> ${escapeHtml(job.resumeName)}</p>` : ''}
    </div>
    <span>${formatTimeAgo(job.date)}</span>
  </div>
  <div class="job-card-actions">
    <a href="${job.link}" target="_blank">View on LinkedIn</a>
    ${job.coverLetterHash ? `<button class="btn-link" data-cl-hash="${job.coverLetterHash}">View Cover Letter</button>` : ''}
  </div>
</div>
```

---

### popup.js — Changes

**Remove:**
- `setupResumeUpload()` function (moved to resume-manager.js)
- Onboarding check that references CWS (update `checkOnboarding` in popup-improvements.js)

**Add:**
- Import/call `resume-manager.js` functions
- Import/call `ai-settings.js` functions
- New tab handler for "resumes" and "ai" tabs
- AI status update in status card (listen for `aiScoringUpdate` messages)
- `manageResumesBtn` click → switch to resumes tab
- Active resume display update in Info tab

**Modify:**
- `loadConfig()` → also load aiConfig, populate AI tab fields
- `saveConfig()` → also save aiConfig (without API keys — keys saved separately)
- `loadAppliedJobs()` → render matchScore chip and resumeName
- `convertToCSV()` → add Match Score and Resume Used columns

---

### background.js — Changes (Major)

New message handlers added:

```javascript
// Handler: Score resumes against JD
// Called by content-simple.js, calls AI API, returns scores
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'scoreResumes') {
    handleScoreResumes(message).then(sendResponse);
    return true; // async
  }

  if (message.type === 'generateCoverLetter') {
    handleGenerateCoverLetter(message).then(sendResponse);
    return true;
  }

  if (message.type === 'testConnection') {
    handleTestConnection(message).then(sendResponse);
    return true;
  }

  if (message.type === 'getOllamaModels') {
    handleGetOllamaModels(message).then(sendResponse);
    return true;
  }

  // ... existing handlers ...
});

async function handleScoreResumes({ jdText, jdHash, resumes, aiConfig, apiKeys }) {
  const scores = [];
  for (const resume of resumes) {
    const cacheKey = `${jdHash}_${resume.id}`;
    // Load from storage
    const cached = await getFromCache(cacheKey);
    if (cached) {
      scores.push({ resumeId: resume.id, ...cached, fromCache: true });
      continue;
    }
    // Call AI
    const result = await callAI({ jdText, resumeText: resume.textContent, aiConfig, apiKeys });
    await saveToCache(cacheKey, result);
    scores.push({ resumeId: resume.id, ...result, fromCache: false });
  }
  return { success: true, scores };
}

async function callAI({ jdText, resumeText, aiConfig, apiKeys }) {
  const provider = aiConfig.provider;
  // Routes to correct provider function
  if (provider === 'openai') return callOpenAI({ jdText, resumeText, aiConfig, apiKeys });
  if (provider === 'anthropic') return callAnthropic({ jdText, resumeText, aiConfig, apiKeys });
  if (provider === 'gemini') return callGemini({ jdText, resumeText, aiConfig, apiKeys });
  if (provider === 'ollama') return callOllama({ jdText, resumeText, aiConfig });
}
```

---

### content-simple.js — Changes

**Add at job card click (before Easy Apply check):**

```javascript
// After clicking job card and waiting for panel:
const jdText = extractJobDescription();
const jdHash = simpleHash(jdText);

// Trigger AI scoring if enabled
let selectedResumeId = null;
if (aiConfigEnabled) {
  const scoringResult = await requestScoring(jdText, jdHash);
  selectedResumeId = scoringResult.selectedResumeId;

  // Check threshold
  if (scoringResult.allBelowThreshold) {
    const userChoice = await showLowScoreOverlay(scoringResult);
    if (userChoice === 'skip') { skippedCount++; continue; }
    if (userChoice === 'stop') { stopBot(); break; }
    // 'use_best' falls through
  }
}

// Store selected resume for file upload step
await chrome.storage.local.set({
  currentScoringResult: { selectedResumeId, ... }
});
```

**Add `extractJobDescription()` function:**
```javascript
function extractJobDescription() {
  const selectors = [
    '.jobs-description-content__text',
    '.jobs-box__html-content',
    '.job-details-jobs-unified-top-card__job-description',
    '[class*="description"]',
    '.jobs-description'
  ];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (el && el.textContent.trim().length > 100) {
      return el.textContent.trim();
    }
  }
  return '';
}
```

**Modify file input handling to use selected resume:**
```javascript
// In the modal file fill step:
const { currentScoringResult } = await chrome.storage.local.get(['currentScoringResult']);
const { resumeLibrary } = await chrome.storage.local.get(['resumeLibrary']);

let targetResume = null;
if (currentScoringResult?.selectedResumeId) {
  targetResume = resumeLibrary.find(r => r.id === currentScoringResult.selectedResumeId);
}
if (!targetResume) {
  targetResume = resumeLibrary.find(r => r.isDefault) || resumeLibrary[0];
}

// Use targetResume.fileBase64, targetResume.name, targetResume.mimeType for upload
```

**Add `showLowScoreOverlay()` function:**
Injects a fixed-position overlay div into LinkedIn page DOM. Returns a Promise that resolves when user clicks a button. Styled with inline styles to avoid CSS conflicts.

**Add `showCoverLetterPanel()` function:**
Injects the cover letter floating panel. Non-blocking — bot continues.

**Add `requestScoring()` function:**
```javascript
async function requestScoring(jdText, jdHash) {
  return new Promise((resolve, reject) => {
    const { resumeLibrary } = chrome.storage.local.get(['resumeLibrary', 'aiConfig', 'apiKeys']);
    const resumes = resumeLibrary
      .filter(r => r.textExtractionStatus === 'success')
      .map(({ id, name, textContent }) => ({ id, name, textContent }));

    chrome.runtime.sendMessage({
      type: 'scoreResumes',
      jdText,
      jdHash,
      resumes,
    }, (response) => {
      if (chrome.runtime.lastError || !response?.success) {
        resolve({ selectedResumeId: null, allBelowThreshold: false, scores: [] });
        return;
      }
      // Process scores
      const scores = response.scores;
      const threshold = aiConfig.scoreThreshold || 70;
      const sorted = [...scores].sort((a, b) => b.score - a.score);
      const best = sorted[0];
      const allBelowThreshold = best ? best.score < threshold : true;
      resolve({
        selectedResumeId: best?.resumeId || null,
        allBelowThreshold,
        scores: sorted,
        bestScore: best?.score,
      });
    });
  });
}
```

---

### modules/pdf-extractor.js — NEW

```javascript
// Loads pdf.js from vendor/, extracts text from base64 PDF
// Runs in popup context (at upload time)

async function extractTextFromPDF(base64Data) {
  // Load pdf.js if not already loaded
  if (!window.pdfjsLib) {
    await loadScript(chrome.runtime.getURL('vendor/pdf.min.js'));
  }
  const pdfjsLib = window.pdfjsLib;
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdf.worker.min.js');

  const pdfData = base64ToUint8Array(base64Data);
  const pdf = await pdfjsLib.getDocument({ data: pdfData }).promise;
  
  let fullText = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const textContent = await page.getTextContent();
    fullText += textContent.items.map(item => item.str).join(' ') + '\n';
  }
  return fullText.trim();
}

async function extractTextFromDOCX(base64Data) {
  // DOC/DOCX: attempt plain text extraction from zip structure
  // This is a best-effort extraction — not perfect for all DOCX files
  // Will use a lightweight approach without bundling mammoth.js
  try {
    // ... implementation ...
  } catch (e) {
    return null; // mark as failed
  }
}
```

**Note on vendor files:**
- `vendor/pdf.min.js` (~1.0MB) — Mozilla PDF.js
- `vendor/pdf.worker.min.js` (~0.6MB) — PDF.js worker
- Total added size: ~1.6MB — acceptable for local extension

---

### modules/resume-manager.js — NEW

Handles:
- `loadResumeLibrary()` → from chrome.storage.local
- `uploadResume(file)` → convert to base64, extract text, add to library
- `deleteResume(id)` → remove from library
- `setDefaultResume(id)` → toggle isDefault
- `reorderResumes(newOrder)` → persist new priority order
- `renderResumeList()` → build DOM for the Resumes tab
- `getStorageUsage()` → sum of fileSizeBytes for display
- Drag-and-drop reorder via HTML5 drag events

---

### modules/ai-settings.js — NEW

Handles:
- `loadAISettings()` → populate AI tab from storage
- `saveAISettings()` → persist aiConfig to sync, API keys to local (encrypted)
- `testConnection(provider)` → send testConnection message to background.js
- `loadOllamaModels()` → send getOllamaModels to background.js → populate dropdown
- Provider panel show/hide on radio change
- API key show/hide toggle
- Session stats display

---

### modules/jd-extractor.js — NEW (used by content-simple.js)

```javascript
function extractJobDescription() {
  // Try multiple LinkedIn selectors (LinkedIn frequently changes CSS class names)
  const selectors = [
    '.jobs-description-content__text',
    '.jobs-box__html-content',
    '.jobs-description__content',
    '[class*="job-details-jobs-unified-top-card"]',
    '.job-view-layout .jobs-description',
    '#job-details',
  ];

  let text = '';
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    if (el?.textContent?.trim().length > 100) {
      text = el.textContent.trim();
      break;
    }
  }

  // Also extract job title + company for context
  const title = document.querySelector(
    '.job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title'
  )?.textContent?.trim() || '';

  const company = document.querySelector(
    '.job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name'
  )?.textContent?.trim() || '';

  return { text: `${title}\n${company}\n\n${text}`, title, company };
}

function simpleHash(str) {
  // FNV-1a 32-bit hash — fast, no crypto API needed
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = (hash * 16777619) >>> 0;
  }
  return hash.toString(16);
}
```

---

### modules/ai-router.js — NEW (runs in background.js context)

Handles all AI provider routing:

```javascript
// SCORING PROMPT
const SCORING_PROMPT = `You are an ATS (Applicant Tracking System) expert.
Score the RESUME against the JOB DESCRIPTION on a scale of 0-100.

Evaluate:
- Required skills match (40%)
- Experience level alignment (25%)
- Education requirements (15%)
- Keywords and terminology match (20%)

Respond with ONLY valid JSON, no markdown:
{
  "score": <integer 0-100>,
  "matchedKeywords": ["keyword1", "keyword2"],
  "missingKeywords": ["keyword3"],
  "strengths": ["strength1", "strength2"],
  "improvements": ["improvement1"]
}`;

// COVER LETTER PROMPT
const COVER_LETTER_PROMPT = `You are an expert career coach.
Write a compelling, concise cover letter (3 paragraphs, under 300 words).
- Opening: state role + why you're a fit
- Middle: 2 specific achievements from resume that match JD
- Closing: call to action

Respond with ONLY the cover letter text, no markdown, no "Dear [Name]" placeholder.
Start with "Dear Hiring Manager,"`;

async function callOpenAI({ jdText, resumeText, model, apiKey }) {
  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: SCORING_PROMPT },
        { role: 'user', content: `RESUME:\n${resumeText}\n\nJOB DESCRIPTION:\n${jdText}` }
      ],
      temperature: 0.1,
      max_tokens: 500,
      response_format: { type: 'json_object' },
    }),
  });
  const data = await resp.json();
  return JSON.parse(data.choices[0].message.content);
}

async function callAnthropic({ jdText, resumeText, model, apiKey }) {
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 500,
      system: SCORING_PROMPT,
      messages: [{
        role: 'user',
        content: `RESUME:\n${resumeText}\n\nJOB DESCRIPTION:\n${jdText}`
      }],
    }),
  });
  const data = await resp.json();
  return JSON.parse(data.content[0].text);
}

async function callGemini({ jdText, resumeText, model, apiKey }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{
        parts: [{
          text: `${SCORING_PROMPT}\n\nRESUME:\n${resumeText}\n\nJOB DESCRIPTION:\n${jdText}`
        }]
      }],
      generationConfig: { temperature: 0.1, maxOutputTokens: 500 },
    }),
  });
  const data = await resp.json();
  const text = data.candidates[0].content.parts[0].text;
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  return JSON.parse(jsonMatch[0]);
}

async function callOllama({ jdText, resumeText, endpoint, model }) {
  const resp = await fetch(`${endpoint}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      messages: [
        { role: 'system', content: SCORING_PROMPT },
        { role: 'user', content: `RESUME:\n${resumeText}\n\nJOB DESCRIPTION:\n${jdText}` }
      ],
      options: { temperature: 0.1 },
    }),
  });
  const data = await resp.json();
  return JSON.parse(data.message.content);
}
```

---

## Edge Cases & Error Handling

| Scenario | Handling |
|----------|----------|
| AI provider not configured | Skip scoring entirely, use default resume, log info |
| No resumes uploaded | Skip scoring, log warning, use legacy `resumeFile` if exists |
| All resumes have failed text extraction | Skip scoring for those files, warn in popup AI tab |
| AI API returns non-JSON | Try JSON.parse on substring match, else mark score as N/A |
| AI API rate limit (429) | Wait 10s, retry once, then skip scoring for this job |
| AI API network error | Skip scoring gracefully, use default resume |
| JD text too long (token limit) | Truncate JD to first 3000 characters before sending |
| Resume text too long | Truncate to first 4000 characters |
| Ollama not running | Test connection shows error, AI disabled automatically |
| Storage quota exceeded | Show error in Resumes tab, prevent upload |
| Score cache grows too large | Prune entries older than 7 days on startup |
| LinkedIn changes JD selectors | Bot logs "JD extraction failed", continues without scoring |
| User closes popup during scoring | Bot stores result in local storage, next popup open reads it |
| Multiple tabs open with bot running | `isRunning` flag in storage prevents double-start |

---

## Prompt Engineering: Token Budget

| Content | Tokens (est.) |
|---------|--------------|
| System prompt (scoring) | ~200 |
| JD text (3000 char truncated) | ~750 |
| Resume text (4000 char truncated) | ~1000 |
| Response (JSON, ~100 words) | ~150 |
| **Total per call** | **~2100** |

Cost at cheapest models:
- GPT-4o-mini: ~$0.0003 per call, $0.015 for 50 jobs/day
- Claude Haiku: ~$0.0004 per call, $0.02 for 50 jobs/day
- Gemini Flash: ~$0.0001 per call, $0.005 for 50 jobs/day
- Ollama: Free (local compute)

---

## Security: API Key Handling

```javascript
// Simple XOR obfuscation (not strong encryption — keys stored locally only)
// Primary protection is: keys stay in chrome.storage.local, never sent in messages except
// when background.js needs them for API calls

function obfuscate(key) {
  const salt = 'VITA_2026_LOCAL';
  return btoa([...key].map((c, i) =>
    String.fromCharCode(c.charCodeAt(0) ^ salt.charCodeAt(i % salt.length))
  ).join(''));
}

function deobfuscate(obfuscated) {
  const salt = 'VITA_2026_LOCAL';
  const decoded = atob(obfuscated);
  return [...decoded].map((c, i) =>
    String.fromCharCode(c.charCodeAt(0) ^ salt.charCodeAt(i % salt.length))
  ).join('');
}
```

Keys are:
- Never logged to console
- Never sent via chrome.runtime.sendMessage (only retrieved in background.js directly from storage)
- Displayed masked (•••) in UI with show toggle
- Stored in chrome.storage.local (not sync) to prevent cloud exposure

---

## Implementation Phases & Effort

### Phase 0: Cleanup (2-3 hrs)
- Remove CWS banner from popup.html
- Remove feedback card, footer, Discord/Twitter links
- Remove external review links
- Update popup-improvements.js onboarding (remove CWS references)
- Update instructions section in popup.html

### Phase 1: Multiple Resumes (10-12 hrs)
- Bundle vendor/pdf.min.js + pdf.worker.min.js
- Write modules/pdf-extractor.js
- Write modules/resume-manager.js
- Add Resumes tab to popup.html
- Remove single resume upload from Personal Info tab
- Add active resume indicator to Info tab
- Add "Manage" button link to Resumes tab
- Update popup.js to handle new tab + resume events
- Update content-simple.js to load selected resume from library
- Backward compat: if resumeLibrary empty, fall back to legacy resumeFile

### Phase 2: Background AI Proxy + Provider Setup (8-10 hrs)
- Update manifest.json (permissions + host_permissions)
- Write modules/ai-router.js (all 4 providers)
- Update background.js with new message handlers
- Write modules/ai-settings.js
- Add AI tab to popup.html
- Wire up popup.js to AI settings UI
- Implement test connection for each provider
- Implement Ollama model discovery

### Phase 3: JD Extraction + Scoring Workflow (8-10 hrs)
- Write modules/jd-extractor.js
- Write modules/resume-scorer.js (orchestrator)
- Integrate into content-simple.js (before Easy Apply click)
- Wire selectedResumeId through storage to file upload step
- Add AI status to popup status card
- Cache management (24h expiry, 7-day pruning)

### Phase 4: Overlays + Warning UI (6-8 hrs)
- Write showLowScoreOverlay() in content-simple.js
- Write showCoverLetterPanel() in content-simple.js
- Inject page-side CSS for overlays (inline, not external)
- Handle user response via Promise (pause bot during warning)
- Auto-skip variant for autoSkipBelowThreshold setting

### Phase 5: Cover Letter Generation (5-6 hrs)
- Add cover letter prompt to ai-router.js
- Add generateCoverLetter handler to background.js
- Trigger cover letter generation after resume selection (if enabled)
- Cache cover letters by jdHash
- Show cover letter panel on page
- Save coverLetterHash to appliedJobs entry

### Phase 6: Applied Jobs + CSV Enhancement (3-4 hrs)
- Add matchScore + resumeName + coverLetterHash to appliedJobs tracking
- Update applied job card rendering in popup.js
- Update convertToCSV() to include new columns
- Add "View Cover Letter" button to job card (loads from cache)

### Phase 7: Validation + Testing (8-10 hrs)
- Test each AI provider end-to-end
- Test PDF extraction for various PDF types
- Test full bot run with AI enabled and disabled
- Test storage quota handling
- Test backward compatibility (existing single resume)
- Test all 5 tabs, all form interactions
- Test Ollama model discovery

**Total: ~50-63 hrs (~2 weeks focused)**

---

## Things Not In Previous Plan (Added Here)

1. **vendor/ directory** — pdf.js bundling is essential and was completely missing
2. **Background.js as AI proxy** — critical for CORS/MV3 compliance, was missed
3. **JD hash-based caching** — prevents redundant AI calls, was missing
4. **Page-injected overlay for warnings** — popup is closed during bot run, was incorrect in prev plan
5. **Selected resume communicated via storage** — content script needs to know which resume to use
6. **Score cache 24h expiry + 7-day pruning** — not in prev plan
7. **Token budget and cost analysis** — practical real-world detail missed
8. **textExtractionStatus per resume** — handling image PDFs that can't be extracted
9. **AI tab session stats** (call count, cache hit count) — useful for cost monitoring
10. **Backward compatibility** — fall back to legacy single `resumeFile` if library is empty
11. **Score threshold behaviour option** — warn-and-pause vs auto-skip (was missing option)
12. **unlimitedStorage permission** — 5 resumes × 1.3MB = quota issues without this
13. **Ollama model auto-discovery** via `/api/tags` — instead of hardcoded dropdown
14. **JD text extraction timing** — must happen before Easy Apply click, not after
15. **API key stored only in local storage** — not sync, to prevent cloud exposure
16. **Prompt truncation** — JD/resume text truncated to stay within token limits
17. **Cleanup of all external links** (CWS, Discord, Twitter, reviews) in UI

---

## Decision Points Before Starting

1. **DOCX support**: Full docx text extraction needs mammoth.js (~500KB). Include or PDF-only?
   - Recommendation: PDF only for v1, DOCX support in v2

2. **Ollama CORS setup**: User must set `OLLAMA_ORIGINS`. Do we show setup instructions on test connection fail?
   - Recommendation: Yes — show a specific error message with the fix command

3. **AI tab default state**: If no provider configured, should AI be off by default?
   - Recommendation: Yes — opt-in, not opt-out

4. **Scoring per job card vs per Easy Apply**: Score at job card click (before Easy Apply), so user sees score before committing?
   - Recommendation: Yes — at job card click, which is the right architectural decision

5. **Cover letter delivery**: Auto-fill in text area if LinkedIn shows one, or always show panel?
   - Recommendation: Always show panel (more reliable), AND auto-fill text fields if found

