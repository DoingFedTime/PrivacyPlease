"""Every service in the table redirects in a real browser, links on other pages are redirected, embeds are not."""
import time

from . import common as c


def follow(page, link, seconds=10):
    """Clicks a link on news.example and waits until the tab has left that site."""
    page.goto('https://news.example/links')
    page.click('#' + link)
    end = time.time() + seconds
    last, stable = None, 0
    while time.time() < end:
        url = page.url
        # a tab that is still loading reports about:blank for a moment, so wait for an address that stays put
        # a redirect first lands on the extension's own page, which moves the tab on once the front end has answered
        if not url.startswith('https://news.example/') and url != 'about:blank' and '/html/go.html' not in url:
            stable = stable + 1 if url == last else 0
            if stable >= 2:
                break
        last = url
        page.pause(0.2)
    return page.url


def run(drv, mock, ck):
    c.wait_ready(drv)
    probe = drv.ext_tab('html/options.html')
    c.enable_all(probe)
    defaults = probe.eval('return Object.fromEntries(PP.SITES.map((s) => [s.key, s.instances[0]]))')
    waiting = probe.eval('return Object.entries((await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result.sites).filter(([k, s]) => s.needsPermission).map(([k]) => k)')
    probe.close()

    ck.section('Every case in cases.json')
    for case in c.load_cases():
        if case.get('optional') and case['site'] in waiting:
            continue  # the user has not allowed that site yet; wikipedia.py and optionalsites.py test it before and after
        want = case['from'] if case['to'] is None else case['to'].replace('{I}', defaults[case['site']])
        got = c.visit(drv, case['from'])
        ck.eq(got, want, case['from'])

    ck.section('Links on other pages')
    page = drv.tab('https://news.example/links')
    for link, want in [('yt', defaults['youtube.com'] + '/watch?v=abc123'), ('search', defaults['google.com'] + '/search?q=cats'),
                       ('reddit', defaults['reddit.com'] + '/r/privacy/')]:
        ck.eq(follow(page, link), want, f'clicking the {link} link on another site')
    ck.eq(follow(page, 'maps', 4), 'https://www.google.com/maps/place/Berlin', 'a Maps link is left on Google')
    ck.ok(follow(page, 'redirect', 4).startswith('https://www.youtube.com/redirect'), "YouTube's own link wrapper is left alone")
    page.close()

    ck.section('Embedded players are not redirected')
    mock.clear()
    page = drv.tab('https://news.example/frame')
    time.sleep(2)
    hits = [r for r in mock.requests() if r['kind'] != 'connect']
    ck.ok(any(r['host'] == 'www.youtube.com' and r['path'].startswith('/embed/') for r in hits), 'the embedded player is fetched from YouTube itself')
    ck.ok(not any(r['host'] == defaults['youtube.com'].split('//')[1] for r in hits), 'no request goes to the Invidious instance')
    page.close()
