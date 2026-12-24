from harness import PROFILE, case, field, main, open_page, select, start, values, wait_idle

PH = lambda i, label, attrs='': field(label, i, 'tel', attrs)


def fill(b, html, **over):
    p = open_page(b, html, profile=dict(PROFILE, **over))
    start(p)
    wait_idle(p)
    return values(p)


@case('the number decides its own country code')
def t(b):
    p = open_page(b, '<p></p>')
    for phone, code, want in [
        ('+44 7700 900123', '+1', '+447700900123'), ('0044 7700 900123', '+1', '+447700900123'),
        ('07700 900123', '+44', '+447700900123'), ('+1 555 123 4567', '+44', '+15551234567'),
        ('+91 98765 43210', '+44', '+919876543210'), ('+353 85 123 4567', '+44', '+353851234567'),
        ('+421 905 123 456', '', '+421905123456'), ('447700900123', '+44', '+447700900123'),
    ]:
        got = p.evaluate("([phone, c]) => vitaPhoneParts({phone, phoneCountryCode: c, country: 'United Kingdom'}).e164", [phone, code])
        assert got == want, (phone, code, got)


@case('one box, separate code control, separate international box, extension')
def t2(b):
    assert fill(b, PH('a', 'Phone'), phoneCountryCode='+1')['a'] == '+44 7700900123'
    got = fill(b, '<div>' + select('Country code', 'cc', ['United States (+1)', 'United Kingdom (+44)']) + PH('a', 'Phone number') + '</div>')
    assert (got['cc'], got['a']) == ('United Kingdom (+44)', '7700900123'), got
    got = fill(b, PH('a', 'Phone') + PH('i', 'International phone number') + PH('x', 'Extension'))
    assert (got['a'], got['i'], got['x']) == ('07700900123', '+44 7700900123', ''), got


@case('a country code text box gets the dial code, not the country name')
def t3(b):
    for label in ['Country code', 'Country Code *', 'Dialling code', 'Phone country code']:
        got = fill(b, field(label, 'cc') + PH('a', 'Phone number'))
        assert got['cc'] in ('+44', '44'), (label, got)


main()
