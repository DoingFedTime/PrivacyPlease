"""Stack Overflow, Tumblr and Twitch are optional host permissions, like Wikipedia: asking for them when the extension updates would make
Firefox ask the user again and Chrome switch the extension off. Nothing changes for anyone until they allow each one from its button
in Options, and after that its links go to the instance."""
import time

from . import common as c


def state_of(tab):
    return tab.eval('return (await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result')


def run(drv, mock, ck):
    c.wait_ready(drv)
    c.auto_grant(drv)
    opts = c.options(drv)
    c.enable_all(opts)
    keys = [k for k in opts.eval('return PP.SITES.filter((s) => s.optional).map((s) => s.key)') if k != 'wikipedia.org']
    ck.eq(sorted(keys), ['genius.com', 'goodreads.com', 'pixiv.net', 'soundcloud.com', 'stackoverflow.com', 'tenor.com', 'tumblr.com', 'twitch.tv', 'ultimate-guitar.com'], 'the optional sites besides Wikipedia')
    defaults = opts.eval('return Object.fromEntries(PP.SITES.map((s) => [s.key, s.instances[0]]))')
    first = defaults['youtube.com']
    cases = [x for x in c.load_cases() if x['site'] in keys]
    waiting = [k for k in keys if state_of(opts)['sites'][k]['needsPermission']]

    if waiting:
        ck.section('Before the user allows them')
        for case in cases:
            ck.eq(c.visit(drv, case['from']), case['from'], 'stays on its own address: ' + case['from'])
        ck.ok(c.visit(drv, 'https://www.youtube.com/watch?v=abc123').startswith(first), 'the other sites still redirect')
        for key in keys:
            card = f'.site-card[data-site="{key}"]'
            ck.eq(opts.count(card + ' .allow-btn'), 1, f'{key}: Options offers an "Allow access" button on its card')
            text = opts.eval(f'return document.querySelector({c.json.dumps(card + " .permission-text")}).textContent')
            ck.ok(key in text and 'open normally' in text, f'{key}: it says what the permission is for: {text}')
        pop = c.popup(drv)
        lines = pop.eval('return [...document.querySelectorAll("#sites-list li")].map((li) => li.textContent)')
        ck.ok(all(any('needs permission' in t for t in lines if label in t) for label in ('Stack Overflow', 'Tumblr', 'Twitch', 'Genius', 'Goodreads', 'Ultimate Guitar', 'SoundCloud', 'Pixiv', 'Tenor')), 'the popup says each of them needs permission')
        pop.close()
        if drv.name != 'firefox':
            ck.section('Allowing them (Chromium cannot answer the permission prompt headless; run with --grant-optional for the state after allowing)')
            opts.close()
            return
        ck.section('Allowing them from their buttons')
        for key in keys:
            opts.press(f'.site-card[data-site="{key}"] .allow-btn')
            ck.ok(c.wait_for(opts, f'return document.querySelectorAll(\'.site-card[data-site="{key}"] .allow-btn\').length === 0', 10), f'{key}: the button goes away once the browser has granted access')
        time.sleep(0.7)

    ck.section('After the user has allowed them')
    for case in cases:
        want = case['from'] if case['to'] is None else case['to'].replace('{I}', defaults[case['site']])
        ck.eq(c.visit(drv, case['from']), want, case['from'])
    ck.eq(opts.count('.allow-btn') - opts.count('.site-card[data-site="wikipedia.org"] .allow-btn'), 0, 'no "Allow access" button is left on these cards')
    opts.close()
