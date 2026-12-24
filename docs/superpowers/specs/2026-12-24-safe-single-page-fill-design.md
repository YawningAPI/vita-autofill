# Safe single-page fill (stage 1 of the shared autofill pipeline)

Status: approved by the user on 2026-12-24, all sections.

## Intent

Vita fills the page the user is looking at, then stops. The user checks it and
clicks Next or Submit. A job must never be applied to by mistake.

The user asked for: no accidental application caused by mistaking Submit for
Next; a focus on filling a single page; the user verifying and moving on
each time; no LinkedIn Easy Apply; and correct handling of nationality, citizenship,
country of residence and county across text boxes, dropdowns and required or
optional fields. Items marked "(call)" were proposed by the builder.

## Goals

1. Vita never clicks Apply, Next, Continue, Review or Submit.
2. The panel always tells the truth about whether Vita is filling.
3. Known wrong answers become correct, or are left blank and listed.
4. One phone rule covers all common phone layouts.
5. Every bug fixed here has an automated browser test.

## Non-goals (later stages)

Address grouping, experience/education rows, search dropdowns outside section 5,
resuming after a page load, CV grouping, PDF parsing, question review.

## Anti-goals

- A setting that turns auto-advance or auto-submit back on.
- Filling a legal answer the user never gave.

## Approaches considered

| Approach | Trade-off |
|---|---|
| Patch each pass | Quickest, but six passes keep disagreeing |
| **One shared pipeline, built in stages (picked by the user)** | More work, one place to fix each kind of bug |
| AI first | Handles odd forms; costs more, less predictable, no help with AI off |

For button safety, a better "is this Submit?" word list was rejected. Labels vary
by site and language, so a list will eventually be wrong. Not clicking is safe.

## Design

### 1. No navigation clicks

Evidence: with no site-specific button rule, "Submit and continue", "Continue to
submit", "Confirm and proceed" and "Apply & continue" were classed as Next, which
the known-platform loop clicks (`content-simple.js:5116`). That loop also clicks an
Apply control on step 1 (`content-simple.js:4943`), whose text fallback could match
the form's own "Apply now" button.

- Remove the Next, Submit and Apply clicks from `runATSFillerLoop` and
  `runUnknownSiteLoop`. Each run handles one page and ends.
- Remove "Submit application" from the panel. It ends on "Check this page, then
  click Next or Submit yourself."
- If the page has no form, say "Open the application form, then press Start."
  This retires the Apply-link continuation (`armContinue`).
- Skip Simplify `begin` entries, and any rule action that targets a navigation
  button. Known case: JobScore's `resume` rule clicks `button#next`.
- Send every remaining click through one function, `vitaSafeClick(el, purpose)`.
  Allowed purposes: `option`, `choice`, `open-dropdown`, `add-row`, `upload`,
  `edit-entry`. It refuses submit-type buttons and navigation labels.
  Exception: `add-row` may use a submit-type button only when a site rule names
  it (TalentLink-style "Add" buttons need this).
- Backstop: while `vitaSafeClick` runs, a capture-phase `submit` listener cancels
  form submission, except for that named `add-row` case. This cannot stop a site
  that submits through its own script, so the click rule is the main protection.

**LinkedIn Easy Apply: not allowed (user decision).** Remove the `mainLoop` bulk flow
and its Next and Submit clicks. Vita does not open, fill, advance or submit Easy
Apply. On LinkedIn, Start explains this and suggests applying on the company's own
site. The popup's "Start bot" wording and the README's auto-apply claims go too.
Saved application history stays readable.

### 2. One run state

Evidence: after Stop, adding a field restarted filling while the panel still said
"Stopped". Stop followed quickly by Start can also revive the old loop, because
both share one `isRunning` flag (read in code, not reproduced).

- One controller holds `{ runId, state }`. States: `idle`, `filling`, `watching`,
  `done`, `stopped`.
- Each run checks its own `runId`, so an old run cannot resume.
- The panel and popup only render this state. They never set their own.
- `filling` to `watching`: new fields on the same page are filled for up to 30
  seconds after the last fill (call), shown as "Filling new fields". Then `done`.
- `stopped` disconnects the observer. Only the user can start again.
- When most previously seen fields disappear, treat it as a new step. Do not fill;
  show a "Fill this page" button (call). After a full page load, the user presses
  Start as today.
- Applies to known platforms and unknown sites alike.
- Fields the user edited are never overwritten, including by `fillATSForm`, which
  today writes without checking for an existing value.

### 3. Correct or blank

| Case | New behaviour |
|---|---|
| "Authorized to work without sponsorship?" | Yes only if authorized and no sponsorship is needed; No if sponsorship is needed; blank if either is unset |
| Work authorization, sponsorship or licence not set | Leave blank and list under "Needs your input" |
| "Python years" answer against a "Java years" question | No match when the distinguishing word differs |
| "Personal statement", "Community involvement", "Cancellation period" | Match whole words only; never fill a profile value |
| "Nationality" | Never filled from country of residence |
| "Terrace name" | Not treated as a race question |
| "City *" | Required flag read before the asterisk is removed |

`vitaClassifyField` becomes the only classifier for generic fields. Remove
`GENERIC_LABEL_MAPPINGS` matching once tests show no lost correct fills. "Needs your
input" appears with AI on or off, required fields first.

