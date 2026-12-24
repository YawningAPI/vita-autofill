from harness import case, events, field, main, open_page, panel_text, start, status, values, wait_idle

FORM = field('First name', 'fn') + field('Email', 'em')
UNKNOWN = 'https://careers.testco.example/apply'
LEVER = 'https://jobs.lever.co/acme/1/apply'


def add(p, html):
    p.evaluate("h => document.body.insertAdjacentHTML('beforeend', h)", html)


def swap(p, html):
    p.evaluate("""h => { [...document.body.children].forEach(n => { if (!String(n.id).startsWith('vita-')) n.remove(); });
        document.body.insertAdjacentHTML('afterbegin', h); }""", html)


def press_fill(p):
    p.evaluate("document.getElementById('vita-panel-host').shadowRoot.querySelector('[data-act=\"fill-page\"]').click()")


@case('a new step fills nothing until Fill this page is clicked')
def t4(b):
    for url in [UNKNOWN, LEVER]:
        p = open_page(b, FORM, url=url)
        start(p)
        wait_idle(p)
        swap(p, field('City', 'city') + field('Postcode', 'pc'))
        p.wait_for_timeout(1800)
        assert values(p) == {'city': '', 'pc': ''}, (url, values(p))
        assert 'Fill this page' in panel_text(p), panel_text(p)
        assert status(p)['running'] is False
        press_fill(p)
        p.wait_for_timeout(200)
        wait_idle(p)
        assert values(p) == {'city': 'Manchester', 'pc': 'M1 2AB'}, (url, values(p))
        assert events(p) == []


@case('a form that opens on a job page is offered, not filled')
def t5(b):
    p = open_page(b, '<button type="button">Apply now</button>')
    start(p)
    wait_idle(p)
    swap(p, FORM)
    p.wait_for_timeout(1800)
    assert values(p) == {'fn': '', 'em': ''}
    assert 'Fill this page' in panel_text(p)


@case('replacing inputs with the same questions adds no rows')
def t6(b):
    rows = ('<section class="work-experience"><h2>Work experience</h2><div id="rows">%s</div>'
            '<button type="button" id="add">Add another</button></section>')
    row = lambda n, v: f'<div class="work-item"><label>Company<input id="c{n}" value="{v}"></label></div>'
    p = open_page(b, rows % (row(1, '') + row(2, '')))
    start(p)
    wait_idle(p)
    p.evaluate('__events.length = 0')
    p.evaluate("h => { rows.innerHTML = h; }", row(1, 'Acme') + row(2, 'Globex'))
    p.wait_for_timeout(1800)
    assert values(p) == {'c1': 'Acme', 'c2': 'Globex'}, values(p)
    assert events(p) == [] and 'Fill this page' not in panel_text(p)


@case('confirmation after the user submits is recorded once and fills nothing')
def t7(b):
    p = open_page(b, FORM)
    start(p)
    wait_idle(p)
    swap(p, '<h1>Thank you</h1><p>Your application has been submitted.</p>' + field('Email me similar jobs', 'nl'))
    p.wait_for_timeout(1500)
    add(p, '<p>More</p>')
    p.wait_for_timeout(1500)
    assert len(p.evaluate('__store.appliedJobs || []')) == 1, panel_text(p)
    assert values(p)['nl'] == ''


main()
