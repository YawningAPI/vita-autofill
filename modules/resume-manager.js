// Resume library CRUD + UI rendering for the Resumes tab.
// Runs in popup context. Depends on: pdf-extractor.js, crypto-utils.js

const MAX_RESUMES = 200; // linked folders hold one file per company; storage is unlimited
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

// ── Storage helpers ───────────────────────────────────────────────────────────

async function getResumeLibrary() {
  const { resumeLibrary = [] } = await chrome.storage.local.get(['resumeLibrary']);
  return resumeLibrary;
}

async function saveResumeLibrary(library) {
  await chrome.storage.local.set({ resumeLibrary: library });
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ── Upload ────────────────────────────────────────────────────────────────────

async function uploadResume(file) {
  const library = await getResumeLibrary();

  if (library.length >= MAX_RESUMES) {
    return { success: false, error: `Maximum ${MAX_RESUMES} resumes allowed. Delete one first.` };
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return { success: false, error: 'File too large (max 5MB).' };
  }

  const allowedTypes = [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword',
  ];
  if (!allowedTypes.includes(file.type) && !file.name.endsWith('.docx') && !file.name.endsWith('.pdf') && !file.name.endsWith('.doc')) {
    return { success: false, error: 'Invalid file type. Use PDF, DOC, or DOCX.' };
  }

  // Convert to base64
  const fileBase64 = await fileToBase64(file);

  // Extract text for AI scoring
  const { text, status, reason } = await extractResumeText(file);

  const entry = {
    id: generateId(),
    name: file.name,
    fileBase64,
    textContent: text,
    textExtractionStatus: status,
    textExtractionReason: reason || '',
    mimeType: file.type || 'application/octet-stream',
    uploadDate: Date.now(),
    fileSizeBytes: file.size,
    isDefault: library.length === 0,
    labels: [],
    source: 'manual',
  };

  library.push(entry);
  await saveResumeLibrary(library);
  return { success: true, entry };
}

async function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => resolve(e.target.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ── CRUD ──────────────────────────────────────────────────────────────────────

async function deleteResume(id) {
  let library = await getResumeLibrary();
  const wasDefault = library.find(r => r.id === id)?.isDefault;
  library = library.filter(r => r.id !== id);
  // If deleted was default, promote first remaining
  if (wasDefault && library.length > 0) library[0].isDefault = true;
  await saveResumeLibrary(library);
}

async function setDefaultResume(id) {
  const library = await getResumeLibrary();
  library.forEach(r => { r.isDefault = r.id === id; });
  await saveResumeLibrary(library);
}

async function reorderResumes(orderedIds) {
  const library = await getResumeLibrary();
  const map = Object.fromEntries(library.map(r => [r.id, r]));
  const reordered = orderedIds.map(id => map[id]).filter(Boolean);
  // Append any not in orderedIds at the end (safety)
  library.forEach(r => { if (!orderedIds.includes(r.id)) reordered.push(r); });
  await saveResumeLibrary(reordered);
}

async function getDefaultResume() {
  const library = await getResumeLibrary();
  return library.find(r => r.isDefault) || library[0] || null;
}

async function updateResumeLabels(id, labels) {
  const library = await getResumeLibrary();
  const r = library.find(r => r.id === id);
  if (r) { r.labels = labels; await saveResumeLibrary(library); }
}

function previewResume(resume) {
  if (!resume?.fileBase64) return;
  try {
    // Chrome blocks data: URL navigation — convert to blob URL instead
    const parts = resume.fileBase64.split(',');
    const mime = (parts[0].match(/data:([^;]+)/) || [])[1] || resume.mimeType || 'application/pdf';
    const binary = atob(parts[1]);
    const arr = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) arr[i] = binary.charCodeAt(i);
    const blob = new Blob([arr], { type: mime });
    const blobUrl = URL.createObjectURL(blob);
    window.open(blobUrl, '_blank');
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  } catch (e) {
    console.error('Resume preview error:', e);
  }
}

function getStorageUsageBytes(library) {
  return library.reduce((sum, r) => sum + (r.fileSizeBytes || 0), 0);
}

// ── UI Rendering ──────────────────────────────────────────────────────────────

function renderResumeList(library, { onUpload, onDelete, onSetDefault }) {
  const container = document.getElementById('resume-list');
  if (!container) return;

  const usageBytes = getStorageUsageBytes(library);
  const usageMB = (usageBytes / (1024 * 1024)).toFixed(1);
  const usageEl = document.getElementById('storageUsed');
  if (usageEl) usageEl.textContent = `${usageMB} MB`;

  if (library.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
          <polyline points="14 2 14 8 20 8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        </svg>
        <p>No resumes uploaded yet</p>
        <small>Upload your first resume to enable AI scoring</small>
      </div>`;
    return;
  }

  container.innerHTML = library.map((r) => {
    const sizeKB = Math.round(r.fileSizeBytes / 1024);
    const date = new Date(r.uploadDate).toLocaleDateString();
    const extractOk = r.textExtractionStatus === 'success';
    const extractPending = r.textExtractionStatus === 'pending';
    const labels = r.labels || [];

    const extractBadge = extractOk
      ? `<span class="badge badge-success">AI ready</span>`
      : extractPending
        ? `<span class="badge badge-info">Extracting…</span>`
        : `<span class="badge badge-warn" title="${escapeAttr(r.textExtractionReason || '')}">No text</span>`;

    const labelChips = labels.map(l =>
      `<span class="label-chip">${escapeHtml(l)}<button class="label-chip-remove" data-label="${escapeAttr(l)}" data-id="${r.id}">×</button></span>`
    ).join('');

    return `
      <div class="resume-card ${r.isDefault ? 'is-default' : ''}" data-id="${r.id}" draggable="true">
        <div style="display:flex;align-items:flex-start;gap:8px;">
          <div style="flex:1;min-width:0;">
            <div class="resume-card-name">${escapeHtml(r.name)}</div>
            <div class="resume-card-meta">${date} · ${sizeKB} KB · ${extractBadge}${r.isDefault ? ' · <strong style="color:#7c3aed;">Default</strong>' : ''}</div>
            <div class="label-chips-row" style="margin-top:5px;display:flex;flex-wrap:wrap;gap:4px;">
              ${labelChips}
              <div class="add-label-inline" data-id="${r.id}">
                <input type="text" class="label-input" placeholder="+ label" data-id="${r.id}" style="width:70px;font-size:11px;padding:2px 6px;border:1px dashed #cbd5e1;border-radius:20px;outline:none;background:transparent;">
              </div>
            </div>
          </div>
          <div class="resume-card-actions">
            <button class="btn-icon" data-action="preview" data-id="${r.id}" title="Preview">Preview</button>
            ${!r.isDefault ? `<button class="btn-icon" data-action="default" data-id="${r.id}" title="Set as default">Set default</button>` : `<span class="badge badge-success">Default</span>`}
            <button class="btn-icon danger" data-action="delete" data-id="${r.id}" title="Delete">×</button>
          </div>
        </div>
      </div>`;
  }).join('');

  // Bind action buttons
  container.querySelectorAll('[data-action]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const { action, id } = btn.dataset;
      const lib = await getResumeLibrary();
      const resume = lib.find(r => r.id === id);
      if (action === 'delete') {
        if (!confirm('Delete this resume?')) return;
        await deleteResume(id);
        await refreshResumeUI(onDelete);
      } else if (action === 'default') {
        await setDefaultResume(id);
        await refreshResumeUI(onSetDefault);
      } else if (action === 'preview') {
        if (resume) previewResume(resume);
      }
    });
  });

  // Remove label chips
  container.querySelectorAll('.label-chip-remove').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const { id, label } = btn.dataset;
      const lib = await getResumeLibrary();
      const resume = lib.find(r => r.id === id);
      if (resume) {
        resume.labels = (resume.labels || []).filter(l => l !== label);
        await saveResumeLibrary(lib);
        await refreshResumeUI(null);
      }
    });
  });

  // Add label on Enter
  container.querySelectorAll('.label-input').forEach(input => {
    input.addEventListener('keydown', async e => {
      if (e.key !== 'Enter') return;
      const label = input.value.trim();
      if (!label) return;
      const id = input.dataset.id;
      const lib = await getResumeLibrary();
      const resume = lib.find(r => r.id === id);
      if (resume) {
        if (!(resume.labels || []).includes(label)) {
          resume.labels = [...(resume.labels || []), label];
          await saveResumeLibrary(lib);
          await refreshResumeUI(null);
        }
      }
    });
  });

  // Drag-to-reorder
  setupDragReorder(container);
}

function setupDragReorder(container) {
  let dragSrcId = null;
  container.querySelectorAll('.resume-card').forEach(card => {
    card.addEventListener('dragstart', e => {
      dragSrcId = card.dataset.id;
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
    card.addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    });
    card.addEventListener('drop', async e => {
      e.preventDefault();
      if (dragSrcId === card.dataset.id) return;
      const cards = [...container.querySelectorAll('.resume-card')];
      const srcIdx = cards.findIndex(c => c.dataset.id === dragSrcId);
      const dstIdx = cards.findIndex(c => c.dataset.id === card.dataset.id);
      const orderedIds = cards.map(c => c.dataset.id);
      orderedIds.splice(srcIdx, 1);
      orderedIds.splice(dstIdx, 0, dragSrcId);
      await reorderResumes(orderedIds);
      const lib = await getResumeLibrary();
      renderResumeList(lib, {});
    });
  });
}

async function refreshResumeUI(callback) {
  const lib = await getResumeLibrary();
  renderResumeList(lib, {});
  updateActiveResumeIndicator(lib);
  if (callback) callback(lib);
}

function updateActiveResumeIndicator(library) {
  const def = library.find(r => r.isDefault) || library[0];
  const el = document.getElementById('activeResumeName');
  if (!el) return;
  el.textContent = def ? def.name : 'No resume uploaded';
}

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

function escapeAttr(str) {
  return str.replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
}

// ── Popup initialization ──────────────────────────────────────────────────────

async function initResumeManager() {
  const library = await getResumeLibrary();
  renderResumeList(library, { onDelete: null, onSetDefault: null });

  const fileInput = document.getElementById('resume-file-input');
  const uploadBtn = document.getElementById('resume-upload-btn');
  const dropZone = document.getElementById('resume-drop-zone');

  if (!fileInput || !uploadBtn || !dropZone) return;

  uploadBtn.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', async e => {
    const files = Array.from(e.target.files || []);
    for (const file of files) await handleFileUpload(file);
    fileInput.value = '';
  });

  dropZone.addEventListener('dragover', e => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
  dropZone.addEventListener('drop', async e => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
    const files = Array.from(e.dataTransfer.files || []);
    for (const file of files) await handleFileUpload(file);
  });
}

async function handleFileUpload(file) {
  const result = await uploadResume(file);
  if (!result.success) {
    if (typeof showToast === 'function') showToast(result.error, 'error');
    else alert(result.error);
    return;
  }
  const lib = await getResumeLibrary();
  renderResumeList(lib, { onDelete: null, onSetDefault: null });
  if (typeof updateActiveResumeIndicator === 'function') updateActiveResumeIndicator();
  if (typeof showToast === 'function') showToast(`${file.name} uploaded successfully`, 'success');
}

// ── Cover letter file library ─────────────────────────────────────────────
// Parallel to the resume library: user-batch-generated cover letters stored
// as files (PDF/DOC/DOCX) so each application can upload its own CL file
// alongside its custom CV. Text is extracted for textarea fallback.

async function getCoverLetterLibrary() {
  const { coverLetterLibrary = [] } = await chrome.storage.local.get(['coverLetterLibrary']);
  return coverLetterLibrary;
}

async function saveCoverLetterLibrary(library) {
  await chrome.storage.local.set({ coverLetterLibrary: library });
}

async function uploadCoverLetter(file) {
  const library = await getCoverLetterLibrary();

  if (library.length >= MAX_RESUMES) {
    return { success: false, error: `Maximum ${MAX_RESUMES} cover letters allowed. Delete one first.` };
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return { success: false, error: 'File too large (max 5MB).' };
  }

  const allowedTypes = [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword',
  ];
  if (!allowedTypes.includes(file.type) && !file.name.endsWith('.docx') && !file.name.endsWith('.pdf') && !file.name.endsWith('.doc')) {
    return { success: false, error: 'Invalid file type. Use PDF, DOC, or DOCX.' };
  }

  const fileBase64 = await fileToBase64(file);
  const { text, status, reason } = await extractResumeText(file);

  const entry = {
    id: generateId(),
    name: file.name,
    fileBase64,
    textContent: text,
    textExtractionStatus: status,
    textExtractionReason: reason || '',
    mimeType: file.type || 'application/octet-stream',
    uploadDate: Date.now(),
    fileSizeBytes: file.size,
    isDefault: library.length === 0,
    source: 'manual',
  };

  library.push(entry);
  await saveCoverLetterLibrary(library);
  return { success: true, entry };
}

async function deleteCoverLetter(id) {
  let library = await getCoverLetterLibrary();
  const wasDefault = library.find(r => r.id === id)?.isDefault;
  library = library.filter(r => r.id !== id);
  if (wasDefault && library.length > 0) library[0].isDefault = true;
  await saveCoverLetterLibrary(library);
}

async function setDefaultCoverLetter(id) {
  const library = await getCoverLetterLibrary();
  library.forEach(r => { r.isDefault = r.id === id; });
  await saveCoverLetterLibrary(library);
}

async function getDefaultCoverLetter() {
  const library = await getCoverLetterLibrary();
  return library.find(r => r.isDefault) || library[0] || null;
}
