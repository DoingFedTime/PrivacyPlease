"""Chromium accepts every rule the extension builds. A rule whose pattern the browser's engine cannot compile is dropped without a sound."""
from . import common as c


def run(drv, mock, ck):
    if drv.name != 'chromium':
        print('  (the rule engine check is for Chromium; Firefox has no such rules)')
        return
    c.wait_ready(drv)
    opts = c.options(drv)
    ck.section('Every pattern compiles')
    res = opts.eval('''
      const out = { total: 0, unsupported: [] };
      for (const tracking of [true, false]) {
        const s = PP.defaultSettings();
        for (const cfg of Object.values(s.siteSettings)) cfg.enabled = true;  // three sites ship switched off; the engine has to take their rules too
        s.stripTracking = tracking;
        for (const r of PP.buildDnrRules(s)) {
          out.total++;
          const check = await chrome.declarativeNetRequest.isRegexSupported({ regex: r.condition.regexFilter, isCaseSensitive: r.condition.isUrlFilterCaseSensitive === true });
          if (!check.isSupported) out.unsupported.push([r.condition.regexFilter, check.reason]);
        }
      }
      return out;''')
    ck.ok(res['total'] > 100, f'{res["total"]} patterns checked')
    ck.eq(res['unsupported'], [], 'none is refused by the rule engine')
    ck.section('The browser holds exactly the rules the settings imply')
    held = opts.eval('''
      const st = await chrome.storage.local.get(['extensionEnabled', 'stripTracking', 'siteSettings']);
      return { want: PP.buildDnrRules(PP.normalize(st)).length, have: (await chrome.declarativeNetRequest.getDynamicRules()).length };''')
    ck.eq(held['have'], held['want'], 'no rule was dropped when it was added')
    opts.close()
