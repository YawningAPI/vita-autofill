from harness import case, field, main, open_page, panel_text, start, status, stop, values, wait_idle

FORM = field('First name', 'fn') + field('Email', 'em')
UNKNOWN = 'https://careers.testco.example/apply'
LEVER = 'https://jobs.lever.co/acme/1/apply'


def add(p, html):
    p.evaluate("h => document.body.insertAdjacentHTML('beforeend', h)", html)


@case('a field added while watching is filled, on known and unknown sites')
def t(b):
    for url in [UNKNOWN, LEVER]:
        p = open_page(b, FORM, url=url)
        start(p)
        wait_idle(p)
        assert 'Filling new fields' in panel_text(p)
        add(p, field('Last name', 'ln'))
        p.wait_for_timeout(1500)
        wait_idle(p)
        assert values(p)['ln'] == 'Rao', (url, values(p))
        assert status(p)['state'] == 'watching'


@case('after Stop an added field stays empty and the panel says Stopped')
def t2(b):
    p = open_page(b, FORM)
    start(p)
    wait_idle(p)
    stop(p)
    add(p, field('Last name', 'ln'))
    p.wait_for_timeout(2500)
    assert values(p)['ln'] == '', values(p)
    assert 'Stopped' in panel_text(p) and status(p)['state'] == 'stopped'


@case('the watch ends 30 seconds after the last fill')
def t3(b):
    p = open_page(b, FORM, clock=True)
    start(p)
    for _ in range(60):
        p.clock.run_for(250)
        if status(p)['state'] == 'watching':
            break
    p.clock.run_for(28000)
    assert status(p)['state'] == 'watching'
    p.clock.run_for(3000)
    assert status(p) == {'running': False, 'state': 'done'}
    assert 'Check this page' in panel_text(p) and 'Filling new fields' not in panel_text(p)


@case('a page that merely mentions submitted applications is not recorded')
def t8(b):
    p = open_page(b, FORM + '<div id="x"></div>')
    start(p)
    wait_idle(p)
    p.evaluate("x.textContent = 'An application submitted after Friday will not be considered.'")
    p.wait_for_timeout(1500)
    assert not p.evaluate('__store.appliedJobs || []').__len__()


main()
