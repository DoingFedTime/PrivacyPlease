"""Checking instances: only from a button, only the servers of the site, a second apart, and the result says what a person would meet.

A mock web plays the instances: one serves a page, two answer 502, one puts a bot check in front, one is a Cloudflare 530.
Chromium cannot answer the permission prompt headless, so run.py has to be started with --grant-optional for the checks themselves
(without it this suite only proves that a refused permission contacts nobody). Firefox grants from the button.
"""
import json
import time

from . import common as c

YT = 'https://www.youtube.com/watch?v=abc123'
SAMPLE = '/watch?v=dQw4w9WgXcQ'
FILLER = '<p>' + 'A page of the kind a front end serves. ' * 20 + '</p>'


def good(title='Video'):
    return lambda path: (200, f'<!doctype html><meta charset="utf-8"><title>{title}</title>{FILLER}')


def status(code, text):
    return lambda path: (code, f'<!doctype html><title>{text}</title><p>{text}</p>' + FILLER)


def challenge(title='Just a moment...'):
    return lambda path: (200, f'<!doctype html><title>{title}</title><p>Please wait.</p>')


def home_only(sample_status):
    """A home page that works while the sample page does not."""
    return lambda path: (200, f'<!doctype html><title>Home</title>{FILLER}') if path == '/' else (sample_status, '<title>Bad Gateway</title>Bad Gateway')


def host_of(url):
    return url.split('//')[1]


def instance_requests(mock, drv):
    return [r for r in mock.requests(ignore=drv.vendor_domains) if r['kind'] == 'https']


def view(tab):
    return tab.eval('return (await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result')


def press_check(opts, selector):
    opts.eval('document.getElementById("message").textContent = ""')
    opts.press(selector)


def wait_done(opts, seconds=90):
    return c.wait_for(opts, 'return /^(Stopped\\. )?Checked \\d+ instances/.test(document.getElementById("message").textContent)', seconds)


def site_button(key):
    return f'.site-card[data-site="{key}"] .check-site-btn'


def label_of(opts, key, url):
    return opts.eval(f'return [...document.getElementById("instance-{key}").options].find((o) => o.value === {json.dumps(url)}).textContent')


