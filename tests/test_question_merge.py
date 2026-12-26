import json
import os

from harness import PROFILE, ROOT, STUB, case, field, main, open_full_page, open_page, read, select, start, values, wait_idle


def q(i, text, answer='', **kw):
    return dict(dict(id=i, question=text, type='text', options=[], category='general', answer=answer,
                     status='answered' if answer else 'needs_review', origin='learned'), **kw)


def item(i, label, **kw):
    return dict(dict(id=i, label=label, type='text', options=[], createdAt=1), **kw)


def store(p, key):
    return p.evaluate('k => __store[k]', key)


def background(b, reply, sync_quota=False, during='', **data):
    """The real background.js with only the AI call replaced."""
    page = b.new_page()
    names = ('testConnection getOllamaModels getGeminiModels getOpenAIModels getCustomModels resolveTaskConfig '
             'resolvePrompt promptVersionHash validateScoreResponse').split()
    fake = ('export const callAI = async o => { window.__sent = o; ' + during + ' return window.__reply; };'
            + ''.join(f'export const {n} = () => ({{}});' for n in names))

    def answer(route):
        path = route.request.url.split('vita.test/')[-1]
        if path == 'modules/ai-router.js':
            route.fulfill(content_type='text/javascript', body=fake)
        elif path.endswith('.js') and os.path.isfile(os.path.join(ROOT, path)):
            route.fulfill(content_type='text/javascript', body=read(path))
        else:
            route.fulfill(content_type='text/html', body='<!doctype html>')
    page.route('**/*', answer)
    page.goto('https://vita.test/')
    page.evaluate(STUB % json.dumps(data))
    page.evaluate("""([reply, quota]) => { window.__reply = reply;
      const any = () => new Proxy(function () {}, { get: (t, k) => k === 'then' ? undefined : any(), apply: () => undefined });
      window.chrome = new Proxy(window.chrome, { get: (t, k) => k in t ? t[k] : any() });
      window.chrome.runtime.onInstalled = window.chrome.runtime.onStartup = { addListener() {} };
      if (quota) chrome.storage.sync = { get: async () => ({ answerBank: [{ id: 'stale', question: 'Old copy', answer: 'x' }] }),
        set: async () => { throw new Error('QUOTA_BYTES_PER_ITEM'); } }; }""", [reply, sync_quota])
    page.evaluate("import('/background.js').then(() => 0)")
    res = page.evaluate("__send({ type: 'normalizeQuestions', source: 'learned', aiConfig: { provider: 'ollama' } })")
    assert res['success'], res
    return page, res['summary']


def canon(target, ids, text, **kw):
    return dict(dict(matchesExistingId=target, sourceNewIds=ids, question=text, type='text', category='general',
                     priority='required', options=[], duplicateExistingIds=[]), **kw)


@case('a form adds only questions the profile and saved list do not cover')
def t1(b):
    bank = [q('nq_1', 'How many years of Python experience do you have?', '5'), q('notice_period', 'What is your notice period?', '1 month'),
            q('nq_2', 'Can you work weekends?', '', aliases=['Are Saturdays and Sundays OK for you?'])]
    html = ''.join([field('First name', 'a'), field('Email', 'e', 'email'), field('Years of experience with Python', 'b'), field('How much notice must you give?', 'c'),
                    field('Are Saturdays and Sundays OK for you?', 'd'), field('How many years of Java experience do you have?', 'f'),
                    field('Years of Java experience', 'g'), field('What is your favourite database?', 'h')])
    p = open_page(b, html, profile=dict(PROFILE, answerBank=bank, dismissedQuestions=[dict(label='Favourite database')]))
    start(p)
    wait_idle(p)
    assert [x['label'] for x in store(p, 'learnedQueue') or []] == ['How many years of Java experience do you have?'], store(p, 'learnedQueue')


@case('questions past the tenth field are still learned')
def t2(b):
    html = ''.join(field(f'Which {w} do you prefer?', f'x{i}') for i, w in enumerate(
        'editor browser keyboard language database framework cloud testing monitor laptop airline museum'.split()))
    p = open_page(b, html)
    start(p)
    wait_idle(p)
    assert len(store(p, 'learnedQueue')) == 12, len(store(p, 'learnedQueue'))


