from harness import case, events, field, main, open_page, select, start, stop, values, wait_idle

COUNT = "() => { window.sent = 0; f.addEventListener('submit', e => { e.preventDefault(); sent++; }); }"


@case('a dropdown that submits its form on change cannot submit during a fill')
def t(b):
    p = open_page(b, '<form id="f">' + field('First name', 'fn') + select('Country', 'co', ['France', 'United Kingdom'], 'onchange="this.form.requestSubmit()"')
                  + '<button id="go">Submit</button></form>')
    p.evaluate(COUNT)
    start(p)
    wait_idle(p)
    assert values(p)['co'] == 'United Kingdom' and p.evaluate('sent') == 0
    p.click('#go')
    assert p.evaluate('sent') == 1, 'the user can still submit'


@case('the user can submit while Vita is filling')
def t1(b):
    p = open_page(b, '<form id="f">' + field('First name', 'fn') + '<button id="go">Submit</button></form>')
    p.evaluate(COUNT)
    start(p)
    p.click('#go')
    assert p.evaluate('sent') == 1


@case('Stop blocks the decline-to-answer pass and file uploads')
def t2(b):
    p = open_page(b, select('Gender', 'g', ['Male', 'Female', 'Prefer not to say']) + '<label for="cv">Resume</label><input type="file" id="cv">')
    start(p)
    stop(p)
    p.evaluate("""() => { fillEEODecline(document.body);
        const doc = {fileBase64: btoa('x'), name: 'cv.pdf', mimeType: 'application/pdf'}; attachDocsToFileInputs(doc, null, document); }""")
    assert values(p)['g'] == '' and p.evaluate('cv.files.length') == 0


@case('Stop then Start during a slow Add adds each row once')
def t3(b):
    p = open_page(b, '<section class="work-experience"><h2>Work experience</h2><div id="rows"><div class="work-item"><label>Company<input id="c1"></label></div></div>'
                     '<button type="button" id="add">Add another</button></section>')
    p.evaluate("""() => add.addEventListener('click', () => setTimeout(() => { const n = document.querySelectorAll('.work-item').length + 1;
        const d = document.createElement('div'); d.className = 'work-item'; d.innerHTML = `<label>Company<input id="c${n}"></label>`; rows.append(d); }, 6000))""")
    start(p)
    p.wait_for_function("__events.some(e => e.id === 'add')", timeout=20000)
    stop(p)
    start(p)
    wait_idle(p, 40000)
    p.wait_for_timeout(7000)
    assert p.evaluate("rows.children.length") == 2, (values(p), events(p))


ENGINE = """async ([path, method, extra]) => VitaSimplifyEngine.run({rule: {}, spec: [['x', [{path, method, ...extra}]]], maps: {}, profile: {x: 'Yes'},
    docs: () => ({}), enabled: () => true, stopped: () => false, skipToken: () => 0, onSkipField() {}, state: {}, pace: 'fast'})"""


@case('a refused rule click is not counted as filled')
def t4(b):
    p = open_page(b, '<form id="f"><button id="y">Yes</button></form>')
    res = p.evaluate(ENGINE, ['//*[@id="y"]', 'click', {}])
    assert events(p) == [] and res['filled'] == [], res


@case('no rule event reaches a navigation control, even a plain div')
def t5(b):
    p = open_page(b, '<div id="d">Next</div><button type="button" id="n">Next</button>')
    p.evaluate("() => { window.hits = []; for (const e of [d, n]) for (const t of ['click', 'mousedown', 'keydown']) e.addEventListener(t, () => hits.push(e.id + t)); }")
    for sel in ['d', 'n']:
        for method, extra in [('reactClick', {}), ('click', {}), ('default', {'actions': [{'event': 'mousedown'}]}),
                              ('default', {'actions': [{'event': 'keydown', 'eventOptions': {'key': 'Enter'}}]})]:
            p.evaluate(ENGINE, [f'//*[@id="{sel}"]', method, extra])
    p.evaluate("selectCustomDropdownOption(n, {value: 'x', label: 'x'})")
    p.wait_for_timeout(500)
    assert p.evaluate('hits') == [], p.evaluate('hits')


@case('choices the user made in custom widgets and radio groups are kept')
def t6(b):
    p = open_page(b, '<div role="radiogroup"><div role="radio" id="r1">Yes</div><div role="radio" id="r2">No</div></div>'
                     '<button type="button" id="dd" aria-haspopup="listbox">Pick</button><input type="radio" name="q" id="q1"><input type="radio" name="q" id="q2">')
    for i in ['r1', 'dd', 'q1']:
        p.click('#' + i)
    assert p.evaluate("[r1, r2, dd, q1, q2].map(e => vitaRun.mayWrite(e))") == [False] * 5


main()
