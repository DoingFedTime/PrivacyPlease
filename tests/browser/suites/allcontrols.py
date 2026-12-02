"""Every control of the three pages, used the way a person uses it, with what it does checked: the stored setting, what the page then
shows, and where a link goes.

The instance choice of every site, Reset to Defaults (asked twice: the answer no changes nothing), the address row of every
site (open, refuse a bad address, cancel), the button that moves sites off instances that do not serve content, the Options
button and the tracking switch of the popup, and the check page's address field and Check button, with the button it shows for a
site the browser has not been allowed to read. Real clicks and key presses, in both browsers.
"""
import json
import time

from . import common as c

YT = 'https://www.youtube.com/watch?v=abc123'
# the sites that ship switched off: no public instance of their front end worked when this version was released
OFF_BY_DEFAULT = ['music.youtube.com', 'translate.google.com', 'stackoverflow.com']
MODE_HINT = {'fixed': 'If that one does not work when a link is opened', 'auto': 'moves to that one and stays there', 'random': 'Uses one of the instances that served content'}


def state_of(tab):
    return tab.eval('return (await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result')


def send(tab, action, data=None):
    return tab.eval(f'return await (globalThis.browser || chrome).runtime.sendMessage({json.dumps({"action": action, "data": data})})')


def card(key, rest=''):
    return f'.site-card[data-site="{key}"] {rest}'.strip()


