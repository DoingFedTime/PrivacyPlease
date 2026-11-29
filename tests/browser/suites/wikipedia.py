"""Wikipedia is an optional host permission: nothing changes for anyone until the user allows it from a button in Options."""
import time

from . import common as c

ARTICLE = 'https://en.wikipedia.org/wiki/Foo'


def state_of(tab):
    return tab.eval('return (await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result')


def run(drv, mock, ck):
    c.wait_ready(drv)
    opts = c.options(drv)
    wiki = state_of(opts)['sites']['wikipedia.org']
    default = opts.eval('return PP.SITES.find((s) => s.key === "wikipedia.org").instances[0]')
    want = default + '/wiki/Foo?lang=en'

    if wiki['needsPermission']:
        ck.section('Before the user allows it')
        ck.eq(c.visit(drv, ARTICLE), ARTICLE, 'a Wikipedia article opens on Wikipedia')
        first = opts.eval('return PP.SITES.find((s) => s.key === "youtube.com").instances[0]')
        ck.ok(c.visit(drv, 'https://www.youtube.com/watch?v=abc123').startswith(first), 'the other sites still redirect')
        ck.eq(opts.count('.site-card[data-site="wikipedia.org"] .allow-btn'), 1, 'Options offers an "Allow access" button on the Wikipedia card')
        optional = opts.eval('return PP.SITES.filter((s) => s.optional).length')
        ck.eq(opts.count('.allow-btn'), optional, f'and on no card of a site that needs nothing (one on each of the {optional} optional sites)')
        text = opts.eval('return document.querySelector(\'.site-card[data-site="wikipedia.org"] .permission-text\').textContent')
        ck.ok('wikipedia.org' in text and 'open normally' in text, 'it says what the permission is for: ' + text)
        pop = c.popup(drv)
        via = pop.eval('return [...document.querySelectorAll("#sites-list li")].map((li) => li.textContent).find((t) => t.includes("Wikipedia"))')
        ck.ok('needs permission' in via, 'the popup says Wikipedia needs permission: ' + via)
        pop.close()
        if drv.name != 'firefox':
            ck.section('Allowing it (Chromium cannot answer the permission prompt headless; run with --grant-optional for the state after allowing)')
            opts.close()
            return
        ck.section('Allowing it from the button')
        drv.d.set_context('chrome')
        drv.d.execute_script("Services.prefs.setBoolPref('extensions.webextOptionalPermissionPrompts', false)")
        drv.d.set_context('content')
        opts.press('.site-card[data-site="wikipedia.org"] .allow-btn')
        ok = c.wait_for(opts, 'return document.querySelectorAll(\'.site-card[data-site="wikipedia.org"] .allow-btn\').length === 0', 10)
        ck.ok(ok, 'the button goes away once the browser has granted access')
        time.sleep(0.5)

    ck.section('After the user has allowed it')
    ck.eq(c.visit(drv, ARTICLE), want, 'a Wikipedia article goes to the instance')
    ck.eq(c.visit(drv, 'https://de.m.wikipedia.org/wiki/Foo?x=1'), default + '/wiki/Foo?lang=de&x=1', 'the mobile site and other languages too')
    ck.eq(c.visit(drv, 'https://en.wikipedia.org/w/index.php?title=Foo&action=edit'), 'https://en.wikipedia.org/w/index.php?title=Foo&action=edit',
          'pages the front end cannot show stay on Wikipedia')
    ck.eq(opts.count('.site-card[data-site="wikipedia.org"] .allow-btn'), 0, 'no "Allow access" button once allowed')
    pop = c.popup(drv)
    via = pop.eval('return [...document.querySelectorAll("#sites-list li")].map((li) => li.textContent).find((t) => t.includes("Wikipedia"))')
    ck.ok('needs permission' not in via, 'the popup no longer says it needs permission')
    pop.close()
    opts.close()