def run(drv, mock, ck):
    c.wait_ready(drv)
    c.auto_grant(drv)
    opts = c.options(drv)
    yt = opts.eval('return PP.SITES.find((s) => s.key === "youtube.com").instances')
    a, b, cc, d, e = yt
    patterns = view(opts)['sites']['youtube.com']['checkPatterns']
    ck.eq(sorted(patterns), sorted(u + '/*' for u in yt), 'the card knows which servers a check needs')
    granted = opts.eval(f'return await (globalThis.browser || chrome).permissions.contains({{ origins: {json.dumps(patterns)} }})')

    ck.section('A check asks first, only after a click, and a refusal contacts nobody')
    # The browser's own prompt cannot be answered headless, so the answer is played by replacing the page's permission call.
    opts.eval("""const api = globalThis.browser || chrome;
      window.__asked = [];
      window.__real = api.permissions.request;
      api.permissions.request = async (query) => { window.__asked.push(query.origins); return false; };""")
    try:
        # A script that runs on its own, long after any click (browser automation counts as a click for the moment it runs, which lasts
        # five seconds at most), must not get as far as asking.
        opts.eval('setTimeout(async () => { try { await askPermission(["https://yewtu.be/*"]); window.__late = "asked"; } catch (e) { window.__late = e.message; } }, 6000); return true')
        opts.pause(7)  # not polling the page meanwhile: Playwright runs every script it injects as if the user had just clicked
        ck.ok(opts.eval('return window.__late !== undefined'), 'the late request ended')
        refused = opts.eval('return window.__late')
        ck.ok('click' in refused, 'a request that no click started is refused before the browser is asked: ' + refused)
        ck.eq(opts.eval('return window.__asked'), [], 'the browser was not asked')
        mock.clear()
        press_check(opts, site_button('youtube.com'))
        shown = c.wait_for(opts, 'return /not granted/.test(document.getElementById("message").textContent)', 15)
        ck.ok(shown, 'a click asks, and a refusal is reported: ' + opts.eval('return document.getElementById("message").textContent'))
        ck.eq([sorted(o) for o in opts.eval('return window.__asked')], [sorted(patterns)], 'it asked for the five servers of the site and no others')
        time.sleep(2)
        ck.eq(mock.hosts(drv.vendor_domains), [], 'no server was contacted')
        ck.eq(opts.count('.health-badge.up, .health-badge.down, .health-badge.warn'), 0, 'and no result is shown')
        press_check(opts, '#check-btn')
        c.wait_for(opts, 'return window.__asked.length === 2', 10)
        every = opts.eval('return window.__asked[1]')
        ck.eq(sorted(every), sorted(opts.eval('return PP.instancePatterns()')), 'the button for all sites asks for every built-in instance server and nothing else')
    finally:
        opts.eval('(globalThis.browser || chrome).permissions.request = window.__real')
    if drv.name == 'chromium' and not granted:
        print('  (the checks themselves need --grant-optional in Chromium)')
        opts.close()
        return

    mock.reset_behaviours()
    mock.behave(host_of(a), good('Invidious'))
    mock.behave(host_of(b), status(502, '502 Bad Gateway'))
    mock.behave(host_of(cc), challenge())
    mock.behave(host_of(d), status(530, 'Error 1016 Origin DNS error | Cloudflare'))
    mock.behave(host_of(e), status(502, '502 Bad Gateway'))

    ck.section('One site: home page and one sample page, a second apart, nothing else')
    mock.clear()
    t0 = time.time()
    press_check(opts, site_button('youtube.com'))
    ck.ok(wait_done(opts), 'the page reports the result')
    took = time.time() - t0
    reqs = instance_requests(mock, drv)
    ck.eq(sorted({r['host'] for r in reqs}), sorted(host_of(u) for u in yt), 'only the five YouTube instances were contacted')
    ck.eq(sorted((r['host'], r['path']) for r in reqs),
          sorted([(host_of(a), '/'), (host_of(a), SAMPLE), (host_of(b), '/'), (host_of(cc), '/'), (host_of(d), '/'), (host_of(e), '/')]),
          'the home page of each, and the sample page only of the one that served content')
    ck.ok(all(r['method'] == 'GET' for r in reqs), 'plain GET requests')
    times = sorted(r['t'] for r in reqs)
    gaps = [round(y - x, 2) for x, y in zip(times, times[1:])]
    ck.ok(all(g >= 0.85 for g in gaps), f'one request a second (gaps seen by the server: {gaps})')
    ck.ok(took >= 5 * 0.85, f'the check took {took:.1f} s for six requests')

    ck.section('The result says what each instance is')
    h = view(opts)['health']
    ck.eq(h[a]['state'], 'content', 'a page that serves content')
    ck.eq(h[b]['state'], 'down', '502 is down')
    ck.ok('502' in h[b]['reason'], 'and says 502: ' + h[b]['reason'])
    ck.eq(h[cc]['state'], 'challenge', 'a bot check page, although the status was 200')
    ck.eq(h[d]['state'], 'down', '530 is down')
    ck.ok('530' in h[d]['reason'], 'and says 530: ' + h[d]['reason'])
    for url, word in [(a, 'serves content'), (b, 'down'), (cc, 'needs a browser check'), (d, 'down')]:
        ck.ok(word in label_of(opts, 'youtube.com', url), f'the list says "{word}" for {host_of(url)}: ' + label_of(opts, 'youtube.com', url))
    ck.eq(view(opts)['sites']['youtube.com']['preferredInstance'], a, 'a Fixed site stays where it was')

    ck.section('Results stay on this device and are shown again without asking anyone')
    stored = opts.eval('return await (globalThis.browser || chrome).storage.local.get("instanceHealth")')['instanceHealth']
    ck.eq(sorted(stored), sorted(yt), 'storage holds one result per instance checked')
    ck.ok(all(sorted(v) == (['at', 'fails', 'ms', 'reason', 'state'] if v['state'] in ('down', 'challenge') else ['at', 'ms', 'reason', 'state']) for v in stored.values()), 'each is a state, a reason, a time and a duration, and for a failure how many times in a row, nothing else')
    mock.clear()
    opts.goto(opts.url)
    c.wait_for(opts, 'return document.querySelectorAll(".site-card").length >= 12')
    time.sleep(3)
    ck.ok('serves content' in label_of(opts, 'youtube.com', a), 'after a reload the result is still shown')
    ck.eq(mock.hosts(drv.vendor_domains), [], 'and the reload contacted nobody')

    ck.section('Text from a server is shown as text')
    mock.behave(host_of(cc), challenge('Just a moment... &lt;b&gt;bold&lt;/b&gt; "quoted" &amp; \'single\''))
    c.choose(opts, 'youtube.com', cc)
    opts.eval('document.querySelector(".site-card[data-site=\\"youtube.com\\"] .instance-select").dispatchEvent(new Event("change"))')
    press_check(opts, site_button('youtube.com'))
    ck.ok(wait_done(opts), 'checked again')
    detail = opts.eval('return document.querySelector(".site-card[data-site=\\"youtube.com\\"] .health-detail").textContent')
    ck.ok('&lt;b&gt;bold&lt;/b&gt;' in detail, 'the entity text is shown as typed, not interpreted: ' + detail)
    ck.eq(opts.eval('return document.querySelectorAll(".site-card b, .site-card img, .site-card script").length'), 0, 'nothing was injected into the page')
    mock.behave(host_of(cc), challenge())

    ck.section('Other ways an instance can fail')
    mock.behave(host_of(b), home_only(502))
    mock.behave(host_of(cc), lambda path: (301, '', {'Location': 'https://elsewhere.example/'}))
    mock.behave(host_of(d), lambda path: None)
    mock.clear()
    press_check(opts, site_button('youtube.com'))
    ck.ok(wait_done(opts), 'checked again')
    h = view(opts)['health']
    ck.eq(h[b]['state'], 'down', 'a home page that works with a sample page that does not is down')
    ck.ok('sample page' in h[b]['reason'], 'and says which page failed: ' + h[b]['reason'])
    ck.eq(h[cc]['state'], 'redirects', 'an address that sends you to another server answers with a redirect, which is its own state and not down')
    ck.ok('redirect' in h[cc]['reason'] and 'not follow' in h[cc]['reason'], 'and says it answered with a redirect that the check does not follow: ' + h[cc]['reason'])
    ck.ok('answers with a redirect' in label_of(opts, 'youtube.com', cc), 'the list says so: ' + label_of(opts, 'youtube.com', cc))
    summary = opts.eval('return document.getElementById("message").textContent')
    ck.ok('1 answer with a redirect, 3 down' in summary, 'and the summary counts it apart from the three that are down: ' + summary)
    ck.eq(mock.requests(host='elsewhere.example'), [], 'the other server was never asked: the check does not follow a redirect')
    ck.eq(h[d]['state'], 'down', 'a dropped connection is down')
    ck.ok('no readable answer' in h[d]['reason'], 'and says so: ' + h[d]['reason'])
    mock.behave(host_of(cc), lambda path: (301, '', {'Location': 'https://' + host_of(a) + '/landed-here'}))
    mock.clear()
    press_check(opts, site_button('youtube.com'))
    ck.ok(wait_done(opts), 'checked again')
    h = view(opts)['health']
    ck.eq(h[cc]['state'], 'redirects', 'an address that sends you to another instance that could be read answers with a redirect too, not good because the other one is')
    ck.ok('redirect' in h[cc]['reason'], 'and says it answered with a redirect: ' + h[cc]['reason'])
    ck.eq([r for r in mock.requests(host=host_of(a)) if r['path'] == '/landed-here'], [], 'the instance it named was not sent the redirected request')
    mock.behave(host_of(b), status(502, '502 Bad Gateway'))
    mock.behave(host_of(cc), challenge())
    mock.behave(host_of(d), status(530, 'Error 1016 Origin DNS error | Cloudflare'))

    ck.section('Auto moves off a dead instance and stays where it went')
    mock.behave(host_of(a), status(502, '502 Bad Gateway'))
    mock.behave(host_of(b), good('Second'))
    c.choose(opts, 'youtube.com', a)
    opts.eval('document.getElementById("mode-youtube.com").value = "auto"; document.getElementById("mode-youtube.com").dispatchEvent(new Event("change"))')
    ck.ok(c.save_and_wait(opts), 'saved')
    press_check(opts, site_button('youtube.com'))
    ck.ok(wait_done(opts), 'checked')
    ck.ok('Auto' in opts.eval('return document.getElementById("message").textContent'), 'the page says Auto moved a site: ' + opts.eval('return document.getElementById("message").textContent'))
    ck.eq(view(opts)['sites']['youtube.com']['preferredInstance'], b, 'Auto moved to the first instance that serves content')
    ck.eq(opts.eval('return document.getElementById("instance-youtube.com").value'), b, 'and the page shows it')
    c.wait_for(opts, 'return true', 1)
    got = c.visit(drv, YT)
    ck.ok(got.startswith(b + '/watch?v=abc123'), 'a YouTube link goes there: ' + got)
    mock.behave(host_of(a), good('Back'))
    press_check(opts, site_button('youtube.com'))
    ck.ok(wait_done(opts), 'checked after the first instance came back')
    ck.eq(view(opts)['sites']['youtube.com']['preferredInstance'], b, 'sticky: it did not move back')
    mock.behave(host_of(b), status(530, 'Error 1016 Origin DNS error | Cloudflare'))
    press_check(opts, site_button('youtube.com'))
    ck.ok(wait_done(opts), 'checked after the second one went down')
    ck.eq(view(opts)['sites']['youtube.com']['preferredInstance'], a, 'it moves again when the one it is on fails')

    ck.section('Random uses only instances that served content, one for the whole session')
    mock.behave(host_of(a), good('One'))
    mock.behave(host_of(b), good('Two'))
    mock.behave(host_of(cc), status(502, '502 Bad Gateway'))
    mock.behave(host_of(d), good('Four'))
    opts.eval('document.getElementById("mode-youtube.com").value = "random"; document.getElementById("mode-youtube.com").dispatchEvent(new Event("change"))')
    ck.ok(c.save_and_wait(opts), 'saved')
    press_check(opts, site_button('youtube.com'))
    ck.ok(wait_done(opts), 'checked')
    in_use = view(opts)['sites']['youtube.com']['inUse']
    ck.ok(in_use in (a, b, d), 'the draw is one of the three that serve content: ' + in_use)
    landed = {c.visit(drv, YT).split('/watch')[0] for _ in range(4)}
    ck.eq(landed, {in_use}, 'every link goes to the same drawn instance')
    ck.ok(cc not in landed, 'never to the one that answered 502')

    ck.section('An address the user added is not asked')
    opts.eval('document.getElementById("mode-youtube.com").value = "fixed"; document.getElementById("mode-youtube.com").dispatchEvent(new Event("change"))')
    mine = 'https://my.invidious.example'
    c.add_custom(opts, 'youtube.com', mine)
    ck.ok(c.save_and_wait(opts), 'saved')
    mock.clear()
    press_check(opts, site_button('youtube.com'))
    ck.ok(wait_done(opts), 'checked')
    ck.ok(host_of(mine) not in {r['host'] for r in instance_requests(mock, drv)}, 'the custom address was not contacted')
    ck.eq(label_of(opts, 'youtube.com', mine), mine, 'and it carries no result')

    ck.section('The page for all sites stops when asked, and "forget" removes what was kept')
    mock.clear()
    press_check(opts, '#check-btn')
    c.wait_for(opts, 'return !document.getElementById("check-stop").hidden', 10)
    time.sleep(2.5)
    opts.press('#check-stop')
    ck.ok(wait_done(opts, 30), 'it reports that it stopped')
    ck.ok(opts.eval('return document.getElementById("message").textContent').startswith('Stopped.'), 'and says so')
    after = len(instance_requests(mock, drv))
    time.sleep(3)
    ck.eq(len(instance_requests(mock, drv)), after, 'no request after Stop')
    ck.ok(0 < after <= 6, f'a few seconds of checking made {after} requests')
    ck.eq(sorted({r['host'] for r in instance_requests(mock, drv)} - {host_of(u) for s in opts.eval('return PP.SITES.map((x) => x.instances)') for u in s}), [], 'only listed instances')
    asked = opts.eval('return await (globalThis.browser || chrome).permissions.contains({ origins: PP.instancePatterns() })')
    ck.ok(asked, 'the browser was asked for every instance server at once')
    opts.press('#forget-btn')
    ck.ok(c.wait_for(opts, 'return Object.keys((await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result.health).length === 0', 10), 'the kept results are gone')
    ck.eq(opts.eval('return (await (globalThis.browser || chrome).storage.local.get("instanceHealth")).instanceHealth === undefined'), True, 'also from storage')

    mock.reset_behaviours()
    opts.eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')
    opts.close()