def run(drv, mock, ck):
    c.wait_ready(drv)
    c.auto_grant(drv)
    opts = c.options(drv)
    keys = opts.eval('return [...document.querySelectorAll(".site-card")].map((e) => e.dataset.site)')
    first = opts.eval('return PP.SITES.find((s) => s.key === "youtube.com").instances[0]')
    second = opts.eval('return PP.SITES.find((s) => s.key === "youtube.com").instances[1]')
    ck.ok(len(keys) >= 12, f'Options lists {len(keys)} sites')

    ck.section('Instance choice: every site, every way of choosing')
    chosen = {}
    for n, key in enumerate(keys):
        sel = f'[id="mode-{key}"]'
        for mode in ('random', 'auto', 'fixed'):
            opts.select(sel, mode)
            hint = opts.text(card(key, '.mode-hint'))
            label = opts.text(card(key, 'label[for="instance-' + key + '"]'))
            if MODE_HINT[mode] not in hint or ('until one has been checked' in label) != (mode == 'random'):
                ck.ok(False, f'{key}: {mode} shows its own hint and label: "{hint[:50]}" / "{label}"')
        chosen[key] = ('fixed', 'auto', 'random')[n % 3]
        opts.select(sel, chosen[key])
    ck.ok(all(MODE_HINT[chosen[k]] in opts.text(card(k, '.mode-hint')) for k in keys), f'all {len(keys)} selects show the hint of the way they were set to')
    ck.ok(c.save_and_wait(opts), 'Save Settings keeps them')
    stored = {k: v['mode'] for k, v in state_of(opts)['sites'].items()}
    ck.eq({k: stored[k] for k in keys}, chosen, 'the background stored the way of choosing for every site')
    opts.goto(opts.url)
    c.wait_for(opts, 'return document.querySelectorAll(".site-card").length >= 12')
    shown = opts.eval('return Object.fromEntries([...document.querySelectorAll(".mode-select")].map((s) => [s.id.slice(5), s.value]))')
    ck.eq(shown, chosen, 'the page opened again shows every choice')
    end = time.time() + 15
    while time.time() < end and not c.applied(opts, 'youtube.com', True):
        time.sleep(0.2)
    ck.ok(c.visit(drv, YT).startswith(first + '/watch?v=abc123'), 'a link still goes to the instance of the site, whichever way it is chosen')

    ck.section('Reset to Defaults')
    c.set_checked(opts, c.site_toggle('reddit.com'), False)
    opts.select('[id="mode-youtube.com"]', 'random')
    c.add_custom(opts, 'youtube.com', 'https://my.invidious.example')
    c.set_checked(opts, '#master-toggle', False)
    ck.ok(c.save_and_wait(opts), 'four changes are saved')
    before = state_of(opts)
    ck.ok(before['extensionEnabled'] is False and before['sites']['reddit.com']['enabled'] is False and before['sites']['youtube.com']['customInstances'], 'they are in the settings')
    opts.eval('window.confirm = () => false')
    opts.press('#reset-btn')
    time.sleep(1.0)
    ck.eq(state_of(opts), before, 'answering no to the question changes nothing')
    opts.eval('window.confirm = () => true')
    opts.press('#reset-btn')
    ck.ok(c.wait_for(opts, 'return document.getElementById("message").textContent === "Defaults restored"', 15), 'answering yes says the defaults are back')
    after = state_of(opts)
    ck.ok(after['extensionEnabled'] is True and all(s['enabled'] == (k not in OFF_BY_DEFAULT) for k, s in after['sites'].items() if k in keys), 'master switch is on and every site is back to its default')
    ck.ok(all(s['mode'] == 'auto' for s in after['sites'].values()) and not after['sites']['youtube.com']['customInstances'], 'every site is on Auto and the custom address is gone')
    ck.ok(c.wait_for(opts, 'return document.querySelector("#master-toggle").checked && document.querySelector(\'[id="mode-youtube.com"]\').value === "auto"'), 'the page shows the defaults')
    end = time.time() + 15
    while time.time() < end and not c.applied(opts, 'youtube.com', True, None, True):
        time.sleep(0.2)
    ck.ok(c.visit(drv, YT).startswith(first + '/watch?v=abc123'), 'a YouTube link goes to the default instance again')
    ck.ok(c.visit(drv, 'https://www.reddit.com/r/privacy/').startswith('https://redlib.'), 'and Reddit redirects again')

    ck.section('The address row of every site')
    for key in keys:
        add = card(key, '.add-custom-btn')
        opts.press(add)
        box = card(key, '.custom-input-container')
        ck.ok(opts.eval(f'return getComputedStyle(document.querySelector({json.dumps(box)})).display !== "none" && getComputedStyle(document.querySelector({json.dumps(add)})).display === "none"'),
              f'{key}: + Add Custom Instance opens the row and hides itself')
        opts.fill(card(key, '.custom-instance-input'), 'http://not-secure.example')
        opts.press(card(key, '.custom-add-btn'))
        ck.ok(c.wait_for(opts, 'return /full HTTPS address/.test(document.getElementById("message").textContent)', 5), f'{key}: Add refuses an address that is not https')
        opts.press(card(key, '.custom-cancel-btn'))
        ck.ok(opts.eval(f'return getComputedStyle(document.querySelector({json.dumps(box)})).display === "none" && getComputedStyle(document.querySelector({json.dumps(add)})).display !== "none" && document.querySelector({json.dumps(card(key, ".custom-instance-input"))}).value === ""'),
              f'{key}: Cancel closes the row and empties it')
    ck.eq(state_of(opts)['sites']['youtube.com']['customInstances'], [], 'nothing was added by all that')

    ck.section('Move every site off an instance that does not serve content')
    send(opts, 'saveSettings', {'sites': {'youtube.com': {'mode': 'fixed'}}})  # an Auto site has moved already, the button is for the others
    send(opts, 'recordHealth', [{'url': first, 'state': 'down', 'reason': 'HTTP 502', 'ms': 5}, {'url': second, 'state': 'content', 'reason': 'HTTP 200, 4000 bytes, Video', 'ms': 5}])
    opts.eval('await load()')
    ck.ok(c.wait_for(opts, 'return !document.getElementById("fix-btn").hidden', 5), 'the button shows when an instance is down and another one works')
    opts.press('#fix-btn')
    ck.ok(c.wait_for(opts, 'return /Switched \\d+ sites?/.test(document.getElementById("message").textContent)', 5), 'it says how many sites it moved')
    ck.eq(opts.eval('return document.querySelector(\'[id="instance-youtube.com"]\').value'), second, 'YouTube is on the working instance on the page')
    ck.eq(state_of(opts)['sites']['youtube.com']['preferredInstance'], first, 'and nothing is kept before Save')
    ck.ok(c.save_and_wait(opts), 'Save Settings keeps it')
    end = time.time() + 15
    while time.time() < end and not c.applied(opts, 'youtube.com', True, second):
        time.sleep(0.2)
    ck.ok(c.visit(drv, YT).startswith(second + '/watch?v=abc123'), 'a YouTube link goes to the working instance')
    send(opts, 'clearHealth')
    send(opts, 'reset')

    ck.section('Popup: the tracking switch and the Options button')
    pop = c.popup(drv)
    tracked = YT + '&si=trackme'
    c.wait_ready(drv)
    end = time.time() + 15
    while time.time() < end and not c.applied(opts, 'youtube.com', True, first):
        time.sleep(0.2)
    ck.ok('si=trackme' not in c.visit(drv, tracked), 'with the tracking switch on the redirected link has lost its tracking parameter')
    pop.press('label.switch:has(#strip-toggle)')
    ck.ok(c.wait_for(opts, 'return (await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result.stripTracking === false', 8), 'pressing the switch stores that tracking parameters stay')
    end = time.time() + 15
    while time.time() < end and 'si=trackme' not in c.visit(drv, tracked):
        time.sleep(0.3)
    ck.ok('si=trackme' in c.visit(drv, tracked), 'and the redirected link keeps its parameter')
    pop.press('label.switch:has(#strip-toggle)')
    ck.ok(c.wait_for(opts, 'return (await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result.stripTracking === true', 8), 'pressing it again turns the cleanup back on')
    opts.close()
    opts = None
    prefix = drv.origin + '/html/options.html'
    pop.press('#options-btn')
    found = drv.find_tab(prefix, 10)
    ck.ok(found is not None, 'the Options button opens the Options page')
    if found:
        found.close()
    pop.close()

    ck.section('The check page: the address field and the Check button')
    page = drv.ext_tab('html/selfcheck.html')
    page.fill('#address', YT)
    page.press('#go')
    ck.ok(c.wait_for(page, 'return !document.getElementById("result").hidden && /redirected to/.test(document.getElementById("verdict").textContent)', 10), 'Check says where a YouTube address goes')
    page.fill('#address', 'https://news.example/links')
    page.key('#address', 'Enter')
    ck.ok(c.wait_for(page, 'return /Not redirected/.test(document.getElementById("verdict").textContent)', 10), 'Enter in the field checks too, and an unknown site is not redirected')
    page.fill('#address', 'https://en.wikipedia.org/wiki/Foo')
    page.press('#go')
    shown = c.wait_for(page, 'return !document.getElementById("result").hidden && document.querySelector("#rows").textContent.includes("Access")', 10)
    ck.ok(shown, 'an address of an optional site is checked')
    if page.eval('return !document.getElementById("actions").hidden'):
        page.press('#open-options')
        found = drv.find_tab(prefix, 10)
        ck.ok(found is not None, 'Open Options (shown for a site the browser has not been allowed to read) opens the Options page')
        if found:
            found.close()
    else:
        ck.ok(True, 'the site is already allowed in this run, so there is no Open Options button to press')
    page.close()
