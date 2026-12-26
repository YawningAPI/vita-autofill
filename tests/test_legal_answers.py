from harness import PROFILE, case, field, main, open_page, panel_text, select, start, values, wait_idle

YN = ['Yes', 'No']


def bank(**kw):
    return dict(answerBank=[dict(id=k, question=k.replace('_', ' '), answer=v) for k, v in kw.items()])


def fill(b, html, **over):
    p = open_page(b, html, profile=dict(PROFILE, **over))
    start(p)
    wait_idle(p)
    return p, values(p)


LEGAL = ['Are you legally authorized to work in the UK?', 'Do you require visa sponsorship?', 'Will you require sponsorship in the future?',
         'Do you have a valid driving licence?', 'Are you willing to relocate?', 'Do you hold a security clearance?', 'Are you over 18?']


@case('unset legal answers stay blank and are listed')
def t(b):
    for url in ['https://careers.testco.example/apply', 'https://jobs.lever.co/acme/1/apply']:
        p = open_page(b, ''.join(select(q, f'q{i}', YN) for i, q in enumerate(LEGAL)) + field('Describe your right to work', 'rtw'), url=url)
        start(p)
        wait_idle(p)
        assert not any(values(p).values()), (url, values(p))
        assert 'authorized to work' in panel_text(p)


@case('legacy preset values are not treated as answers')
def t1(b):
    _, got = fill(b, select(LEGAL[0], 'a', YN) + select(LEGAL[1], 's', YN), legallyAuthorized='yes', visaSponsorship='no')
    assert got == {'a': '', 's': ''}, got


@case('saved legal answers and a chosen visa status are used')
def t2(b):
    html = ''.join(select(q, f'q{i}', YN) for i, q in enumerate(LEGAL))
    _, got = fill(b, html, **bank(legally_authorized='yes', sponsorship_now='no', sponsorship_future='yes', drivers_license='no',
                                  willing_relocate='yes', security_clearance='no', over_18='yes'))
    assert list(got.values()) == ['Yes', 'No', 'Yes', 'No', 'Yes', 'No', 'Yes'], got
    _, got = fill(b, html, workRegion='uk', visaType='uk_citizen')
    assert [got['q0'], got['q1'], got['q2'], got['q3']] == ['Yes', 'No', 'No', ''], got


@case('authorized without sponsorship')
def t3(b):
    q = select('Are you authorized to work without sponsorship?', 'q', YN)
    for auth, sp, want in [('yes', 'no', 'Yes'), ('yes', 'yes', 'No'), ('no', 'no', 'No'), ('yes', '', ''), ('', 'no', '')]:
        _, got = fill(b, q, **bank(legally_authorized=auth, sponsorship_now=sp))
        assert got['q'] == want, (auth, sp, got)


@case('a country named only in the heading blocks the answer')
def t_heading(b):
    html = '<fieldset><legend>Working in the United States</legend>' + field('Do you have a valid work permit?', 'q') + '</fieldset>'
    p = open_page(b, html, profile=dict(PROFILE, workRegion='uk', visaType='uk_citizen', legallyAuthorized='yes',
                  answerBank=[dict(id='nq_1', question='Do you have a valid work permit?', answer='yes')]))
    start(p)
    wait_idle(p)
    assert values(p)['q'] == '', values(p)


@case('AI is not asked for nationality or unset legal answers')
def t9(b):
    p = open_page(b, field('Nationality', 'n') + select(LEGAL[0], 'a', YN) + field('Degree classification', 'w'),
                  profile=dict(PROFILE, aiConfig={'enabled': True, 'provider': 'openai'}))
    p.evaluate("""() => { const send = chrome.runtime.sendMessage; window.__asked = [];
        chrome.runtime.sendMessage = (m, cb) => { if (!m || !/Autofill/.test(m.type)) return send(m, cb);
          __asked.push(...(m.payload ? m.payload.fields : m.fieldDescriptions).map(f => f.label));
          const r = Promise.resolve({success: true, ok: true, answers: [], mappings: []}); if (cb) r.then(cb); return r; }; }""")
    start(p)
    wait_idle(p)
    asked = ' | '.join(p.evaluate('__asked'))
    assert 'Degree classification' in asked and 'Nationality' not in asked and 'authorized' not in asked, asked
    assert 'Nationality' in panel_text(p), panel_text(p)


main()
