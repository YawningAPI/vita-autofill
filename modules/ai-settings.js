// AI settings tab UI — runs in popup context.
// Depends on: crypto-utils.js loaded before this script.

const PROVIDERS = ['ollama', 'openai', 'anthropic', 'gemini', 'custom'];

const MODELS = {
  openai:    ['gpt-4o-mini', 'gpt-4o', 'gpt-4-turbo', 'gpt-3.5-turbo'],
  anthropic: ['claude-haiku-4-5-20251001', 'claude-sonnet-4-6', 'claude-opus-4-7'],
  // Gemini fallback list — use "Load Models" to fetch live list from API
  gemini:    ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-1.5-pro'],
};

const TASK_IDS = ['scoring', 'autofill', 'coverLetter', 'questions', 'tailor'];
const PROMPT_IDS = ['score', 'autofill', 'coverLetter', 'questions', 'tailor', 'masterParse'];

const CUSTOM_PRESET_URLS = {
  openrouter: 'https://openrouter.ai/api/v1',
  zen: 'https://zen.opencode.ai/api/v1',
  other: '',
};

// Secret-looking strings are rejected in prompt overrides (keys live in local only).
function looksLikeSecret(text) {
  return /(sk-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._~+/-]{10,}|api[_-]?key\s*[:=]\s*['"]?[A-Za-z0-9._~+/-]{12,})/i.test(String(text || ''));
}

// ── Load / Save ───────────────────────────────────────────────────────────────

async function loadAISettings() {
  const { aiConfig = {} } = await chrome.storage.sync.get(['aiConfig']);

  // Defaults
  const cfg = {
    enabled: false,
    provider: 'ollama',
    sendResumeToAI: true,
    rememberManualEdits: true,
    scoreThreshold: 70,
    autoSkipBelowThreshold: false,
    generateCoverLetter: false,
    ollamaEndpoint: 'http://localhost:11434',
    ollamaModel: 'llama3.2',
    openaiModel: 'gpt-4o-mini',
    anthropicModel: 'claude-haiku-4-5-20251001',
    geminiModel: 'gemini-2.5-flash',
    customPreset: 'openrouter',
    customBaseURL: CUSTOM_PRESET_URLS.openrouter,
    customModel: '',
    tasks: {},
    prompts: {},
    ...aiConfig,
  };

  // Populate UI
  setChecked('aiEnabled', cfg.enabled);
  setChecked('sendResumeToAI', cfg.sendResumeToAI !== false);
  setChecked('rememberManualEdits', cfg.rememberManualEdits !== false);
  toggleAIConfigSection(cfg.enabled);
  setProvider(cfg.provider);

  setVal('ollamaEndpoint', cfg.ollamaEndpoint);
  setVal('ollamaModel', cfg.ollamaModel);
  setVal('openaiModel', cfg.openaiModel);
  setVal('anthropicModel', cfg.anthropicModel);
  setVal('geminiModel', cfg.geminiModel);
  setVal('customBaseURL', cfg.customBaseURL);
  setVal('customModel', cfg.customModel);
  const presetSel = document.getElementById('customPreset');
  if (presetSel) presetSel.value = cfg.customPreset || 'openrouter';
  setVal('scoreThreshold', cfg.scoreThreshold);
  setChecked('generateCoverLetter', cfg.generateCoverLetter);

  // Per-task overrides (blank = use global)
  for (const t of TASK_IDS) {
    const tc = (cfg.tasks && cfg.tasks[t]) || {};
    const ps = document.getElementById(`taskProvider-${t}`);
    const ms = document.getElementById(`taskModel-${t}`);
    if (ps) ps.value = tc.provider || '';
    if (ms) ms.value = tc.model || '';
  }

  // Prompt overrides
  for (const p of PROMPT_IDS) {
    const el = document.getElementById(`prompt-${p}`);
    if (el) el.value = (cfg.prompts && cfg.prompts[p] && cfg.prompts[p].custom) || '';
  }

  // below-threshold radio
  const btRadio = document.querySelector(`input[name="belowThreshold"][value="${cfg.autoSkipBelowThreshold ? 'skip' : 'warn'}"]`);
  if (btRadio) btRadio.checked = true;

  // Load API keys (masked display — just check if they exist)
  const { apiKeys = {} } = await chrome.storage.local.get(['apiKeys']);
  updateKeyPlaceholder('openaiKey', apiKeys.openai);
  updateKeyPlaceholder('anthropicKey', apiKeys.anthropic);
  updateKeyPlaceholder('geminiKey', apiKeys.gemini);
  updateKeyPlaceholder('customKey', apiKeys.custom);

  // Session stats
  updateSessionStats();
}

async function saveAISettings() {
  const provider = document.querySelector('input[name="aiProvider"]:checked')?.value || 'ollama';
  const belowThreshold = document.querySelector('input[name="belowThreshold"]:checked')?.value || 'warn';

  const customPreset = document.getElementById('customPreset')?.value || 'openrouter';
  let customBaseURL = getVal('customBaseURL');
  if (!customBaseURL && CUSTOM_PRESET_URLS[customPreset]) customBaseURL = CUSTOM_PRESET_URLS[customPreset];

  const tasks = {};
  for (const t of TASK_IDS) {
    const p = document.getElementById(`taskProvider-${t}`)?.value || '';
    const m = document.getElementById(`taskModel-${t}`)?.value || '';
    if (p) tasks[t] = { provider: p, model: m };
  }

  // Prompt overrides — reject secret-looking content, preserve prior versioning
  const { aiConfig: prev = {} } = await chrome.storage.sync.get(['aiConfig']);
  const prevPrompts = prev.prompts || {};
  const prompts = {};
  for (const p of PROMPT_IDS) {
    const el = document.getElementById(`prompt-${p}`);
    const statusEl = document.getElementById(`prompt-${p}-status`);
    const val = (el?.value || '').trim();
    if (val && looksLikeSecret(val)) {
      if (statusEl) { statusEl.textContent = 'Error: looks like an API key — not saved'; statusEl.className = 'provider-status error'; }
      prompts[p] = prevPrompts[p] || { custom: '', version: 0 };
      continue;
    }
    if (statusEl && val) { statusEl.textContent = 'Saved'; statusEl.className = 'provider-status ok'; }
    else if (statusEl) { statusEl.textContent = ''; statusEl.className = 'provider-status'; }
    const changed = (prevPrompts[p]?.custom || '') !== val;
    prompts[p] = { custom: val, version: (prevPrompts[p]?.version || 0) + (changed ? 1 : 0) };
  }

  const sendResumeEl = document.getElementById('sendResumeToAI');
  const rememberEditsEl = document.getElementById('rememberManualEdits');
  const sendResumeToAI = sendResumeEl ? sendResumeEl.checked : (prev.sendResumeToAI !== false);
  const rememberManualEdits = rememberEditsEl ? rememberEditsEl.checked : (prev.rememberManualEdits !== false);

  const aiConfig = {
    enabled: isChecked('aiEnabled'),
    provider,
    sendResumeToAI,
    rememberManualEdits,
    scoreThreshold: parseInt(getVal('scoreThreshold')) || 70,
    autoSkipBelowThreshold: belowThreshold === 'skip',
    generateCoverLetter: isChecked('generateCoverLetter'),
    ollamaEndpoint: getVal('ollamaEndpoint') || 'http://localhost:11434',
    ollamaModel: getVal('ollamaModel') || 'llama3.2',
    openaiModel: getVal('openaiModel') || 'gpt-4o-mini',
    anthropicModel: getVal('anthropicModel') || 'claude-haiku-4-5-20251001',
    geminiModel: getVal('geminiModel') || 'gemini-1.5-flash',
    customPreset,
    customBaseURL,
    customModel: getVal('customModel'),
    tasks,
    prompts,
  };

  await chrome.storage.sync.set({ aiConfig });

  // Save API keys separately (encrypted, in local storage)
  const openaiKeyInput = getVal('openaiKey');
  const anthropicKeyInput = getVal('anthropicKey');
  const geminiKeyInput = getVal('geminiKey');
  const customKeyInput = getVal('customKey');

  if (openaiKeyInput && !openaiKeyInput.startsWith('•')) await saveApiKey('openai', openaiKeyInput);
  if (anthropicKeyInput && !anthropicKeyInput.startsWith('•')) await saveApiKey('anthropic', anthropicKeyInput);
  if (geminiKeyInput && !geminiKeyInput.startsWith('•')) await saveApiKey('gemini', geminiKeyInput);
  if (customKeyInput && !customKeyInput.startsWith('•')) await saveApiKey('custom', customKeyInput);
}

// ── Provider panel switching ──────────────────────────────────────────────────

function setProvider(provider) {
  document.querySelectorAll('input[name="aiProvider"]').forEach(r => {
    r.checked = r.value === provider;
  });
  showProviderPanel(provider);
}

function showProviderPanel(provider) {
  PROVIDERS.forEach(p => {
    const panel = document.getElementById(`panel-${p}`);
    if (panel) panel.style.display = p === provider ? 'block' : 'none';
  });
}

function toggleAIConfigSection(enabled) {
  const section = document.getElementById('ai-config-section');
  if (section) section.style.display = enabled ? 'block' : 'none';
}

// ── Test Connection ───────────────────────────────────────────────────────────

async function testProviderConnection(provider) {
  const statusEl = document.getElementById(`${provider}Status`);
  if (statusEl) { statusEl.textContent = 'Testing…'; statusEl.className = 'provider-status testing'; }

  let apiKey = '';
  if (provider !== 'ollama') {
    const raw = getVal(`${provider}Key`);
    // If masked, load from storage
    if (raw.startsWith('•') || raw === '') {
      const keys = await loadApiKeys();
      apiKey = keys[provider] || '';
    } else {
      apiKey = raw;
    }
  }

  const payload = {
    type: 'testConnection',
    provider,
    apiKey,
    model: getVal(`${provider}Model`) || undefined,
    endpoint: provider === 'ollama' ? (getVal('ollamaEndpoint') || 'http://localhost:11434') : undefined,
  };
  if (provider === 'custom') {
    payload.model = getVal('customModel') || undefined;
    payload.baseURL = getVal('customBaseURL') || undefined;
    payload.preset = document.getElementById('customPreset')?.value || '';
  }

  return new Promise(resolve => {
    chrome.runtime.sendMessage(payload, response => {
      const ok = response?.success;
      if (statusEl) {
        statusEl.textContent = ok ? 'Connected' : `Error: ${response?.error || 'Failed'}`;
        statusEl.className = `provider-status ${ok ? 'ok' : 'error'}`;
        if (!ok && provider === 'ollama') {
          statusEl.innerHTML += `<br><small style="color:#6b7280">Set OLLAMA_ORIGINS=chrome-extension://* and restart Ollama</small>`;
        }
      }
      resolve(ok);
    });
  });
}

// ── Model discovery ───────────────────────────────────────────────────────────

async function loadOllamaModels() {
  const endpoint = getVal('ollamaEndpoint') || 'http://localhost:11434';
  const select = document.getElementById('ollamaModel');
  if (!select) return;
  return new Promise(resolve => {
    chrome.runtime.sendMessage({ type: 'getOllamaModels', endpoint }, response => {
      if (response?.success && response.models?.length > 0) {
        populateSelect(select, response.models, select.value);
      }
      resolve();
    });
  });
}

async function loadGeminiModels() {
  const select = document.getElementById('geminiModel');
  const statusEl = document.getElementById('geminiStatus');
  if (!select) return;

  if (statusEl) { statusEl.textContent = 'Fetching models…'; statusEl.className = 'provider-status testing'; }

  let apiKey = getVal('geminiKey');
  if (!apiKey || apiKey.startsWith('•')) {
    const keys = await loadApiKeys();
    apiKey = keys.gemini || '';
  }
  if (!apiKey) {
    if (statusEl) { statusEl.textContent = 'Enter API key first'; statusEl.className = 'provider-status error'; }
    return;
  }

  return new Promise(resolve => {
    chrome.runtime.sendMessage({ type: 'getGeminiModels', apiKey }, response => {
      if (response?.success && response.models?.length > 0) {
        populateSelect(select, response.models, select.value || 'gemini-2.5-flash');
        if (statusEl) { statusEl.textContent = `${response.models.length} models loaded`; statusEl.className = 'provider-status ok'; }
      } else {
        if (statusEl) { statusEl.textContent = `Error: ${response?.error || 'Failed'}`; statusEl.className = 'provider-status error'; }
      }
      resolve();
    });
  });
}

async function loadOpenAIModels() {
  const select = document.getElementById('openaiModel');
  const statusEl = document.getElementById('openaiStatus');
  if (!select) return;

  if (statusEl) { statusEl.textContent = 'Fetching models…'; statusEl.className = 'provider-status testing'; }

  let apiKey = getVal('openaiKey');
  if (!apiKey || apiKey.startsWith('•')) {
    const keys = await loadApiKeys();
    apiKey = keys.openai || '';
  }
  if (!apiKey) {
    if (statusEl) { statusEl.textContent = 'Enter API key first'; statusEl.className = 'provider-status error'; }
    return;
  }

  return new Promise(resolve => {
    chrome.runtime.sendMessage({ type: 'getOpenAIModels', apiKey }, response => {
      if (response?.success && response.models?.length > 0) {
        populateSelect(select, response.models, select.value || 'gpt-4o-mini');
        if (statusEl) { statusEl.textContent = `${response.models.length} models loaded`; statusEl.className = 'provider-status ok'; }
      } else {
        if (statusEl) { statusEl.textContent = `Error: ${response?.error || 'Failed'}`; statusEl.className = 'provider-status error'; }
      }
      resolve();
    });
  });
}

async function loadCustomModels() {
  const statusEl = document.getElementById('customStatus');
  if (statusEl) { statusEl.textContent = 'Fetching models…'; statusEl.className = 'provider-status testing'; }

  let apiKey = getVal('customKey');
  if (!apiKey || apiKey.startsWith('•')) {
    const keys = await loadApiKeys();
    apiKey = keys.custom || '';
  }
  const baseURL = getVal('customBaseURL');
  const preset = document.getElementById('customPreset')?.value || '';
  if (!baseURL) {
    if (statusEl) { statusEl.textContent = 'Enter Base URL first'; statusEl.className = 'provider-status error'; }
    return;
  }

  return new Promise(resolve => {
    chrome.runtime.sendMessage({ type: 'getCustomModels', apiKey, baseURL, preset }, response => {
      if (response?.success && response.models?.length > 0) {
        if (statusEl) { statusEl.textContent = `${response.models.length} models found — type one into Model`; statusEl.className = 'provider-status ok'; }
        // Show top candidates as a hint (model stays a free-text input for :free suffixes)
        console.log('[Vita] Custom models:', response.models.slice(0, 20));
      } else {
        if (statusEl) { statusEl.textContent = `Error: ${response?.error || 'Failed'}`; statusEl.className = 'provider-status error'; }
      }
      resolve();
    });
  });
}

function populateSelect(select, models, currentValue) {
  const preferred = currentValue || select.value;
  select.innerHTML = models
    .map(m => `<option value="${m}" ${m === preferred ? 'selected' : ''}>${m}</option>`)
    .join('');
  // If preferred value not in list, select first
  if (!models.includes(preferred) && models.length > 0) select.value = models[0];
}

// ── Session Stats ─────────────────────────────────────────────────────────────

async function updateSessionStats() {
  const { aiSessionStats = { apiCalls: 0, cacheHits: 0 } } = await chrome.storage.local.get(['aiSessionStats']);
  const callsEl = document.getElementById('stat-api-calls');
  const hitsEl = document.getElementById('stat-cache-hits');
  if (callsEl) callsEl.textContent = aiSessionStats.apiCalls;
  if (hitsEl) hitsEl.textContent = aiSessionStats.cacheHits;
}

// ── Key display helpers ───────────────────────────────────────────────────────

function updateKeyPlaceholder(fieldId, encryptedValue) {
  const field = document.getElementById(fieldId);
  if (!field) return;
  field.placeholder = encryptedValue ? '••••••••••••••••••••' : 'Enter API key…';
  field.value = '';
}

function setupKeyToggle(fieldId, btnId) {
  const btn = document.getElementById(btnId);
  const field = document.getElementById(fieldId);
  if (!btn || !field) return;
  btn.addEventListener('click', () => {
    field.type = field.type === 'password' ? 'text' : 'password';
    btn.textContent = field.type === 'password' ? 'Show' : 'Hide';
  });
}

// ── Event wiring (called from popup.js) ──────────────────────────────────────

function setupAISettingsEvents() {
  // AI enable toggle
  document.getElementById('aiEnabled')?.addEventListener('change', async e => {
    toggleAIConfigSection(e.target.checked);
    await saveAISettings();
  });

  // Provider radio buttons
  document.querySelectorAll('input[name="aiProvider"]').forEach(radio => {
    radio.addEventListener('change', async () => {
      showProviderPanel(radio.value);
      await saveAISettings();
    });
  });

  // Test + Load model buttons
  document.getElementById('testOllamaBtn')?.addEventListener('click', async () => {
    await loadOllamaModels();
    await testProviderConnection('ollama');
    await saveAISettings();
  });
  document.getElementById('testOpenaiBtn')?.addEventListener('click', async () => {
    await loadOpenAIModels();
    await testProviderConnection('openai');
  });
  document.getElementById('testGeminiBtn')?.addEventListener('click', async () => {
    await loadGeminiModels();
    await testProviderConnection('gemini');
  });
  document.getElementById('testAnthropicBtn')?.addEventListener('click', async () => {
    await testProviderConnection('anthropic');
  });
  document.getElementById('testCustomBtn')?.addEventListener('click', async () => {
    await saveAISettings();
    await loadCustomModels();
    await testProviderConnection('custom');
  });

  // Custom preset → prefill base URL
  document.getElementById('customPreset')?.addEventListener('change', async e => {
    const url = CUSTOM_PRESET_URLS[e.target.value];
    if (url) setVal('customBaseURL', url);
    await saveAISettings();
  });

  // Copy scoring setup to all tasks
  document.getElementById('copy-scoring-to-all')?.addEventListener('click', async () => {
    const p = document.getElementById('taskProvider-scoring')?.value || '';
    const m = document.getElementById('taskModel-scoring')?.value || '';
    for (const t of TASK_IDS) {
      const ps = document.getElementById(`taskProvider-${t}`);
      const ms = document.getElementById(`taskModel-${t}`);
      if (ps) ps.value = p;
      if (ms) ms.value = m;
    }
    await saveAISettings();
  });

  // Prompt reset buttons
  for (const p of PROMPT_IDS) {
    document.getElementById(`reset-prompt-${p}`)?.addEventListener('click', async () => {
      const el = document.getElementById(`prompt-${p}`);
      if (el) el.value = '';
      await saveAISettings();
      const statusEl = document.getElementById(`prompt-${p}-status`);
      if (statusEl) { statusEl.textContent = 'Reset to built-in'; statusEl.className = 'provider-status ok'; }
    });
  }

  // Key show/hide toggles
  setupKeyToggle('openaiKey', 'toggleOpenaiKey');
  setupKeyToggle('anthropicKey', 'toggleAnthropicKey');
  setupKeyToggle('geminiKey', 'toggleGeminiKey');
  setupKeyToggle('customKey', 'toggleCustomKey');

  // Auto-save on field changes
  ['ollamaEndpoint', 'ollamaModel', 'openaiModel', 'anthropicModel', 'geminiModel',
   'customPreset', 'customBaseURL', 'customModel',
   'scoreThreshold', 'generateCoverLetter', 'sendResumeToAI', 'rememberManualEdits'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', saveAISettings);
  });
  for (const t of TASK_IDS) {
    document.getElementById(`taskProvider-${t}`)?.addEventListener('change', saveAISettings);
    document.getElementById(`taskModel-${t}`)?.addEventListener('change', saveAISettings);
  }
  for (const p of PROMPT_IDS) {
    document.getElementById(`prompt-${p}`)?.addEventListener('blur', saveAISettings);
  }
  ['openaiKey', 'anthropicKey', 'geminiKey', 'customKey'].forEach(id => {
    document.getElementById(id)?.addEventListener('blur', saveAISettings);
  });
  document.querySelectorAll('input[name="belowThreshold"]').forEach(r => {
    r.addEventListener('change', saveAISettings);
  });
}

// ── Utilities ─────────────────────────────────────────────────────────────────

function setVal(id, val) { const el = document.getElementById(id); if (el) el.value = val; }
function getVal(id) { return document.getElementById(id)?.value?.trim() || ''; }
function setChecked(id, val) { const el = document.getElementById(id); if (el) el.checked = !!val; }
function isChecked(id) { return !!document.getElementById(id)?.checked; }
function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
