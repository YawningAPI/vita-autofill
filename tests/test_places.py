from harness import PROFILE, case, field, main, open_page, panel_text, select, start, values, wait_idle

BR = dict(nationality='British')


def fill(b, html, **over):
    p = open_page(b, html, profile=dict(PROFILE, **over))
    start(p)
    wait_idle(p)
    return p, values(p)


def pick(p, kind, options, **profile):
    i = p.evaluate("([k, o, pr]) => vitaPlaceOption(k, o, o, pr)", [kind, options, profile])
    return options[i] if i >= 0 else ''


@case('countries match by whole name or alias only')
def t(b):
    p = open_page(b, '<p></p>')
    uk, us = dict(country='UK'), dict(country='US')
    for prof, options, want in [
        (uk, ['Ukraine', 'United Kingdom'], 'United Kingdom'), (us, ['Australia', 'Belarus', 'United States'], 'United States'),
        (dict(country='USA'), ['France', 'United States of America'], 'United States of America'),
        (dict(country='United Kingdom'), ['France', 'UK'], 'UK'), (dict(country='United Kingdom'), ['Great Britain', 'Spain'], 'Great Britain'),
        (dict(country='United Kingdom', city='Manchester'), ['England', 'Scotland', 'Wales', 'Northern Ireland'], 'England'),
        (dict(country='United Kingdom', city='Nowhere'), ['England', 'Scotland', 'Wales', 'Northern Ireland'], ''),
        (uk, ['Ukraine', 'Uganda'], ''), (dict(country='Niger'), ['Nigeria', 'France'], ''),
        (uk, ['GB', 'US', 'FR'], 'GB'), (dict(country='Ireland'), ['Northern Ireland', 'Ireland'], 'Ireland'),
        (dict(country='Guinea'), ['Papua New Guinea', 'Guinea-Bissau', 'Guinea'], 'Guinea'),
    ]:
        got = pick(p, 'country', options, **prof)
        assert got == want, (prof, options, got)


@case('counties follow the saved county, then the city')
def t2(b):
    p = open_page(b, '<p></p>')
    for options, none, lancs in [
        (['Greater Manchester', 'Lancashire'], 'Greater Manchester', 'Lancashire'), (['Manchester', 'Lancashire'], 'Manchester', 'Lancashire'),
        (['Lancashire', 'Cheshire'], '', 'Lancashire'), (['Greater Manchester', 'Cheshire'], 'Greater Manchester', ''),
        (['North West', 'London'], 'North West', 'North West'), (['England', 'Scotland', 'Wales'], 'England', 'England'),
    ]:
        base = dict(city='Manchester', country='United Kingdom')
        assert pick(p, 'county', options, **base) == none, (options, pick(p, 'county', options, **base))
        assert pick(p, 'county', options, county='Lancashire', **base) == lancs, options
    assert pick(p, 'county', ['New Jersey', 'New York'], state='NY', country='US', city='Buffalo') == 'New York'


@case('nationality, citizenship and birth country are never taken from residence')
def t3(b):
    labels = ['Nationality', 'Citizenship', 'Country of citizenship', 'Country of birth']
    html = ''.join(field(l, f't{i}') + select(l + ' ', f's{i}', ['France', 'United Kingdom']) for i, l in enumerate(labels))
    p, got = fill(b, html)
    assert not any(got.values()), got
    assert 'Nationality' in panel_text(p)
    p, got = fill(b, html, **BR)
    assert [got[f't{i}'] for i in range(4)] == ['British', 'British', 'United Kingdom', ''], got
    assert [got[f's{i}'] for i in range(4)] == ['United Kingdom'] * 3 + [''], got


COMBO = """<div><label for="{i}">{l}</label><input id="{i}" role="combobox" aria-expanded="false" aria-controls="{i}-l" autocomplete="off"><ul id="{i}-l" role="listbox"></ul></div>
<script>(() => {{ const el = document.getElementById('{i}'), ul = document.getElementById('{i}-l'), all = {o};
  el.addEventListener('input', () => setTimeout(() => {{ ul.innerHTML = '';
    all.filter(t => el.value.length > 1 && t.toLowerCase().includes(el.value.toLowerCase())).forEach(t => {{ const li = document.createElement('li'); li.setAttribute('role', 'option');
      li.textContent = t; li.onclick = () => {{ el.value = t; ul.innerHTML = ''; el.dispatchEvent(new Event('change', {{bubbles: true}})); }}; ul.append(li); }}); }}, 150)); }})()</script>"""


@case('text boxes, dropdowns and search boxes, required and optional')
def t4(b):
    for req in ['', 'required']:
        html = (field('Country' + (' *' if req else ''), 'co', 'text', req) + select('Country of residence', 'cos', ['Ukraine', 'UK'], req)
                + field('Nationality', 'na', 'text', req) + select('Nationality ', 'nas', ['Brazilian', 'British'], req)
                + field('County', 'cy', 'text', req) + select('County ', 'cys', ['Lancashire', 'Greater Manchester'], req))
        _, got = fill(b, html, **BR)
        assert [got[k] for k in ['co', 'cos', 'na', 'nas', 'cy', 'cys']] == ['United Kingdom', 'UK', 'British', 'British', 'Greater Manchester', 'Greater Manchester'], (req, got)


@case('a search box picks the exact option and is cleared when none matches')
def t5(b):
    p, got = fill(b, COMBO.format(i='c1', l='Country', o='["Ukraine", "United Kingdom", "United States"]')
                  + COMBO.format(i='c2', l='County', o='["Greater Manchester East", "Cheshire"]'))
    assert (got['c1'], got['c2']) == ('United Kingdom', ''), got


@case('an unmatched required county is listed with the historic county as a suggestion')
def t6(b):
    p, got = fill(b, field('Favourite colour', 'fc') + select('County', 'cy', ['Lancashire', 'Cheshire'], 'required'))
    assert got['cy'] == '', got
    text = panel_text(p)
    assert 'Lancashire' in text and text.index('County') < text.index('Favourite colour'), text


main()
