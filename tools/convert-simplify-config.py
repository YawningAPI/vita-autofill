#!/usr/bin/env python3
"""Regenerate modules/ats-simplify.js from a local Simplify Copilot remoteConfig.json.

Keeps every rule at full fidelity (paths, values, valuePath/valuePathMap,
actions, methods, array sections, containers, embedded frames, exclusions) so
modules/simplify-engine.js can execute it the way Simplify does.

Usage:
  python3 tools/convert-simplify-config.py <remoteConfig.json> [previous-pack.js]

Writes:
  modules/ats-simplify.js        small index, always injected (detection, buttons, success paths)
  rules/simplify/<id>.json       full inputSelectors per platform, loaded on demand by background.js
  rules/simplify/_values.json    named value maps (country/state names, Workday degrees)
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else None
OUT = ROOT / 'modules' / 'ats-simplify.js'
PREV = Path(sys.argv[2]) if len(sys.argv) > 2 else OUT
RULE_DIR = ROOT / 'rules' / 'simplify'
if not SRC or not SRC.exists():
    sys.exit('usage: convert-simplify-config.py <remoteConfig.json> [out.js]')

cfg = json.loads(SRC.read_text())
ats = cfg['ATS']

# Named value maps referenced by `values: "<name>"` / `{valueMap: "<name>"}`.
VALUE_MAPS = {k: cfg[k] for k in ('countryAbbreviationsToNames', 'countryNamesToAbbreviations', 'stateAbbreviationsToNames') if k in cfg}
for name, v in ats.items():
    if not isinstance(v, dict) or 'inputSelectors' not in v:
        VALUE_MAPS[name] = v  # e.g. WORKDAY_DEGREE_VALUES lives under ATS

# DOM-signal detection for embedded platforms (kept from the previous pack).
dom_signals = {}
if PREV.exists():
    text = PREV.read_text()
    blocks = re.split(r'(?=id: ?"sim_|"id":"sim_)', text)
    for b in blocks:
        mid = re.match(r'(?:id: ?|"id":)"(sim_[a-z0-9_]+)"', b)
        mds = re.search(r'(?:domSignals: ?|"domSignals":)(\[.*?\])(?=,\s*[a-zA-Z"]|\s*\})', b, re.S)
        if mid and mds:
            try:
                dom_signals[mid.group(1)] = json.loads(mds.group(1))
            except Exception:
                pass


def slug(name):
    return 'sim_' + re.sub(r'[^a-z0-9]+', '_', name.lower()).strip('_')


def glob_parts(glob):
    m = re.match(r'^(?:\*|https?)://([^/]+)(/.*)?$', glob)
    return (m.group(1), m.group(2) or '/*') if m else (None, None)


def glob_to_regex(glob):
    """'*://*.wd*.myworkdayjobs.com/*' → regex source matching a full URL."""
    out = ''
    for ch in glob:
        out += '.*' if ch == '*' else re.escape(ch)
    return '^' + out.replace(r'\.\*', r'\..*') + '$'


def host_regex(host):
    if host.startswith('*.'):
        rest = host[2:]
        return '(^|\\.)' + re.escape(rest).replace(r'\*', '[^.]*') + '$'
    return '^' + re.escape(host).replace(r'\*', '[^.]*') + '$'


def first_paths(specs):
    out = []
    for sp in specs or []:
        if isinstance(sp, str):
            out.append(sp)
        elif isinstance(sp, dict) and sp.get('path'):
            p = sp['path']
            out.extend(p if isinstance(p, list) else [p])
    return out


rules = []
for name, a in ats.items():
    if not isinstance(a, dict) or 'inputSelectors' not in a:
        continue
    rid = slug(name)
    hosts, host_res = [], []
    for u in a.get('urls') or []:
        h, _ = glob_parts(u)
        if not h:
            continue
        hosts.append(h.lstrip('*.').replace('*', ''))
        rx = host_regex(h)
        if rx not in host_res:
            host_res.append(rx)
    resume_paths = []
    for entry in a.get('inputSelectors') or []:
        if isinstance(entry, list) and len(entry) == 2 and entry[0] == 'resume':
            resume_paths = [p for p in first_paths(entry[1]) if 'file' in p]
    rule = {
        'id': rid,
        'name': name,
        'hosts': sorted(set(h for h in hosts if h)),
        'urlPatterns': [glob_to_regex(u) for u in a.get('urls') or []],
        'urlsExcluded': [glob_to_regex(u) for u in a.get('urlsExcluded') or []],
        'pathsExcluded': a.get('pathsExcluded') or [],
        'containerPath': a.get('containerPath'),
        'containerRequired': a.get('containerRequired'),
        'embeddedPaths': a.get('embeddedPaths') or [],
        'defaultMethod': a.get('defaultMethod'),
        'defaultEventOptions': a.get('defaultEventOptions'),
        'fillInputInterval': a.get('fillInputInterval'),
        'fillInputGroupInterval': a.get('fillInputGroupInterval'),
        'orderByDomPosition': a.get('orderByDomPosition'),
        'nextBtnXpaths': a.get('continueButtonPaths') or [],
        'submitBtnXpaths': a.get('submitButtonPaths') or [],
        'applyBtnXpaths': a.get('applyButtonPaths') or [],
        'doneXpaths': a.get('submittedSuccessPaths') or [],
        'fileInputXpath': resume_paths,
        'domSignals': dom_signals.get(rid, []),
        'inputSelectors': a.get('inputSelectors') or [],
    }
    rules.append((rule, host_res))


def js_rule(rule, host_res):
    data = {k: v for k, v in rule.items() if v not in (None, [], '') and k != 'inputSelectors'}
    data['hasSpec'] = True
    body = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    hp = '[' + ', '.join('/' + rx.replace('/', '\\/') + '/' for rx in host_res) + ']'
    return f'    Object.assign({body}, {{ hostPatterns: {hp}, fields: [] }}),'


header = f'''// Simplify-format ATS rule pack — GENERATED FILE (do not hand-edit).
// Regenerate: python3 tools/convert-simplify-config.py <remoteConfig.json>
// Source: Simplify Jobs Copilot remoteConfig.json (local reference copy).
// Index only: detection, buttons, success paths. Each platform's full rule
// (paths, values, valuePath, actions, methods, arrays) lives in
// rules/simplify/<id>.json and is loaded on demand by background.js, then run
// by modules/simplify-engine.js.
// `fields: []` keeps the legacy static XPath pass out of the way for these rules.
// Plain script (no modules). {len(rules)} platforms.

(function () {{
  if (window.__vitaSimplifyATS) return;
  window.__vitaSimplifyATS = true;

  const SIMPLIFY_RULES = [
'''
footer = '''  ];

  // URL exclusions: a rule never applies on its excluded pages.
  for (const rule of SIMPLIFY_RULES) {
    rule.urlsExcludedRe = (rule.urlsExcluded || []).map(s => { try { return new RegExp(s, 'i'); } catch (e) { return null; } }).filter(Boolean);
  }

  if (!Array.isArray(window.VITA_SIMPLIFY_RULES)) window.VITA_SIMPLIFY_RULES = [];
  for (const rule of SIMPLIFY_RULES) {
    if (!window.VITA_SIMPLIFY_RULES.some(r => r.id === rule.id)) window.VITA_SIMPLIFY_RULES.push(rule);
  }
  if (window.KNOWN_ATS_SUBSTRINGS && Array.isArray(window.KNOWN_ATS_SUBSTRINGS)) {
    for (const rule of SIMPLIFY_RULES) {
      for (const h of (rule.hosts || [])) {
        if (!window.KNOWN_ATS_SUBSTRINGS.includes(h)) window.KNOWN_ATS_SUBSTRINGS.push(h);
      }
    }
  }
  const DISPLAY_NAMES = {};
  for (const rule of SIMPLIFY_RULES) {
    for (const h of (rule.hosts || [])) DISPLAY_NAMES[h] = rule.name;
  }
  Object.assign(window, {
    VITA_SIMPLIFY_RULE_COUNT: SIMPLIFY_RULES.length,
    VITA_SIMPLIFY_DISPLAY_NAMES: DISPLAY_NAMES,
  });
})();
'''
OUT.write_text(header + '\n'.join(js_rule(r, h) for r, h in rules) + '\n' + footer)
RULE_DIR.mkdir(parents=True, exist_ok=True)
for old in RULE_DIR.glob('*.json'):
    old.unlink()
for r, _ in rules:
    (RULE_DIR / f"{r['id']}.json").write_text(json.dumps({'id': r['id'], 'inputSelectors': r['inputSelectors']}, ensure_ascii=False, separators=(',', ':')))
(RULE_DIR / '_values.json').write_text(json.dumps(VALUE_MAPS, ensure_ascii=False, separators=(',', ':')))
total = sum(f.stat().st_size for f in RULE_DIR.glob('*.json'))
print(f'wrote {OUT} ({OUT.stat().st_size // 1024} KB index) + {len(rules)} rule files ({total // 1024} KB) in {RULE_DIR}')
print('domSignals kept for:', sorted(k for k, v in dom_signals.items() if v))