The blank-default rule must hold in all three places that supply defaults:
`resolveYesNoAnswer`, `buildProfileForAI` and `work-auth.js`.

### 4. Phone

A number starting with `+` or `00` decides its own country code. The saved code
is used only when the number has none. Match against known dial codes, longest
first. If they conflict, use the number's code and show a note in the profile.

| Form has | Fill |
|---|---|
| One phone box | `+44 7700900123` |
| Code control and number | `+44` and `7700900123` |
| Phone and separate international phone | `07700900123` and `+44 7700900123` |
| Extension | Blank |

A "Country code" label maps to the dial code before any country rule runs.
The earlier decision still holds: Vita overwrites a site's default code when the
profile's code is known.

### 5. Nationality, citizenship, residence and county

Measured today (headless Chrome, real modules):

| Profile | Field | Result today |
|---|---|---|
| Country "UK" | Options Ukraine, United Kingdom | Ukraine |
| Country "US" | Options Australia, Belarus, United States | Australia |
| Country "United Kingdom" | Options with "UK" or "Great Britain" | No match |
| County "Lancashire", city Manchester | No Lancashire option | Greater Manchester |
| Lives in United Kingdom | Nationality, citizenship or birth country as text | United Kingdom |

**Separate facts.** Country of residence, nationality/citizenship and country of birth
are three different things. None is ever filled from another.

- Residence uses the profile's Country.
- Add a Nationality field to the profile, with an optional second nationality.
  Citizenship questions use the same value. "British citizen" status may suggest it
  in the profile form, but the user must save it. ILR or a visa never implies one.
- Country of birth has no profile field and is left for the user (call).
- "Citizenship status" with options such as "British citizen" and "Settled status"
  is a work-status question and keeps using `work-auth.js`.

**One country table** holds, per country: name, ISO codes, aliases and nationality
word (United Kingdom, GB, GBR, UK, Great Britain, British). Matching is by whole
name or alias, never by part of a word. The options decide the form: a list of
nationalities gets "British", a list of countries gets "United Kingdom". A UK list
offering only England, Scotland, Wales and Northern Ireland uses the nation known
from the county table, otherwise it is left blank.

**County.** The saved county always wins. The city is used only when none is saved.

| Options offered | Manchester, no county saved | County saved as Lancashire |
|---|---|---|
| Greater Manchester, Lancashire | Greater Manchester | Lancashire |
| Manchester, Lancashire | Manchester | Lancashire |
| Lancashire, Cheshire | Blank; suggest Lancashire as the historic county | Lancashire |
| Greater Manchester, Cheshire | Greater Manchester | Blank; listed for the user |
| North West, London | North West | North West |
| England, Scotland, Wales | England | England |

**Control type**

| Control | Behaviour |
|---|---|
| Text box | Type the full name: "Greater Manchester", "United Kingdom", "British" |
| Dropdown | Pick only an exact name or known alias |
| Search box with options | Type, wait for options, pick by the same rule; clear the text if none matches |

**Required or optional.** A known answer is filled in both cases. Without a certain
match, the field stays blank. Required ones go to the top of "Needs your input" with
any suggestion shown; optional ones are listed below. Being required never makes
Vita guess.

### Standard answers on the Questions page (user request)

Standard questions get a dropdown on the Questions page instead of a free text box:
work authorization, sponsorship, relocation, licence, over 18, previously worked
here, notice period, nationality, country, county and similar. "Not set" is always
an option and is the default. "Other" allows custom text where that makes sense.

Vita stores one canonical answer and converts it to the control on the form:

| Form control | Example for "Notice period: 1 month" |
|---|---|
| Text box | "1 month" |
| Number box | 30 if the label says days, 4 if weeks, 1 if months; otherwise blank |
| Dropdown or search box | The option with the same meaning, such as "4 weeks" or "1 month" |
| Radio buttons | The matching choice |
| Single checkbox | Ticked only for a clear Yes to that exact statement |

If no option means the same thing, the field stays blank and is listed.

### 6. Tests

Add a small browser suite under `tests/`, using the real modules, stubbed
`chrome.*` and a fake profile. Independent files run in parallel with a hard
timeout. It is development-only and not shipped in the extension.

Required cases:

- Every row in sections 3, 4 and 5 and the standard-answer table, with section 5 run on text boxes, dropdowns and
  search boxes, both required and optional.
- On LinkedIn, Start clicks and fills nothing.
- Nine button labels (Next, Submit application, Apply, Send, Submit and continue,
  Continue to submit, Confirm and proceed, Save and continue, Apply & continue):
  the test page records zero clicks and zero submits.
- The same check on the JobScore `resume` rule and with `<form>` buttons that have
  no `type`.
- Stop, then a new field appears: nothing fills and the panel says "Stopped".
- Stop then immediate Start: exactly one run is active.
- A new field during `watching` is filled and the panel says so.
- A new step shows "Fill this page" and fills nothing until it is clicked.
- A user-edited field keeps its value.

## Build order

1. Test harness, with today's failures recorded.
2. Section 1 (safety), which can ship alone.
3. Section 2, then 3, 4 and 5.

## Left to the builder

File layout of the controller and test runner, exact panel wording, and the
threshold for "most fields disappeared", provided the listed tests pass.
