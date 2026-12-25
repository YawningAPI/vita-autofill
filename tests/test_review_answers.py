from harness import PROFILE, case, field, main, open_full_page, open_page, panel_text, select, start, values, wait_idle

YN = ['Yes', 'No']


def bank(**kw):
    return dict(answerBank=[dict(id=k, question=k.replace('_', ' '), answer=v) for k, v in kw.items()])


def fill(b, html, url='https://careers.testco.example/apply', **over):
    p = open_page(b, html, profile=dict(PROFILE, **over), url=url)
    start(p)
    wait_idle(p)
    return values(p)


def ask(b, questions, **over):
    got = fill(b, ''.join(select(q, f'q{i}', YN) for i, q in enumerate(questions)), **over)
    return [got[f'q{i}'] for i in range(len(questions))]


@case('legal answers for one country are not used for another')
def t(b):
    qs = ['Are you authorized to work in the United States?', 'Will you require sponsorship to work in the US?', 'Are you legally authorized to work in the U.S. without sponsorship?',
          'Do you have the right to work in Ireland?', 'Do you have the right to work in the UK?', 'Are you authorized to work in Northern Ireland?', 'Do you require sponsorship to join us?']
    want = ['', '', '', '', 'Yes', 'Yes', 'No']
    assert ask(b, qs, workRegion='uk', visaType='uk_citizen') == want
    saved = bank(legally_authorized='yes', sponsorship_now='no', sponsorship_future='no')
    saved['answerBank'][0]['question'] = 'Are you legally authorized to work in the country you are applying in?'
    got = ask(b, qs, workRegion='uk', **saved)
    assert got == want, got


@case('site rules do not answer for another country either')
def t1(b):
    p = open_page(b, select('Are you authorized to work in the United States?', 'a', YN) + select('Are you authorized to work in the UK?', 'u', YN))
    got = p.evaluate("""() => { const pr = {workRegion: 'uk', legallyAuthorized: 'yes', visaSponsorship: 'no'};
        return [a, u].map(e => vitaLegalCountryMismatch(e, pr)); }""")
    assert got == [True, False], got


@case('questions that only sound like a standard one stay blank')
def t2(b):
    qs = ['Have you previously worked with Salesforce?', 'Have you ever worked in a regulated environment?', 'Have you ever worked for Deloitte?', 'Do you have over 18 months of experience in sales?',
          'Has your driving licence ever been revoked?', 'Have you ever failed a background check?', 'Do you require relocation assistance?', 'Are you willing to sign a non-compete agreement?',
          'Are you unable to relocate?', 'Has your visa ever been refused?', 'Are you under 18?']
    got = ask(b, qs, workRegion='uk', visaType='uk_citizen', **bank(worked_for_company='no', over_18='yes', drivers_license='yes', background_check='yes', willing_relocate='yes', noncompete='no'))
    assert got == [''] * len(qs), dict(zip(qs, got))


@case('the real standard questions are still answered')
def t3(b):
    qs = ['Have you previously worked for Testco?', 'Have you ever been employed by us?', 'Have you worked for this company before?', 'Are you 18 years of age or older?', 'Do you hold a valid driving licence?',
          'Are you willing to undergo a background check?', 'Are you willing to relocate?', 'Are you bound by a non-compete agreement?']
    got = ask(b, qs, **bank(worked_for_company='no', over_18='yes', drivers_license='yes', background_check='yes', willing_relocate='yes', noncompete='no'))
    assert got == ['No', 'No', 'No', 'Yes', 'Yes', 'Yes', 'Yes', 'No'], dict(zip(qs, got))


@case('adverse questions are listed for the user and never sent to the AI')
def t4(b):
    p = open_page(b, '<p></p>')
    f = "q => vitaIsUnansweredFact({label: q, type: 'select', options: ['Yes', 'No'], section: ''}, {}, [])"
    for q in ['Has your driving licence ever been revoked?', 'Have you ever failed a background check?', 'Are you under 18?', 'Are you authorized to work in the United States?']:
        assert p.evaluate(f, q), q


@case('town, location and address labels are filled')
def t5(b):
    countries = ['France', 'United Kingdom']
    html = (field('Town/City', 'a') + field('Location (City)', 'b') + field('Your current address', 'c') + field('City / Town *', 'd') + field('Your city', 'e')
            + select('Where are you based?', 'f', countries) + select('Which country do you currently live in?', 'g', countries) + select('Country you live in', 'h', countries))
    got = fill(b, html)
    assert [got[k] for k in 'abcdefgh'] == ['Manchester', 'Manchester', '12 Oak Street', 'Manchester', 'Manchester'] + ['United Kingdom'] * 3, got


@case('answers copied from region presets are withheld until confirmed')
def t6(b):
    q = lambda i, a, at: dict(id=i, question=i, type='yes_no', category='logistics', answer=a, origin='curated', status='answered' if a else 'needs_review', updatedAt=at)
    saved = [q('sponsorship_now', 'no', 1000), q('legally_authorized', 'yes', 1003), q('willing_relocate', 'yes', 1000), q('drivers_license', 'no', 900000), q('notice_period', '', 1001)]
    p = open_full_page(b, answerBank=saved, answerBankVersion=2)
    get = lambda pg: pg.evaluate("Object.fromEntries(__store.answerBank.map(q => [q.id, q.answer]))")
    got = get(p)
    assert [got[k] for k in ['sponsorship_now', 'legally_authorized', 'willing_relocate', 'drivers_license']] == ['', '', '', 'no'], got
    assert 'Yes' in p.text_content('[data-ab-card="legally_authorized"] [data-ab-previous]')
    got = ask(b, ['Are you authorized to work in the UK?', 'Do you hold a valid driving licence?'], answerBank=saved, answerBankVersion=2)
    assert got == ['', 'No'], got


main()
