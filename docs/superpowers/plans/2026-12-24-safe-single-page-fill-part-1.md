# Safe Single-Page Fill, Part 1: Safety and Run State

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vita fills only the page in view, never clicks Apply, Next or Submit, does not run on LinkedIn, and always shows its true state.

**Architecture:** Two small modules load before the existing ones: `safe-click.js` (the only route to a page click) and `run-state.js` (the only owner of run state). The two fill loops in `content-simple.js` become single-page passes that use both.

**Tech Stack:** Chrome MV3, plain scripts with no build step. Tests use the installed Python Playwright and local Chrome.

**Spec:** `docs/superpowers/specs/2026-12-24-safe-single-page-fill-design.md`, sections 1, 2 and 6. Part 2 will cover sections 3, 4 and 5.

## Global Constraints

- Vita never clicks Apply, Next, Continue, Review or Submit. No setting may turn this back on.
- LinkedIn Easy Apply is not opened, filled, advanced or submitted.
- `CONTENT_SCRIPT_FILES` must stay identical in `background.js` and `popup.js`.
- No runtime dependency or build step. `tests/` is not shipped in the extension.
- New fields on the same page are filled for up to 30 seconds after the last fill.
- Final panel text: "Check this page, then click Next or Submit yourself."
- No-form text: "Open the application form, then press Start."
- Do not touch `.codegraph/`, `.serena/` or `test-pages/`. Never read `.env*` or `.secrets`.
- Commit only once the user has allowed commits; stay on `feat/whole-form-ai-autofill`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

- A dropdown trigger that is a `<button>` with no `type` inside a form: the field stays blank and is listed; the form is not submitted. (Task 2)
- An answer option whose own text is "Continue" or "Apply": radios, labels and `role=option` still work. (Task 2)
- The user types in a field while Vita is filling: their text stays. (Task 5)
- The site re-renders and replaces its inputs without changing the questions: no "new step", no duplicate rows. (Task 6)
- The user submits, then a confirmation appears without a page load: recorded once in history, nothing filled. (Task 6)

## Files

| File | Responsibility |
|---|---|
| `modules/safe-click.js` (new) | Decide whether a click is allowed, and perform it |
| `modules/run-state.js` (new) | Run id, state, user-edited fields |
| `content-simple.js` | Single-page passes, page watcher, LinkedIn removal |
| `modules/vita-panel.js`, `popup.js`, `popup.html` | Render state only |
| `background.js` | Drop the Apply continuation |
| `modules/{ats-patterns,simplify-engine,page-bridge,loop-filler,field-scanner}.js` | Use the safe click and write guard |
| `tests/harness.py`, `tests/run.py`, `tests/test_*.py` (new) | Browser tests |

---

### Task 1: Test harness

**Files:** Create `tests/harness.py`, `tests/run.py`, `tests/test_smoke.py`

**Interfaces (produces):**
- `PROFILE: dict`, a fake applicant (Asha Rao, Manchester, `+44 7700 900123`, two jobs, two degrees).
- `open_page(browser, html, profile=PROFILE, url='https://careers.testco.example/apply') -> Page`: every request is answered locally; stubs `chrome.*`; loads the files in `CONTENT_SCRIPT_FILES` read from `background.js`.
- `start(page)`, `stop(page)`: send the real `start` / `stop` messages.
- `events(page) -> list[dict]`: `{type:'click'|'submit', id, text}` for every button or link click and form submit, recorded by window capture listeners added before Vita loads. Submits are recorded, then prevented.
- `values(page) -> dict`, `panel_text(page) -> str`, `case(name)` decorator, `main()`.
- `tests/run.py [names]`: runs each test file as its own process, at most 4 at once, 60 s hard cap each; kills only its own children; exits 1 on any failure.

- [ ] **Step 1: Write `test_smoke.py`**

```python
@case('fills a basic form')
def t(b):
    p = open_page(b, field('First name', 'fn') + field('Email', 'em'))
    start(p); p.wait_for_timeout(5000)
    assert values(p) == {'fn': 'Asha', 'em': 'asha@example.com'}

@case('both injection lists match')
def t2(b):
    assert script_list('background.js') == script_list('popup.js')
```

- [ ] **Step 2: Implement the harness.** The `chrome.*` stub script must end in `0;`, otherwise Playwright awaits a function forever. The panel uses a shadow root, so launch with its text readable: patch `Element.prototype.attachShadow` to `mode:'open'` in the harness.
- [ ] **Step 3: Run** `python3 tests/run.py smoke`. Expected: `2 passed`.
- [ ] **Step 4: Commit** `test: add browser test harness`