@case('a reworded question merges, and is answered once the user confirms it')
def t3(b):
    bank = [q('nq_1', 'Can you work weekends?', 'Every other week')]
    page, s = background(b, dict(canonical=[canon('nq_1', ['l1'], 'Can you work weekends?')], discarded=[]),
                         answerBank=bank, learnedQueue=[item('l1', 'Are Saturdays and Sundays OK for you?')])
    saved = store(page, 'answerBank')
    assert s['merged'] == 1 and s['added'] == 0 and len(saved) == 1 and saved[0]['answer'] == 'Every other week', (s, saved)
    text = 'Are Saturdays and Sundays OK for you?'
    assert saved[0]['pendingAliases'] == [text] and not saved[0].get('aliases') and store(page, 'learnedQueue') == []
    p = open_page(b, field(text, 'a'), profile=dict(PROFILE, answerBank=saved))
    start(p)
    wait_idle(p)
    assert values(p)['a'] == '' and not store(p, 'learnedQueue')
    p = open_full_page(b, answerBank=saved, answerBankVersion=3)
    p.evaluate("document.querySelector('[data-ab-confirm]').click()")
    p.wait_for_timeout(300)
    saved = store(p, 'answerBank')
    p = open_page(b, field('Are Saturdays and Sundays OK for you?', 'a'), profile=dict(PROFILE, answerBank=saved))
    start(p)
    wait_idle(p)
    assert values(p)['a'] == 'Every other week' and not store(p, 'learnedQueue')


@case('the AI cannot merge across time, number, country or polarity')
def t4(b):
    bank = [q('sponsorship_now', 'Do you require visa sponsorship now?', 'no', type='yes_no'), q('over_18', 'Are you 18 or over?', 'yes', type='yes_no'),
            q('nq_1', 'Can you work in Germany?', 'yes'), q('drivers_license', 'Do you have a valid driving licence?', 'yes', type='yes_no')]
    new = [('sponsorship_now', 'Will you need sponsorship in the future?'), ('over_18', 'Are you 21 or over?'), ('nq_1', 'Can you work in France?'),
           ('drivers_license', 'Has your driving licence ever been revoked?')]
    reply = dict(canonical=[canon(t, [f'l{i}'], next(x['question'] for x in bank if x['id'] == t)) for i, (t, _) in enumerate(new)], discarded=[])
    page, s = background(b, reply, answerBank=bank, learnedQueue=[item(f'l{i}', w) for i, (_, w) in enumerate(new)])
    saved = store(page, 'answerBank')
    assert s['merged'] == 0 and s['added'] == 4 and not any(x.get('aliases') or x.get('pendingAliases') for x in saved), (s, saved)
    assert [x['question'] for x in saved[4:]] == [w for _, w in new] and not any(x['answer'] for x in saved[4:])


@case('merging works when the list is too big to sync, and keeps answers saved meanwhile')
def t5(b):
    bank = [q('nq_1', 'Can you work weekends?'), q('nq_2', 'What is your favourite tool?')]
    page, _ = background(b, dict(canonical=[canon('nq_1', ['l1'], 'Can you work weekends?')], discarded=[]), sync_quota=True,
                         during="__store.answerBank.find(x => x.id === 'nq_2').answer = 'Vim';",
                         answerBank=bank, learnedQueue=[item('l1', 'Are Saturdays and Sundays OK for you?')])
    saved = page.evaluate('vitaLoadBank()')
    assert [x['id'] for x in saved] == ['nq_1', 'nq_2'] and saved[1]['answer'] == 'Vim' and saved[0]['pendingAliases'], saved


@case('questions the AI ignores are kept, and are not sent forever')
def t6(b):
    page, _ = background(b, dict(canonical=[], discarded=[]), answerBank=[q('nq_1', 'Can you work weekends?')], learnedQueue=[item('l1', 'Favourite database?')])
    page.evaluate("__send({ type: 'normalizeQuestions', source: 'learned', aiConfig: { provider: 'ollama' } })")
    page.evaluate('window.__sent = null')
    page.evaluate("__send({ type: 'normalizeQuestions', source: 'learned', aiConfig: { provider: 'ollama' } })")
    assert page.evaluate('__sent') is None and [x['id'] for x in store(page, 'learnedQueue')] == ['l1']


