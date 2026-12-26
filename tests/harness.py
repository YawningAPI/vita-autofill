"""Browser test harness: loads the real content scripts into a local page.

Every request is answered here, so no test ever reaches a live site.
"""
import json
import os
import re
import sys
import traceback
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME = os.environ.get('VITA_TEST_CHROME',
                        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')

PROFILE = dict(
    firstName='Asha', lastName='Rao', email='asha@example.com',
    phone='+44 7700 900123', phoneCountryCode='+44',
    addressLine1='12 Oak Street', addressLine2='Flat 4', city='Manchester',
    country='United Kingdom', state='', county='', zipCode='M1 2AB',
    currentTitle='Data Engineer', linkedIn='https://linkedin.com/in/x',
    yearsOfExperience='4', fillPace='fast',
    workHistory=[
        dict(company='Acme', title='Data Engineer', start='2022-01', end='', current=True, description='Built A'),
        dict(company='Globex', title='Analyst', start='2019-06', end='2021-12', description='Built B')],
    education=[
        dict(school='University of Leeds', degree='MSc', field='Data Science', gradYear='2019'),
        dict(school='Anna University', degree='BSc', field='Computer Science', gradYear='2017')],
    answerBank=[])

# Runs before the page: records clicks and submits ahead of any other listener.
RECORDER = """
window.__events = [];
window.addEventListener('click', e => {
  const path = e.composedPath ? e.composedPath() : [e.target];
  const b = path.find(n => n && n.matches && n.matches('button, a, input[type=submit], input[type=button], [role=button]'));
  if (b && !(b.getRootNode().host && String(b.getRootNode().host.id).startsWith('vita-')))
    __events.push({type: 'click', id: b.id, text: (b.textContent || b.value || '').trim()});
}, true);
window.addEventListener('submit', e => {
  __events.push({type: 'submit', id: e.target.id, text: ''}); e.preventDefault();
}, true);
"""

def read(path):
    with open(os.path.join(ROOT, path), encoding='utf-8') as fh:
        return fh.read()


# The trailing 0 matters: a function as the last value would be called and awaited.
STUB = """
window.__store = %s; window.__msgs = []; window.__ls = [];
(() => {
  const pick = k => { if (k == null) return {...__store}; const o = {};
    const ks = Array.isArray(k) ? k : typeof k === 'object' ? Object.keys(k) : [k];
    if (typeof k === 'object' && !Array.isArray(k)) Object.assign(o, k);
    ks.forEach(x => { if (x in __store) o[x] = __store[x]; }); return o; };
  const area = { get: async k => pick(k), set: async o => { Object.assign(__store, o); },
    remove: async k => { [].concat(k).forEach(x => delete __store[x]); } };
  const reply = async m => {
    if (m && m.type === 'getSimplifyRule') {
      const [rule, values] = await Promise.all([m.id, '_values'].map(i => fetch('/__rules/' + i + '.json').then(r => r.json())));
      return { success: true, inputSelectors: rule.inputSelectors, values };
    }
    return { success: false };
  };
  window.chrome = { storage: { local: area, sync: area, session: area, onChanged: { addListener() {} } },
    runtime: { lastError: null, id: 'test', getURL: x => x, getManifest: () => (%s),
      onMessage: { addListener: f => __ls.push(f), hasListener: () => false },
      sendMessage: (m, cb) => { __msgs.push(m); const p = reply(m); if (cb) p.then(cb); return p; } } };
  window.__send = m => new Promise(r => __ls.forEach(f => f(m, {}, r)));
})();
0;
""".replace('(%s)', f"({read('manifest.json')})")


def script_list(path):
    body = read(path).split('CONTENT_SCRIPT_FILES = [')[1].split('];')[0]
    return re.findall(r"'([^']+\.js)'", body)


def field(label, fid, kind='text', extra=''):
    return f'<div><label for="{fid}">{label}</label><input id="{fid}" name="{fid}" type="{kind}" {extra}></div>'


def select(label, fid, options, extra=''):
    opts = ''.join(f'<option>{o}</option>' for o in options)
    return (f'<div><label for="{fid}">{label}</label><select id="{fid}" name="{fid}" {extra}>'
            f'<option value="">Select</option>{opts}</select></div>')


def open_page(browser, html, profile=PROFILE, url='https://careers.testco.example/apply', clock=False):
    page = browser.new_page()
    page.set_default_timeout(10000)
    page.on('dialog', lambda d: d.dismiss())
    page.add_init_script(RECORDER)

    def answer(route):
        path = urlparse(route.request.url).path
        if path.startswith('/__rules/'):
            name = os.path.basename(path)
            route.fulfill(status=200, content_type='application/json', body=read(f'rules/simplify/{name}'))
        elif route.request.resource_type == 'document':
            route.fulfill(status=200, content_type='text/html',
                          body=f'<!doctype html><title>Test</title><body>{html}</body>')
        else:
            route.fulfill(status=204, body='')
    page.route('**/*', answer)
    if clock:
        page.clock.install()
    page.goto(url)
    page.evaluate(STUB % json.dumps(profile))
    for name in script_list('popup.js') + ['modules/page-bridge.js']:
        # Extension scripts never appear in the page's own DOM, so take the tag out.
        page.add_script_tag(content=read(name)).evaluate('e => e.remove()')
    page.wait_for_timeout(50) if not clock else page.clock.run_for(50)
    page.evaluate('__events.length = 0')
    return page


def open_full_page(browser, **store):
    """The settings page (fullpage.html) from disk, with the same chrome stub."""
    page = browser.new_page()
    page.set_default_timeout(10000)
    page.on('dialog', lambda d: d.dismiss())

    def answer(route):
        url = urlparse(route.request.url)
        path = os.path.join(ROOT, url.path.lstrip('/'))
        kinds = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml'}
        ext = os.path.splitext(path)[1]
        if url.hostname == 'vita.test' and ext in kinds and os.path.isfile(path):
            route.fulfill(status=200, content_type=kinds[ext], body=read(url.path.lstrip('/')))
        else:
            route.fulfill(status=204, body='')
    page.route('**/*', answer)
    page.add_init_script(STUB % json.dumps(store))
    page.goto('https://vita.test/fullpage.html')
    page.wait_for_selector('[data-ab-card]', state='attached')
    page.evaluate("document.getElementById('nav-learned-badge').closest('a').click()")
    page.wait_for_timeout(300)
    return page


def start(page):
    return page.evaluate("__send({action: 'start'})")


def stop(page):
    return page.evaluate("__send({action: 'stop'})")


def status(page):
    return page.evaluate("__send({action: 'status'})")


def events(page):
    return page.evaluate('__events')


def values(page):
    return page.evaluate("""() => Object.fromEntries(
      [...document.querySelectorAll('input, select, textarea')].filter(e => e.id)
        .map(e => [e.id, /checkbox|radio/.test(e.type) ? e.checked : e.value]))""")


def panel_text(page):
    return page.evaluate("""() => { const h = document.getElementById('vita-panel-host');
      if (!h || !h.shadowRoot) return '';
      return [...h.shadowRoot.children].filter(n => n.tagName !== 'STYLE').map(n => n.innerText).join('\\n'); }""")


def wait_idle(page, timeout=30000):
    """Wait until the current fill pass has ended (Vita may still watch the page)."""
    for _ in range(timeout // 100):
        s = status(page)
        if s.get('state', 'filling' if s['running'] else 'done') != 'filling':
            return
        page.wait_for_timeout(100)
    raise AssertionError('Vita is still filling')


CASES = []


def case(name):
    def add(fn):
        CASES.append((name, fn))
        return fn
    return add


def main():
    only = sys.argv[1] if len(sys.argv) > 1 else ''
    passed = failed = 0
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, headless=True)
        for name, fn in CASES:
            if only and only not in name:
                continue
            try:
                fn(browser)
                passed += 1
                print(f'ok    {name}', flush=True)
            except Exception as err:
                failed += 1
                print(f'FAIL  {name}', flush=True)
                tb = traceback.extract_tb(err.__traceback__)
                here = [t for t in tb if os.path.basename(t.filename).startswith('test_')]
                if here:
                    print(f'      line {here[-1].lineno}: {here[-1].line}')
                print(f'      {type(err).__name__}: {' | '.join(str(err).split(chr(10))[:12])[:500]}', flush=True)
            for page in [pg for ctx in browser.contexts for pg in ctx.pages]:
                page.close()
        browser.close()
    print(f'{passed} passed, {failed} failed' if failed else f'{passed} passed')
    sys.exit(1 if failed else 0)