### Task 2: One guarded click

**Files:** Create `modules/safe-click.js`, `tests/test_safe_click.py`. Modify both `CONTENT_SCRIPT_FILES` lists (add `modules/safe-click.js` directly after `modules/analytics.js`).

**Interfaces (produces), on `window`:**
- `vitaIsNavigationControl(el) -> boolean`
- `vitaSafeClick(el, purpose, opts?) -> boolean` (true if clicked). `purpose` is one of `option`, `choice`, `open-dropdown`, `add-row`, `upload`, `edit-entry`. `opts.ruleNamed === true` allows a submit-type button for `add-row` only. `opts.perform` is an optional function that does the click when a caller needs its own event sequence.

Rules, in order:
1. Unknown purpose or missing element: refuse.
2. Resolve shadow-root buttons as the existing `click()` helper does, then judge the resolved element and its nearest `button, a, input, [role=button]` ancestor.
3. Native radios, checkboxes, `label`, `option`, `[role=option]`, `[role=radio]`, `[role=checkbox]`: allowed. Their text is not judged.
4. Submit-type (`button.type === 'submit'` inside or linked to a form, `input[type=submit|image]`): refuse, except the `ruleNamed` case.
5. A link whose `href` leaves the page (not empty, `#...` or `javascript:`): refuse.
6. A control whose text, value, title or aria-label contains a whole word from: apply, next, continue, proceed, submit, send, finish, complete, confirm, review, forward, weiter, suivant, siguiente, einreichen, postuler, soumettre, enviar, absenden, bewerben: refuse.
7. Otherwise click while a window capture `submit` listener calls `preventDefault()` and `stopImmediatePropagation()`. Remove the listener straight afterwards. Skip it for `ruleNamed`.

- [ ] **Step 1: Write the failing tests**

```python
LABELS = ['Next','Submit application','Apply','Send','Submit and continue','Continue to submit',
          'Confirm and proceed','Save and continue','Apply & continue']
PURPOSES = ['option','choice','open-dropdown','add-row','upload','edit-entry']

@case('refuses navigation labels for every purpose')      # type=button, so only the label can refuse it
@case('refuses a form button with no type, even labelled Add')
@case('allows ruleNamed submit-type Add only for add-row')
@case('refuses a link that leaves the page')
@case('allows radio, label and role=option reading Continue or Apply')
@case('cancels a submit fired by an allowed click handler')
@case('refuses an unknown purpose')
```

Each asserts the return value and `events(page)`: refused means `[]`; the cancelled-submit case asserts the page's own submit handler never ran.

- [ ] **Step 2: Run** `python3 tests/run.py safe_click`. Expected: FAIL, `vitaSafeClick is not defined`.
- [ ] **Step 3: Implement the module.**
- [ ] **Step 4: Run again.** Expected: `7 passed`.
- [ ] **Step 5: Commit** `feat: add guarded click helper`

### Task 3: Route every click and remove navigation

**Files:** Modify `content-simple.js`, `background.js`, `modules/{ats-patterns,simplify-engine,page-bridge,loop-filler,field-scanner,vita-panel}.js`. Create `tests/test_no_navigation.py`.

**Interfaces:** Consumes `vitaSafeClick`, `vitaIsNavigationControl`, both from Task 2.

- [ ] **Step 1: Write the failing tests**

```python
@case('known platform: nine buttons, no clicks, no submits')   # host jobs.lever.co
@case('unknown site: nine buttons, no clicks, no submits')
@case('job page with Apply now and no form: no click, shows no-form text')
@case('JobScore resume rule does not click button#next')
@case('Simplify begin entries are not run')
@case('panel and page never show "Submit application"')
@case('talnet named submit-type Add still adds a row')
```

The first two render all nine labels from Task 2 beside a First name field, then assert `events(page) == []`, First name is `Asha`, and the panel contains the final text. Rule tests feed the shipped JSON from `rules/simplify/` through the `getSimplifyRule` stub.

