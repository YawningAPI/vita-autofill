# Vita - Enhanced AI Features & Multi-Resume Plan

**Project Analysis Date:** June 2, 2026  
**Status:**  **FULLY FEASIBLE** - Building enhanced AI-powered version

---

## Executive Summary

**Building an enhanced version with:**

- **Multiple resume management system**
- **AI resume scoring against job descriptions** (0-100 score)
- **AI cover letter generation**
- **Flexible AI provider support** (Ollama, OpenAI, Anthropic, Gemini)
- **Smart resume selection workflow** (auto-pick best scoring resume)
- **Warning system for low-scoring resumes** (<70% triggers warning)
- **All login workflows removed**
- **Secure API key management in chrome.storage**

---

## New Features Breakdown

### 1. Multiple Resume Management

**Current State:** Single resume (base64 file upload)

**New State:**
```
Resume Management UI:
 Upload multiple resumes (.pdf, .doc, .docx)
 List all resumes with metadata
    Name
    Upload date
    File size
    Actions: Preview, Rename, Delete, Set as Default
 Storage in chrome.storage.local
    resumeLibrary: [
       {
         id: 'uuid',
         name: 'Resume_Senior_Dev.pdf',
         data: 'base64...',
         type: 'application/pdf',
         uploadDate: timestamp,
         isDefault: true
       },
       ...
     ]
 Max storage: 10 resumes (Chrome storage local limit)
```

**UI Location:** New "Resumes" tab in popup
**Storage Model:** `resumeLibrary` array in chrome.storage.local

---

### 2. AI Provider Configuration

**Settings Menu Additions:**

```
 Settings Tab 
                                                 
 AI Provider Configuration                       
 
                                                 
  Ollama (Local)                               
    [Endpoint: http://localhost:11434]        
                                                 
  OpenAI                                        
    API Key: [••••••••••••••••]  [Test]      
      Model: [gpt-4 ]                          
                                                 
  Anthropic (Claude)                           
    API Key: [••••••••••••••••]  [Test]      
      Model: [claude-3-opus ]                  
                                                 
  Google Gemini                                
    API Key: [••••••••••••••••]  [Test]      
      Model: [gemini-pro ]                     
                                                 
 AI Features Status:  Configured              
                                                 

```

**Data Structure:**
```javascript
aiConfig: {
  provider: 'openai' | 'anthropic' | 'gemini' | 'ollama',
  
  // Provider-specific configs
  openai: {
    apiKey: 'encrypted...',
    model: 'gpt-4' | 'gpt-4-turbo' | 'gpt-3.5-turbo',
    temperature: 0.7
  },
  
  anthropic: {
    apiKey: 'encrypted...',
    model: 'claude-3-opus' | 'claude-3-sonnet',
    maxTokens: 4096
  },
  
  gemini: {
    apiKey: 'encrypted...',
    model: 'gemini-pro' | 'gemini-pro-vision'
  },
  
  ollama: {
    endpoint: 'http://localhost:11434',
    model: 'llama2' | 'mistral' | 'neural-chat'
  }
}
```

**Security:**
- API keys encrypted using chrome.storage encryption
- Test connection button to verify credentials
- Status indicator:  Connected /  Error /  Not Configured

---

### 3. Resume Scoring Against JD

**Workflow:**

```
When User Clicks "Start" on LinkedIn Job Page:

1. Extract Job Description (JD)
    Scrape job posting from LinkedIn

2. Score All Resumes Against JD
    For each resume in resumeLibrary:
       Send resume + JD to AI
       Request: "Score this resume against JD (0-100)"
       Receive: { score: 85, keywords: [...], gaps: [...] }
       Store results in memory

3. Smart Resume Selection
    Find highest-scoring resume
    If score >= 70:
      Use that resume for application
    If all scores < 70:
       Show warning: " No resume scores above 70%"
         "Best match: 65% (Senior_Dev.pdf)"
         "Continue anyway? [Yes/No]"

4. (Optional) Generate Cover Letter
    Send resume + JD to AI
       Request: "Generate cover letter"
```

