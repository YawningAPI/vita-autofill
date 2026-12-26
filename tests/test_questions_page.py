import json

from harness import case, main, open_full_page, read


def options(p, sel):
    return p.eval_on_selector(sel, 'e => [...e.options].map(o => o.text)')


def bank(p, i):
    return p.evaluate("i => ((__store.answerBank || []).find(q => q.id === i) || {}).answer", i)


@case('standard questions are dropdowns that start as Not set')
def t(b):
    p = open_full_page(b)
    for i in ['legally_authorized', 'sponsorship_now', 'willing_relocate', 'drivers_license', 'over_18', 'worked_for_company']:
        sel = f'[data-ab-select="{i}"]'
        assert options(p, sel) == ['Not set', 'Yes', 'No'], (i, options(p, sel))
        assert p.eval_on_selector(sel, 'e => e.value') == ''
    p.select_option('[data-ab-select="over_18"]', 'yes', force=True)
    p.wait_for_timeout(300)
    assert bank(p, 'over_18') == 'yes'
    p.select_option('[data-ab-select="over_18"]', '', force=True)
    p.wait_for_timeout(300)
    assert bank(p, 'over_18') == ''


@case('the version shown comes from the manifest')
def t_version(b):
    p = open_full_page(b)
    assert p.text_content('#app-version') == json.loads(read('manifest.json'))['version_name']


@case('Other allows custom text, which is shown again later')
def t2(b):
    p = open_full_page(b)
    p.select_option('[data-ab-select="notice_period"]', label='Other…', force=True)
    p.fill('[data-ab-text="notice_period"]', '6 weeks')
    p.press('[data-ab-text="notice_period"]', 'Tab')
    p.wait_for_timeout(400)
    assert bank(p, 'notice_period') == '6 weeks'
    assert p.eval_on_selector('[data-ab-select="notice_period"]', 'e => e.value') == '6 weeks'


@case('a new question reaches people who already have saved answers')
def t3(b):
    p = open_full_page(b, answerBank=[dict(id='notice_period', question='What is your notice period?', type='select', options=['1 month'], answer='1 month', status='answered')], answerBankVersion=2)
    assert p.query_selector('[data-ab-select="over_18"]') and bank(p, 'notice_period') == '1 month'


@case('country and nationality are lists, and choosing a region answers nothing')
def t4(b):
    p = open_full_page(b, country='UK', visaType='uk_citizen', workRegion='uk')
    assert p.eval_on_selector('#country', 'e => [e.tagName, e.value]') == ['SELECT', 'United Kingdom']
    assert options(p, '#nationality')[0] == 'Not set' and 'British' in options(p, '#nationality')
    assert p.eval_on_selector('#nationality', 'e => e.value') == ''
    assert 'British' in p.text_content('#nationality-hint')
    assert not p.evaluate('__store.nationality')
    p.evaluate("() => { workRegion.value = 'us'; workRegion.dispatchEvent(new Event('change')); }")
    p.wait_for_timeout(900)
    s = p.evaluate('__store')
    assert s['country'] == 'United Kingdom', s['country']
    assert not any(s.get(k) for k in ['visaSponsorship', 'legallyAuthorized', 'willingToRelocate', 'driversLicense']), s
    p.evaluate("() => { nationality.value = 'Indian'; nationality.dispatchEvent(new Event('change')); }")
    p.wait_for_timeout(900)
    assert p.evaluate('__store.nationality') == 'Indian'


@case('the phone note explains which country code is used')
def t5(b):
    p = open_full_page(b, phone='+44 7700 900123', phoneCountryCode='+1')
    assert '+44' in p.text_content('#phone-note') and p.eval_on_selector('#phone-note', 'e => !e.hidden')
    p = open_full_page(b, phone='07700 900123', phoneCountryCode='+44')
    assert p.eval_on_selector('#phone-note', 'e => e.hidden')
    p = open_full_page(b)
    assert p.eval_on_selector('#phoneCountryCode', 'e => [e.value, e.options[0].text]') == ['', 'Not set']


main()
