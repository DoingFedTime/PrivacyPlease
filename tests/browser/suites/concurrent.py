"""Two pages save settings at the same moment: no change is lost.

The popup and the Options page each fire a burst of save messages at one agreed instant. Every site gets switched off by
exactly one of the two, so the settings that remain say whether any message was applied to stale settings.
"""
import json
import time

from . import common as c

ROUNDS = 3

FIRE = '''
  const api = globalThis.browser || chrome;
  const keys = %s;
  const extra = %s;
  const wait = %d - Date.now();
  window.__burst = { done: false, answers: [] };
  setTimeout(async () => {
    window.__burst.answers = await Promise.all(keys.map((k) => api.runtime.sendMessage({ action: 'saveSettings', data: Object.assign({ sites: { [k]: { enabled: false } } }, extra) })));
    window.__burst.done = true;
  }, Math.max(0, wait));
  return true;'''


def fire(tab, keys, at_ms, extra=None):
    tab.eval(FIRE % (json.dumps(keys), json.dumps(extra or {}), at_ms))


def collect(tab):
    c.wait_for(tab, 'return window.__burst && window.__burst.done', 20)
    return tab.eval('return window.__burst.answers')


def run(drv, mock, ck):
    c.wait_ready(drv)
    opts = c.options(drv)
    pop = c.popup(drv)
    keys = opts.eval('return PP.SITES.map((s) => s.key)')
    from_popup, from_options = keys[0::2], keys[1::2]

    for n in range(1, ROUNDS + 1):
        ck.section(f'Round {n}: the popup switches {len(from_popup)} sites off and Options {len(from_options)} at the same moment')
        opts.eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')
        at = int(time.time() * 1000) + 1500
        fire(pop, from_popup, at, {'stripTracking': False})
        fire(opts, from_options, at)
        answers = collect(pop) + collect(opts)
        ck.ok(all(a and a['ok'] for a in answers), f'every message was answered ok: {[a for a in answers if not (a and a["ok"])][:2]}')
        state = opts.eval('return (await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result')
        on = [k for k in keys if state['sites'][k]['enabled']]
        ck.eq(on, [], 'every site is off, so no change was lost')
        ck.eq(state['stripTracking'], False, 'the popup change to tracking cleanup is there too')
        stored = opts.eval('return await (globalThis.browser || chrome).storage.local.get(["siteSettings", "stripTracking"])')
        ck.eq([k for k in keys if stored['siteSettings'][k]['enabled']], [], 'storage holds the same')
        end = time.time() + 15
        while time.time() < end and not c.applied(opts, keys[0], False, None, None):
            time.sleep(0.2)
        ck.ok(c.applied(opts, keys[0], False, None, None), 'the browser rules match the final settings')
    opts.eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')
    pop.close()
    opts.close()
