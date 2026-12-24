// Loop filler — multi-entry work history / education sections ("Add Another").
// Plain script. Depends on: field-taxonomy.js (optional), ats-patterns.js fillElement.
// profile.workHistory = [{company,title,start,end,current,description}]
// profile.education   = [{school,degree,field,gradYear}]

(function () {
  if (window.__vitaLoopFiller) return;
  window.__vitaLoopFiller = true;

  const ADD_BTN_PATTERNS = [
    /add\s+(another|more)/i,
    /add\s+(experience|position|employment|job)/i,
    /add\s+(education|school|degree|university)/i,
    /add\s+(entry|row|item)/i,
    /add\s+work/i,
  ];

  const SECTION_PATTERNS = {
    work: /work\s*(history|experience)|employment(\s*history)?|experience|previous\s*(employment|roles?)/i,
    education: /education|academic|school|universit|qualification/i,
  };

  const ROW_FIELD_PATTERNS = {
    company: /company|employer|organi[sz]ation/i,
    title: /job\s*title|position\s*title|\btitle\b|position|role/i,
    start: /start\s*date|from(\s*date)?|date.*start/i,
    end: /end\s*date|to(\s*date)?|until|date.*end/i,
    current: /current|still|ongoing|present.*(role|job)/i,
    description: /description|responsibilit|summary.*(role|work)/i,
    school: /school|university|college|institution/i,
    degree: /degree|diploma|qualification/i,
    field: /field.*study|major|speciali[sz]ation|subject|course/i,
    gradYear: /graduat|complet|finish|year.*(complete|graduat)/i,
  };

  function visible(el) {
    return !!(el && el.offsetParent);
  }

  function findSections(kind) {
    const pat = SECTION_PATTERNS[kind];
    const out = [];
    const candidates = document.querySelectorAll(
      'fieldset, section, [class*="section"], [class*="experience"], [class*="employment"], [class*="education"], [data-section], [data-block]'
    );
    for (const el of candidates) {
      if (!visible(el)) continue;
      const head = el.querySelector('legend, h1, h2, h3, h4, .section-title, .section-header, [class*="heading"], [class*="title"]');
      const text = ((head && head.textContent) || el.getAttribute('aria-label') || '').trim();
      if (text && pat.test(text)) out.push(el);
    }
    // Fallback: whole form if it contains add-buttons but no labeled section matched
    if (out.length === 0) {
      const addBtn = findAddButton(document.body, kind);
      if (addBtn) {
        const form = addBtn.closest('form, fieldset, section, div[class]');
        if (form) out.push(form);
      }
    }
    return out;
  }

  function findAddButton(root, kind) {
    const btns = root.querySelectorAll('button, a[role="button"], input[type="button"]');
    for (const b of btns) {
      if (!visible(b)) continue;
      const t = (b.textContent || b.value || b.getAttribute('aria-label') || '').trim();
      if (!t) continue;
      if (kind === 'work' && !/add/i.test(t)) continue;
      if (kind === 'education' && !/add/i.test(t)) continue;
      if (ADD_BTN_PATTERNS.some(p => p.test(t))) return b;
    }
    return null;
  }

  function rowInputs(row) {
    return [...row.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea, select')]
      .filter(visible);
  }

  function labelFor(input, root) {
    let t = '';
    t += ' ' + (input.getAttribute('aria-label') || '');
    t += ' ' + (input.getAttribute('name') || '');
    t += ' ' + (input.getAttribute('placeholder') || '');
    if (input.id) {
      const lbl = (root || document).querySelector(`label[for="${CSS.escape(input.id)}"]`);
      if (lbl) t += ' ' + lbl.textContent;
    }
    const wrap = input.closest('label');
    if (wrap) t += ' ' + wrap.textContent;
    return t;
  }

  function fillOne(el, value) {
    if (!vitaRun.mayWrite(el)) return false;
    if (typeof fillElement === 'function') { fillElement(el, value); return; }
    try {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (el.tagName === 'SELECT') {
        const opt = [...el.options].find(o => o.text.trim().toLowerCase() === String(value).toLowerCase());
        if (opt) { el.value = opt.value; el.dispatchEvent(new Event('change', { bubbles: true })); }
        return;
      }
      if (el.type === 'date' && /^\d{4}-\d{2}/.test(value)) {
        setter ? setter.call(el, value.slice(0, 10)) : (el.value = value.slice(0, 10));
      } else if (setter) { setter.call(el, value); } else { el.value = value; }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dataset.vitaFilled = '1';
    } catch (e) {}
  }

  function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

  // Wait for a new set of inputs to appear after clicking Add (MutationObserver).
  function waitForNewRow(section, beforeCount, timeoutMs = 4000) {
    return new Promise(resolve => {
      const done = (added) => { obs.disconnect(); resolve(added); };
      const obs = new MutationObserver(() => {
        const now = rowInputs(section).length;
        if (now > beforeCount) done(true);
      });
      obs.observe(section, { childList: true, subtree: true });
      setTimeout(() => done(false), timeoutMs);
      if (rowInputs(section).length > beforeCount) done(true);
    });
  }

  function fillRow(row, entry, fieldMap, root) {
    let n = 0;
    for (const input of rowInputs(row)) {
      if (input.dataset.vitaFilled) continue;
      if (input.value && input.type !== 'checkbox') continue;
      const label = labelFor(input, root);
      for (const [field, pat] of Object.entries(fieldMap)) {
        const val = entry[field];
        if (val === undefined || val === null || val === '') continue;
        if (pat.test(label)) {
          if (field === 'current') {
            // "Currently work here" checkbox handled by caller row scope
            continue;
          }
          const outVal = (field === 'description' && typeof vitaFormatBulletDescription === 'function')
            ? vitaFormatBulletDescription(String(val))
            : String(val);
          fillOne(input, outVal);
          n++;
          break;
        }
      }
    }
    // "Currently here" checkbox: check when entry.current and no end date
    if (entry.current) {
      const boxes = [...row.querySelectorAll('input[type="checkbox"]')].filter(visible);
      for (const box of boxes) {
        const lbl = labelFor(box, root);
        if (/current|still|ongoing|present/i.test(lbl) && !box.checked) {
          if (vitaSafeClick(box, 'choice')) n++;
          break;
        }
      }
    }
    return n;
  }

  function rowsIn(section) {
    // Prefer indexed containers, else treat the section as a single row.
    const indexed = [...section.querySelectorAll('[data-index], [data-index-key], .work-item, .experience-item, .education-item, [class*="entry-"], [class*="item-"]')]
      .filter(el => visible(el) && rowInputs(el).length > 0);
    if (indexed.length > 0) return indexed;
    return [section];
  }

  const pendingAdd = new WeakMap();

  async function fillLoopSection(section, entries, fieldMap, kind) {
    let filled = 0;
    let added = 0;
    const maxEntries = Math.min(entries.length, 10); // safety cap
    const run = vitaRun.runId;
    for (let i = 0; i < maxEntries && vitaRun.runId === run; i++) {
      let rows = rowsIn(section);
      let row = rows[Math.min(i, rows.length - 1)];
      if (i >= rows.length) {
        const addBtn = findAddButton(section, kind);
        if (!addBtn) break; // no way to add more rows — stop gracefully
        const before = rowInputs(section).length;
        // An Add clicked just before a Stop may still be loading its row.
        const pending = pendingAdd.get(section);
        const left = pending && before <= pending.before ? pending.at + 10000 - Date.now() : 0;
        let appeared = left > 0 && await waitForNewRow(section, before, left);
        if (vitaRun.runId !== run) break;
        if (!appeared) {
          if (!vitaSafeClick(addBtn, 'add-row')) break;
          pendingAdd.set(section, { before, at: Date.now() });
          appeared = await waitForNewRow(section, before);
        }
        if (appeared) pendingAdd.delete(section);
        await wait(200); // let the rest of the row render
        if (!appeared || vitaRun.runId !== run) break; // stopped or restarted while the row was loading
        rows = rowsIn(section);
        row = rows[rows.length - 1];
        added++;
      }
      filled += fillRow(row, entries[i], fieldMap, section);
      await wait(250);
    }
    return { filled, added, entries: maxEntries };
  }

  /**
   * Fill all work-history + education loop sections on the page.
   * @returns {Promise<{work, education}>} per-kind stats
   */
  async function fillLoopSections(profile) {
    const out = { work: { filled: 0, added: 0 }, education: { filled: 0, added: 0 } };
    try {
      const work = profile.workHistory || profile.work_history || [];
      if (Array.isArray(work) && work.length > 0) {
        for (const section of findSections('work')) {
          const r = await fillLoopSection(section,
            work.map(w => ({ company: w.company, title: w.title || w.jobTitle, start: w.start || w.startDate, end: w.end || w.endDate, current: w.current, description: w.description })),
            { company: ROW_FIELD_PATTERNS.company, title: ROW_FIELD_PATTERNS.title, start: ROW_FIELD_PATTERNS.start, end: ROW_FIELD_PATTERNS.end, description: ROW_FIELD_PATTERNS.description },
            'work');
          out.work.filled += r.filled; out.work.added += r.added;
        }
      }
      const rawEdu = profile.education || [];
      const edu = Array.isArray(rawEdu)
        ? (typeof vitaEducationSorted === 'function' ? vitaEducationSorted(rawEdu) : rawEdu)
        : [];
      if (Array.isArray(rawEdu) && rawEdu.length > 0) {
        for (const section of findSections('education')) {
          const r = await fillLoopSection(section,
            edu.map(e => ({ school: e.school, degree: e.degree, field: e.field || e.fieldOfStudy, gradYear: e.gradYear || e.year })),
            { school: ROW_FIELD_PATTERNS.school, degree: ROW_FIELD_PATTERNS.degree, field: ROW_FIELD_PATTERNS.field, gradYear: ROW_FIELD_PATTERNS.gradYear },
            'education');
          out.education.filled += r.filled; out.education.added += r.added;
        }
      }
    } catch (e) {}
    return out;
  }

  /**
   * Best-effort skills multi-select: type each skill into search inputs and
   * pick the first matching option. Returns number of skills added.
   */
  async function fillSkillsPicker(profile) {
    let added = 0;
    try {
      const skills = profile.skills || [];
      if (!Array.isArray(skills) || skills.length === 0) return 0;
      const searchInputs = [...document.querySelectorAll('input[type="search"], input[placeholder*="skill" i], input[placeholder*="search" i], input[role="combobox"]')]
        .filter(visible);
      for (const input of searchInputs) {
        // Heuristic: container mentions skills
        const ctx = (input.closest('fieldset, section, div[class]') || {}).textContent || '';
        if (!/skill/i.test(ctx + ' ' + (input.getAttribute('placeholder') || ''))) continue;
        const run = vitaRun.runId;
        for (const skill of skills.slice(0, 15)) {
          if (vitaRun.runId !== run) return added;
          fillOne(input, String(skill));
          await wait(700);
          const listbox = document.querySelector('[role="listbox"]');
          const opts = listbox ? [...listbox.querySelectorAll('[role="option"]')].filter(visible) : [];
          const hit = opts.find(o => o.textContent.trim().toLowerCase().includes(String(skill).toLowerCase()))
            || opts.find(o => o.textContent.trim());
          if (hit && vitaSafeClick(hit, 'option')) { added++; await wait(400); }
          else break; // search yields nothing — stop hammering this input
        }
        break; // one skills widget per page is the norm
      }
    } catch (e) {}
    return added;
  }

  Object.assign(window, { fillLoopSections, fillSkillsPicker, findSections });
})();
