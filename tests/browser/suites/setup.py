"""The setup page that a new install opens, and the permission requests behind its two buttons.

The page asks, from a click, for access to read the answers of the front ends (recommended) and for the ten sites that need a permission. Both
browsers run the same steps. The browser's own prompt is answered for real where it can be shown: Firefox always, Chromium when it runs headed
(run.py --headed, on a private Xvfb). Headless Chromium never shows the prompt, so there the page's request is replaced by one that answers
"no" and is recorded, and the steps that need a granted permission are skipped and said so.
"""
import json

from . import common as c

API = '(globalThis.browser || chrome)'


def contains(tab, patterns):
    return tab.eval(f'return await {API}.permissions.contains({{ origins: {json.dumps(patterns)} }})')


def watch_requests(tab, refuse):
    """Records every permission request the page makes. With `refuse` the request is not made at all and answers "no" (headless Chromium)."""
    tab.eval(f'''const api = {API};
      window.__asked = [];
      const real = api.permissions.request.bind(api.permissions);
      api.permissions.request = (o) => {{ window.__asked.push(JSON.parse(JSON.stringify(o))); return {str(refuse).lower()} ? Promise.resolve(false) : real(o); }};''')


def asked(tab):
    return tab.eval('return window.__asked')


def message(tab):
    return tab.eval('return document.getElementById("message").textContent')


def run(drv, mock, ck):
    shown_before = c.show_prompts(drv, True)
    try:
        steps(drv, mock, ck)
    finally:
        c.show_prompts(drv, shown_before)


