// AES-GCM encryption for API keys using Web Crypto API.
// Key is derived from the extension's runtime ID — unique per installation,
// not accessible from outside the extension context.

const SALT = new TextEncoder().encode('vita-salt-v1');
const KEY_ITERATIONS = 100000;

// Pre-rebrand (v3.x) derivation inputs — kept permanently so API keys saved
// under the old brand still decrypt. New saves always use SALT above.
const OLD_SALT = new TextEncoder().encode('autoapplymax-salt-v1');
const OLD_TAG = '_AAM_2026';

async function _deriveKey(salt, tag) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(chrome.runtime.id + (tag || '_VITA_2026')),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt || SALT, iterations: KEY_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptApiKey(plaintext) {
  if (!plaintext) return '';
  try {
    const key = await _deriveKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plaintext);
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
    // Combine iv (12 bytes) + ciphertext and base64-encode
    const combined = new Uint8Array(12 + ciphertext.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(ciphertext), 12);
    return btoa(String.fromCharCode(...combined));
  } catch (e) {
    console.error('[Vita Crypto] Encrypt failed:', e);
    return '';
  }
}

async function decryptApiKey(stored) {
  if (!stored) return '';
  const bytes = Uint8Array.from(atob(stored), c => c.charCodeAt(0));
  const iv = bytes.slice(0, 12);
  const ciphertext = bytes.slice(12);
  // New salt first, then legacy pre-rebrand salt.
  for (const [salt, tag] of [[SALT, '_VITA_2026'], [OLD_SALT, OLD_TAG]]) {
    try {
      const key = await _deriveKey(salt, tag);
      const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
      return new TextDecoder().decode(plaintext);
    } catch (e) { /* try next */ }
  }
  console.error('[Vita Crypto] Decrypt failed:', stored ? 'unreadable entry' : 'empty');
  return '';
}

// Re-encrypt any entries still under the legacy salt. Idempotent.
async function migrateCryptoSalt() {
  try {
    const { apiKeys = {} } = await chrome.storage.local.get(['apiKeys']);
    let changed = false;
    for (const [provider, encrypted] of Object.entries(apiKeys)) {
      if (!encrypted) continue;
      if (await _decryptsWithNewSalt(encrypted)) continue;
      const plain = await _decryptWith(encrypted, OLD_SALT, OLD_TAG);
      if (plain) {
        apiKeys[provider] = await encryptApiKey(plain);
        changed = true;
      }
    }
    if (changed) await chrome.storage.local.set({ apiKeys });
    return changed;
  } catch (e) {
    console.error('[Vita Crypto] Salt migration failed:', e.message);
    return false;
  }
}

async function _decryptWith(stored, salt, tag) {
  try {
    const key = await _deriveKey(salt, tag);
    const bytes = Uint8Array.from(atob(stored), c => c.charCodeAt(0));
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
    return new TextDecoder().decode(plaintext);
  } catch (e) { return ''; }
}

async function _decryptsWithNewSalt(stored) {
  return !!(await _decryptWith(stored, SALT, '_VITA_2026'));
}

// Load all API keys from storage, decrypted
async function loadApiKeys() {
  const { apiKeys = {} } = await chrome.storage.local.get(['apiKeys']);
  const result = {};
  for (const [provider, encrypted] of Object.entries(apiKeys)) {
    result[provider] = await decryptApiKey(encrypted);
  }
  return result;
}

// Save a single API key (encrypts before writing)
async function saveApiKey(provider, plaintext) {
  const { apiKeys = {} } = await chrome.storage.local.get(['apiKeys']);
  apiKeys[provider] = await encryptApiKey(plaintext);
  await chrome.storage.local.set({ apiKeys });
}

// Delete a single API key
async function deleteApiKey(provider) {
  const { apiKeys = {} } = await chrome.storage.local.get(['apiKeys']);
  delete apiKeys[provider];
  await chrome.storage.local.set({ apiKeys });
}
