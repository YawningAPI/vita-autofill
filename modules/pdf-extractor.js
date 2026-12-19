// PDF/DOCX text extraction — runs in popup context at upload time.
// Requires vendor/pdf.min.js to be present for PDF support.
// DOCX extraction uses a lightweight zip-parse approach (no mammoth.js needed).

// Extract text from a File object. Returns { text, status }
async function extractResumeText(file) {
  if (file.type === 'application/pdf') {
    return extractPDF(file);
  }
  if (
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    file.name.endsWith('.docx')
  ) {
    return extractDOCX(file);
  }
  // Plain .doc: no reliable client-side extraction — mark failed
  return { text: '', status: 'failed', reason: 'DOC format not supported for AI scoring. Use PDF or DOCX.' };
}

// ── PDF ───────────────────────────────────────────────────────────────────────

async function extractPDF(file) {
  try {
    // pdf.js must be loaded as a vendor script in popup.html before this runs
    if (typeof pdfjsLib === 'undefined') {
      return { text: '', status: 'failed', reason: 'pdf.js not loaded. See vendor/README.md.' };
    }

    pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdf.worker.min.js');

    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

    let fullText = '';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items.map(item => item.str).join(' ');
      fullText += pageText + '\n';
    }

    const text = fullText.trim();
    if (text.length < 50) {
      return { text: '', status: 'failed', reason: 'PDF appears to be image-based (scanned). AI scoring requires text-based PDF.' };
    }
    return { text, status: 'success' };
  } catch (e) {
    return { text: '', status: 'failed', reason: `PDF extraction error: ${e.message}` };
  }
}

// ── DOCX (lightweight zip parse) ──────────────────────────────────────────────

async function extractDOCX(file) {
  try {
    const arrayBuffer = await file.arrayBuffer();
    // DOCX is a ZIP. We look for word/document.xml inside it.
    const text = await parseDOCXBuffer(arrayBuffer);
    if (!text || text.length < 50) {
      return { text: '', status: 'failed', reason: 'Could not extract text from DOCX.' };
    }
    return { text: text.trim(), status: 'success' };
  } catch (e) {
    return { text: '', status: 'failed', reason: `DOCX extraction error: ${e.message}` };
  }
}

async function parseDOCXBuffer(buffer) {
  // Minimal ZIP parser — finds word/document.xml by scanning for its local file header
  const bytes = new Uint8Array(buffer);
  const target = stringToBytes('word/document.xml');
  let xmlStart = -1;

  for (let i = 0; i < bytes.length - 30; i++) {
    // ZIP local file header signature: 0x50 0x4B 0x03 0x04
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4B && bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) {
      const fileNameLen = bytes[i + 26] | (bytes[i + 27] << 8);
      const extraLen = bytes[i + 28] | (bytes[i + 29] << 8);
      const fileNameStart = i + 30;
      const fileNameBytes = bytes.slice(fileNameStart, fileNameStart + fileNameLen);
      const fileName = new TextDecoder().decode(fileNameBytes);
      if (fileName === 'word/document.xml') {
        xmlStart = fileNameStart + fileNameLen + extraLen;
        break;
      }
    }
  }

  if (xmlStart === -1) return '';

  // Read until next local file header or end
  let xmlEnd = bytes.length;
  for (let i = xmlStart + 4; i < bytes.length - 4; i++) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4B && bytes[i + 2] === 0x03 && bytes[i + 3] === 0x04) {
      xmlEnd = i;
      break;
    }
  }

  // Try to decompress (DOCX uses DEFLATE). For simplicity, attempt raw decode first.
  let xmlBytes = bytes.slice(xmlStart, xmlEnd);
  let xmlStr = '';

  // Check compression method (byte 8-9 of local header — we already moved past it)
  // Re-read compression method from the header we found
  const compressionMethod = bytes[xmlStart - (bytes[xmlStart - 26] | (bytes[xmlStart - 25] << 8)) - (bytes[xmlStart - 28] | (bytes[xmlStart - 27] << 8)) - 4 - 26 + 8] ?? 8;

  try {
    // Use DecompressionStream (available in Chrome 80+)
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(xmlBytes);
    writer.close();
    const reader = ds.readable.getReader();
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    const decompressed = new Uint8Array(chunks.reduce((acc, c) => acc + c.length, 0));
    let offset = 0;
    for (const chunk of chunks) { decompressed.set(chunk, offset); offset += chunk.length; }
    xmlStr = new TextDecoder().decode(decompressed);
  } catch (e) {
    // If decompression fails, try treating as uncompressed
    xmlStr = new TextDecoder('utf-8', { fatal: false }).decode(xmlBytes);
  }

  // Strip XML tags and decode entities
  return xmlStr
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<w:p[ >][^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stringToBytes(str) {
  return new TextEncoder().encode(str);
}
