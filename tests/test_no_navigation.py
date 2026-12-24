import re

from harness import case, events, field, main, open_page, panel_text, read, start, values, wait_idle

LABELS = ['Next', 'Submit application', 'Apply', 'Send', 'Submit and continue', 'Continue to submit',
          'Confirm and proceed', 'Save and continue', 'Apply & continue']
FINAL = 'Check this page, then click Next or Submit yourself.'
NO_FORM = 'Open the application form, then press Start.'


def buttons(kind):
    return '<form id="f">' + field('First name', 'fn') + ''.join(
        f'<button {kind} id="b{i}">{label}</button>' for i, label in enumerate(LABELS)) + '</form>'


def check_page(b, url, kind):
    p = open_page(b, buttons(kind), url=url)
    start(p)
    wait_idle(p)
    p.wait_for_timeout(500)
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
        wait_idle(p)
        assert events(p) == [], events(p)
        assert NO_FORM in panel_text(p), panel_text(p)
        assert not [m for m in p.evaluate('__msgs') if m.get('type') == 'armContinue']


@case('success wording in a hidden script does not count as submitted')
def t9(b):
    p = open_page(b, field('First name', 'fn') + '<div>' * 9 + '<script type="application/json">{"ok": "Your application submitted"}</script>' + '</div>' * 9,
                  url='https://jobs.lever.co/acme/1/apply')
    start(p)
    wait_idle(p)
    assert values(p)['fn'] == 'Asha', panel_text(p)
    assert not p.evaluate('__store.appliedJobs')
    p = open_page(b, '<div>' * 9 + '<p>Application submitted!</p>' + '</div>' * 9, url='https://jobs.lever.co/acme/1/thanks')
    assert p.evaluate("isATSDone(detectATS('jobs.lever.co'))") is True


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