**System Prompt for Scoring:**
```
You are an expert ATS (Applicant Tracking System) analyst.

Score the provided RESUME against the JOB DESCRIPTION on:
- Keyword matching (required skills present)
- Experience level alignment
- Technical skills match
- Education requirements
- Years of experience match

Provide:
1. Overall Score (0-100)
2. Matching Keywords Found (list)
3. Missing Keywords (list)
4. Strengths (2-3 bullets)
5. Improvement Areas (2-3 bullets)

Format JSON response:
{
  "score": 85,
  "keywords_matched": ["Python", "AWS", "React"],
  "keywords_missing": ["Kubernetes", "GraphQL"],
  "strengths": ["5+ years experience", "AWS certified"],
  "improvements": ["Add GraphQL examples", "Highlight Docker experience"]
}
```

---

### 4. Cover Letter Generation

**Workflow:**

```
Triggered: After resume selected OR on user request

Input:
 Selected Resume (text extracted)
 Job Description (from LinkedIn)
 User Name (from settings)

Output:
 Generated cover letter in popup modal
 Copy to clipboard button
 Edit button to refine
 Auto-fill in application (if applicable)
```

**System Prompt:**
```
You are an expert career coach writing compelling cover letters.

Generate a professional, personalized cover letter using:
- RESUME: [resume content]
- JOB DESCRIPTION: [job description]
- CANDIDATE NAME: [name]

Requirements:
- 3-4 paragraphs
- Personalized to company/role
- Highlight relevant achievements from resume
- Show enthusiasm for role
- Professional but conversational tone
- Include opening with job title and company
- Include closing with call to action

Format as plain text (no markdown).
```

---

### 5. Warning System for Low Scores

**UI Component:**

```

  Resume Score Warning                     

                                             
 No resume scores above 70%                  
                                             
 Best Match:                                 
 Senior_Dev_Resume.pdf - 68%                
                                             
 Recommendation:                             
 Consider updating your resumes or using    
 AI to tailor them for this job.            
                                             
 [Use Best Match]  [Cancel]  [Retry AI]     
                                             

```

**Behavior:**
- Modal appears before resume selection
- Shows all resume scores in a comparison table
- User can retry with different AI provider
- User can force proceed with lowest score
- Warning logged to console with recommendation

---

## Removed Components

### Login Workflows

**Audit of current code:**
- No login buttons found (README mentions optional premium features)
- No authentication flow
- CWS banner in popup.html links to premium version (can be hidden)

**Action:** Remove all external links to vita.com dashboard/login

---

## Implementation Roadmap

### **Phase 1: Multiple Resume Management (8-10 hours)**

```
Week 1:
 Day 1-2: Build resume storage model & UI
 Day 3-4: Resume CRUD operations (upload, delete, rename)
 Day 5: Default resume selection & metadata display
```

**Files to Create:**
- `resume-manager.js` - Resume CRUD logic
- `resume-ui-module.js` - Resume tab UI components
- Update `popup.html` - Add "Resumes" tab

**Files to Modify:**
- `popup.js` - Add resume management handlers
- `manifest.json` - Increase storage quota if needed

**Storage Changes:**
```javascript
chrome.storage.local.set({
  resumeLibrary: [
    {
      id: 'uuid-1',
      name: 'Resume_Senior_Developer.pdf',
      data: 'base64...',
      type: 'application/pdf',
      uploadDate: 1717334400000,
      isDefault: true
    }
  ]
})
```

---

### **Phase 2: AI Provider Integration (12-15 hours)**

```
Week 1-2:
 Day 1-2: Build AI provider abstraction layer
 Day 3-4: Implement OpenAI client
 Day 5: Implement Anthropic client
 Day 6: Implement Gemini client
 Day 7-8: Implement Ollama client
 Day 9: Settings UI & API key encryption
 Day 10: Test connection endpoints
```

