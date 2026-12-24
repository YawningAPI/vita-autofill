import re

from harness import case, main, read

RUN = """async ([src, saved, reason]) => {
  const store = structuredClone(saved); let onInstalled;
  const noop = { addListener() {} };
  const area = {
    get: async k => k == null ? {...store} : Object.fromEntries([].concat(k).filter(x => x in store).map(x => [x, store[x]])),
    set: async o => { Object.assign(store, o); } };
  const chrome = { storage: { local: area, sync: area, session: area, onChanged: noop }, tabs: { onUpdated: noop },
    runtime: { onInstalled: { addListener: f => { onInstalled = f; } }, onMessage: noop, onStartup: noop } };
  new Function('chrome', src)(chrome);
  await onInstalled({ reason });
  return store;
}"""


def install(browser, saved, reason):
    page = browser.new_page()
    src = re.sub(r"^import [\s\S]*?;\n", '', read('background.js'), flags=re.M)
    return page.evaluate(RUN, [src, saved, reason])


@case('an update or reload keeps CVs, keys and history')
def t(b):
    saved = {'resumeLibrary': [{'id': 1}], 'coverLetterLibrary': [{'id': 2}], 'apiKeys': {'openai': 'x'},
             'appliedJobs': [{'id': 3}], 'appliedCount': 7, 'skippedCount': 2, 'onboardingCompleted': True,
             'scoreCache': {'a': 1}, 'aiSessionStats': {'apiCalls': 4, 'cacheHits': 1}, 'isRunning': True}
    for reason in ['update', 'install', 'chrome_update']:
        out = install(b, saved, reason)
        for key in saved:
            if key != 'isRunning':
                assert out[key] == saved[key], (reason, key, out[key])
        assert out['isRunning'] is False


@case('a first install gets the defaults')
def t2(b):
    out = install(b, {}, 'install')
    assert out['resumeLibrary'] == [] and out['apiKeys'] == {} and out['appliedCount'] == 0
    assert out['onboardingCompleted'] is False


main()
