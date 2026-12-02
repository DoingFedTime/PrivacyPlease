"""Hostile addresses in real browsers: the same fixture as the unit tests, very long addresses must not stall the browser,
an instance on a host the extension redirects from is refused, and text that looks like markup is shown as text."""
import json
import tempfile
import time
from pathlib import Path

from . import common as c

FIXTURE = 'hostile.json'


def load():
    from pathlib import Path
    return json.loads((Path(__file__).resolve().parents[2] / 'fixtures' / FIXTURE).read_text())


def run(drv, mock, ck):
    c.wait_ready(drv)
    opts = c.options(drv)
    c.enable_all(opts)
    defaults = opts.eval('return Object.fromEntries(PP.SITES.map((s) => [s.key, s.instances[0]]))')
    fixture = load()
    waiting = opts.eval('return Object.entries((await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result.sites).filter(([k, s]) => s.needsPermission).map(([k]) => k)')

    ck.section('The fixture')
    for e in fixture['urls']:
        if not e['url'].startswith('https://') and not e['url'].startswith('http://'):
            continue  # a browser tab cannot be sent to javascript:, data:, file: or its own pages by a link we could check
        if e.get('chromeDiffers') and drv.name == 'chromium':
            continue
        if e['site'] in waiting and e['to'] is not None:
            continue  # the site needs the user's permission and has not got it; the wikipedia and optionalsites suites cover it
        target = e['url'] if e['to'] is None else e['to'].replace('{I}', defaults[e['site']])
        want = opts.eval(f'return new URL({json.dumps(target)}).href')
        ck.eq(c.visit(drv, e['url']), want, e['name'])

    ck.section('Very long addresses')
    for name, url in [
        ('Translate with the same parameter repeated thousands of times', 'https://translate.google.com/?' + 'sl=a&tl=b&' * 1500),
        ('Translate with other parameters around the three', 'https://translate.google.com/?' + 'x=1&' * 1500 + 'sl=a&' + 'y=1&' * 1500 + 'tl=b&text=c'),
        ('a YouTube address with thousands of parameters', 'https://www.youtube.com/watch?v=abc&' + 'utm_x=1&' * 2000 + 'si=1'),
        ('a search with thousands of parameters', 'https://www.google.com/search?' + 'a=b&' * 3000 + 'q=cats'),
    ]:
        t0 = time.time()
        final = c.visit(drv, url)
        took = time.time() - t0
        ck.ok(took < 8, f'{name}: answered in {took:.1f} s')
        ck.ok(final != 'about:blank', f'{name}: the tab went somewhere')
    ck.ok(c.visit(drv, 'https://www.youtube.com/watch?v=abc123').startswith(defaults['youtube.com']), 'the extension still redirects after them')

    ck.section('An instance on a host the extension redirects from is refused (it would send every link back to itself)')
    c.add_custom(opts, 'google.com', 'https://www.google.com')
    said = opts.eval('return document.getElementById("message").textContent')
    ck.ok('cannot be used as an instance' in said, 'the page says why: ' + said)
    ck.eq(opts.count('.site-card[data-site="google.com"] .remove-custom-btn'), 0, 'nothing was added to the card')
    work = Path(tempfile.mkdtemp(prefix='pp-hostile-', dir=Path(tempfile.gettempdir())))
    file_ = work / 'loop.json'
    file_.write_text(json.dumps({'app': 'privacy-please', 'format': 1, 'sites': {
        'google.com': {'customInstances': ['https://www.google.com', 'https://search.example.org'], 'preferredInstance': 'https://www.google.com'},
        'wikipedia.org': {'customInstances': ['https://en.wikipedia.org']}}}))
    opts.set_file('#import-file', file_)
    ck.ok(c.wait_for(opts, 'return /Imported/.test(document.getElementById("message").textContent)', 10), 'a file that names such addresses is imported')
    st = opts.eval('return (await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result.sites')
    ck.eq(st['google.com']['customInstances'], ['https://search.example.org'], 'only the usable address was kept')
    ck.eq(st['wikipedia.org']['customInstances'], [], 'Wikipedia on its own host was refused too')
    ck.ok(opts.count('#import-report .import-skipped li') >= 2, 'and the refused addresses are listed')
    opts.eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')
    ck.ok(c.visit(drv, 'https://www.google.com/search?q=cats').startswith(defaults['google.com'] + '/search?q=cats'), 'a search still goes to the front end and stops there')

    ck.section('Text that looks like markup is shown as text')
    weird = "https://example.org/a'b&c<d>e"
    shown = "https://example.org/a'b&c%3Cd%3Ee"
    opts.goto(opts.url)
    c.wait_for(opts, 'return document.querySelectorAll(".site-card").length >= 12')
    c.add_custom(opts, 'reddit.com', weird)
    item = opts.eval('return document.querySelector(\'.site-card[data-site="reddit.com"] .custom-instance-item span\').textContent')
    ck.eq(item, shown, 'the custom address list shows the address as typed, with < and > made safe by the address parser')
    option = opts.eval('return [...document.getElementById("instance-reddit.com").options].map((o) => o.textContent).find((t) => t.includes("example.org"))')
    ck.eq(option, shown, 'and so does the instance list')
    ck.eq(opts.eval('return document.querySelector(\'.site-card[data-site="reddit.com"] .remove-custom-btn\').getAttribute("aria-label")'), 'Remove ' + shown, 'and the label of its button')
    ck.eq(opts.eval('return document.querySelectorAll("img, iframe, svg, object, embed, script:not([src]), b, i, u").length'), 0, 'no element came out of it')
    opts.eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')
    opts.close()