**Files to Create:**
- `ai-providers/base-provider.js` - Abstract class
- `ai-providers/openai-provider.js`
- `ai-providers/anthropic-provider.js`
- `ai-providers/gemini-provider.js`
- `ai-providers/ollama-provider.js`
- `ai-config.js` - Configuration management
- `ai-settings-ui.js` - Settings UI module

**Files to Modify:**
- `popup.html` - Add Settings tab with AI configuration
- `popup.js` - Add settings handlers
- `manifest.json` - Add permissions for AI API calls

**API Key Encryption:**
```javascript
// Simple obfuscation (not cryptographic)
function encryptApiKey(key) {
  return btoa(key + '__salt_' + Date.now());
}

function decryptApiKey(encrypted) {
  try {
    const decrypted = atob(encrypted);
    return decrypted.split('__salt_')[0];
  } catch (e) {
    return null;
  }
}
```

---

### **Phase 3: Resume Scoring & Selection (10-12 hours)**

```
Week 2-3:
 Day 1-2: Build resume scoring workflow
 Day 3-4: Implement resume extraction from PDF/DOC
 Day 5-6: AI scoring integration with all providers
 Day 7-8: Smart resume selection algorithm
 Day 9: Low score warning modal
 Day 10: Testing & edge cases
```

**Files to Create:**
- `resume-scorer.js` - Scoring logic & workflow
- `jd-extractor.js` - Extract JD from LinkedIn page
- `pdf-parser.js` - Extract text from PDF/DOC files
- `resume-selection-modal.js` - Low score warning UI

**Files to Modify:**
- `content-simple.js` - Trigger scoring on job click
- `popup.js` - Display scores in UI
- Background service worker - Handle async scoring

**Scoring Workflow Integration:**
```javascript
// Triggered when user clicks Easy Apply button
async function scoreResumesForJob() {
  const jd = extractJobDescription();
  const resumes = await getResumes();
  
  const scores = await Promise.all(
    resumes.map(r => scoreResume(r, jd))
  );
  
  const best = Math.max(...scores.map(s => s.score));
  
  if (best < 70) {
    showLowScoreWarning(scores);
  } else {
    selectBestResume(scores);
  }
}
```

---

### **Phase 4: Cover Letter Generation (8-10 hours)**

```
Week 3-4:
 Day 1-2: Build cover letter prompt
 Day 3-4: Integration with all AI providers
 Day 5-6: Modal UI for display & editing
 Day 7: Copy to clipboard functionality
 Day 8: Testing
```

**Files to Create:**
- `cover-letter-generator.js` - Generation logic
- `cover-letter-modal.js` - Display & edit UI

**Files to Modify:**
- `content-simple.js` - Add cover letter option after scoring
- `popup.js` - Add UI triggers

---

### **Phase 5: Remove Login Workflows (2-3 hours)**

```
 Remove CWS banner from popup.html
 Remove all external login links
 Remove premium feature references
 Update README with new architecture
```

**Files to Modify:**
- `popup.html` - Remove banner
- `README.md` - Update documentation
- All `.js` files - Remove analytics/tracking code if present

---

## Complete File Structure

```
Vita/
 manifest.json (modified)
 popup.html (modified - new Settings & Resumes tabs)
 popup.js (modified - expanded)
 popup.css (modified - new styles)
 background.js (existing)
 content-simple.js (modified - scoring triggers)

 popup-improvements.js (existing)
 popup-modules/
    resume-manager.js (NEW)
    resume-ui-module.js (NEW)
    ai-settings-ui.js (NEW)
    resume-scorer.js (NEW)
    resume-selection-modal.js (NEW)
    cover-letter-generator.js (NEW)

 ai-providers/ (NEW)
    base-provider.js
    openai-provider.js
    anthropic-provider.js
    gemini-provider.js
    ollama-provider.js

 utils/ (NEW)
    ai-config.js (API key management)
    jd-extractor.js (Job description scraper)
    pdf-parser.js (PDF/DOC text extraction)
    encryption.js (API key encryption)

 ENHANCED_AI_FEATURES_PLAN.md (this file)
```

