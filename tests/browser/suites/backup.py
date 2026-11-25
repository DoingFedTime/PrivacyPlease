"""Export and import: a round trip restores the settings and the redirects; a LibRedirect file brings its instance lists."""
import json
import tempfile
import time
from pathlib import Path

from . import common as c

YT = 'https://www.youtube.com/watch?v=abc123'
RD = 'https://www.reddit.com/r/privacy/'


def state(tab):
    return tab.eval('return (await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result')


def run(drv, mock, ck):
    c.wait_ready(drv)
    work = Path(tempfile.mkdtemp(prefix='pp-backup-', dir=Path(tempfile.gettempdir())))
    opts = c.options(drv)

    ck.section('Set something worth keeping, then export it')
    c.set_checked(opts, c.site_toggle('youtube.com'), False)
    c.add_custom(opts, 'reddit.com', 'https://red.example.org')
    c.save(opts)
    end = time.time() + 15
    while time.time() < end and not c.applied(opts, 'youtube.com', False, None, None):
        time.sleep(0.2)
    text = opts.download_text('#export-btn') if hasattr(opts, 'download_text') else ''
    exported = json.loads(text)
    ck.eq(exported['app'], 'privacy-please', 'the file says what it is')
    ck.eq(exported['sites']['youtube.com']['enabled'], False, 'YouTube off is in the file')
    ck.eq(exported['sites']['reddit.com']['customInstances'], ['https://red.example.org'], 'the custom instance is in the file')
    ck.ok('invidious' not in text.split('"sites"')[0], 'nothing but settings is in it')
    file_ = work / 'mine.json'
    file_.write_text(text)

    ck.section('Reset, then import the file')
    opts.eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')
    opts.goto(opts.url)
    c.wait_for(opts, 'return document.querySelectorAll(".site-card").length >= 12')
    ck.eq(state(opts)['sites']['youtube.com']['enabled'], True, 'after the reset YouTube is on again')
    opts.set_file('#import-file', file_)
    ck.ok(c.wait_for(opts, 'return /Imported/.test(document.getElementById("message").textContent)', 10), 'the page says it imported')
    st = state(opts)
    ck.eq(st['sites']['youtube.com']['enabled'], False, 'YouTube is off again')
    ck.eq(st['sites']['reddit.com']['customInstances'], ['https://red.example.org'], 'the custom instance is back')
    end = time.time() + 15
    while time.time() < end and not c.applied(opts, 'youtube.com', False, None, None):
        time.sleep(0.2)
    ck.eq(c.visit(drv, YT), YT, 'the redirects follow the imported settings: YouTube stays on YouTube')
    ck.ok(c.visit(drv, RD).startswith('https://'), 'Reddit still redirects')

    ck.section('A LibRedirect settings file')
    lib = {'version': '3.5.1', 'theme': 'dark', 'reddit': {'enabled': False, 'frontend': 'redlib'}, 'redlib': ['https://redlib.mine.example', 'http://insecure.example', 'https://user:pw@bad.example'],
           'invidious': ['https://inv.mine.example']}
    lib_file = work / 'libredirect.json'
    lib_file.write_text(json.dumps(lib))
    opts.set_file('#import-file', lib_file)
    ck.ok(c.wait_for(opts, 'return /Imported.*2 skipped/.test(document.getElementById("message").textContent)', 10), 'the page says it imported and skipped two')
    st = state(opts)
    ck.ok('https://redlib.mine.example' in st['sites']['reddit.com']['customInstances'], 'the Redlib address became a custom Reddit instance')
    ck.eq(st['sites']['reddit.com']['preferredInstance'], 'https://redlib.mine.example', 'and the chosen one')
    ck.eq(st['sites']['youtube.com']['customInstances'], ['https://inv.mine.example'], 'the Invidious list reached YouTube')
    ck.eq(st['sites']['youtube.com']['enabled'], False, "LibRedirect's on and off choices are not imported")
    ck.eq(opts.count('#import-report .import-skipped li'), 2, 'the two unusable addresses are listed')
    added = opts.eval('return [...document.querySelectorAll("#import-report .import-added li")].map((li) => li.textContent)')
    ck.eq(sorted(added), ['Reddit: https://redlib.mine.example', 'YouTube: https://inv.mine.example'], 'every address the file added is listed, so a file cannot add one unseen')
    ck.eq(opts.eval('return [...document.querySelectorAll("#import-report .import-selected li")].map((li) => li.textContent)'), ['YouTube: https://inv.mine.example', 'Reddit: https://redlib.mine.example'],
          'and so is every instance in use that it changed')
    end = time.time() + 15
    while time.time() < end and not c.applied(opts, 'reddit.com', True, 'https://redlib.mine.example', None):
        time.sleep(0.2)
    ck.ok(c.visit(drv, RD).startswith('https://redlib.mine.example/r/privacy/'), 'a Reddit link goes to the imported instance')

    ck.section('Files that are not settings change nothing')
    before = state(opts)
    for name, body, expect in [('notjson.json', '{not json', 'not valid JSON'), ('other.json', '{"hello": 1}', 'not a Privacy Please or LibRedirect'),
                               ('newer.json', '{"app":"privacy-please","format":9}', 'newer version')]:
        f = work / name
        f.write_text(body)
        opts.set_file('#import-file', f)
        ck.ok(c.wait_for(opts, f'return document.getElementById("message").textContent.includes({json.dumps(expect)})', 10), f'{name}: the page says why')
        ck.eq(state(opts), before, f'{name}: nothing changed')
    opts.eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')  # leave the defaults for the next suite
    opts.close()
