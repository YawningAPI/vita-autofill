from harness import PROFILE, case, field, main, open_page, panel_text, select, start, values, wait_idle

YN = ['Yes', 'No']


def ans(**kw):
    return [dict(id=k, question=q, answer=a) for k, (q, a) in kw.items()]


def bank(**kw):
    return dict(answerBank=[dict(id=k, question=k.replace('_', ' '), answer=v) for k, v in kw.items()])


def fill(b, html, **over):
    p = open_page(b, html, profile=dict(PROFILE, **over))
    start(p)
    wait_idle(p)
    return p, values(p)


def radios(label, name, opts):
    return f'<fieldset><legend>{label}</legend>' + ''.join(f'<label><input type="radio" name="{name}" id="{name}{i}"> {o}</label>' for i, o in enumerate(opts)) + '</fieldset>'

@case('a saved answer is not reused when the distinguishing word differs')
def t4(b):
    saved = ans(x=('How many years of Python experience do you have?', '5'))
    html = field('How many years of Java experience do you have?', 'j') + field('How many years of experience with Python do you have?', 'p')
    _, got = fill(b, html, answerBank=saved)
    assert got == {'j': '', 'p': '5'}, got


@case('loose words never pull in profile values')
def t5(b):
    labels = ['Personal statement', 'Community involvement', 'Cancellation period', 'Terrace name', 'Years in role', 'Custom field 3', 'Opportunity title', 'Hotel preference']
    _, got = fill(b, ''.join(field(l, f'x{i}') for i, l in enumerate(labels)))
    assert not any(got.values()), got
    p = open_page(b, '<p></p>')
    assert p.evaluate("['Terrace name', 'Race', 'Race / Ethnicity', 'Gender'].map(VITA_TAXONOMY.isEEOQuestion)") == [False, True, True, True]


@case('correct generic fills are kept, by label or by field name')
def t6(b):
    html = (field('First name *', 'a') + field('Surname', 'b') + field('Your email address', 'c') + field('City *', 'd') + field('Postcode', 'e')
            + field('Current job title', 'f') + field('LinkedIn profile URL', 'g') + field('Street address', 'h') + field('Total years of experience', 'i')
            + field('Vorname', 'j', 'text', 'autocomplete="given-name"') + field('Mobile phone number', 'k') + field('Address line 2', 'l'))
    p, got = fill(b, html)
    want = dict(a='Asha', b='Rao', c='asha@example.com', d='Manchester', e='M1 2AB', f='Data Engineer', g='https://linkedin.com/in/x', h='12 Oak Street', i='4', j='Asha', k='+44 7700900123', l='Flat 4')
    assert got == want, {k: (got[k], want[k]) for k in want if got[k] != want[k]}
    p = open_page(b, field('City *', 'd') + field('Town', 't'))
    assert p.evaluate("vitaScanFields().map(f => f.required)") == [True, False]


@case('notice period is converted to the form control')
def t7(b):
    html = (field('Notice period', 'a') + field('Notice period (days)', 'b', 'number') + field('Notice period in weeks', 'c', 'number') + field('Notice period', 'd', 'number')
            + select('What is your notice period?', 'e', ['Immediately', '2 weeks', '4 weeks', '3 months']) + select('Notice period ', 'g', ['1 week', '2 weeks'])
            + radios('How much notice must you give?', 'r', ['None', '1 month', '2 months']))
    _, got = fill(b, html, **bank(notice_period='1 month'))
    assert [got[k] for k in 'abcdeg'] == ['1 month', '30', '4', '', '4 weeks', ''], got
    assert [got['r0'], got['r1'], got['r2']] == [False, True, False], got


@case('standard yes/no answers cover select, radio, text and checkbox')
def t8(b):
    box = lambda i, t: f'<div><label><input type="checkbox" id="{i}"> {t}</label></div>'
    html = (select('Have you previously worked for Testco?', 'a', YN) + radios('Are you at least 18 years of age?', 'r', YN) + field('Are you willing to travel?', 't')
            + box('o', 'I am over 18 years of age') + box('m', 'Send me marketing emails') + select('Are you under 18?', 'u', YN))
    _, got = fill(b, html, **bank(worked_for_company='no', over_18='yes', willing_travel='yes'))
    assert (got['a'], got['r0'], got['r1'], got['t'], got['o'], got['m'], got['u']) == ('No', True, False, 'Yes', True, False, ''), got


main()