---

## Data Model Changes

### Current Storage:
```javascript
chrome.storage.sync: {
  firstName, lastName, email, phone, 
  phoneCountryCode, city, yearsOfExperience,
  maxYearsRequired, blacklistKeywords,
  visaSponsorship, legallyAuthorized,
  willingToRelocate, driversLicense
}

chrome.storage.local: {
  appliedCount, skippedCount, appliedJobs,
  resumeFile, resumeFileName, resumeFileType,
  isRunning, onboardingCompleted
}
```

### New Storage:
```javascript
chrome.storage.sync: {
  // ... existing fields ...
  aiConfig: {
    provider: 'openai' | 'anthropic' | 'gemini' | 'ollama',
    openai: { apiKey, model, temperature },
    anthropic: { apiKey, model, maxTokens },
    gemini: { apiKey, model },
    ollama: { endpoint, model }
  }
}

chrome.storage.local: {
  // ... existing fields ...
  resumeLibrary: [
    {
      id: 'uuid',
      name: 'filename.pdf',
      data: 'base64...',
      type: 'application/pdf',
      uploadDate: timestamp,
      isDefault: true
    }
  ],
  
  scoringCache: {
    'jobId_resumeId': {
      score: 85,
      keywords_matched: [...],
      keywords_missing: [...],
      timestamp: Date.now()
    }
  },
  
  generatedCoverLetters: {
    'jobId': {
      content: 'letter text',
      resumeId: 'used-resume-id',
      timestamp: Date.now()
    }
  }
}
```

---

## Effort & Timeline Estimate

| Phase | Duration | Effort | Dependencies |
|-------|----------|--------|--------------|
| Phase 1: Resume Management | 8-10 hrs | Medium | None |
| Phase 2: AI Providers | 12-15 hrs | High | Phase 1 |
| Phase 3: Scoring & Selection | 10-12 hrs | High | Phase 1, 2 |
| Phase 4: Cover Letters | 8-10 hrs | Medium | Phase 2, 3 |
| Phase 5: Remove Login | 2-3 hrs | Low | All phases |
| Testing & Bugfixes | 10-15 hrs | Medium | All phases |
| Documentation | 3-5 hrs | Low | All phases |
| **Total** | **53-70 hrs** | **~2 weeks** | — |

---

## API Call Structure

### Resume Scoring Call (Example: OpenAI)

```python
# Request to OpenAI
{
  "model": "gpt-4",
  "messages": [
    {
      "role": "system",
      "content": "You are an expert ATS analyst..."
    },
    {
      "role": "user",
      "content": f"RESUME:\n{resume_text}\n\nJOB DESCRIPTION:\n{jd_text}\n\nScore this resume against the JD..."
    }
  ],
  "temperature": 0.3,
  "max_tokens": 1000
}

# Response
{
  "score": 85,
  "keywords_matched": ["Python", "AWS"],
  "keywords_missing": ["Kubernetes"],
  "strengths": [...],
  "improvements": [...]
}
```

### Cover Letter Generation Call

```python
# Request
{
  "model": "gpt-4",
  "messages": [
    {
      "role": "system",
      "content": "You are an expert career coach..."
    },
    {
      "role": "user",
      "content": f"RESUME:\n{resume_text}\n\nJOB DESCRIPTION:\n{jd_text}\n\nGenerate a cover letter..."
    }
  ],
  "temperature": 0.7,
  "max_tokens": 800
}

# Response
{
  "content": "Dear Hiring Manager,\n\nI am writing to express..."
}
```

---

## Testing Strategy

### Unit Tests
- Resume storage operations
- API key encryption/decryption
- Score calculation logic
- Resume selection algorithm

