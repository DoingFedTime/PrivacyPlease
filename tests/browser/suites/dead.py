"""An instance marked dead stays out until the user clears the mark: not used, not asked in a check, not chosen by Auto or Random."""
import json
import time

from . import common as c
from .health import good, host_of, instance_requests, press_check, site_button, status, view, wait_done

YT = 'https://www.youtube.com/watch?v=abc123'
CARD = '.site-card[data-site="youtube.com"]'


def toggle(opts, url, marking):
    label = ('Mark as dead: ' if marking else 'Clear the dead mark of ') + url
    opts.press(f'{CARD} .dead-toggle[aria-label={json.dumps(label)}]')


def open_list(opts):
    if not opts.eval(f'return document.querySelector({json.dumps(CARD + " details")}).open'):
        opts.press(f'{CARD} details summary')


def select_state(opts):
    return opts.eval('''const s = document.getElementById("instance-youtube.com");
      return { value: s.value, disabled: [...s.options].filter((o) => o.disabled).map((o) => o.value) };''')


def run(drv, mock, ck):
    c.wait_ready(drv)
    c.auto_grant(drv)
    opts = c.options(drv)
    a, b, cc, d, e = opts.eval('return PP.SITES.find((s) => s.key === "youtube.com").instances')
    patterns = view(opts)['sites']['youtube.com']['checkPatterns']
    granted = opts.eval(f'return await (globalThis.browser || chrome).permissions.contains({{ origins: {json.dumps(patterns)} }})')

    ck.section('Marking the chosen instance dead moves the choice and the links')
    open_list(opts)
    ck.eq(opts.count(f'{CARD} .dead-toggle'), 5, 'the card lists every instance of the site with a button')
    ck.eq(select_state(opts)['value'], a, 'the first instance is the one in use')
    toggle(opts, a, True)
    st = select_state(opts)
    ck.eq(st['value'], b, 'marking it moves the choice to the next instance at once')
    ck.eq(st['disabled'], [a], 'and the marked one cannot be picked from the list')
    ck.ok('(1 marked)' in opts.eval(f'return document.querySelector({json.dumps(CARD + " summary")}).textContent'), 'the heading counts the marks')
    ck.ok(opts.eval(f'return document.querySelector({json.dumps(CARD + " details")}).open'), 'the list stays open after the change')
    ck.ok(c.save_and_wait(opts), 'saved')
    s = view(opts)['sites']['youtube.com']
    ck.eq((s['deadInstances'], s['preferredInstance']), ([a], b), 'the background holds the mark and the new choice')
    ck.ok(c.visit(drv, YT).startswith(b + '/watch?v=abc123'), 'a YouTube link goes to the next instance')

    ck.section('It stays after a reload')
    opts.goto(opts.url)
    c.wait_for(opts, 'return document.querySelectorAll(".site-card").length >= 12')
    open_list(opts)
    ck.ok('(marked dead)' in opts.eval(f'return document.querySelector({json.dumps(CARD + " .dead-url")}).textContent'), 'the list shows it as dead')
    ck.eq(select_state(opts)['disabled'], [a], 'and the list does not offer it')

    if drv.name == 'chromium' and not granted:
        print('  (the checks need --grant-optional in Chromium; only marking was tested)')
    else:
        ck.section('A check does not ask it, and Auto and Random never go there however well it serves')
        mock.reset_behaviours()
        mock.behave(host_of(a), good('Dead but fine'))
        mock.behave(host_of(b), status(502, '502 Bad Gateway'))
        mock.behave(host_of(cc), good('Third'))
        mock.behave(host_of(d), status(530, 'Error 1016 Origin DNS error | Cloudflare'))
        mock.behave(host_of(e), status(502, '502 Bad Gateway'))
        opts.eval('document.getElementById("mode-youtube.com").value = "auto"; document.getElementById("mode-youtube.com").dispatchEvent(new Event("change"))')
        ck.ok(c.save_and_wait(opts), 'saved as Auto')
        mock.clear()
        press_check(opts, site_button('youtube.com'))
        ck.ok(wait_done(opts), 'checked')
        hosts = {r['host'] for r in instance_requests(mock, drv)}
        ck.ok(host_of(a) not in hosts, 'the dead instance was not asked')
        ck.eq(hosts, {host_of(b), host_of(cc), host_of(d), host_of(e)}, 'the other four were')
        s = view(opts)['sites']['youtube.com']
        ck.eq(s['preferredInstance'], cc, 'Auto moved to the first live instance that serves content, not to the dead one that is first in the list')
        ck.eq(s['deadInstances'], [a], 'the mark is still there')
        ck.ok(c.visit(drv, YT).startswith(cc + '/watch?v=abc123'), 'links go there')
        opts.eval('document.getElementById("mode-youtube.com").value = "random"; document.getElementById("mode-youtube.com").dispatchEvent(new Event("change"))')
        ck.ok(c.save_and_wait(opts), 'saved as Random')
        press_check(opts, site_button('youtube.com'))
        ck.ok(wait_done(opts), 'checked again')
        ck.eq(view(opts)['sites']['youtube.com']['inUse'], cc, 'Random draws the one live instance that serves content')
        opts.eval('document.getElementById("mode-youtube.com").value = "fixed"; document.getElementById("mode-youtube.com").dispatchEvent(new Event("change"))')
        ck.ok(c.save_and_wait(opts), 'saved as Fixed')
        mock.reset_behaviours()

    ck.section('One instance always stays, and an address that is removed takes its mark')
    open_list(opts)
    toggle(opts, b, True)
    toggle(opts, cc, True)
    toggle(opts, e, True)
    ck.eq(opts.eval(f'return document.querySelector({json.dumps(CARD + " .dead-toggle[aria-label=" + json.dumps("Mark as dead: " + d) + "]")}).disabled'), True, 'the last live instance cannot be marked')
    ck.eq(select_state(opts)['value'], d, 'the choice is the one that is left')
    toggle(opts, b, False)
    ck.eq(opts.eval(f'return document.querySelector({json.dumps(CARD + " .dead-toggle[aria-label=" + json.dumps("Mark as dead: " + d) + "]")}).disabled'), False, 'clearing one makes the others markable again')
    mine = 'https://my.invidious.example'
    c.add_custom(opts, 'youtube.com', mine)
    open_list(opts)
    toggle(opts, mine, True)
    ck.ok(c.save_and_wait(opts), 'saved')
    ck.ok(mine in view(opts)['sites']['youtube.com']['deadInstances'], 'a custom address can be marked too')
    c.remove_custom(opts, 'youtube.com', mine)
    ck.ok(c.save_and_wait(opts), 'saved')
    ck.ok(mine not in view(opts)['sites']['youtube.com']['deadInstances'], 'removing it removes its mark')

    ck.section('Clearing the marks brings the instances back')
    open_list(opts)
    marked = view(opts)['sites']['youtube.com']['deadInstances']
    for url in marked:
        toggle(opts, url, False)
    ck.ok(c.save_and_wait(opts), 'saved')
    ck.eq(view(opts)['sites']['youtube.com']['deadInstances'], [], 'no mark is left')
    ck.eq(select_state(opts)['disabled'], [], 'every instance can be picked again')
    ck.ok(c.choose(opts, 'youtube.com', a), 'the first instance is offered again')
    ck.ok(c.save_and_wait(opts), 'saved')
    ck.ok(c.visit(drv, YT).startswith(a + '/watch?v=abc123'), 'and links go to it')
    opts.eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')
    opts.close()