def steps(drv, mock, ck):
    c.wait_ready(drv)
    opts = c.options(drv)
    read = opts.eval('return PP.instancePatterns()')
    sites = opts.eval('return PP.optionalPatterns()')
    already = contains(opts, read) or contains(opts, sites)
    ck.ok(len(read) > 40 and all(p.startswith('https://') and p.endswith('/*') and '*' not in p[:-2] for p in read), f'{len(read)} front end servers, each one host and nothing wider')
    ck.eq(len(sites), 22, 'the ten sites that need a permission come to 22 patterns')

    ck.section('A new install opens the setup page, and nothing else is asked for')
    ck.ok(drv.find_tab(drv.origin + '/html/welcome.html', 5) is not None, 'the install opened the setup page in a tab')
    if already:
        print('  (this run starts with the permissions granted, as --grant-optional does: only the page itself is checked)')
    else:
        ck.ok(True, 'and asked for nothing by itself: no front end server and none of the ten sites is allowed')
    opts.close()

    tab = drv.ext_tab('html/welcome.html')
    c.wait_for(tab, 'return document.getElementById("version").textContent.startsWith("v")')
    ck.ok('recommended' in tab.eval('return document.getElementById("read-title").textContent'), 'the first step says it is recommended')
    why = tab.eval('return document.querySelector(".step.recommended").textContent')
    ck.ok('error' in why and 'bot check' in why and 'parking page' in why and 'nothing leaves your device' in why, 'and says in plain words what it is for and what it reads')
    ck.ok(chr(0x2014) not in tab.eval('return document.body.textContent'), 'with no em dash')
    ck.eq(tab.eval('return [...document.querySelectorAll("button")].map((b) => b.id)'), ['read-btn', 'sites-btn', 'options-btn'], 'three buttons')
    ck.eq(tab.eval('return document.querySelector("link[rel=stylesheet]") !== null && document.querySelectorAll("script[src]").length'), 2, 'two local scripts and no remote one')

    if already:
        ck.ok(c.wait_for(tab, 'return document.getElementById("read-btn").hidden'), 'with access granted the first button is gone and the page says so: ' + tab.eval('return document.getElementById("read-state").textContent'))
        tab.close()
        return

    # -- decline, then allow, the front end servers --
    ck.section('Step 1: reading the answers of the front ends')
    watch_requests(tab, refuse=not drv.can_answer_prompt)
    ck.ok(not tab.eval('return document.getElementById("read-btn").hidden'), 'the button is there')
    ck.ok(c.wait_for(tab, 'return document.getElementById("read-state").textContent === "Not allowed yet."'), 'and says nothing is allowed yet: ' + tab.eval('return document.getElementById("read-state").textContent'))
    tab.press('#read-btn')
    if drv.can_answer_prompt:
        ck.ok(drv.answer_prompt(False), 'the browser showed its permission prompt')
    ck.ok(c.wait_for(tab, 'return document.getElementById("message").textContent.startsWith("Not allowed")'), 'declined: the page says so and that it works without: ' + message(tab))
    ck.ok(not contains(tab, read[:1]), 'nothing was granted')
    ck.ok(not tab.eval('return document.getElementById("read-btn").hidden'), 'and the button stays, to try again')
    ck.eq(asked(tab)[-1]['origins'], read, 'the request named exactly the front end servers, nothing wider')
    if drv.can_answer_prompt:
        tab.press('#read-btn')
        ck.ok(drv.answer_prompt(True), 'the prompt came again')
        ck.ok(c.wait_for(tab, 'return document.getElementById("message").textContent.startsWith("Done")'), 'allowed: ' + message(tab))
        ck.ok(contains(tab, read), 'the browser holds access to every front end server')
        ck.ok(c.wait_for(tab, 'return document.getElementById("read-btn").hidden'), 'the button goes away')
        ck.ok('Allowed' in tab.eval('return document.getElementById("read-state").textContent'), 'and the page says so')
        ck.ok(not contains(tab, sites[:1]), 'the ten sites were not asked for by this button')
    else:
        print('  (headless Chromium cannot answer the prompt: the granted part of this step is skipped)')

    # -- the ten sites --
    ck.section('Step 2: the ten sites that need a permission')
    ck.ok(c.wait_for(tab, 'return document.getElementById("sites-state").textContent === "Not allowed yet: those sites open normally."'), 'the page says those sites open normally for now: ' + tab.eval('return document.getElementById("sites-state").textContent'))
    tab.press('#sites-btn')
    if drv.can_answer_prompt:
        ck.ok(drv.answer_prompt(False), 'the prompt for the sites')
    ck.ok(c.wait_for(tab, 'return document.getElementById("message").textContent.startsWith("Not allowed. Links")'), 'declined: ' + message(tab))
    ck.eq(asked(tab)[-1]['origins'], sites, 'the request named the ten sites and nothing else')
    state = tab.eval(f'return (await {API}.runtime.sendMessage({{ action: "getSettings" }})).result')
    ck.eq(len([k for k, s in state['sites'].items() if s['needsPermission']]), 10, 'all ten still wait for permission, so their links open normally')
    if drv.can_answer_prompt:
        tab.press('#sites-btn')
        ck.ok(drv.answer_prompt(True), 'the prompt came again')
        ck.ok(c.wait_for(tab, 'return document.getElementById("message").textContent.startsWith("Done")'), 'allowed: ' + message(tab))
        ck.ok(contains(tab, sites), 'the browser holds access to the ten sites')
        state = tab.eval(f'return (await {API}.runtime.sendMessage({{ action: "getSettings" }})).result')
        ck.eq([k for k, s in state['sites'].items() if s['needsPermission']], [], 'and none of them waits for permission any more')
        ck.ok(c.wait_for(tab, 'return document.getElementById("sites-btn").hidden'), 'the button goes away')
        # give back what this test took, so the suites after it start where they started
        tab.eval(f'await {API}.permissions.remove({{ origins: {json.dumps(read + sites)} }})')
    else:
        print('  (headless Chromium cannot answer the prompt: the granted part of this step is skipped)')

    ck.section('Options is one click away')
    before = drv.tab_count()
    tab.press('#options-btn')
    tab.pause(1.5)
    ck.ok(drv.tab_count() >= before and drv.find_tab(drv.origin + '/html/options.html', 5) is not None, 'Options is open')
    tab.close()