@case('opening the page folds old repeats together and never drops an answer')
def t7(b):
    bank = [q('nq_1', 'How many years of Python experience do you have?'), q('nq_2', 'Years of experience with Python', '5'),
            q('nq_3', 'Favourite database engine?', 'Postgres'), q('nq_4', 'Favourite database engine', 'MySQL')]
    p = open_full_page(b, answerBank=bank, answerBankVersion=3, learnedQueue=[item('l1', 'Python experience in years'), item('l2', 'Shoe size?')])
    mine = {x['id']: x['answer'] for x in store(p, 'answerBank') if x['id'].startswith('nq_')}
    assert sorted(mine.values()) == ['5', 'MySQL', 'Postgres'], mine
    assert [x['id'] for x in store(p, 'learnedQueue')] == ['l2']


@case('the AI cannot move an answer between saved questions')
def t10(b):
    bank = [q('nq_1', 'Can you work weekends?'), q('nq_2', 'Do you accept the arbitration terms?', 'yes')]
    page, s = background(b, dict(canonical=[canon('nq_1', ['l1'], 'Can you work weekends?', duplicateExistingIds=['nq_2'])], discarded=[]),
                         answerBank=bank, learnedQueue=[item('l1', 'Are Saturdays OK?')])
    assert [x['answer'] for x in store(page, 'answerBank')] == ['', 'yes'] and s['mergedExisting'] == 0


@case('a country in brackets makes it another question')
def t11(b):
    p = open_page(b, '<p></p>')
    match = "([a, b]) => !!vitaFindQuestion(a, [{ id: 'x', question: b, answer: 'yes' }], { answered: true })"
    assert not p.evaluate(match, ['Are you authorised to work (in the United States)?', 'Are you authorised to work?'])
    assert not p.evaluate(match, ['Do you have Python experience (10 years)?', 'Do you have Python experience?'])


@case('answering a new wording never overwrites an unconfirmed match')
def t12(b):
    text = 'Are Saturdays and Sundays OK for you?'
    p = open_full_page(b, answerBank=[q('nq_1', 'Can you work weekends?', 'yes', pendingAliases=[text])], answerBankVersion=3)
    p.evaluate("(l) => { __store.learnedQueue = [l]; return promoteLearned('l1', 'no').then(() => 0); }", item('l1', text))
    got = {x['question']: x['answer'] for x in store(p, 'answerBank') if x.get('origin') == 'learned'}
    assert got == {'Can you work weekends?': 'yes', text: 'no'}, got
    assert not next(x for x in store(p, 'answerBank') if x['id'] == 'nq_1')['pendingAliases']


@case('a reworded question cannot be used to approve its own merges')
def t13(b):
    bank = [q('nq_1', 'Can you work weekends?', aliases=['Can you do weekend work?', 'Is Sunday fine?']), q('nq_2', 'Do you accept arbitration?', 'yes')]
    page, _ = background(b, dict(canonical=[canon('nq_1', ['l1'], 'Do you accept arbitration?', duplicateExistingIds=['nq_2'])], discarded=[]),
                         answerBank=bank, learnedQueue=[item('l1', 'Are Saturdays OK?')])
    saved = {x['id']: x for x in store(page, 'answerBank')}
    assert saved['nq_1']['answer'] == '' and saved['nq_2']['answer'] == 'yes' and saved['nq_1']['aliases'] == [], saved


@case('a count and a list are different questions')
def t9(b):
    p = open_page(b, '<p></p>')
    match = "([a, b]) => !!vitaFindQuestion(a, [{ id: 'x', question: b }])"
    assert not p.evaluate(match, ['How many languages do you speak?', 'Which languages do you speak?'])
    assert not p.evaluate(match, ['Do you have 10 years of Python experience?', 'Do you have 5 years of Python experience?'])
    assert p.evaluate(match, ['Years of Python experience', 'How many years of Python experience do you have?'])


@case('a wrongly merged wording can be separated')
def t8(b):
    p = open_full_page(b, answerBank=[q('nq_1', 'Can you work weekends?', 'yes', aliases=['Can you work nights?'])], answerBankVersion=3)
    p.evaluate("document.querySelector('[data-ab-split]').click()")
    p.wait_for_timeout(300)
    assert next(x for x in store(p, 'answerBank') if x['id'] == 'nq_1')['aliases'] == []
    assert [x['label'] for x in store(p, 'learnedQueue')] == ['Can you work nights?']
    p.evaluate("document.querySelector('[data-learned-dismiss]').click()")
    p.wait_for_timeout(300)
    assert store(p, 'learnedQueue') == [] and store(p, 'dismissedQuestions') == [dict(label='Can you work nights?')]


if __name__ == '__main__':
    main()