- [ ] **Step 2: Run** `python3 tests/run.py no_navigation`. Expected: FAIL.
- [ ] **Step 3: Make both loops single-page.** In `runATSFillerLoop` and `runUnknownSiteLoop`, delete the step loop, the Apply block, the Next and Submit branches, `showSubmitReviewBar` and `markFillFinished`. Keep one retry when whole-form AI returns `stale`. If a scan finds no fillable field and no file input, show the no-form text and end.
- [ ] **Step 4: Remove Apply continuation.** Delete `armContinue`, the `tabs.onUpdated` continuation and `CONTINUE_WINDOW_MS` from `background.js`, and `continuedRun` from `content-simple.js`.
- [ ] **Step 5: Remove review mode** from `vita-panel.js`: `review`, `finishReview`, `reviewResolve`, and the Submit and "I'll submit" buttons.
- [ ] **Step 6: Delete dead finders:** `findATSNextButton`, `findATSSubmitButton`, `findATSApplyButton`, `findGenericNextButton`, `findGenericSubmitButton`, `isSubmitStep` and their exports. Check for remaining callers first.
- [ ] **Step 7: Route the remaining clicks:**

| Where | Purpose |
|---|---|
| `content-simple.js` 3161-3163, 4538 | `choice` |
| `content-simple.js` 5153 | `option` |
| `content-simple.js` 5258, 5268 | `edit-entry` |
| `ats-patterns.js` 519, 921 | `open-dropdown` |
| `ats-patterns.js` 525, 1063 | `option` |
| `ats-patterns.js` 1538, 1559, 1787, 1801; `field-scanner.js` 634-635 | `choice` |
| `loop-filler.js` 158 / 186 / 255 | `choice` / `add-row` / `option` |
| `simplify-engine.js` `clickEl`, `check` | From the rule's method: `choice`, `open-dropdown`, `option` or `upload` |
| `simplify-engine.js` 740 | `add-row`, `ruleNamed: true` |

  Leave `ats-patterns.js:527` (`document.body.click()` closes a list) and the focus click on text inputs in `typeInto`. In `simplify-engine.js`, skip the `begin` field, and check `vitaIsNavigationControl` before any page-bridge click, because the bridge runs in the page's own world. Row removal at line 733 is refused if its button is a navigation control.
- [ ] **Step 8: Add a source check** to the test file: no `.click()` or `MouseEvent('click'` in the listed modules outside an allowlist held in the test, so a new raw click fails.
- [ ] **Step 9: Run** `python3 tests/run.py`. Expected: all pass.
- [ ] **Step 10: Commit** `fix: never click Apply, Next or Submit`

### Task 4: Remove LinkedIn Easy Apply

**Files:** Modify `content-simple.js`, `popup.js`, `README.md`. Create `tests/test_linkedin.py`.

- [ ] **Step 1: Write the failing test**

```python
@case('LinkedIn: Start does nothing to the page')
def t(b):
    p = open_page(b, EASY_APPLY_HTML, url='https://www.linkedin.com/jobs/view/1/')
    start(p); p.wait_for_timeout(4000)
    assert events(p) == [] and values(p)['phone'] == ''
    assert "Vita doesn't fill LinkedIn Easy Apply" in panel_text(p)
```

- [ ] **Step 2: Run** `python3 tests/run.py linkedin`. Expected: FAIL.
- [ ] **Step 3: Check the host before `detectATS`** in the `start` handler, because a `sim_linkedin` rule pack also exists. For `linkedin.com` and its subdomains show: "Vita doesn't fill LinkedIn Easy Apply. Use Apply on the company's own site, then press Start there." Then end.
- [ ] **Step 4: Delete `mainLoop`** and the helpers reachable only from it, including Done-button, discard, daily-limit and job-skipping code. Check callers before each deletion. Keep `appliedJobs`, its export and its counters.
- [ ] **Step 5: Update wording.** `popup.js:228` tip and the toast at 976 stop mentioning a LinkedIn bot. In `README.md`, remove Easy Apply automation and "clicks Submit" claims, and state that the user always clicks Next and Submit.
- [ ] **Step 6: Run** `python3 tests/run.py`. Expected: all pass.
- [ ] **Step 7: Commit** `feat!: remove LinkedIn Easy Apply automation`

### Task 5: One run state

**Files:** Create `modules/run-state.js`, `tests/test_run_state.py`. Modify both `CONTENT_SCRIPT_FILES` lists (after `safe-click.js`), `content-simple.js`, `vita-panel.js`, `popup.js`, and the writers listed in Step 4.

