# Correct or blank (part 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Tick the boxes as tasks finish.

**Goal:** Fill phone, place, nationality and standard questions correctly, or leave them blank and list them.

**Architecture:** A new `modules/facts.js` holds the tables (countries, counties, standard questions) and
answers one question: "which of these options means the same as the user's answer?". `vitaClassifyField`
decides what a field asks for. Every option matcher asks `facts.js` first and never falls back to a guess.

**Tech Stack:** Plain MV3 scripts, no build. Tests: `python3 tests/run.py` (Playwright, local Chrome).

**Spec:** `docs/superpowers/specs/2026-12-24-safe-single-page-fill-design.md`, sections 3, 4, 5 and standard answers.

## Global Constraints
- Vita never clicks Apply, Next or Submit, and never lets a page submit itself during a fill.
- A known answer is filled whether required or optional. No certain match: blank, listed, required first.
- Residence, nationality and country of birth are never filled from one another.
- "Not set" is always an option and the default on the Questions page.

## Review Focus
1. Two-letter codes that collide ("CA", "IN", "NO") must not be read as countries outside a country list.
2. Search boxes whose options appear only after typing: clear the text when nothing matches.
3. Existing users whose saved yes/no values came from region presets: blank, not guessed.
4. Labels that negate a standard question ("under 18", "not willing"): never answered.
5. AI must not answer nationality, birth country or unset legal questions.

## Tasks
- [ ] **1. Hold `form.submit()`** — `run-state.js` sets `data-vita-hold-submit` on `<html>` while filling, lifted for a user submit; `page-bridge.js` checks it. Test: `test_form_submit.py`.
- [ ] **2. Facts and phone** — `facts.js`: `vitaCountry(text)`, `vitaPlaceOption(kind, texts, values, profile)`, `vitaPlaceText(kind, profile)`, `vitaPlaceSuggestion(kind, profile)`, `vitaStandardQuestion(label)`, `vitaStandardOption(id, answer, texts)`, `vitaStandardText(id, answer, field)`. `vitaPhoneParts` reads the number's own code. Tests: `test_phone.py`, `test_places.py`.
- [ ] **3. One classifier, strict matching** — kinds `place`, `phoneCode`, `standard`; `GENERIC_LABEL_MAPPINGS` removed. Tests: `test_places.py`, `test_answers.py`.
- [ ] **4. No default legal answers** — `buildProfileForAI`, `resolveYesNoAnswer`, `work-auth.js`, value maps, presets. Test: `test_answers.py`.
- [ ] **5. Questions page** — dropdowns with "Not set" and "Other", nationality and country lists, phone note. Test: `test_questions_page.py`.
- [ ] **6. One job per row** — a row added for the second job gets the second job. Test: `test_job_rows.py`.
- [ ] **7. Real extension check, one independent review, one fix pass.**
