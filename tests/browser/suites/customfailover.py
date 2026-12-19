"""A custom redirect never leaves a tab on a dead address: the page that asks the target first sends the tab to the original when the
target does not answer, and goes to the target as soon as it does again.

A mock web plays the target of a rule the person added: one that answers, one that drops the connection, one that answers 502 and one that
is slow. Chromium needs the copy that already holds every site (run.py --grant-optional) because headless Chromium cannot answer the
permission prompt; Firefox is given the permission at once.
"""
import json
import time

from . import common as c
from .failover import dead, slow, wait_url
from .health import good, status

API = '(globalThis.browser || chrome)'
SRC = 'fandom.com'
TARGET = 'https://breeze.example.net/fan'
HOST = 'breeze.example.net'
LUKE = 'https://fandom.com/wiki/Luke?utm_source=a&x=1'
LUKE_CLEAN = 'https://fandom.com/wiki/Luke?x=1'
LUKE2 = 'https://fandom.com/wiki/Leia'


def send(tab, action, data=None):
    return tab.eval(f'return await {API}.runtime.sendMessage({{ action: {json.dumps(action)}, data: {json.dumps(data)} }})')


def forget(opts):
    """Forgets that the target answered a moment ago: such a target is opened at once, without asking again, for five minutes."""
    send(opts, 'clearHealth')


def fandom_pages(mock, drv):
    return [r for r in mock.requests(host=SRC, ignore=drv.vendor_domains) if r['kind'] == 'https' and r['path'] != '/favicon.ico']


def target_pages(mock, drv):
    return [r for r in mock.requests(host=HOST, ignore=drv.vendor_domains) if r['kind'] == 'https' and r['path'] != '/favicon.ico']


def run(drv, mock, ck):
    c.wait_ready(drv)
    c.auto_grant(drv)
    opts = c.options(drv)
    held = opts.eval(f'return await {API}.permissions.contains({{ origins: ["*://{SRC}/*"] }})')
    if drv.name == 'chromium' and not held:
        print('  note: headless Chromium cannot answer the permission prompt; run with --grant-optional to see the redirect work')
        opts.close()
        return

    ck.section('A custom redirect with the target answering')
    opts.fill('#rule-source', SRC)
    opts.fill('#rule-target', TARGET)
    opts.press('#rule-add')
    ck.ok(c.wait_for(opts, 'return document.querySelectorAll(".rule-row").length === 1', 15), 'the redirect is added')
    ck.ok(c.wait_for(opts, f'return (await {API}.runtime.sendMessage({{ action: "getSettings" }})).result.rules.some((r) => r.needsPermission === false)', 10), 'with the access it needs')
    time.sleep(0.7)
    readable = opts.eval(f'return await {API}.permissions.contains({{ origins: [{json.dumps(TARGET + "/*")}] }})')

    mock.reset_behaviours()
    mock.behave(HOST, good('Target'))
    mock.clear()
    tab = drv.tab(LUKE)
    ck.ok(wait_url(tab, TARGET, 20), 'a link goes to the target: ' + tab.url)
    ck.eq(tab.url, TARGET + '/wiki/Luke?x=1', 'on the same page, without the tracking parameter')
    ck.eq(fandom_pages(mock, drv), [], 'the site itself was not asked')
    tab.close()

    ck.section('The target does not answer')
    mock.reset_behaviours()
    forget(opts)
    mock.behave(HOST, dead)
    mock.clear()
    tab = drv.tab(LUKE)
    ck.ok(wait_url(tab, 'https://fandom.com/', 30), 'the original opens: ' + tab.url)
    tab.pause(2.5)
    ck.eq(tab.url, LUKE_CLEAN, 'on the same page, and it stays there with no loop')
    ck.eq(len(fandom_pages(mock, drv)), 1, 'the site was asked once')
    ck.ok(len(target_pages(mock, drv)) >= 1, 'the target was asked first')
    mock.clear()
    tab.goto(LUKE2)
    tab.pause(1.0)
    ck.eq(tab.url, LUKE2, 'another link to the site in that tab stays on the site')
    other = drv.tab('https://www.reddit.com/r/privacy/')
    ck.ok(wait_url(other, 'https://redlib.'), 'while another site in another tab is still redirected')
    other.close()
    tab.close()

    ck.section('The target is back')
    mock.reset_behaviours()
    mock.behave(HOST, good('Target'))
    mock.clear()
    tab = drv.tab(LUKE)
    ck.ok(wait_url(tab, TARGET, 25), 'the next link in a new tab goes to the target again: ' + tab.url)
    tab.close()

    ck.section('The target is slow')
    mock.reset_behaviours()
    forget(opts)
    mock.behave(HOST, slow(9, good('Target')))
    mock.clear()
    tab = drv.tab(LUKE)
    ck.ok(wait_url(tab, 'https://fandom.com/', 30), 'it gives up at five seconds and opens the original: ' + tab.url)
    tab.pause(1.5)
    ck.eq(tab.url, LUKE_CLEAN, 'and stays')
    tab.close()

    ck.section('The target answers with an error')
    mock.reset_behaviours()
    forget(opts)
    mock.behave(HOST, status(502, 'Bad Gateway'))
    mock.clear()
    tab = drv.tab(LUKE)
    if readable:
        ck.ok(wait_url(tab, 'https://fandom.com/', 30), 'a 502 that the extension can read sends the tab to the original: ' + tab.url)
    else:
        ck.ok(wait_url(tab, TARGET, 30), 'without the permission to read it a 502 cannot be told from a page: ' + tab.url)
    tab.close()

    ck.section('Check before opening is off')
    mock.reset_behaviours()
    forget(opts)
    mock.behave(HOST, good('Target'))
    send(opts, 'saveSettings', {'checkFirst': False})
    time.sleep(0.7)
    mock.clear()
    tab = drv.tab(LUKE)
    ck.ok(wait_url(tab, TARGET, 20), 'the link goes straight to the target: ' + tab.url)
    tab.close()
    send(opts, 'saveSettings', {'checkFirst': True})

    send(opts, 'reset')
    opts.close()
