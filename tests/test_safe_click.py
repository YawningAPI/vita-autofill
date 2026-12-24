from harness import case, events, main, open_page

LABELS = ['Next', 'Submit application', 'Apply', 'Send', 'Submit and continue', 'Continue to submit',
          'Confirm and proceed', 'Save and continue', 'Apply & continue']
PURPOSES = ['option', 'choice', 'open-dropdown', 'add-row', 'upload', 'edit-entry']


def click(p, sel, purpose, opts='{}'):
    return p.evaluate(f"([s, w]) => vitaSafeClick(document.querySelector(s), w, {opts})", [sel, purpose])


@case('refuses navigation labels for every purpose')
def t(b):
    html = ''.join(f'<button type="button" id="b{i}">{l}</button>' for i, l in enumerate(LABELS))
    html += '<button type="button" id="aria" aria-label="Next step">&rarr;</button><div role="button" id="role">Weiter</div>'
    p = open_page(b, html)
    for sel in [f'#b{i}' for i in range(len(LABELS))] + ['#aria', '#role']:
        for purpose in PURPOSES:
            assert click(p, sel, purpose) is False, (sel, purpose)
            assert click(p, sel, purpose, '{ruleNamed: true}') is False, (sel, purpose)
    assert events(p) == []


@case('refuses a form button with no type, even labelled Add')
def t2(b):
    p = open_page(b, '<form id="f"><button id="add">Add</button><input type="submit" id="in" value="Add">'
                     '<button id="dd" aria-haspopup="listbox">Select</button></form><button id="out" form="f">Add</button>')
    for sel in ['#add', '#in', '#dd', '#out']:
        for purpose in PURPOSES:
            assert click(p, sel, purpose) is False, (sel, purpose)
    assert events(p) == []


@case('allows a rule-named submit-type Add only for add-row')
def t3(b):
    p = open_page(b, '<form id="f"><button id="add">Add</button></form>')
    assert click(p, '#add', 'option', '{ruleNamed: true}') is False
    assert events(p) == []
    assert click(p, '#add', 'add-row', '{ruleNamed: true}') is True
    assert [e['type'] for e in events(p)] == ['click', 'submit']


@case('refuses a link that leaves the page')
def t4(b):
    p = open_page(b, '<a id="out" href="/jobs/2">Add</a><a id="in" href="#more">Add</a>'
                     '<a id="wrap" href="/jobs/3"><span id="inner">Add</span></a>')
    assert click(p, '#out', 'add-row') is False
    assert click(p, '#inner', 'option') is False
    assert events(p) == []
    assert click(p, '#in', 'add-row') is True


@case('allows radio, label and role=option reading Continue or Apply')
def t5(b):
    p = open_page(b, '<label id="l"><input type="radio" id="r" name="q">Continue</label>'
                     '<label id="l2"><input type="checkbox" id="c">Apply</label><div role="option" id="o">Apply</div>')
    p.evaluate("document.querySelector('#o').addEventListener('click', () => { window.__opt = 1; })")
    assert click(p, '#l', 'choice') and click(p, '#c', 'choice') and click(p, '#o', 'option')
    assert p.evaluate("[r.checked, c.checked, window.__opt]") == [True, True, 1]


@case('cancels a submit fired by an allowed click handler')
def t6(b):
    p = open_page(b, '<form id="f"><button type="button" id="add">Add another</button></form>')
    p.evaluate("""() => { window.__sent = 0; f.addEventListener('submit', e => { e.preventDefault(); __sent++; });
        add.addEventListener('click', () => f.requestSubmit()); }""")
    assert click(p, '#add', 'add-row') is True
    assert p.evaluate('__sent') == 0
    p.evaluate('f.requestSubmit()')
    assert p.evaluate('__sent') == 1, 'the user must still be able to submit afterwards'


@case('refuses an unknown purpose or missing element')
def t7(b):
    p = open_page(b, '<button type="button" id="add">Add</button>')
    assert click(p, '#add', 'next') is False
    assert click(p, '#nope', 'option') is False
    assert events(p) == []


@case('judges the real button inside a web component')
def t8(b):
    p = open_page(b, '<my-btn id="h"></my-btn>')
    p.evaluate("""() => { const r = h.attachShadow({mode: 'open'}); r.innerHTML = '<button type="button">Next</button>';
        r.firstChild.addEventListener('click', () => { window.__hit = 1; }); }""")
    assert click(p, '#h', 'option') is False
    assert p.evaluate('window.__hit') is None


main()
