"""The self-check page says what the extension does with an address and why, without contacting anyone."""
import json
import time
from urllib.parse import quote

from . import common as c

YT = 'https://www.youtube.com/watch?v=abc123&si=track'


def say_of(tab):
    return tab.eval('return { verdict: document.getElementById("verdict").textContent, rows: Object.fromEntries([...document.querySelectorAll("#rows dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent])), shown: !document.getElementById("result").hidden, options: !document.getElementById("actions").hidden }')


def check(tab, address):
    tab.eval(f'''document.getElementById("result").hidden = true; document.getElementById("address").value = {json.dumps(address)};
      document.getElementById("form").requestSubmit(); return true;''')
    c.wait_for(tab, 'return !document.getElementById("result").hidden || !document.getElementById("error").hidden', 10)
    return say_of(tab)


def send(tab, action, data=None):
    return tab.eval(f'return await (globalThis.browser || chrome).runtime.sendMessage({json.dumps({"action": action, "data": data})})')


def run(drv, mock, ck):
    c.wait_ready(drv)
    opts = c.options(drv)
    page = drv.ext_tab('html/selfcheck.html')
    first = opts.eval('return PP.SITES.find((s) => s.key === "youtube.com").instances[0]')

    ck.section('Opened on its own the page asks for an address and shows what it cannot know')
    ck.ok(page.eval('return document.getElementById("result").hidden'), 'nothing is shown before an address is given')
    ck.ok('management' in page.eval('return document.querySelector("section[aria-labelledby=unknown-title]").textContent'), 'it says which things it cannot know')

    ck.section('A redirected address')
    mock.clear()
    r = check(page, YT)
    ck.ok(r['verdict'].startswith('This address is redirected to ' + first + '/watch?v=abc123'), 'it says where it goes: ' + r['verdict'])
    ck.ok('redirect rule' in r['rows']['Rule that matches'], 'and which rule matched: ' + r['rows']['Rule that matches'])
    ck.ok('si' in r['rows']['Tracking parameters'], 'and what it removes: ' + r['rows'].get('Tracking parameters', ''))
    ck.ok('gives this extension access' in r['rows']['Access'], 'access is granted: ' + r['rows']['Access'])
    ck.ok('not been checked yet' in r['rows']['Instance in use'], 'the instance has not been checked: ' + r['rows']['Instance in use'])
    ck.ok('?' not in r['rows']['Address'], 'the address shown has no query string')
    if drv.name == 'chromium':
        ck.ok('holds all' in r['rows']['Browser rules'], 'Chrome holds all its rules: ' + r['rows']['Browser rules'])
    else:
        ck.ok('no stored rules' in r['rows']['Browser rules'], 'Firefox has no stored rules: ' + r['rows']['Browser rules'])

    ck.section('The instance in use shows the last check')
    send(page, 'recordHealth', [{'url': first, 'state': 'challenge', 'reason': 'HTTP 200, bot check page', 'ms': 20}])
    r = check(page, YT)
    ck.ok('needs a browser check, checked today' in r['rows']['Instance in use'], 'it says what the last check found: ' + r['rows']['Instance in use'])
    send(page, 'clearHealth')

    ck.section('Pages that are left alone, and addresses that are not the extension\'s')
    r = check(page, 'https://www.youtube.com/redirect?q=https%3A%2F%2Fexample.org%2F')
    ck.ok(r['verdict'].startswith('Left alone on purpose'), r['verdict'])
    r = check(page, 'https://www.google.com/maps/place/Berlin')
    ck.ok(r['verdict'].startswith('Left alone: no rule applies'), r['verdict'])
    ck.ok('None' in r['rows']['Rule that matches'], 'no rule matches: ' + r['rows']['Rule that matches'])
    r = check(page, 'https://example.org/')
    ck.ok(r['verdict'].startswith('Not redirected'), r['verdict'])
    r = check(page, first + '/watch?v=1')
    ck.ok('front end that Privacy Please sent you to' in r['verdict'] and r['rows']['Sent from'] == 'www.youtube.com', 'a front end address: ' + r['verdict'])
    r = check(page, 'not an address')
    ck.ok(r['verdict'].startswith('Not redirected') and r['rows']['Address'].startswith('This is not'), 'not a web address: ' + r['rows']['Address'])
    ck.eq(mock.hosts(drv.vendor_domains), [], 'the page contacted nobody')

    ck.section('Switches')
    send(page, 'saveSettings', {'sites': {'youtube.com': {'enabled': False}}})
    r = check(page, YT)
    ck.ok(r['verdict'].startswith('A rule matches, but nothing is redirected because the switch for this site is off'), r['verdict'])
    send(page, 'saveSettings', {'sites': {'youtube.com': {'enabled': True}}, 'extensionEnabled': False})
    r = check(page, YT)
    ck.ok('the master switch is off' in r['verdict'], r['verdict'])
    send(page, 'saveSettings', {'extensionEnabled': True})

    ck.section('A site that needs the browser\'s permission')
    wiki = 'https://en.wikipedia.org/wiki/Foo'
    patterns = opts.eval('return PP.patternsFor(PP.SITES.find((s) => s.key === "wikipedia.org"))')
    has = opts.eval(f'return await (globalThis.browser || chrome).permissions.contains({{ origins: {json.dumps(patterns)} }})')
    if drv.name == 'firefox' and has:
        opts.eval(f'return await browser.permissions.remove({{ origins: {json.dumps(patterns)} }})')
        has = False
    r = check(page, wiki)
    if has:
        ck.ok(r['verdict'].startswith('This address is redirected'), 'access is there: ' + r['verdict'])
    else:
        ck.ok('does not give this extension access' in r['rows']['Access'], 'access is missing: ' + r['rows']['Access'])
        ck.ok(r['verdict'].startswith('A rule matches, but nothing is redirected because the browser does not give'), r['verdict'])
        ck.ok(r['options'], 'the page offers a button to Options')
        if drv.name == 'firefox':
            c.auto_grant(drv)
            c.options(drv)  # a fresh Options page, as it would be opened from the button
            opts.close()
            opts = c.options(drv)
            opts.press('.site-card[data-site="wikipedia.org"] .allow-btn')
            c.wait_for(opts, 'return document.querySelectorAll(".allow-btn").length === 0', 10)
            time.sleep(0.5)
            r = check(page, wiki)
            ck.ok(r['verdict'].startswith('This address is redirected'), 'after allowing it from Options: ' + r['verdict'])

    ck.section('The tab this page was opened for')
    tab_id = opts.eval(f'return (await (globalThis.browser || chrome).tabs.create({{ url: {json.dumps(YT)} }})).id')
    moved = drv.find_tab(first)
    ck.ok(moved is not None, 'the tab was redirected')
    popup = drv.ext_tab(f'html/popup.html?tab={tab_id}&url={quote(moved.url, safe="")}')
    c.wait_for(popup, 'return document.querySelectorAll("#sites-list li").length >= 12')
    popup.eval('return new Promise((r) => setTimeout(r, 300))')
    popup.click('#selfcheck-btn')
    opened = drv.find_tab(drv.origin + '/html/selfcheck.html?tab=')
    ck.ok(opened is not None, 'the popup button opens the page')
    if opened is not None:
        c.wait_for(opened, 'return !document.getElementById("result").hidden', 10)
        r = say_of(opened)
        ck.ok(r['rows'].get('Sent from') == 'www.youtube.com' or 'www.youtube.com' in r['rows'].get('This tab', ''), 'the tab was sent here from YouTube: ' + json.dumps(r['rows'])[:300])
        ck.ok(opened.eval('return document.getElementById("address").value').startswith(first), 'the box holds the tab\'s address')
        opened.close()
    try:
        popup.close()  # the popup closes itself after opening the page; in a tab that ends the tab
    except Exception:
        pass
    moved.close()

    send(opts, 'saveSettings', {'sites': {'youtube.com': {'enabled': False}}})
    time.sleep(0.5)
    plain = drv.tab(YT.split('&')[0])
    plain.pause(1)
    ck.ok(plain.url.startswith('https://www.youtube.com/'), 'with YouTube off the tab stays on YouTube')
    plain_id = opts.eval('return (await (globalThis.browser || chrome).tabs.query({})).find((t) => (t.url || "").startsWith("https://www.youtube.com/")).id')
    send(opts, 'saveSettings', {'sites': {'youtube.com': {'enabled': True}}})
    time.sleep(0.5)
    again = drv.ext_tab(f'html/selfcheck.html?tab={plain_id}&url={quote(YT.split("&")[0], safe="")}')
    c.wait_for(again, 'return !document.getElementById("result").hidden', 10)
    r = say_of(again)
    ck.ok('on the original address although a rule matches' in r['rows'].get('This tab', ''), 'a tab left on the original is explained: ' + r['rows'].get('This tab', ''))
    ck.ok('another extension' in r['rows'].get('This tab', '').lower(), 'and says another extension may be the cause but cannot be told: ' + r['rows'].get('This tab', '')[-120:])
    again.close()
    plain.close()

    ck.section('An address with HTML in it is shown as text')
    r = check(page, 'https://www.youtube.com/watch?v=<img src=x onerror=window.__x=1>&q="\'')
    ck.ok('img' in r['verdict'] or '%3Cimg' in r['verdict'], 'the address is in the answer as text: ' + r['verdict'][:160])
    ck.eq(page.eval('return document.querySelectorAll("main img, main script, main svg").length'), 0, 'nothing was injected')
    ck.eq(page.eval('return window.__x === undefined'), True, 'and nothing ran')
    page.close()
    opts.eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')
    opts.close()
