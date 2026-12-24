import re

from harness import case, events, field, main, open_page, panel_text, read, start, values, wait_idle

LABELS = ['Next', 'Submit application', 'Apply', 'Send', 'Submit and continue', 'Continue to submit',
          'Confirm and proceed', 'Save and continue', 'Apply & continue']
FINAL = 'Check this page, then click Next or Submit yourself.'
NO_FORM = 'Open the application form, then press Start.'

RUN_RULE = """async ([id, profile]) => {
  const r = await chrome.runtime.sendMessage({type: 'getSimplifyRule', id});
  const rule = ATS_REGISTRY.find(x => x.id === id);
  const doc = {fileBase64: btoa('cv'), name: 'cv.pdf', mimeType: 'application/pdf'};
  return VitaSimplifyEngine.run({rule, spec: r.inputSelectors, maps: r.values, profile, docs: () => ({resume: doc}),
    enabled: () => true, stopped: () => false, skipToken: () => 0, onSkipField() {}, state: {}, pace: 'fast', phoneFor: () => ''});
}"""


def buttons(kind):
    return '<form id="f">' + field('First name', 'fn') + ''.join(
        f'<button {kind} id="b{i}">{label}</button>' for i, label in enumerate(LABELS)) + '</form>'


def check_page(b, url, kind):
    p = open_page(b, buttons(kind), url=url)
    start(p)
    p.wait_for_timeout(3000)
    wait_idle(p)
    p.wait_for_timeout(1500)
    assert events(p) == [], events(p)
    assert values(p)['fn'] == 'Asha'
    assert FINAL in panel_text(p), panel_text(p)
    assert 'Submit application' not in panel_text(p)
    assert p.evaluate("!document.getElementById('vita-review-bar')")


@case('known platform: nine buttons, no clicks, no submits')
def t(b):
    check_page(b, 'https://jobs.lever.co/acme/1/apply', 'type="button"')


@case('known platform: untyped form buttons, no clicks, no submits')
def t1(b):
    check_page(b, 'https://jobs.lever.co/acme/1/apply', '')


@case('unknown site: nine buttons, no clicks, no submits')
def t2(b):
    check_page(b, 'https://careers.testco.example/apply', '')


@case('job page with Apply now and no form: no click, says to open the form')
def t3(b):
    for url in ['https://jobs.lever.co/acme/1', 'https://careers.testco.example/job/1']:
        p = open_page(b, '<h1>Engineer</h1><button type="button" id="a">Apply now</button><a id="l" href="/apply">Apply</a>', url=url)
        start(p)
        p.wait_for_timeout(2500)
        wait_idle(p)
        assert events(p) == [], events(p)
        assert NO_FORM in panel_text(p), panel_text(p)
        assert not [m for m in p.evaluate('__msgs') if m.get('type') == 'armContinue']


@case('JobScore resume rule uploads but does not click Next')
def t4(b):
    p = open_page(b, '<form id="f"><input type="file" id="resume_document"><div id="resume_doc"><div class="files-list">'
                     '<span class="file preview">cv.pdf</span></div></div><button type="submit" id="next">Next</button></form>',
                  url='https://careers.jobscore.com/apply_flow/x')
    p.evaluate(RUN_RULE, ['sim_jobscore', {}])
    assert p.evaluate("resume_document.files.length") == 1
    assert events(p) == [], events(p)


@case('Simplify begin entries are not run')
def t5(b):
    p = open_page(b, '<a id="apply_button" href="#app">Go</a>' + field('First name', 'first_name'),
                  url='https://boards.greenhouse.io/x/jobs/1')
    p.evaluate(RUN_RULE, ['sim_greenhouse', {'begin': 'x'}])
    assert events(p) == [], events(p)


@case('React rule click never reaches a navigation button')
def t6(b):
    p = open_page(b, '<button type="button" id="n">Next</button><button type="button" id="o">Remote</button>')
    p.evaluate("""async () => { const run = path => VitaSimplifyEngine.run({rule: {}, spec: [['x', [{path, method: 'reactClick'}]]], maps: {},
        profile: {x: 'y'}, docs: () => ({}), enabled: () => true, stopped: () => false, skipToken: () => 0, onSkipField() {}, state: {}, pace: 'fast'});
        await run('//*[@id="n"]'); await run('//*[@id="o"]'); }""")
    assert [e['id'] for e in events(p)] == ['o'], events(p)


@case('a rule-named submit-type Add still adds a row')
def t7(b):
    p = open_page(b, '<div><h2 class="eform_page_title">Employment</h2><form id="f"><div id="rows"></div>'
                     '<input type="submit" id="add" value="Add another"></form></div>', url='https://x.tal.net/candidate')
    p.evaluate("""() => { add.addEventListener('click', () => { const d = document.createElement('div');
        d.className = 'form_section'; d.dataset.section_id = '1';
        d.innerHTML = '<label class="eform_field_label"><span>Employer</span></label><input>'; rows.append(d); }); }""")
    p.evaluate(RUN_RULE, ['sim_talnet', {'experience': [{'employer': 'Acme'}]}])
    assert p.evaluate("rows.children.length") == 1, events(p)
    assert [e['id'] for e in events(p) if e['type'] == 'click'] == ['add']


@case('no file clicks the page except through the safe click')
def t8(b):
    allowed = {
        'modules/safe-click.js': ['target.click()'],
        'modules/ats-patterns.js': ['document.body.click()'],  # closes an open list
        'modules/simplify-engine.js': ['el.focus(); el.click()',  # focus click on a text input
                                       'vitaSafeClick', 'perform:', "'click', opts"],
        'modules/loop-filler.js': [], 'modules/field-scanner.js': [], 'content-simple.js': [],
    }
    raw = re.compile(r"\.click\(\)|MouseEvent\('click'")
    bad = []
    for path, ok in allowed.items():
        for n, line in enumerate(read(path).splitlines(), 1):
            if raw.search(line) and not line.strip().startswith('//') and not any(a in line for a in ok):
                bad.append(f'{path}:{n} {line.strip()[:80]}')
    assert not bad, '; '.join(bad)


main()
