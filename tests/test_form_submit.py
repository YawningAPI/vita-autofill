from harness import case, field, main, open_page, select, start, stop, values, wait_idle

FORM = ('<form id="f" action="javascript:void(window.left=1)">' + field('First name', 'fn')
        + select('Country', 'co', ['France', 'United Kingdom'], 'onchange="this.form.submit()"') + '<button type="button" id="go">Submit</button></form>')
COUNT = """() => { window.sent = 0; window.left = 0; const s = HTMLFormElement.prototype.submit;
    go.onclick = () => setTimeout(() => f.submit(), 200); }"""


@case('page code calling form.submit() cannot submit during a fill, and the user still can')
def t(b):
    p = open_page(b, FORM)
    p.evaluate(COUNT)
    start(p)
    wait_idle(p)
    p.wait_for_timeout(300)
    assert values(p)['co'] == 'United Kingdom' and p.evaluate('left') == 0, (values(p), p.evaluate('left'))
    p.click('#go')
    p.wait_for_timeout(600)
    assert p.evaluate('left') == 1


@case('after Stop the page can submit normally')
def t2(b):
    p = open_page(b, FORM)
    p.evaluate(COUNT)
    start(p)
    stop(p)
    p.evaluate('f.submit()')
    p.wait_for_timeout(300)
    assert p.evaluate('left') == 1


main()
