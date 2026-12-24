from harness import case, field, main, open_page, panel_text, start, status, values, wait_idle

FORM = field('First name', 'fn') + field('Email', 'em')
STEP2 = field('City', 'city') + field('Postcode', 'pc') + field('Job title', 'jt')
SWAP = """h => { [...document.body.children].forEach(n => { if (!String(n.id).startsWith('vita-')) n.remove(); });
    document.body.insertAdjacentHTML('afterbegin', h); }"""


@case('ordinary wording about applications does not block a fill')
def t(b):
    for text in ['This application takes five minutes to complete.', 'Incomplete applications received after Friday are not considered.']:
        for url in ['https://careers.testco.example/apply', 'https://jobs.lever.co/acme/1/apply']:
            p = open_page(b, f'<p>{text}</p>' + FORM, url=url)
            start(p)
            wait_idle(p)
            assert values(p)['fn'] == 'Asha', (url, panel_text(p))


@case('a progress message on the next step is not a submission')
def t2(b):
    p = open_page(b, FORM)
    start(p)
    wait_idle(p)
    p.evaluate(SWAP, '<p>Your application is 50% complete</p>' + STEP2)
    p.wait_for_timeout(1500)
    assert not p.evaluate('__store.appliedJobs'), panel_text(p)
    assert 'Fill this page' in panel_text(p)


@case('a step that changes during a fill is not filled')
def t3(b):
    for delay in [300, 1300, 1600]:
        p = open_page(b, FORM + field('Last name', 'ln') + field('Phone', 'ph'))
        start(p)
        p.wait_for_timeout(delay)
        p.evaluate(SWAP, STEP2)
        p.wait_for_timeout(5000)
        assert values(p) == {'city': '', 'pc': '', 'jt': ''}, (delay, values(p))
        assert 'Fill this page' in panel_text(p) and status(p)['state'] == 'done'


@case('a confirmation page is recorded once and counted once')
def t4(b):
    p = open_page(b, '<h1>Thank you for applying</h1><p>Your application has been submitted.</p>', url='https://jobs.lever.co/acme/1/thanks')
    p.evaluate("__store.appliedJobs = [{id: 1, url: 'https://other.example/', date: new Date().toISOString()}]; __store.appliedCount = 1; 0")
    for _ in range(2):
        start(p)
        wait_idle(p)
    assert len(p.evaluate('__store.appliedJobs')) == 2 and p.evaluate('__store.appliedCount') == 2
    assert not [m for m in p.evaluate('__msgs') if m.get('type') == 'incrementCount']


main()
