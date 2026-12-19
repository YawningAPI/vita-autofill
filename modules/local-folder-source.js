// Vita — local folder source: filename matching + folder-link persistence.
// Shared module: pure matcher runs in content script; picker/IDB helpers run
// in extension pages (fullpage). No imports; safe to inject anywhere.
//
// Browser constraint (File System Access API): showDirectoryPicker() cannot
// take an arbitrary path string. `startIn` accepts only a FileSystemHandle or
// a well-known dir ("desktop","documents","downloads","music","pictures",
// "videos"). The `id` option lets Chrome re-open the picker at the last
// location for that id. So the user's saved path STRING is kept as a display
// label + startIn hint; the real re-entry is the persisted directory handle
// (IndexedDB) + stable picker id.

(function () {
  if (window.__vitaLocalFolder) return;
  window.__vitaLocalFolder = true;

  var PICKER_IDS = { cv_base: 'vita-cv-base-folder', cv_custom: 'vita-cv-custom-folder', cv: 'vita-cv-folder', cl: 'vita-cl-folder' };
  var WELL_KNOWN = ['desktop', 'documents', 'downloads', 'music', 'pictures', 'videos'];
  var CORP_SUFFIX = /\b(inc|llc|ltd|gmbh|corp|corporation|company|co|technologies|technology|labs|group|plc|pty|sas|bv)\b\.?/gi;
  var NOISE = /\b(sr|senior|jr|junior|i{1,3}|iv|staff|principal|lead|resume|cv|curriculum|cover|letter|motivation|application|final|v\d+|20\d\d|new|updated)\b/gi;
  var DOC_EXT = /\.(pdf|docx?)$/i;

  function norm(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[_+]+/g, ' ')
      .replace(/[^\p{L}\p{N}\s.-]/gu, ' ')
      .replace(CORP_SUFFIX, ' ')
      .replace(NOISE, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function tokens(s) {
    return norm(s).split(' ').filter(function (t) { return t.length > 1; });
  }

  // Edit distance with adjacent transpositions (OSA), capped: returns cap+1
  // as soon as the distance exceeds cap.
  function editDistance(a, b, cap) {
    if (Math.abs(a.length - b.length) > cap) return cap + 1;
    var prev2 = null, prev = [];
    for (var j = 0; j <= b.length; j++) prev[j] = j;
    for (var i = 1; i <= a.length; i++) {
      var cur = [i];
      var rowMin = i;
      for (var k = 1; k <= b.length; k++) {
        cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
        if (prev2 && k > 1 && a[i - 1] === b[k - 2] && a[i - 2] === b[k - 1]) {
          cur[k] = Math.min(cur[k], prev2[k - 2] + 1);
        }
        if (cur[k] < rowMin) rowMin = cur[k];
      }
      if (rowMin > cap) return cap + 1;
      prev2 = prev;
      prev = cur;
    }
    return prev[b.length];
  }

  // Fuzzy token hit: exact, prefix of 4+ chars ("develop" / "developer"), or a
  // small typo ("googel" / "google"). Tokens under 4 chars must match exactly.
  function fuzzyHas(set, t) {
    if (set.has(t)) return true;
    if (t.length < 4) return false;
    var cap = t.length >= 8 ? 2 : 1;
    var hit = false;
    set.forEach(function (f) {
      if (hit || f.length < 4) return;
      if (f.indexOf(t) === 0 || t.indexOf(f) === 0) { hit = true; return; }
      if (editDistance(f, t, cap) <= cap) hit = true;
    });
    return hit;
  }

  // Score one filename against company + title. Company match dominates.
  function scoreFile(company, title, fileName) {
    var base = String(fileName || '').replace(DOC_EXT, '');
    var fToks = new Set(tokens(base));
    if (fToks.size === 0) return 0;
    var cToks = tokens(company);
    var tToks = tokens(title);
    var cHit = 0, tHit = 0;
    cToks.forEach(function (t) { if (fuzzyHas(fToks, t)) cHit++; });
    tToks.forEach(function (t) { if (fuzzyHas(fToks, t)) tHit++; });
    // Compact company name (e.g. "acmeinc") also matches.
    var compact = norm(company).replace(/\s+/g, '');
    var flatFile = norm(base).replace(/\s+/g, '');
    var compactHit = compact.length > 2 && flatFile.indexOf(compact) !== -1;
    if (cToks.length > 0 && cHit === 0 && !compactHit) return 0; // company gate
    var cScore = cToks.length ? (cHit / cToks.length) : 0.3;
    var tScore = tToks.length ? (tHit / Math.min(tToks.length, 4)) : 0;
    var score = Math.round((compactHit ? 55 : cScore * 60) + Math.min(40, tScore * 40));
    return Math.min(100, score);
  }

  // files: [{id, name}]. Returns {id, name, score} or null.
  function matchLocalDoc(company, title, files, minScore) {
    var list = Array.isArray(files) ? files : [];
    if (!list.length) return null;
    var cutoff = (minScore == null) ? 40 : minScore;
    var best = null;
    for (var i = 0; i < list.length; i++) {
      var s = scoreFile(company, title, list[i].name);
      if (s >= cutoff && (!best || s > best.score)) {
        best = { id: list[i].id, name: list[i].name, score: s };
      }
    }
    return best;
  }

  // ── User-configured filename templates ──────────────────────────────────
  // Any number of templates (one per line, or an array). Each is either:
  //   1. Placeholder style: "{company}_{role}.pdf", "Resume - {company}*".
  //      {company} must contain the page's company; {role} / {title} /
  //      {position} must share a word with the job title; any other {name}
  //      or * matches anything. Without an extension, any .pdf/.doc/.docx fits.
  //   2. Regex: "/.../flags" or a pattern with (?<company>…) / (?<role>…).
  // A file's score is the best of: every template it fits, and the fuzzy
  // name score — so files that follow none of the templates still match.
  var ROLE_KEYS = { role: 1, title: 1, position: 1 };

  function splitPatterns(patterns) {
    var list = Array.isArray(patterns) ? patterns : String(patterns || '').split(/\r?\n/);
    return list.map(function (p) { return String(p || '').trim(); }).filter(Boolean);
  }

  function compilePattern(pattern) {
    var p = String(pattern || '').trim();
    if (!p) return null;
    var raw = p.match(/^\/.*\/[gimsuy]*$/);
    if (raw) {
      try {
        return { source: p, regex: new RegExp(p.slice(1, p.lastIndexOf('/')), p.slice(p.lastIndexOf('/') + 1)), placeholders: null };
      } catch (e) { return null; }
    }
    if (/\(\?<[a-zA-Z]\w*>/.test(p)) {
      try { return { source: p, regex: new RegExp(p, 'i'), placeholders: null }; } catch (e) { return null; }
    }
    var placeholders = [];
    var reStr = '';
    var last = 0;
    var m;
    var TOKEN = /\{([a-zA-Z0-9_-]+)\}|\*/g;
    while ((m = TOKEN.exec(p)) !== null) {
      reStr += escapeRegex(p.slice(last, m.index));
      if (m[1]) { reStr += '(.+?)'; placeholders.push(m[1].toLowerCase()); }
      else reStr += '.*?';
      last = m.index + m[0].length;
    }
    reStr += escapeRegex(p.slice(last));
    if (!DOC_EXT.test(p)) reStr += '\\.(?:pdf|docx?)';
    try {
      return { source: p, regex: new RegExp('^' + reStr + '$', 'i'), placeholders: placeholders };
    } catch (e) { return null; }
  }

  function escapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // String match helper: true when every token of `expected` appears in `actual`.
  function containsAllTokens(expected, actual) {
    var a = norm(actual).replace(/\s+/g, ' ');
    var aToks = new Set(tokens(actual));
    var toks = tokens(expected);
    if (toks.length === 0) return false;
    for (var i = 0; i < toks.length; i++) {
      if (a.indexOf(toks[i]) === -1 && !fuzzyHas(aToks, toks[i])) return false;
    }
    return true;
  }

  // True when at least one token of `expected` appears in `actual`.
  function containsAnyToken(expected, actual) {
    var toks = tokens(expected);
    if (toks.length === 0) return true;
    var aToks = new Set(tokens(actual));
    for (var i = 0; i < toks.length; i++) {
      if (fuzzyHas(aToks, toks[i])) return true;
    }
    return false;
  }

  // Score one file name against one compiled template. 100 when the company
  // part checks out (and the role part, if the template has one); 60 for a
  // role-only template; 0 when it doesn't fit or checks nothing.
  function scoreTemplate(c, fileName, company, title) {
    var fn = String(fileName || '');
    var mm = fn.match(c.regex);
    if (!mm && fn.includes('/')) {
      var leaf = fn.split('/').pop();
      mm = String(leaf || '').match(c.regex);
    }
    if (!mm) return 0;
    var hasCompany = false, hasRole = false;
    var check = function (kind, val) {
      if (kind === 'company') {
        hasCompany = true;
        return containsAllTokens(company, val);
      }
      if (ROLE_KEYS[kind]) {
        hasRole = true;
        return containsAnyToken(title, val);
      }
      return true;
    };
    if (c.placeholders) {
      for (var g = 0; g < c.placeholders.length; g++) {
        if (!check(c.placeholders[g], mm[g + 1] || '')) return 0;
      }
    } else if (mm.groups) {
      for (var k in mm.groups) {
        if (mm.groups[k] != null && !check(k.toLowerCase(), mm.groups[k])) return 0;
      }
    }
    if (hasCompany) return 100;
    if (hasRole) return 60;
    return 0;
  }

  // Best file for company + title across all templates + fuzzy fallback.
  // Returns { id, name, score, rule } (rule = template text or "fuzzy") or null.
  function matchWithPattern(patterns, company, title, files, minScore) {
    var cutoff = (minScore == null) ? 40 : minScore;
    var ranked = rankWithPattern(patterns, company, title, files, 1, cutoff);
    return ranked.length ? ranked[0] : null;
  }

  // All files scored for company + title, best first: [{ id, name, score, rule }].
  // n caps the list; minScore (default 1) drops non-matches. Ties keep file order.
  function rankWithPattern(patterns, company, title, files, n, minScore) {
    var list = Array.isArray(files) ? files : [];
    if (!list.length) return [];
    var cutoff = (minScore == null) ? 1 : minScore;
    var compiled = splitPatterns(patterns).map(compilePattern).filter(Boolean);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var name = list[i].name;
      var score = scoreFile(company, title, name);
      var rule = 'fuzzy';
      for (var j = 0; j < compiled.length; j++) {
        var t = scoreTemplate(compiled[j], name, company, title);
        if (t > score) { score = t; rule = compiled[j].source; }
      }
      if (score >= cutoff) out.push({ id: list[i].id, name: name, score: score, rule: rule, _i: i });
    }
    out.sort(function (a, b) { return (b.score - a.score) || (a._i - b._i); });
    out.forEach(function (o) { delete o._i; });
    return n ? out.slice(0, n) : out;
  }

  // Map a saved path-string label to a well-known startIn dir (fallback hint).
  function startInFromLabel(pathLabel) {
    var s = String(pathLabel || '').toLowerCase();
    for (var i = 0; i < WELL_KNOWN.length; i++) {
      if (s.indexOf(WELL_KNOWN[i]) !== -1) return WELL_KNOWN[i];
    }
    return 'documents';
  }

  function isDocFile(name) {
    return DOC_EXT.test(String(name || ''));
  }

  // ── Extension-page only: picker + IndexedDB handle store ────────────────
  var DB_NAME = 'vita-fs-handles';
  var STORE = 'handles';

  function idb() {
    return new Promise(function (resolve, reject) {
      try {
        var req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = function () { req.result.createObjectStore(STORE); };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error); };
      } catch (e) { reject(e); }
    });
  }

  async function saveDirHandle(kind, handle) {
    var db = await idb();
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(handle, kind);
      tx.oncomplete = resolve;
      tx.onerror = function () { reject(tx.error); };
    });
  }

  async function loadDirHandle(kind) {
    try {
      var db = await idb();
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readonly');
        var req = tx.objectStore(STORE).get(kind);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    } catch (e) { return null; }
  }

  // interactive=false only checks: requestPermission needs a user gesture, so
  // background syncs (popup open, page load) must not prompt.
  async function ensurePermission(handle, interactive) {
    if (!handle) return false;
    try {
      var q = await handle.queryPermission({ mode: 'read' });
      if (q === 'granted') return true;
      if (interactive === false) return false;
      var r = await handle.requestPermission({ mode: 'read' });
      return r === 'granted';
    } catch (e) { return false; }
  }

  // One-click (re)link: opens picker at last location for our stable id,
  // or at the saved handle / well-known dir derived from the path label.
  async function linkFolder(kind, pathLabel) {
    if (typeof window.showDirectoryPicker !== 'function') {
      return { success: false, error: 'Directory picker not supported in this browser.' };
    }
    var pickerId = PICKER_IDS[kind] || ('vita-' + kind);
    var savedHandle = await loadDirHandle(kind);
    var opts = { id: pickerId, mode: 'read' };
    if (savedHandle) {
      opts.startIn = savedHandle;
    } else if (pathLabel) {
      opts.startIn = startInFromLabel(pathLabel);
    }
    var handle;
    try {
      handle = await window.showDirectoryPicker(opts);
    } catch (e) {
      return { success: false, error: e && e.name === 'AbortError' ? 'Picker cancelled.' : String((e && e.message) || e) };
    }
    var ok = await ensurePermission(handle);
    if (!ok) return { success: false, error: 'Folder permission denied.' };
    await saveDirHandle(kind, handle);
    var index = await indexFolder(handle);
    return { success: true, handle: handle, files: index.files, folderName: handle.name };
  }

  var MAX_SCAN_DEPTH = 8; // don't descend into folders nested deeper than this
  var MAX_FILES = 300; // safety cap on how many docs a single scan collects

  // Recursive scan: walks subdirectories of `dirHandle` (depth-first via the
  // async iterator), collecting PDF/Word files. `prefix` is the '/'-joined
  // relative path of dirHandle itself ("" at the linked root).
  async function scanDir(dirHandle, prefix, depth, files) {
    if (depth > MAX_SCAN_DEPTH || !files || files.length >= MAX_FILES) return;
    for await (var entry of dirHandle.values()) {
      if (entry.name && entry.name.startsWith('.')) continue;
      var rel = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.kind === 'directory' || entry.isDirectory) {
        await scanDir(entry, rel, depth + 1, files);
      } else if ((entry.kind === 'file' || entry.isFile) && isDocFile(entry.name)) {
        if (files.length >= MAX_FILES) break;
        var f = await entry.getFile();
        files.push({ name: rel, lastModified: f.lastModified, size: f.size });
      }
    }
  }

  async function indexFolder(handle) {
    var files = [];
    try {
      await scanDir(handle, '', 0, files);
    } catch (e) { return { files: files, error: String((e && e.message) || e) }; }
    files.sort(function (a, b) { return (b.lastModified || 0) - (a.lastModified || 0); });
    return { files: files };
  }

  // Resolve a '/'-joined relative path (e.g. "2024/acme.pdf") inside a linked
  // folder handle to a file or directory handle, walking one segment at a time.
  // Returns { kind, handle } or null when any segment is missing.
  async function resolveHandle(dirHandle, path) {
    var segs = String(path || '').split('/').filter(function (s) { return s && s !== '.'; });
    var cur = dirHandle;
    var kind = 'directory';
    for (var i = 0; i < segs.length; i++) {
      var sub = segs[i];
      var found = null;
      try { found = { kind: 'file', handle: await cur.getFileHandle(sub, { create: false }) }; } catch (e) {}
      if (!found) {
        try { found = { kind: 'directory', handle: await cur.getDirectoryHandle(sub, { create: false }) }; } catch (e) {}
      }
      if (!found) return null;
      cur = found.handle;
      kind = found.kind;
    }
    return { kind: kind, handle: cur };
  }

  // Read one file's bytes from a linked folder (for import into library).
  async function readFolderFile(kind, fileName) {
    var handle = await loadDirHandle(kind);
    if (!handle && (kind === 'cv' || kind === 'cv_base' || kind === 'cv_custom')) {
      handle = await loadDirHandle('cv_custom') || await loadDirHandle('cv_base') || await loadDirHandle('cv');
    }
    if (!handle) return { success: false, error: 'Folder not linked yet.' };
    var ok = await ensurePermission(handle);
    if (!ok) return { success: false, error: 'Folder permission lapsed — re-link required.' };
    try {
      var resolved = await resolveHandle(handle, fileName);
      if (!resolved) {
        var altKinds = ['cv_custom', 'cv_base', 'cv'].filter(function (k) { return k !== kind; });
        for (var a = 0; a < altKinds.length; a++) {
          var altHandle = await loadDirHandle(altKinds[a]);
          if (altHandle) {
            var altRes = await resolveHandle(altHandle, fileName);
            if (altRes && altRes.kind === 'file') {
              var fAlt = await altRes.handle.getFile();
              return { success: true, file: fAlt };
            }
          }
        }
        return { success: false, error: 'File not found in linked folder.' };
      }
      var f = await resolved.handle.getFile();
      return { success: true, file: f };
    } catch (e) {
      return { success: false, error: String((e && e.message) || e) };
    }
  }

  async function unlinkFolder(kind) {
    try {
      var db = await idb();
      await new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(kind);
        tx.oncomplete = resolve;
        tx.onerror = function () { reject(tx.error); };
      });
      var idxKey = kind === 'cv_base' ? 'cvBaseFolderIndex'
        : kind === 'cv_custom' ? 'cvCustomFolderIndex'
        : kind === 'cl' ? 'clFolderIndex' : 'cvFolderIndex';
      var libKey = kind === 'cl' ? 'coverLetterLibrary' : 'resumeLibrary';
      await chrome.storage.local.remove([idxKey]);
      var store = await chrome.storage.local.get([libKey]);
      var lib = store[libKey] || [];
      var kept = lib.filter(function (r) {
        if (r.source !== 'folder') return true;
        if (r.folderKind && r.folderKind === kind) return false;
        if (!r.folderKind && kind === 'cv') return false;
        return true;
      });
      await chrome.storage.local.set({ [libKey]: kept });
      return true;
    } catch (e) {
      return false;
    }
  }

  // Mirror linked folders into the resume / cover-letter libraries: import new
  // files, drop folder-imported entries whose file is gone. Manual uploads are
  // never touched. `uploaders` = { cv: uploadResume, cl: uploadCoverLetter }
  // (resume-manager.js, extension pages only). Returns per-kind counts.
  async function syncLinkedFolders(uploaders, opts) {
    var interactive = !!(opts && opts.interactive);
    var out = {};
    var kinds = ['cv_base', 'cv_custom', 'cl'];
    try {
      var baseH = await loadDirHandle('cv_base');
      var customH = await loadDirHandle('cv_custom');
      var legH = await loadDirHandle('cv');
      if (legH && !baseH && !customH) {
        kinds.push('cv');
      }
    } catch (e) {}

    for (var k = 0; k < kinds.length; k++) {
      var kind = kinds[k];
      var res = { linked: false, permitted: false, folderName: '', files: 0, added: 0, removed: 0 };
      out[kind] = res;
      try {
        var handle = await loadDirHandle(kind);
        if (!handle) continue;
        res.linked = true;
        res.folderName = handle.name;
        if (!(await ensurePermission(handle, interactive))) continue;
        res.permitted = true;
        var idx = await indexFolder(handle);
        var files = idx.files || [];
        res.files = files.length;
        var idxKey = kind === 'cv_base' ? 'cvBaseFolderIndex'
          : kind === 'cv_custom' ? 'cvCustomFolderIndex'
          : kind === 'cl' ? 'clFolderIndex' : 'cvFolderIndex';
        var libKey = kind === 'cl' ? 'coverLetterLibrary' : 'resumeLibrary';
        await chrome.storage.local.set({ [idxKey]: files });

        var present = new Set(files.map(function (f) { return f.name; }));
        var store = await chrome.storage.local.get([libKey]);
        var lib = store[libKey] || [];

        // Entries imported before source tagging existed: claim them if the
        // folder still has that file.
        var retagged = 0;
        lib.forEach(function (r) {
          if (!r.source && present.has(r.name)) { r.source = 'folder'; r.folderKind = kind; retagged++; }
        });
        var kept = lib.filter(function (r) {
          if (r.source !== 'folder') return true;
          if (r.folderKind && r.folderKind !== kind) return true;
          if (!r.folderKind && kind !== 'cv' && (kinds.indexOf('cv_base') !== -1 || kinds.indexOf('cv_custom') !== -1)) {
            if (present.has(r.name)) {
              r.folderKind = kind;
              retagged++;
              return true;
            }
            return true;
          }
          return present.has(r.name);
        });
        res.removed = lib.length - kept.length;
        if (res.removed || retagged) {
          if (kept.length && !kept.some(function (r) { return r.isDefault; })) kept[0].isDefault = true;
          await chrome.storage.local.set({ [libKey]: kept });
        }

        var upload = uploaders && (kind === 'cl' ? uploaders.cl : uploaders.cv);
        if (typeof upload !== 'function') continue;
        var known = new Set(kept.filter(function (r) {
          return r.folderKind === kind || (!r.folderKind && kind === 'cv');
        }).map(function (r) { return r.name; }));
        var fresh = files.filter(function (f) { return !known.has(f.name); }).slice(0, 50);
        var newIds = [];
        for (var i = 0; i < fresh.length; i++) {
          try {
            var resolved = await resolveHandle(handle, fresh[i].name);
            if (!resolved || resolved.kind !== 'file') continue;
            var srcFile = await resolved.handle.getFile();
            // Re-name with the '/'-joined relative path so nested files keep
            // their folder context in the library entry name.
            var up = await upload(new File([srcFile], fresh[i].name, { type: srcFile.type }));
            if (up && up.success && up.entry) newIds.push(up.entry.id);
          } catch (e) {}
        }
        if (newIds.length) {
          var after = (await chrome.storage.local.get([libKey]))[libKey] || [];
          var ids = new Set(newIds);
          after.forEach(function (r) {
            if (ids.has(r.id)) {
              r.source = 'folder';
              r.folderKind = kind;
            }
          });
          await chrome.storage.local.set({ [libKey]: after });
          res.added = newIds.length;
        }
      } catch (e) { res.error = String((e && e.message) || e); }
    }
    try {
      var anyAdded = (out.cv_base && out.cv_base.added) || (out.cv_custom && out.cv_custom.added) || (out.cv && out.cv.added) || (out.cl && out.cl.added);
      var anyRemoved = (out.cv_base && out.cv_base.removed) || (out.cv_custom && out.cv_custom.removed) || (out.cv && out.cv.removed) || (out.cl && out.cl.removed);
      if (anyAdded || anyRemoved) {
        window.VITA_ANALYTICS?.track('folder_sync', {
          cvBaseAdded: out.cv_base ? out.cv_base.added : 0,
          cvCustomAdded: out.cv_custom ? out.cv_custom.added : 0,
          clAdded: out.cl ? out.cl.added : 0,
        });
      }
    } catch (e) {}
    return out;
  }

  window.VitaLocalFolder = {
    syncLinkedFolders: syncLinkedFolders,
    matchLocalDoc: matchLocalDoc,
    scoreFile: scoreFile,
    matchWithPattern: matchWithPattern,
    rankWithPattern: rankWithPattern,
    compilePattern: compilePattern,
    splitPatterns: splitPatterns,
    normalize: norm,
    isDocFile: isDocFile,
    startInFromLabel: startInFromLabel,
    linkFolder: linkFolder,
    unlinkFolder: unlinkFolder,
    indexFolder: indexFolder,
    readFolderFile: readFolderFile,
    loadDirHandle: loadDirHandle,
    ensurePermission: ensurePermission,
    PICKER_IDS: PICKER_IDS,
  };
})();
