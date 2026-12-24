from harness import case, main, open_page, start, values, wait_idle


@case('each added row gets its own job')
def t(b):
    p = open_page(b, '<section class="work-experience"><h2>Work experience</h2><div id="rows"><div class="work-item"><label>Company<input id="c1"></label><label>Job title<input id="t1"></label></div></div>'
                     '<button type="button" id="add">Add another</button></section>')
    p.evaluate("""() => add.addEventListener('click', () => { const n = document.querySelectorAll('.work-item').length + 1;
        const d = document.createElement('div'); d.className = 'work-item';
        d.innerHTML = `<label>Company<input id="c${n}"></label><label>Job title<input id="t${n}"></label>`; rows.append(d); })""")
    start(p)
    wait_idle(p)
    assert values(p) == {'c1': 'Acme', 't1': 'Data Engineer', 'c2': 'Globex', 't2': 'Analyst'}, values(p)


@case('a row with only a company box gets its own job, however slowly it appears')
def t2(b):
    for delay in [0, 1500]:
        p = open_page(b, '<section class="work-experience"><h2>Work experience</h2><div id="rows"><div class="work-item"><label>Company<input id="c1"></label></div></div>'
                         '<button type="button" id="add">Add another</button></section>')
        p.evaluate("""d => add.addEventListener('click', () => setTimeout(() => { const n = document.querySelectorAll('.work-item').length + 1;
            const e = document.createElement('div'); e.className = 'work-item'; e.innerHTML = `<label>Company<input id="c${n}"></label>`; rows.append(e); }, d))""", delay)
        start(p)
        wait_idle(p)
        assert values(p) == {'c1': 'Acme', 'c2': 'Globex'}, (delay, values(p))


@case('rows already on the page get one job each')
def t3(b):
    row = lambda n: f'<div class="work-item"><label>Company<input id="c{n}"></label><label>Job title<input id="t{n}"></label></div>'
    p = open_page(b, f'<section class="work-experience"><h2>Work experience</h2>{row(1)}{row(2)}</section>')
    start(p)
    wait_idle(p)
    assert values(p) == {'c1': 'Acme', 't1': 'Data Engineer', 'c2': 'Globex', 't2': 'Analyst'}, values(p)


main()
