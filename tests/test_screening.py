from harness import PROFILE, case, field, main, open_page, panel_text, select, start, values, wait_idle

ESSAY = '<div><label for="why">Why do you want to work here?</label><textarea id="why"></textarea></div>'
RADIO = ('<fieldset><legend>Do you have 3 years of Kafka experience?</legend>'
         '<label><input type="radio" name="k" id="k0"> Yes</label><label><input type="radio" name="k" id="k1"> No</label></fieldset>')
FORM = (field('First name', 'fn') + ESSAY + RADIO + select('Which shift do you prefer?', 'sh', ['Day', 'Night'])
        + field('Degree classification', 'dc') + '<section><h2>Screening questions</h2>' + field('Largest team managed', 'tm') + '</section>')

# Both AI routes answer everything they are sent, with full confidence.
AI = """() => { const send = chrome.runtime.sendMessage; window.__asked = [];
  chrome.runtime.sendMessage = (m, cb) => {
    let res = null;
    if (m && m.type === 'generateWholeFormAutofill') {
      __asked.push(...m.payload.fields.map(f => f.label));
      res = window.__whole ? { success: true, ok: true, answers: m.payload.fields.map(f => ({ fieldId: f.fieldId || f.id, value: 'AI', confidence: 0.99 })) } : { success: false };
    } else if (m && m.type === 'generateAutofillMapping') {
      __asked.push(...m.fieldDescriptions.map(f => f.label));
      res = { success: false };
    }
    if (!res) return send(m, cb);
    const p = Promise.resolve(res); if (cb) p.then(cb); return p; }; }"""


def fill(b, whole=True, **over):
    p = open_page(b, FORM, profile=dict(PROFILE, aiConfig={'enabled': True, 'provider': 'openai'}, **over))
    p.evaluate(AI)
    p.evaluate('w => { window.__whole = w; }', whole)
    start(p)
    wait_idle(p)
    return p, values(p)


def blank(got):
    return got['why'] == '' and not got['k0'] and not got['k1'] and got['sh'] == '' and got['tm'] == ''


@case('the AI is never asked an employer question, on either route')
def t1(b):
    for whole in (True, False):
        p, got = fill(b, whole)
        asked = set(p.evaluate('__asked'))
        assert asked - {'First name'} == {'Degree classification'}, (whole, asked)
        assert blank(got) and got['dc'] == ('AI' if whole else ''), got


@case('blank questions are listed for the user and saved for later')
def t2(b):
    p, _ = fill(b)
    text = panel_text(p)
    assert 'Why do you want to work here?' in text and 'Largest team managed' in text, text
    saved = [q['label'] for q in p.evaluate('__store.learnedQueue')]
    assert {'Why do you want to work here?', 'Do you have 3 years of Kafka experience?', 'Which shift do you prefer?'} <= set(saved), saved


@case('a saved answer to the same question is still used')
def t3(b):
    bank = [dict(id='nq_1', question='Which shift do you prefer?', answer='Night'), dict(id='nq_2', question='Do you have 3 years of Kafka experience?', answer='yes')]
    _, got = fill(b, answerBank=bank)
    assert got['sh'] == 'Night' and got['k0'] and got['why'] == '', got


@case('answers the AI learned before are not replayed into employer questions')
def t4(b):
    old = [dict(id='f1', name='learned', hostname='careers.testco.example', fieldMappings=[
        dict(label='Why do you want to work here?', selector='#why', customValue='Old AI essay'),
        dict(label='Which shift do you prefer?', selector='#sh', customValue='Day'),
        dict(label='Degree classification', selector='#dc', customValue='Merit')])]
    _, got = fill(b, False, customFormats=old)
    assert blank(got) and got['dc'] == 'Merit', got


if __name__ == '__main__':
    main()
