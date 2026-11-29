"""Two pages save settings at the same moment: no change is lost.

The popup and the Options page each fire a burst of save messages at one agreed instant. Every site gets switched off by
exactly one of the two, so the settings that remain say whether any message was applied to stale settings.

Then the Options page is left open while the popup switches things off, and Save is pressed for something else: Save sends only
what the page changed, so what the popup did stays.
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

    ck.section('Save sends only what the Options page changed: a switch made in the popup meanwhile stays')
    opts.goto(opts.url)
    c.wait_for(opts, 'return document.querySelectorAll(".site-card").length >= 12')
    pop.goto(pop.url)
    c.wait_for(pop, 'return document.querySelectorAll("#sites-list li").length >= 12')
    c.set_checked(pop, '#master-toggle', False)
    c.set_checked(pop, '#sites-list input[data-site="youtube.com"]', False)
    read = '(await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result'
    got = 'return ' + read
    ck.ok(c.wait_for(opts, 'return ' + read + '.extensionEnabled === false && ' + read + '.sites["youtube.com"].enabled === false', 15), 'the popup switched everything and YouTube off')
    ck.ok(opts.eval('return document.getElementById("master-toggle").checked'), 'the Options page, opened before, still shows everything on')
    c.set_checked(opts, '#strip-toggle', False)
    c.set_checked(opts, c.site_toggle('reddit.com'), False)
    ck.ok(c.save_and_wait(opts), 'Save, for tracking cleanup and Reddit only')
    now = opts.eval(got)
    ck.eq(now['extensionEnabled'], False, "the popup's master switch was not put back")
    ck.eq(now['sites']['youtube.com']['enabled'], False, "the popup's switch for YouTube was not put back")
    ck.eq((now['stripTracking'], now['sites']['reddit.com']['enabled']), (False, False), 'and what Options changed was saved')
    ck.eq(now['sites']['twitter.com']['enabled'], True, 'a site nobody touched is as it was')
    ck.eq(opts.eval('return document.getElementById("master-toggle").checked'), False, "after Save the page shows what is stored, the popup's change included")
    c.set_checked(opts, c.site_toggle('youtube.com'), True)
    ck.ok(c.save_and_wait(opts), 'a switch the page itself changes is saved as before')
    ck.eq(opts.eval(got)['sites']['youtube.com']['enabled'], True, 'YouTube is on again')
    opts.eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')
    pop.close()
    opts.close()