**Interfaces (produces), on `window.vitaRun`:**
- `state: 'idle'|'filling'|'watching'|'done'|'stopped'`, `runId: number`
- `begin() -> number`: new id, state `filling`
- `set(runId, state) -> boolean`: ignored unless `runId` is current and not stopped
- `stop()`: state `stopped`, invalidates the current id
- `isActive(runId) -> boolean`: current id, in `filling` or `watching`
- `onChange(fn)`
- `isUserEdited(el) -> boolean`

- [ ] **Step 1: Write the failing tests**

```python
@case('Stop then immediate Start leaves exactly one active run')
@case('an old run id cannot change state or write')
@case('panel and status message agree in every state')
@case('text typed during a fill is kept')
@case('a value present before Start is kept on a known platform')
```

The typing test uses real Playwright key presses, so events are trusted.

- [ ] **Step 2: Run** `python3 tests/run.py run_state`. Expected: FAIL.
- [ ] **Step 3: Implement the module.** Mark a field as user-edited on trusted `keydown` (except Tab), `paste` or `drop` for text; trusted `change` for `select`; trusted `click` for radio and checkbox; trusted `pointerdown` for custom dropdowns. Do not use trusted `input` or `change` for text: Vita's own `execCommand` typing produces trusted events.
- [ ] **Step 4: Guard the writers.** `fillATSForm`, `fillElement` (both copies), `fillOne`, `setNativeValue`, `fillTextAndVerify`, `fillNative`, the engine's `typeInto`, `selectIn` and `check`, and `_applyVerifiedDescription` skip user-edited fields. `fillATSForm` also skips any non-empty field, except a phone country-code control, which keeps the approved overwrite rule.
- [ ] **Step 5: Replace the flags.** Remove `isRunning`, `userExplicitlyClickedStart`, `awaitingReview` and `wfLoopActive`. Each pass takes a `runId` and checks `vitaRun.isActive(runId)` after every `await`. One `onChange` listener updates the panel and storage and sends `botStarted` / `botStopped`. `status` replies `{ running, state }`.
- [ ] **Step 6: Make the panel render state only.** Labels: Filling, Filling new fields, the final text, Stopped. The popup uses `state` for its label.
- [ ] **Step 7: Run** `python3 tests/run.py`. Expected: all pass.
- [ ] **Step 8: Commit** `fix: single source of truth for run state`

### Task 6: Same-page fields and new steps

**Files:** Modify `content-simple.js` (replace the `wfStepObserver*` functions), `modules/vita-panel.js`. Create `tests/test_watch.py`.

**Interfaces:**
- Consumes: `vitaRun` from Task 5.
- Produces: `watchPage(runId)`, `unwatchPage()`, `vitaPanel.onFillPage(fn)`, `vitaPanel.offerFillPage()`.

Field identity is the normalised label plus section plus type, not the element. A **new step** means fewer than half of the fields seen at the end of the fill are still visible. Otherwise unseen fields are **new fields**.

- [ ] **Step 1: Write the failing tests**

```python
@case('a field added while watching is filled, panel says Filling new fields')
@case('after Stop an added field stays empty and panel says Stopped')
@case('the watch ends 30 seconds after the last fill')          # Playwright clock, no real wait
@case('a new step fills nothing until Fill this page is clicked')
@case('known platforms watch too')
@case('replacing inputs with the same questions adds no rows')
@case('confirmation after the user submits is recorded once and fills nothing')
```

- [ ] **Step 2: Run** `python3 tests/run.py watch`. Expected: FAIL.
- [ ] **Step 3: Implement the watcher** for both passes. New fields run a follow-up pass that skips repeated sections, the skills picker and uploads. After `done`, the observer stays only to offer "Fill this page" or record a confirmation through `recordATSApplication`. Unknown sites pass `{ id: 'unknown', name: location.hostname }`. `stop()` disconnects it.
- [ ] **Step 4: Add the "Fill this page" button.** It calls `vitaRun.begin()` and a normal pass.
- [ ] **Step 5: Run** `python3 tests/run.py`. Expected: all pass, in about a minute.
- [ ] **Step 6: Commit** `feat: watch the current page and offer each new step`

### Task 7: Check in the real extension

- [ ] **Step 1:** Load the unpacked extension in Chrome and use local pages only, never a live application.
- [ ] **Step 2:** Confirm Start, Stop, a late field, a new step, and a page with only "Apply now". Popup and panel must agree each time.
- [ ] **Step 3:** Run `python3 tests/run.py` once more and report the output, including any failure.