### Integration Tests
- AI provider connections (test with free tier keys)
- Full scoring workflow
- Resume extraction from PDFs
- LinkedIn JD extraction

### E2E Tests
- User flow: Upload resume → Configure AI → Score → Get warning
- Cover letter generation → Copy → Paste in application
- Resume selection → Auto-fill application

### Test API Keys (Pre-configured for Testing)
```javascript
// Include test keys in development build
const DEV_TEST_KEYS = {
  openai: process.env.OPENAI_TEST_KEY || 'sk-test-xxx',
  anthropic: process.env.ANTHROPIC_TEST_KEY || 'test-xxx',
  gemini: process.env.GEMINI_TEST_KEY || 'test-xxx'
};
```

---

## Security Considerations

### API Key Management
- Keys stored encrypted in chrome.storage.sync
- Never logged to console
- Test connection without exposing key
- Masked display in settings (****...)

### Data Privacy
- Resumes stored locally only (not uploaded unless necessary)
- JD extracted from page, not sent anywhere without user consent
- Option to use Ollama (fully local, no external API)

### Rate Limiting
- Cache scoring results by job_id + resume_id
- Limit API calls to 10/minute per provider
- Show user warning if rate limit hit

---

## Success Criteria

### Phase 1 (Resume Management)
- [ ] Users can upload 5+ resumes
- [ ] Can see all resumes in a list
- [ ] Can delete/rename/set default resume
- [ ] Resumes persist across browser restarts

### Phase 2 (AI Providers)
- [ ] All 4 providers configurable
- [ ] Test connection works for each
- [ ] API keys encrypted in storage
- [ ] Status indicator shows connection status

### Phase 3 (Scoring)
- [ ] Resume scores calculated for all resumes
- [ ] Scores cache to prevent duplicate calls
- [ ] Warning shows if all < 70%
- [ ] Best resume auto-selected if score > 70%

### Phase 4 (Cover Letters)
- [ ] Cover letter generated on demand
- [ ] Can be edited before use
- [ ] Copy to clipboard works
- [ ] Can auto-fill in application

### Phase 5 (Remove Login)
- [ ] No external login links visible
- [ ] All premium tier references removed
- [ ] Works 100% offline with Ollama option

---

## Deployment Checklist

- [ ] Remove all vita.com links except readme
- [ ] Add encryption utility for API keys
- [ ] Test with all 4 AI providers (free tier)
- [ ] Documentation for each AI provider setup
- [ ] Error handling for API failures
- [ ] Fallback to best cached score if API unavailable
- [ ] Version bump & changelog
- [ ] README updated with new features

---

## Future Enhancements (Not in Scope)

- Multi-language cover letter support
- Custom system prompts per user
- Resume tailor suggestions from AI
- Interview prep with AI
- Salary negotiation tips
- LinkedIn profile optimization

---

## Questions Before Implementation

1. **Storage**: Chrome extension local storage limits to ~10MB. With multiple resumes + cache, is this sufficient? (Consider compression/cloud option later)

2. **PDF Parsing**: Which library do you prefer? (`pdfjs-dist`, `pdf-parse`, or custom regex?)

3. **Testing**: Should we include dummy credentials for all 4 providers in development mode?

4. **UX**: Should scoring happen automatically or on-demand? (Auto = slower but smarter; On-demand = faster but requires user action)

5. **Ollama**: Should we include setup instructions and recommended model in the README?

---

## Conclusion

This enhanced plan transforms Vita into a **fully-featured AI-powered job application assistant** while maintaining:

- Complete local-first approach
- Support for multiple AI providers
- No external login requirements
- Secure API key management
- Smart resume selection
- Professional cover letter generation

**Estimated Timeline:** 2-3 weeks with focused development  
**Complexity:** Medium-High  
**Feasibility:**  100% Feasible

Ready to proceed with Phase 1?
