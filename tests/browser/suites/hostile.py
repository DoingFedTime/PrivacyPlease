"""Hostile addresses in real browsers: the same fixture as the unit tests, and very long addresses must not stall the browser."""
import json
import time

from . import common as c

FIXTURE = 'hostile.json'


def load():
    from pathlib import Path
    return json.loads((Path(__file__).resolve().parents[2] / 'fixtures' / FIXTURE).read_text())


def run(drv, mock, ck):
    c.wait_ready(drv)
    opts = c.options(drv)
    defaults = opts.eval('return Object.fromEntries(PP.SITES.map((s) => [s.key, s.instances[0]]))')
    fixture = load()

    ck.section('The fixture')
    for e in fixture['urls']:
        if not e['url'].startswith('https://') and not e['url'].startswith('http://'):
            continue  # a browser tab cannot be sent to javascript:, data:, file: or its own pages by a link we could check
        if e.get('chromeDiffers') and drv.name == 'chromium':
            continue
        if e['site'] == 'wikipedia.org' and e['to'] is not None:
            continue  # needs the permission; the Wikipedia suite covers it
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
    opts.close()
