from harness import PROFILE, case, field, main, open_page, panel_text, start, status, stop, values, wait_idle

FORM = field('First name', 'fn') + field('Last name', 'ln') + field('Email', 'em')
LEVER = 'https://jobs.lever.co/acme/1/apply'
ROWS = ('<section class="work-experience"><h2>Work experience</h2><div id="rows"><div class="work-item"><label>Company<input id="c1"></label></div></div>'
        '<button type="button" id="add">Add another</button></section>')
ADD_ROW = """() => add.addEventListener('click', () => { const n = document.querySelectorAll('.work-item').length + 1;
    const d = document.createElement('div'); d.className = 'work-item'; d.innerHTML = `<label>Company<input id="c${n}"></label>`; rows.append(d); })"""


@case('Stop then immediate Start leaves exactly one active run')
def t(b):
    p = open_page(b, FORM + ROWS)
    p.evaluate(ADD_ROW)
    start(p)
    p.wait_for_timeout(300)
    stop(p)
    start(p)
    wait_idle(p)
    p.wait_for_timeout(500)
    got = values(p)
    assert got['fn'] == 'Asha' and [got.get('c1'), got.get('c2')] == ['Acme', 'Globex'], got
    assert 'c2' in got and 'c3' not in got, got


@case('Stop means nothing more is written, and an old run cannot revive')
def t2(b):
    p = open_page(b, FORM)
    start(p)
    p.wait_for_timeout(300)
    stop(p)
    old = p.evaluate('vitaRun.runId')
    p.wait_for_timeout(3500)
    assert values(p) == {'fn': '', 'ln': '', 'em': ''}, values(p)
    assert 'Stopped' in panel_text(p)
    assert p.evaluate("id => [vitaRun.set(id - 1, 'filling'), vitaRun.set(id, 'done'), vitaRun.state]", old) == [False, False, 'stopped']


@case('panel and status message agree in every state')
def t3(b):
    p = open_page(b, FORM)
    assert status(p) == {'running': False, 'state': 'idle'}
    start(p)
    assert status(p) == {'running': True, 'state': 'filling'}
    assert 'Filling' in panel_text(p)
    wait_idle(p)
    assert status(p) == {'running': True, 'state': 'watching'}
    assert 'Filling new fields' in panel_text(p) and 'Check this page' in panel_text(p)
    stop(p)
    assert status(p) == {'running': False, 'state': 'stopped'}
    assert 'Stopped' in panel_text(p) and 'Filling new fields' not in panel_text(p)
    assert p.evaluate('__store.isRunning') is False
    kinds = [m['type'] for m in p.evaluate('__msgs') if m.get('type') in ('botStarted', 'botStopped')]
    assert kinds == ['botStarted', 'botStopped'], kinds


@case('text typed during a fill is kept')
def t4(b):
    for url in [LEVER, 'https://careers.testco.example/apply']:
        p = open_page(b, FORM + '<div><label for="cb"><input type="checkbox" id="cb"> x</label></div>', url=url)
        start(p)
        p.click('#ln')
        p.keyboard.type('Smith')
        p.click('#em')
        p.keyboard.type('a')
        p.keyboard.press('Backspace')
        wait_idle(p)
        got = values(p)
        assert (got['fn'], got['ln'], got['em']) == ('Asha', 'Smith', ''), got


@case('a value present before Start is kept on a known platform')
def t5(b):
    p = open_page(b, '<div><label>Full name<input id="nm" name="name" value="A. Other"></label></div>' + field('Email', 'email', 'text', 'value="me@x.com"')
                  + field('Phone', 'phone', 'tel'), url=LEVER)
    p.evaluate("fillATSForm(ATS_REGISTRY.find(a => a.id === 'lever'), {firstName: 'Asha', lastName: 'Rao', email: 'asha@example.com', phone: '+44 7700 900123'})")
    got = values(p)
    assert (got['nm'], got['email']) == ('A. Other', 'me@x.com'), got
    assert got['phone'], got


@case('an AI answer that arrives after Stop and Start is thrown away')
def t6(b):
    ai = dict(PROFILE, aiConfig={'enabled': True, 'provider': 'openai'})
    p = open_page(b, '<div><label for="q">Why do you want this job?</label><textarea id="q"></textarea></div>', profile=ai)
    p.evaluate("""() => { const send = chrome.runtime.sendMessage; window.__calls = 0;
        chrome.runtime.sendMessage = (m, cb) => {
          if (!m || m.type !== 'generateWholeFormAutofill') return send(m, cb);
          const n = ++window.__calls;
          const res = { success: true, ok: true, answers: m.payload.fields.map(f => ({ fieldId: f.fieldId || f.id, value: 'answer ' + n, confidence: 0.95 })) };
          const p = new Promise(r => setTimeout(() => r(res), n === 1 ? 4000 : 7000));
          if (cb) p.then(cb); return p; }; }""")
    start(p)
    p.wait_for_function('window.__calls === 1')
    stop(p)
    start(p)
    p.wait_for_function('window.__calls === 2')
    p.wait_for_timeout(3000)
    assert values(p)['q'] == '', values(p)
    p.wait_for_timeout(5000)
    assert values(p)['q'] == 'answer 2', values(p)


main()
