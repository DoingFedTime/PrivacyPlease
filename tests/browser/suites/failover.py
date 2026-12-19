"""A person never lands on a dead or blocked front end: the page that asks the front end first, the next instance, the original, and what it says.

A mock web plays the instances: one answers, one drops the connection, one is slow, one sends a bot check, one answers 502 or 404, one sends the tab
straight back to the original. What the extension can tell depends on whether the browser lets it read the answers of the front end servers:
  not allowed (the state of every new install)  it can tell whether a server answers at all; an error page or a bot check looks like a page
  allowed                                       it reads the status and the page, and tells an error and a bot check from a page
Chromium cannot answer the permission prompt headless, so run.py is started once as it is and once with --grant-optional; Firefox runs
the first part, then is given access from the button in Options and runs the second.
"""
import json
import time
from urllib.parse import quote

from . import common as c
from .health import challenge, good, host_of, status, view

YT = 'https://www.youtube.com/watch?v=abc123'
YT2 = 'https://www.youtube.com/watch?v=second'
CARD = '.site-card[data-site="youtube.com"]'


def dead(path):
    return None


def slow(seconds, inner):
    def answer(path):
        time.sleep(seconds)
        return inner(path)
    return answer


def sends_back(path):
    return 302, '', {'Location': YT}


def wait_url(tab, prefix, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        if tab.url.startswith(prefix):
            return True
        tab.pause(0.2)
    return tab.url.startswith(prefix)


def drop(tab):
    """Closes a tab that may have closed itself already (the popup does when it has done what was asked)."""
    try:
        tab.close()
    except Exception:
        pass


def state_of(tab):
    try:
        return tab.eval('return { state: document.body.dataset.state, headline: document.getElementById("headline").textContent, detail: document.getElementById("detail").textContent, actions: !document.getElementById("actions").hidden }')
    except Exception:  # the tab moved on while the page was asked
        return None


def wait_state(tab, state, seconds=8):
    end = time.time() + seconds
    last = None
    while time.time() < end:
        last = state_of(tab)
        if last and last['state'] == state:
            return last
        tab.pause(0.2)
    return last


def exits_of(tab):
    """The ways out that the page shows when it cannot do its job."""
    try:
        return tab.eval('''const shown = (id) => !document.getElementById(id).hidden;
          return { box: shown('exits'), original: shown('exit-original'), href: document.getElementById('exit-original').getAttribute('href'),
                   back: shown('exit-back'), fresh: shown('exit-new'), text: document.getElementById('problem').textContent };''')
    except Exception:  # the tab moved on while the page was asked
        return None


# What a page of the extension sees when the background does not answer (the stand-in is on only while the test has set the flag): the tab of
# an extension that was updated or reloaded while a page waited, or a background that failed. Only the page that opens a front end is touched.
BREAK_BACKGROUND = '''if (location.pathname.endsWith('/html/go.html') && localStorage.getItem('ppTestBreak') === '1') {
  const api = globalThis.browser || globalThis.chrome;
  api.runtime.sendMessage = () => Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'));
}'''


def open_tab(drv, opts, url):
    """A tab opened the way a link opens one, with the id the popup needs."""
    tab_id = opts.eval(f'return (await (globalThis.browser || chrome).tabs.create({{ url: {json.dumps(url)} }})).id')
    return tab_id


def reset(opts, mock):
    mock.reset_behaviours()
    opts.eval('''const api = globalThis.browser || chrome;
      await api.runtime.sendMessage({ action: 'clearHealth' });
      return await api.runtime.sendMessage({ action: 'reset' });''')
    mock.clear()


def page_hits(mock, drv, host):
    """The requests a host got for pages (the browser also asks for its icon)."""
    return [r for r in mock.requests(host=host, ignore=drv.vendor_domains) if r['kind'] == 'https' and r['path'] != '/favicon.ico']


def hits(mock, drv, url):
    return [r for r in mock.requests(host=host_of(url), ignore=drv.vendor_domains) if r['kind'] == 'https' and r['path'] != '/favicon.ico']


def stored_health(opts):
    return opts.eval('return (await (globalThis.browser || chrome).storage.local.get("instanceHealth")).instanceHealth || {}')


def run(drv, mock, ck):
    c.wait_ready(drv)
    c.auto_grant(drv)
    opts = c.options(drv)
    yt = opts.eval('return PP.SITES.find((s) => s.key === "youtube.com").instances')
    a, b, cc, d = yt[:4]
    patterns = view(opts)['sites']['youtube.com']['checkPatterns']

    def readable():
        return opts.eval(f'return await (globalThis.browser || chrome).permissions.contains({{ origins: {json.dumps(patterns)} }})')

    ck.section('The page itself')
    first = readable()
    ck.eq(view(opts)['checkFirst'], True, 'checking before opening is on for a new install')
    ck.eq(view(opts)['dailyCheck'], False, 'the daily check is off')
    ck.eq(view(opts)['sites']['youtube.com']['mode'], 'auto', 'a new install starts on Auto')
    nothing = drv.tab(drv.origin + '/html/go.html')
    nothing.pause(0.5)
    got = state_of(nothing)
    ck.ok(got and got['state'] == 'problem', 'opened without an address it says so and goes nowhere: ' + json.dumps(got))
    got = exits_of(nothing)
    ck.ok(got and got['box'] and got['back'] and got['fresh'] and not got['original'], 'with no address it offers the previous page and a new tab, and no link to an original: ' + json.dumps(got))
    ck.ok(bool(got) and 'does not know where this link was meant to go' in got['text'], 'and says why: ' + json.dumps(got))
    nothing.close()
    for hostile in ('javascript:alert(1)', 'https://example.org/', 'chrome-extension://abc/x.html', 'file:///etc/passwd'):
        tab = drv.tab(drv.origin + '/html/go.html?o=' + hostile)
        tab.pause(0.8)
        got = state_of(tab)
        ck.ok(got and got['state'] == 'problem' and tab.url.startswith(drv.origin), f'an address that is not one of a listed site is not opened from there: {hostile}')
        got = exits_of(tab)
        ck.ok(got and got['box'] and got['back'] and got['fresh'] and not got['original'], f'it offers the previous page and a new tab instead: {hostile}')
        if hostile == 'https://example.org/':
            tab.pause(4.2)
            ck.ok(tab.url.startswith(drv.origin), 'and nothing moves the tab by itself')
        tab.close()

    ck.section('The page cannot do its job: it always shows a way out')
    framed = opts.eval('''const f = document.createElement('iframe');
      f.src = __SRC__; document.body.appendChild(f);
      await new Promise((resolve) => { f.onload = resolve; });
      await new Promise((resolve) => setTimeout(resolve, 600));
      const d = f.contentDocument; const shown = (id) => !d.getElementById(id).hidden;
      const out = { state: d.body.dataset.state, box: shown('exits'), original: shown('exit-original'), fresh: shown('exit-new'), text: d.getElementById('problem').textContent };
      f.remove(); return out;'''.replace('__SRC__', json.dumps('../html/go.html?o=' + YT)))
    ck.ok(framed['state'] == 'problem' and framed['box'] and framed['fresh'] and not framed['original'], 'inside another page it does not run and offers a new tab, not the original: ' + json.dumps(framed))
    if not hasattr(drv, 'on_every_page'):
        # Firefox does not run a script of the test in an extension page, so nothing can make the background fail from outside there; the
        # same states are run against a stand-in for the page in tests/unit/go-page.test.js
        print('  note: this browser cannot be made to lose its background from a test; the states that need that are in tests/unit/go-page.test.js')
    else:
        drv.on_every_page(BREAK_BACKGROUND)
        opts.eval("localStorage.setItem('ppTestBreak', '1'); return true")
        tab = drv.tab()
        try:
            tab.goto(YT)
        except Exception:
            pass
        end = time.time() + 20
        got = None
        while time.time() < end:
            got = exits_of(tab)
            if got and 'not opened again by itself' in got['text']:
                break
            tab.pause(0.3)
        ck.ok(got and got['box'] and got['original'] and got['href'] == YT, 'the background does not answer: the link to the original is on the screen: ' + json.dumps(got))
        got = got or {'text': '', 'back': False, 'fresh': False}
        ck.ok('could not look up' in got['text'], 'with the reason: ' + got['text'])
        ck.ok('not opened again by itself' in got['text'], 'the tab went to the original by itself once, the browser sent it back, and it stays: ' + got['text'])
        ck.ok(got['back'] and got['fresh'], 'and then the previous page and a new tab are offered too')
        tab.close()
        opts.eval("localStorage.removeItem('ppTestBreak'); return true")

    def part(tier):
        reset(opts, mock)
        mock.behave(host_of(a), good('A'))
        mock.behave(host_of(b), good('B'))
        mock.behave(host_of(cc), good('C'))
        mock.behave(host_of(d), good('D'))
        read = tier == 'allowed'
        ck.section(f'Opening a page, access to the front ends {tier}')

        # -- a front end that answers --
        tab = drv.tab(YT)
        ck.ok(wait_url(tab, a), 'a front end that answers gets the tab: ' + tab.url)
        ck.eq(tab.url, a + '/watch?v=abc123', 'on the same page')
        tab.pause(0.5)
        ck.eq(len(hits(mock, drv, a)), 2, 'it was asked twice: once by the extension, once by the tab')
        ck.eq([r['path'] for r in hits(mock, drv, a)], ['/watch?v=abc123'] * 2, 'for the same page')
        probe = hits(mock, drv, a)[0]['headers']
        ck.ok(not any(k in probe for k in ('cookie', 'referer', 'origin', 'authorization')), 'the extension\'s request carries no cookie, referrer or Origin header (so no identifier of this install): ' + ', '.join(sorted(probe)))
        health = stored_health(opts)
        if read:
            ck.eq(health.get(a, {}).get('state'), 'content', 'what it answered is kept as serving content')
            ck.eq(health.get(a, {}).get('src'), 'use', 'and as found by use, not by a check')
        else:
            ck.ok(a not in health, 'nothing is kept about its content: the answer could not be read')
        mock.clear()
        again = drv.tab(YT2)
        ck.ok(wait_url(again, a), 'a second link soon after')
        again.pause(0.5)
        ck.eq(len(hits(mock, drv, a)), 1, 'is opened at once, without asking again')
        ck.eq(again.url, a + '/watch?v=second', 'on its own page')
        again.close()
        tab.close()

        # -- the back button does not return to the page that checks --
        reset(opts, mock)
        mock.behave(host_of(a), good('A'))
        page = drv.tab('https://news.example/links')
        page.click('#yt')
        ck.ok(wait_url(page, a), 'a link on another page ends on the front end')
        page.pause(0.5)
        try:
            page.eval('history.back()')
        except RuntimeError:
            pass
        ck.ok(wait_url(page, 'https://news.example/links', 10), 'back goes to the page the link was on, not to the page that checks: ' + page.url)
        page.close()

        # -- a front end that does not answer --
        reset(opts, mock)
        mock.behave(host_of(a), dead)
        mock.behave(host_of(b), good('B'))
        tab_id = open_tab(drv, opts, YT)
        tab = drv.find_tab(b, 25)
        ck.ok(tab is not None, 'a dead instance: the tab ends on the next one')
        if tab:
            ck.eq(tab.url, b + '/watch?v=abc123', 'on the same page')
            h = stored_health(opts)
            ck.eq((h.get(a) or {}).get('state'), 'down', 'the dead one is remembered as down')
            ck.eq((h.get(a) or {}).get('src'), 'use', 'as found by use')
            ck.eq((h.get(a) or {}).get('fails'), 1, 'as one failure, which is a short back-off and nothing more')
            pop = drv.ext_tab(f'html/popup.html?tab={tab_id}&url={quote(tab.url, safe="")}')
            ck.ok(c.wait_for(pop, 'return !document.getElementById("tab-box").hidden', 10), 'the popup has something for the tab')
            note = pop.eval('return document.getElementById("tab-note").textContent')
            ck.ok(host_of(a) in note and 'did not answer' in note and host_of(b) in note, 'and says what happened: ' + note)
            pop.close()
            mock.clear()
            other = drv.tab(YT2)
            ck.ok(wait_url(other, b), 'the next link goes to the one that works')
            other.pause(0.4)
            ck.eq(len(hits(mock, drv, a)), 0, 'and the dead one is not asked again')
            other.close()
            tab.close()
        st = view(opts)['sites']['youtube.com']
        ck.eq(st['preferredInstance'], a, 'one failure may be a blip, so Auto does not move its setting; the next links try the other instance first until the back-off is over')

        # -- no answer in time --
        reset(opts, mock)
        mock.behave(host_of(a), slow(5.6, good('A')))
        mock.behave(host_of(b), good('B'))
        tab = drv.tab(YT)
        got = wait_state(tab, 'slow', 6)
        ck.ok(got and got['state'] == 'slow', 'a front end that has not answered after three seconds is called slow: ' + json.dumps(got))
        if got:
            ck.ok(got['actions'], 'and offers two buttons')
            ck.ok(host_of(a) in got['headline'] and 'slow' in got['detail'], 'saying which front end it is waiting for: ' + got['headline'] + ' / ' + got['detail'])
            ck.eq([tab.text('#another'), tab.text('#original')], ['Try another', 'Open the original'], 'Try another and Open the original')
        ck.ok(wait_url(tab, b, 12), 'at five seconds it gives up on it by itself and opens the next: ' + tab.url)
        tab.close()

        # -- slow but alive --
        reset(opts, mock)
        mock.behave(host_of(a), slow(4.0, good('A')))
        tab = drv.tab(YT)
        got = wait_state(tab, 'slow', 6)
        ck.ok(got and got['state'] == 'slow', 'slow but alive: it shows the buttons meanwhile')
        ck.ok(wait_url(tab, a, 10), 'and then opens the front end that was only slow: ' + tab.url)
        tab.close()

        # -- try another / open the original while waiting --
        reset(opts, mock)
        mock.behave(host_of(a), slow(8, good('A')))
        mock.behave(host_of(b), good('B'))
        tab = drv.tab(YT)
        got = wait_state(tab, 'slow', 6)
        ck.ok(got and got['state'] == 'slow', 'waiting')
        tab.press('#another')
        ck.ok(wait_url(tab, b, 10), 'Try another opens the next instance: ' + tab.url)
        h = stored_health(opts)
        ck.ok(a not in h, 'and does not hold the slow one against it')
        tab.close()
        mock.reset_behaviours()
        mock.behave(host_of(a), slow(8, good('A')))
        tab = drv.tab(YT)
        got = wait_state(tab, 'slow', 6)
        tab.press('#original')
        ck.ok(wait_url(tab, 'https://www.youtube.com/', 10), 'Open the original opens the original: ' + tab.url)
        tab.pause(0.8)
        mock.clear()
        tab.goto(YT2)
        tab.pause(1.0)
        ck.eq(tab.url, YT2, 'and another YouTube link in that tab stays on YouTube')
        tab.close()

        # -- a bot check --
        reset(opts, mock)
        mock.behave(host_of(a), challenge('Just a moment...'))
        mock.behave(host_of(b), good('B'))
        tab = drv.tab(YT)
        if read:
            ck.ok(wait_url(tab, b), 'a bot check that needs a person: the next instance: ' + tab.url)
            ck.eq((stored_health(opts).get(a) or {}).get('state'), 'challenge', 'it is remembered as a bot check')
        else:
            ck.ok(wait_url(tab, a), 'a bot check cannot be told from a page without reading it: the tab goes there: ' + tab.url)
        tab.close()
        reset(opts, mock)
        mock.behave(host_of(a), challenge("Making sure you're not a bot!"))
        mock.behave(host_of(b), good('B'))
        tab = drv.tab(YT)
        ck.ok(wait_url(tab, a), 'a bot check that the browser passes by itself (Anubis) is not a reason to leave: ' + tab.url)
        tab.close()

        # -- an error answer --
        reset(opts, mock)
        mock.behave(host_of(a), status(502, '502 Bad Gateway'))
        mock.behave(host_of(b), good('B'))
        tab = drv.tab(YT)
        if read:
            ck.ok(wait_url(tab, b), 'a 502: the next instance: ' + tab.url)
            ck.eq((stored_health(opts).get(a) or {}).get('state'), 'down', 'remembered as down')
        else:
            ck.ok(wait_url(tab, a), 'a 502 cannot be told from a page without reading it: the tab goes there: ' + tab.url)
        tab.close()
        if read:
            reset(opts, mock)
            mock.behave(host_of(a), status(404, 'Not here'))
            mock.behave(host_of(b), good('B'))
            tab = drv.tab(YT)
            ck.ok(wait_url(tab, b), 'a 404 also goes on to the next instance: ' + tab.url)
            ck.ok(a not in stored_health(opts), 'but it says something about the page, not the instance, so it is not remembered')
            tab.close()

        # -- nothing works --
        reset(opts, mock)
        for u in yt:
            mock.behave(host_of(u), dead)
        tab = drv.tab(YT)
        ck.ok(wait_url(tab, 'https://www.youtube.com/', 30), 'every instance dead: the original opens: ' + tab.url)
        tab.pause(2.5)
        ck.eq(tab.url, YT, 'and stays there, with no loop')
        ck.eq(len(page_hits(mock, drv, 'www.youtube.com')), 1, 'YouTube was asked once')
        # Firefox asks a connection that was dropped again, so a count is not exact there
        ck.eq([len(page_hits(mock, drv, host_of(u))) > 0 for u in yt], [True] * len(yt), 'all of them were asked (each failure is quick, so the twelve seconds were not used up), by the extension only')
        h = stored_health(opts)
        ck.ok(all((h.get(u) or {}).get('fails') == 1 for u in yt), 'each is remembered as down once, with its own short back-off, and none as down for longer because the others failed too')
        mock.clear()
        tab.goto(YT2)
        tab.pause(1.0)
        ck.eq(tab.url, YT2, 'YouTube stays on YouTube in that tab')
        other = drv.tab('https://www.reddit.com/r/privacy/')
        ck.ok(wait_url(other, 'https://redlib.'), 'while Reddit in another tab is still redirected')
        other.close()
        tab.close()
        # the outage was short: the next link tries the instances again, even though each is in its back-off, and ends on the one that is back
        mock.clear()
        mock.behave(host_of(yt[0]), good('A'))
        again = drv.tab(YT)
        ck.ok(wait_url(again, yt[0], 25), 'a short outage does not punish the site: the next link finds the instance that is back and goes there: ' + again.url)
        ck.ok(len(page_hits(mock, drv, host_of(yt[0]))) > 0, 'because it was asked, in spite of its back-off')
        h = stored_health(opts)
        if read:
            ck.eq((h.get(yt[0]) or {}).get('state'), 'content', 'and it is remembered as serving content again')
            ck.ok('fails' not in (h.get(yt[0]) or {}), 'with the count of failures cleared')
        else:
            ck.ok(yt[0] not in h, 'and, although its page could not be read, the failure is forgotten because it answered')
        again.close()

        # -- the pick of the user --
        reset(opts, mock)
        opts.eval(f'''const api = globalThis.browser || chrome;
          await api.runtime.sendMessage({{ action: 'saveSettings', data: {{ sites: {{ 'youtube.com': {{ mode: 'fixed', preferredInstance: {json.dumps(b)} }} }} }} }});''')
        mock.behave(host_of(a), good('A'))
        mock.behave(host_of(b), good('B'))
        tab = drv.tab(YT)
        ck.ok(wait_url(tab, b), 'a Fixed pick that answers is used even though another is listed first: ' + tab.url)
        tab.close()
        opts.eval("return await (globalThis.browser || chrome).runtime.sendMessage({ action: 'clearHealth' })")  # forget that it answered a moment ago
        mock.behave(host_of(b), dead)
        mock.clear()
        tab_id = open_tab(drv, opts, YT2)
        tab = drv.find_tab(a, 25)
        ck.ok(tab is not None, 'a Fixed pick that is dead: the tab goes to another instance')
        st = view(opts)['sites']['youtube.com']
        ck.eq((st['mode'], st['preferredInstance']), ('fixed', b), 'and the pick is still the pick')
        if tab:
            pop = drv.ext_tab(f'html/popup.html?tab={tab_id}&url={quote(tab.url, safe="")}')
            c.wait_for(pop, 'return !document.getElementById("tab-box").hidden', 10)
            note = pop.eval('return document.getElementById("tab-note").textContent')
            ck.ok(host_of(b) in note and 'did not answer' in note, 'and says so: ' + note)
            pop.close()
            tab.close()
        mock.clear()
        tab = drv.tab(YT)
        ck.ok(wait_url(tab, a), 'for the next moments it is not asked first again')
        tab.pause(0.4)
        ck.eq(len(hits(mock, drv, b)), 0, 'the dead pick saw no request')
        tab.close()

        # -- an instance that sends the tab back to the original --
        reset(opts, mock)
        for u in (a, b, cc):
            mock.behave(host_of(u), sends_back)
        tab = drv.tab(YT)
        end = time.time() + 30
        while time.time() < end and not (tab.url.startswith('https://www.youtube.com/') and not tab.url.startswith(drv.origin)):
            tab.pause(0.3)
        tab.pause(2.0)
        ck.eq(tab.url, YT, 'an instance that redirects the tab back to YouTube does not make a loop: the tab ends on YouTube')
        n = len([r for r in mock.requests(host='www.youtube.com', ignore=drv.vendor_domains) if r['kind'] == 'https'])
        ck.ok(n <= 6, f'after a few hand-offs: YouTube was asked {n} times')
        tab.close()

        # -- the popup for a tab that is already on a front end --
        reset(opts, mock)
        mock.behave(host_of(a), good('A'))
        mock.behave(host_of(b), good('B'))
        tab_id = open_tab(drv, opts, YT)
        tab = drv.find_tab(a, 25)
        ck.ok(tab is not None, 'a tab on the first instance')
        if tab:
            pop = drv.ext_tab(f'html/popup.html?tab={tab_id}&url={quote(tab.url, safe="")}')
            ck.ok(c.wait_for(pop, 'return !document.getElementById("tab-box").hidden', 10), 'the popup offers Try another front end')
            ck.eq(pop.text('#try-another'), 'Try another front end', 'by that name')
            try:
                pop.click('#try-another')
            except Exception:
                pass  # the popup closes itself once it has done what was asked
            ck.ok(wait_url(tab, b, 20), 'it moves the tab to the next instance, not back to the same: ' + tab.url)
            drop(pop)
            tab.pause(0.3)
            pop = drv.ext_tab(f'html/popup.html?tab={tab_id}&url={quote(tab.url, safe="")}')
            c.wait_for(pop, 'return !document.getElementById("tab-box").hidden', 10)
            try:
                pop.click('#try-another')
            except Exception:
                pass  # the popup closes itself once it has done what was asked
            ck.ok(wait_url(tab, cc, 20), 'and again to the one after, not back to the first: ' + tab.url)
            drop(pop)
            tab.close()

    ck.section('Options: the switches')
    ck.ok(opts.eval('return !document.getElementById("first-toggle").hidden && document.getElementById("first-toggle").checked'), 'check before opening is on and has a switch')
    ck.ok(opts.eval('return document.getElementById("daily-toggle").checked === false'), 'the daily check is off')

    part('allowed' if first else 'not allowed')
    if drv.name == 'firefox' and not first:
        ck.section('Giving access from the button in Options')
        opts.eval('return location.reload()')
        opts = c.options(drv)
        ck.ok(opts.eval('return !document.getElementById("read-btn").hidden'), 'the button is there while access is missing')
        opts.press('#read-btn')
        ck.ok(c.wait_for(opts, 'return document.getElementById("read-btn").hidden', 15), 'it asks for the servers of all front ends and goes away once they are allowed')
        ck.ok(readable_all(opts), 'every front end server is allowed')
        part('allowed')
    elif drv.name == 'chromium' and not first:
        print('  (the part with access to the front ends needs --grant-optional in Chromium)')

    ck.section('Switching it off sends links straight to the front end')
    reset(opts, mock)
    mock.behave(host_of(a), good('A'))
    opts.eval('document.getElementById("first-toggle").click()')
    ck.ok(c.save_and_wait(opts), 'saved')
    ck.eq(view(opts)['checkFirst'], False, 'the setting is off in the background')
    end = time.time() + 15
    while time.time() < end and not c.applied(opts, 'youtube.com', True):
        time.sleep(0.2)
    mock.clear()
    tab = drv.tab(YT)
    ck.eq(tab.url, a + '/watch?v=abc123', 'a link goes straight there, with no page in between')
    tab.pause(0.4)
    ck.eq(len(hits(mock, drv, a)), 1, 'and the instance is asked once')
    tab.close()
    opts.eval('document.getElementById("first-toggle").click()')
    ck.ok(c.save_and_wait(opts), 'switched on again')
    ck.eq(view(opts)['checkFirst'], True, 'on')

    ck.section('Options: the daily check asks first, and is off until the answer is yes')
    opts.eval("""const api = globalThis.browser || chrome;
      window.__asked = [];
      window.__real = api.permissions.request;
      api.permissions.request = async (query) => { window.__asked.push(query.origins); return window.__answer; };""")
    try:
        opts.eval('window.__answer = false')
        opts.press('label.switch:has(#daily-toggle)')
        ck.ok(c.wait_for(opts, 'return /stays off/.test(document.getElementById("message").textContent)', 5), 'a refusal says the check stays off')
        ck.ok(opts.eval('return document.getElementById("daily-toggle").checked === false'), 'and the switch goes back')
        asked = opts.eval('return window.__asked')
        ck.ok(len(asked) == 1 and set(asked[0]) == {p for p in patterns} | set(opts.eval('return PP.instancePatterns()')), 'it asked for the servers of the front ends and nothing else')
        opts.eval('window.__answer = true')
        opts.press('label.switch:has(#daily-toggle)')
        ck.ok(c.wait_for(opts, 'return document.getElementById("daily-toggle").checked === true', 5), 'an answer of yes leaves the switch on')
        ck.eq(view(opts)['dailyCheck'], False, 'but nothing is kept before Save')
        ck.ok(c.save_and_wait(opts), 'saved')
        ck.eq(view(opts)['dailyCheck'], True, 'then it is on')
        alarm = opts.eval('const api = globalThis.browser || chrome; return api.alarms ? await api.alarms.get("ppDailyCheck") : "none"')
        ck.ok(alarm == 'none' or (alarm and alarm['periodInMinutes'] == 1440), 'once a day: ' + json.dumps(alarm))
        exported = opts.eval('return PP.exportSettings(PP.normalize((await (globalThis.browser || chrome).storage.local.get(null))), "x")')
        ck.ok('dailyCheck' not in exported, 'it is not part of an export')
        opts.eval('document.getElementById("daily-toggle").click()')
        ck.ok(c.save_and_wait(opts), 'switched off again')
        ck.eq(view(opts)['dailyCheck'], False, 'off')
        alarm = opts.eval('const api = globalThis.browser || chrome; return api.alarms ? await api.alarms.get("ppDailyCheck") : null')
        ck.ok(alarm in (None, 'none') or alarm is None, 'and the alarm is gone')
    finally:
        opts.eval('(globalThis.browser || chrome).permissions.request = window.__real')
    reset(opts, mock)
    opts.close()


def readable_all(opts):
    return opts.eval('''const api = globalThis.browser || chrome;
      for (const p of PP.instancePatterns()) if (!(await api.permissions.contains({ origins: [p] }))) return false;
      return true;''')
