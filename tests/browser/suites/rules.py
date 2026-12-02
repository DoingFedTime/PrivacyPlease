"""Custom redirects: a site the user names goes to an address the user names.

Add, decline, grant, redirect, the per-rule and master switches, the check page, "open the original", export and import, removal and
the permission that goes with it, the limit, and the checks that keep a loop from forming. Both browsers run the same steps.

The browser's own permission prompt is answered for real where the browser can show it: Firefox always, Chromium when it runs headed
(run.py --headed, on a private Xvfb). Headless Chromium never shows the prompt and a request waits for ever, so there the page's request
is replaced by one that answers "no", and the steps that need a granted permission are skipped and said so.
"""
import json
import tempfile
import time
from pathlib import Path
from urllib.parse import quote

from . import common as c

SRC = 'fandom.com'
TARGET = 'https://breeze.example.net/fan'
WILD = '*.wikia.example'
WILD_TARGET = 'https://mirror.example.net'
API = '(globalThis.browser || chrome)'
LUKE = 'https://fandom.com/wiki/Luke?utm_source=a&x=1'


def state(tab):
    return tab.eval(f'return (await {API}.runtime.sendMessage({{ action: "getSettings" }})).result')


def send(tab, action, data=None):
    return tab.eval(f'return await {API}.runtime.sendMessage({{ action: {json.dumps(action)}, data: {json.dumps(data)} }})')


def message(tab):
    return tab.eval('return document.getElementById("message").textContent')


def has_access(tab, pattern):
    return tab.eval(f'return await {API}.permissions.contains({{ origins: [{json.dumps(pattern)}] }})')


def watch_requests(tab, refuse):
    """Records every permission request the page makes. With `refuse` the request is not made at all and answers "no" (headless Chromium)."""
    tab.eval(f'''const api = {API};
      window.__asked = [];
      const real = api.permissions.request.bind(api.permissions);
      api.permissions.request = (o) => {{ window.__asked.push(JSON.parse(JSON.stringify(o))); return {str(refuse).lower()} ? Promise.resolve(false) : real(o); }};''')


def asked(tab):
    return tab.eval('return window.__asked')


def rows(tab):
    return tab.count('.rule-row')


def add_rule(drv, ck, tab, source, target, answer, enter=False):
    """Types a redirect and adds it, answering the browser's prompt with `answer` (True allows). Waits until the page has taken it."""
    tab.fill('#rule-source', source)
    tab.fill('#rule-target', target)
    before = rows(tab)
    if enter:
        tab.key('#rule-target', 'Enter')
    else:
        tab.press('#rule-add')
    if drv.can_answer_prompt:
        ck.ok(drv.answer_prompt(answer), f'{source}: the browser showed its permission prompt')
    ck.ok(c.wait_for(tab, f'return document.querySelectorAll(".rule-row").length === {before + 1}', 15), f'{source}: the page lists the redirect')


def selfcheck(drv, url):
    tab = drv.ext_tab('html/selfcheck.html?url=' + quote(url, safe=''))
    c.wait_for(tab, 'return !document.getElementById("result").hidden')
    verdict = tab.eval('return document.getElementById("verdict").textContent')
    detail = tab.eval('return document.getElementById("rows").textContent')
    tab.close()
    return verdict, detail


def run(drv, mock, ck):
    # An earlier suite may have switched Firefox's prompt off (it then grants at once); this one answers the prompt itself.
    shown_before = c.show_prompts(drv, True)
    try:
        steps(drv, mock, ck)
    finally:
        c.show_prompts(drv, shown_before)


def steps(drv, mock, ck):
    c.wait_ready(drv)
    ask = drv.can_answer_prompt
    opts = c.options(drv)
    work = Path(tempfile.mkdtemp(prefix='pp-rules-', dir=Path(tempfile.gettempdir())))
    # Headless Chromium on a copy that already holds every site (run.py --grant-optional): a request is answered "yes" at once, so nothing
    # is declined or allowed and no permission can be taken back, but every redirect can be seen working.
    held = not ask and has_access(opts, '*://fandom.com/*')
    live = ask or held  # a redirect can be seen working
    watch_requests(opts, refuse=not live)
    if held:
        print('  note: this copy already holds every site, so the browser does not ask; declining, allowing and taking access back are skipped')
    elif not ask:
        print('  note: this browser cannot show its permission prompt here, so the page\'s request is made to answer "no" and the steps that need a grant are skipped')

    ck.section('The Options page')
    ck.eq(opts.count('#rule-source'), 1, 'there is a field for the site')
    ck.eq(opts.count('#rule-target'), 1, 'and one for the address it goes to')
    ck.eq(opts.count('#rule-add'), 1, 'and a button to add it')
    ck.eq(rows(opts), 0, 'no redirect is listed on a fresh install')
    ck.ok('No custom redirects' in opts.text('#rules-empty'), 'it says there are none')
    ck.eq(state(opts)['rules'], [], 'the background has none')

    ck.section('What is refused before the browser is asked')
    refusals = [
        ('www.youtube.com', TARGET, 'YouTube'), ('*.reddit.com', TARGET, 'Reddit'), ('en.wikipedia.org', TARGET, 'Wikipedia'), ('yewtu.be', TARGET, 'front end'),
        ('bad name', TARGET, 'not a site name'), ('com', TARGET, 'not a site name'), ('https://fandom.com', TARGET, 'not a site name'), ('1.2.3.4', TARGET, 'number'),
        (SRC, 'http://breeze.example.net', 'HTTPS'), (SRC, 'https://user:pw@breeze.example.net', 'HTTPS'), (SRC, 'https://breeze.example.net/?q=1', 'HTTPS'), (SRC, '', 'HTTPS'),
        (SRC, 'https://fandom.com/mirror', 'came from'), (SRC, 'https://www.youtube.com', 'YouTube'), ('', TARGET, 'not a site name'),
    ]
    for source, target, why in refusals:
        opts.fill('#rule-source', source)
        opts.fill('#rule-target', target)
        opts.press('#rule-add')
        c.wait_for(opts, 'return document.getElementById("message").classList.contains("error")', 5)
        text = message(opts)
        ck.ok(why.lower() in text.lower(), f'{source or "(empty)"} to {target or "(empty)"} is refused and says why ({why}): {text}')
        opts.eval('document.getElementById("message").textContent = ""; document.getElementById("message").className = "message"')
    ck.eq(rows(opts), 0, 'none of them was added')
    ck.eq(asked(opts), [], 'and the browser was not asked for any access')
    ck.eq(state(opts)['rules'], [], 'the background has none')
    opts.eval('document.getElementById("rule-source").value = ""; document.getElementById("rule-target").value = ""')

    if held:
        ck.section('Adding a redirect (the browser does not ask: this copy already holds the site)')
        add_rule(drv, ck, opts, SRC, TARGET, True)
        ck.eq(asked(opts)[-1], {'origins': ['*://fandom.com/*']}, 'the browser was asked for exactly that one site')
        ck.eq(opts.count('.rule-row .allow-btn'), 0, 'the redirect needs nothing more')
        ck.eq(state(opts)['rules'][0]['needsPermission'], False, 'the background says it has access')
        time.sleep(0.7)
    else:
        ck.section('Declining the permission')
        add_rule(drv, ck, opts, SRC, TARGET, False)
        ck.eq(asked(opts)[-1], {'origins': ['*://fandom.com/*']}, 'the browser was asked for exactly that one site')
        ck.ok(c.wait_for(opts, 'return document.querySelectorAll(".rule-row .allow-btn").length === 1', 5), 'the redirect is saved and offers "Allow access"')
        ck.ok('not granted' in message(opts), 'the page says access was not granted: ' + message(opts))
        ck.ok('open normally' in opts.text('.rule-row .permission-text'), 'the card says its links open normally until then: ' + opts.text('.rule-row .permission-text'))
        st = state(opts)
        ck.eq([(r['source'], r['target'], r['enabled'], r['needsPermission']) for r in st['rules']], [(SRC, TARGET, True, True)], 'the background has it, marked as needing permission')
        ck.eq(has_access(opts, '*://fandom.com/*'), False, 'the browser has not granted that site')
        ck.eq(opts.eval('return document.getElementById("rule-source").value + document.getElementById("rule-target").value'), '', 'the fields are cleared')
        time.sleep(0.7)
        ck.eq(c.visit(drv, LUKE), LUKE, 'without access a link to the site opens normally')
        pop = c.popup(drv)
        ck.ok(c.wait_for(pop, 'return !document.getElementById("rules-box").hidden', 5), 'the popup lists the redirect')
        line = pop.eval('return document.querySelector("#rules-list li").textContent')
        ck.ok(SRC in line and 'needs permission' in line, 'and says it needs permission: ' + line)
        pop.close()
        verdict, detail = selfcheck(drv, LUKE)
        ck.ok('does not give this extension access' in verdict, 'the check page says what stops it: ' + verdict)
        ck.ok('Custom redirect ' + SRC in detail and 'Press Allow access' in detail, 'it names the redirect and says where to allow it: ' + detail[:200])

    if ask:
        ck.section('Allowing it from the button')
        opts.press('.rule-row .allow-btn')
        ck.ok(drv.answer_prompt(True), 'the browser showed its permission prompt')
        ck.ok(c.wait_for(opts, 'return document.querySelectorAll(".rule-row .allow-btn").length === 0', 10), 'the button goes away once access is granted')
        ck.eq(asked(opts)[-1], {'origins': ['*://fandom.com/*']}, 'it asked for the same one site')
        ck.eq(has_access(opts, '*://fandom.com/*'), True, 'the browser now holds that site')
        ck.eq(state(opts)['rules'][0]['needsPermission'], False, 'the background says it has access')
        time.sleep(0.7)
    elif not live:
        ck.section('Allowing it: not possible in this browser, run with --headed')

    if live:
        ck.section('The redirect')
        mock.clear()
        ck.eq(c.visit(drv, LUKE), TARGET + '/wiki/Luke?x=1', 'a link goes to the target, the path and query are kept, the tracking parameter is gone')
        served = [r for r in mock.requests(host='fandom.com') if r['kind'] != 'connect']  # a browser may open a connection ahead of a navigation; it asks nothing on it
        ck.eq(served, [], 'the browser never asked fandom.com for the page')
        ck.ok('breeze.example.net' in mock.hosts(), 'it asked the target')
        ck.eq(c.visit(drv, 'http://fandom.com/'), TARGET + '/', 'an http address too, and the bare path')
        ck.eq(c.visit(drv, 'https://fandom.com/a%20b?q=1&fbclid=z#top'), TARGET + '/a%20b?q=1#top', 'encoding and the fragment are kept')
        ck.eq(c.visit(drv, TARGET + '/wiki/Luke'), TARGET + '/wiki/Luke', 'the address it goes to is never redirected again')
        for url in ['https://www.fandom.com/wiki/Luke', 'https://starwars.fandom.com/wiki/Luke', 'https://fandom.com.evil.example/a', 'https://evilfandom.com/a']:
            ck.eq(c.visit(drv, url), url, 'a host that is not the source stays: ' + url)
        ck.ok(c.visit(drv, 'https://www.youtube.com/watch?v=abc123').startswith(opts.eval('return PP.SITES[0].instances[0]')), 'a built-in site still goes to its instance')

        ck.section('Only the page that is opened')
        mock.clear()
        page = drv.tab('https://news.example/rules')
        c.wait_for(page, 'return document.getElementById("f") !== null', 5)
        time.sleep(1.0)
        paths = [r['path'] for r in mock.requests(host='fandom.com')]
        ck.ok('/embed' in paths and '/pic.png' in paths, 'a frame and an image of the site are asked from the site itself, not redirected: ' + str(paths))
        ck.ok('breeze.example.net' not in mock.hosts(), 'and nothing went to the target for them')
        page.click('#wiki')
        end = time.time() + 15
        while time.time() < end and not page.url.startswith(TARGET):
            page.pause(0.2)
        ck.eq(page.url, TARGET + '/wiki/Luke?x=1', 'clicking a link to the site from another page does go to the target')
        page.close()

        ck.section('The check page')
        verdict, detail = selfcheck(drv, LUKE)
        ck.ok(verdict.startswith('This address is redirected to ' + TARGET + '/wiki/Luke'), 'it says where the address goes: ' + verdict)
        ck.ok('Custom redirect ' + SRC in detail and TARGET in detail, 'it names the rule and the target: ' + detail[:300])
        ck.ok('utm_source' in detail, 'and the tracking parameter it removes')
        ck.ok('gives this extension access' in detail, 'and that the browser gives access')
        verdict, _ = selfcheck(drv, 'https://example.org/')
        ck.ok('Not redirected' in verdict, 'an address no rule covers is said to be left alone: ' + verdict)

        ck.section('The switches')
        c.set_checked(opts, '.rule-row[data-rule="fandom.com"] .rule-toggle', False)
        ck.ok(c.save_and_wait(opts), 'the rule switch is saved with Save Settings')
        time.sleep(0.7)
        ck.eq(c.visit(drv, LUKE), LUKE, 'with its switch off a link stays')
        verdict, _ = selfcheck(drv, LUKE)
        ck.ok('switch for this site is off' in verdict, 'the check page says the switch is off: ' + verdict)
        pop = c.popup(drv)
        ck.eq(pop.eval('return document.querySelector("#rules-list input[data-rule=\\"fandom.com\\"]").checked'), False, 'the popup shows it off')
        c.set_checked(pop, '#rules-list input[data-rule="fandom.com"]', True)
        time.sleep(1.0)
        pop.close()
        ck.eq(c.visit(drv, LUKE), TARGET + '/wiki/Luke?x=1', 'switching it on in the popup brings the redirect back')
        pop = c.popup(drv)
        c.set_checked(pop, '#master-toggle', False)
        time.sleep(1.0)
        ck.eq(c.visit(drv, LUKE), LUKE, 'the master switch stops it')
        verdict, _ = selfcheck(drv, LUKE)
        ck.ok('master switch is off' in verdict, 'and the check page says so: ' + verdict)
        c.set_checked(pop, '#master-toggle', True)
        time.sleep(1.0)
        pop.close()
        opts.goto(opts.url)
        c.wait_for(opts, 'return document.querySelectorAll(".site-card").length >= 12 && document.querySelectorAll(".rule-row").length === 1')
        watch_requests(opts, refuse=False)
        c.set_checked(opts, '#strip-toggle', False)
        ck.ok(c.save_and_wait(opts), 'the tracking switch is saved')
        time.sleep(0.7)
        ck.eq(c.visit(drv, LUKE), TARGET + '/wiki/Luke?utm_source=a&x=1', 'with tracking cleanup off the query is kept whole')
        c.set_checked(opts, '#strip-toggle', True)
        c.save_and_wait(opts)
        time.sleep(0.7)

        ck.section('Open the original')
        plain = 'https://fandom.com/wiki/Luke?x=1'  # no tracking parameter: Chrome rebuilds the original from the tab's address, so a removed parameter does not come back there
        tab_id = opts.eval(f'return (await {API}.tabs.create({{ url: {json.dumps(plain)} }})).id')
        tab = drv.find_tab(TARGET)
        ck.ok(tab is not None, 'a new tab ends on the target')
        if tab is not None:
            pop = drv.ext_tab(f'html/popup.html?tab={tab_id}&url={quote(tab.url, safe="")}')
            ck.ok(c.wait_for(pop, 'return !document.getElementById("tab-box").hidden', 10), 'the popup offers "Open the original"')
            ck.ok(SRC in pop.eval('return document.getElementById("tab-text").textContent'), 'and says where the tab came from')
            pop.click('#open-original')
            end = time.time() + 15
            while time.time() < end and not tab.url.startswith('https://fandom.com/'):
                tab.pause(0.2)
            ck.eq(tab.url, plain, 'the tab is on the original address again')
            tab.goto('https://fandom.com/wiki/Other')
            ck.eq(tab.url, 'https://fandom.com/wiki/Other', 'and stays unredirected until it is closed')
            tab.close()  # the popup closed itself when the original was opened

        ck.section('A site with its subdomains')
        add_rule(drv, ck, opts, WILD, WILD_TARGET, True, enter=True)
        ck.eq(asked(opts)[-1], {'origins': ['*://*.wikia.example/*']}, 'the browser was asked for that site and its subdomains, nothing wider')
        ck.eq(has_access(opts, '*://*.wikia.example/*'), True, 'and holds it')
        time.sleep(0.7)
        for url, want in [('https://a.b.wikia.example/x?gclid=1&q=2', WILD_TARGET + '/x?q=2'), ('https://wikia.example/x', WILD_TARGET + '/x'), ('https://www.wikia.example/', WILD_TARGET + '/'),
                          ('https://evilwikia.example/x', 'https://evilwikia.example/x'), ('https://wikia.example.evil.example/x', 'https://wikia.example.evil.example/x')]:
            ck.eq(c.visit(drv, url), want, url)

        ck.section('Overlaps and loops are refused with the redirects in place')
        for source, target, why in [(SRC, 'https://other.example.net', 'already a redirect'), ('*.fandom.com', TARGET, 'same pages'), ('wiki.wikia.example', TARGET, 'same pages'),
                                    ('breeze.example.net', 'https://x.example.net', 'second time'), ('x.example.net', 'https://a.wikia.example', 'second time'),
                                    ('mirror.example.net', 'https://x.example.net', 'second time')]:
            opts.fill('#rule-source', source)
            opts.fill('#rule-target', target)
            opts.press('#rule-add')
            c.wait_for(opts, 'return document.getElementById("message").classList.contains("error")', 5)
            ck.ok(why in message(opts), f'{source} to {target}: {message(opts)}')
            opts.eval('document.getElementById("message").textContent = ""; document.getElementById("message").className = "message"')
        ck.eq(rows(opts), 2, 'still two redirects')
        opts.eval('document.getElementById("rule-source").value = ""; document.getElementById("rule-target").value = ""')

    ck.section('Export')
    if not live:
        add_rule(drv, ck, opts, WILD, WILD_TARGET, False)
    exported = json.loads(opts.download_text('#export-btn'))
    ck.eq([(r['source'], r['target'], r['enabled']) for r in exported['customRules']], [(SRC, TARGET, True), (WILD, WILD_TARGET, True)], 'the file carries both redirects')
    ck.eq(exported['format'], 1, 'in the same file format as before')
    file_ = work / 'mine.json'
    file_.write_text(json.dumps(exported))

    ck.section('Reset removes the redirects and gives their access back')
    send(opts, 'reset')
    opts.goto(opts.url)
    c.wait_for(opts, 'return document.querySelectorAll(".site-card").length >= 12')
    ck.eq(rows(opts), 0, 'no redirect is left')
    ck.eq(state(opts)['rules'], [], 'the background has none')
    if ask:
        ck.eq([has_access(opts, '*://fandom.com/*'), has_access(opts, '*://*.wikia.example/*')], [False, False], 'the browser no longer holds either site')
    if live:
        time.sleep(0.7)
        ck.eq(c.visit(drv, LUKE), LUKE, 'a link stays')
    watch_requests(opts, refuse=not live)

    ck.section('Import lists every redirect first and applies nothing until Apply')
    opts.set_file('#import-file', file_)
    ck.ok(c.wait_for(opts, 'return document.querySelectorAll("#import-report .import-apply").length === 1', 10), 'the page waits for an answer')
    ck.ok('Nothing is imported yet' in message(opts), 'and says nothing is imported yet: ' + message(opts))
    listed = opts.eval('return [...document.querySelectorAll("#import-report .import-rules-added li")].map((li) => li.textContent)')
    ck.eq(listed, [f'{SRC} goes to {TARGET}', f'{WILD} goes to {WILD_TARGET}'], 'every redirect and its target is listed')
    ck.ok('Nothing has been applied' in opts.text('#import-report'), 'the box says nothing has been applied')
    ck.eq(state(opts)['rules'], [], 'the extension still has none')
    ck.eq(rows(opts), 0, 'and the page lists none')
    opts.press('#import-report .import-cancel')
    ck.ok('cancelled' in message(opts), 'Cancel says nothing was changed: ' + message(opts))
    ck.eq(state(opts)['rules'], [], 'and nothing was')
    ck.ok(opts.eval('return document.getElementById("import-report").hidden'), 'the list is gone')
    opts.set_file('#import-file', file_)
    c.wait_for(opts, 'return document.querySelectorAll("#import-report .import-apply").length === 1', 10)
    opts.press('#import-report .import-apply')
    ck.ok(c.wait_for(opts, 'return document.querySelectorAll(".rule-row").length === 2', 10), 'Apply brings both in')
    ck.ok(c.wait_for(opts, 'return /Imported/.test(document.getElementById("message").textContent)', 10), 'and the page says it imported')
    ck.eq(opts.count('.rule-row .allow-btn'), 0 if held else 2, 'this copy already holds both sites' if held else 'they wait for permission: a file grants nothing')
    ck.eq([r['needsPermission'] for r in state(opts)['rules']], [False, False] if held else [True, True], 'the background says so')
    if ask:
        ck.eq([has_access(opts, '*://fandom.com/*'), has_access(opts, '*://*.wikia.example/*')], [False, False], 'and the browser holds neither site')
        time.sleep(0.7)
        ck.eq(c.visit(drv, LUKE), LUKE, 'so a link stays')
    ck.eq(opts.eval('return [...document.querySelectorAll("#import-report .import-rules-added li")].map((li) => li.textContent).length'), 2, 'the report still lists what was added')

    ck.section('An import that changes a redirect says so')
    changed = {'app': 'privacy-please', 'format': 1, 'customRules': [{'source': SRC, 'target': 'https://other.example.net/p', 'enabled': False}, {'source': 'new.example', 'target': 'https://t.example.net'}]}
    cfile = work / 'changed.json'
    cfile.write_text(json.dumps(changed))
    opts.set_file('#import-file', cfile)
    c.wait_for(opts, 'return document.querySelectorAll("#import-report .import-apply").length === 1', 10)
    ck.eq(opts.eval('return [...document.querySelectorAll("#import-report .import-rules-changed li")].map((li) => li.textContent)'),
          [f'{SRC} goes to https://other.example.net/p (it went to {TARGET})', f'{SRC} is switched off'], 'the new target and the switch are listed')
    ck.eq(opts.eval('return [...document.querySelectorAll("#import-report .import-rules-added li")].map((li) => li.textContent)'), ['new.example goes to https://t.example.net'], 'with the one it adds')
    opts.press('#import-report .import-cancel')
    ck.eq([(r['source'], r['target'], r['enabled']) for r in state(opts)['rules']], [(SRC, TARGET, True), (WILD, WILD_TARGET, True)], 'cancelled: the redirects are as they were')

    ck.section('An import of rules that are refused')
    bad = {'app': 'privacy-please', 'format': 1, 'customRules': [{'source': 'www.youtube.com', 'target': 'https://t.example.net'}, {'source': 'a.example', 'target': 'http://t.example.net'},
                                                                   {'source': 'yewtu.be', 'target': 'https://t.example.net'}, {'source': 'loop.example', 'target': 'https://loop.example'}]}
    bfile = work / 'bad.json'
    bfile.write_text(json.dumps(bad))
    opts.set_file('#import-file', bfile)
    ck.ok(c.wait_for(opts, 'return /Imported/.test(document.getElementById("message").textContent) && /4 skipped/.test(document.getElementById("message").textContent)', 10), 'the page says four were skipped: ' + message(opts))
    ck.eq(opts.count('#import-report .import-skipped li'), 4, 'and lists each with its reason')
    ck.eq(rows(opts), 2, 'none of them was added')

    ck.section('Removing a redirect takes back its permission')
    if ask:
        for source, pattern in [(SRC, '*://fandom.com/*'), (WILD, '*://*.wikia.example/*')]:
            opts.press(f'.rule-row[data-rule="{source}"] .allow-btn')
            # Chrome grants a site it was allowed before without asking again; Firefox asks every time
            shown = drv.answer_prompt(True, 15 if drv.name == 'firefox' else 3)
            ck.ok(shown or drv.name != 'firefox', f'{source}: the browser showed its permission prompt')
            ck.ok(c.wait_for(opts, f'return !document.querySelector(\'.rule-row[data-rule="{source}"] .allow-btn\')', 10), f'{source}: allowed again from its button')
            ck.eq(has_access(opts, pattern), True, f'{source}: the browser holds {pattern}')
    if live:
        time.sleep(0.7)
        ck.eq(c.visit(drv, 'https://wikia.example/x'), WILD_TARGET + '/x', 'both redirect')
    opts.press(f'.rule-row[data-rule="{SRC}"] .remove-rule-btn')
    ck.ok(c.wait_for(opts, 'return document.querySelectorAll(".rule-row").length === 1', 10), 'the redirect leaves the list')
    ck.ok('Removed' in message(opts), 'the page says so: ' + message(opts))
    ck.eq([r['source'] for r in state(opts)['rules']], [WILD], 'and the background')
    if ask:
        ck.eq(has_access(opts, '*://fandom.com/*'), False, 'the browser no longer holds the removed site')
        ck.eq(has_access(opts, '*://*.wikia.example/*'), True, 'and keeps the other one')
    if live:
        time.sleep(0.7)
        ck.eq(c.visit(drv, LUKE), LUKE, 'a link to the removed site stays')
        ck.eq(c.visit(drv, 'https://wikia.example/x'), WILD_TARGET + '/x', 'the other redirect still works')
    opts.press(f'.rule-row[data-rule="{WILD}"] .remove-rule-btn')
    ck.ok(c.wait_for(opts, 'return document.querySelectorAll(".rule-row").length === 0', 10), 'the last one goes too')
    if ask:
        ck.eq(has_access(opts, '*://*.wikia.example/*'), False, 'and its permission with it')
    ck.ok('No custom redirects' in opts.text('#rules-empty'), 'the page says there are none')
    ck.eq(state(opts)['rules'], [], 'the background has none')

    ck.section('At most 50')
    first = [{'source': f's{i}.example.org', 'target': f'https://t{i}.example.net/p'} for i in range(50)]
    done = send(opts, 'saveSettings', {'rules': {'add': first}})
    ck.ok(done['ok'], 'fifty redirects are accepted: ' + str(done.get('error')))
    opts.goto(opts.url)
    c.wait_for(opts, 'return document.querySelectorAll(".rule-row").length === 50')
    ck.eq(rows(opts), 50, 'the page lists all fifty')
    ck.ok(opts.eval('return document.getElementById("rule-add").disabled'), 'the Add button is off at fifty')
    over = send(opts, 'saveSettings', {'rules': {'add': [{'source': 'one-more.example.org', 'target': 'https://t.example.net'}]}})
    ck.ok(not over['ok'] and 'At most 50' in over['error'], 'a fifty-first is refused: ' + str(over.get('error')))
    if drv.name == 'chromium':
        have = opts.eval(f'return (await {API}.declarativeNetRequest.getDynamicRules()).length')
        ck.ok(have < 1000, f'the browser holds {have} rules, under its limit of 1000')
        bad_regex = opts.eval(f'''const rules = await {API}.declarativeNetRequest.getDynamicRules();
          const out = [];
          for (const r of rules) {{
            const ok = await {API}.declarativeNetRequest.isRegexSupported({{ regex: r.condition.regexFilter, isCaseSensitive: r.condition.isUrlFilterCaseSensitive === true }});
            if (!ok.isSupported) out.push(r.condition.regexFilter);
          }}
          return out;''')
        ck.eq(bad_regex, [], 'the browser accepts the regular expression of every rule')
    send(opts, 'reset')
    opts.close()
