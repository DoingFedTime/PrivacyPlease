"""Sites that have no public instance ship switched off: the switch is off in Options and in the popup, the card says why, links to the
site stay where they are, and a site turned on with an instance of the person's own redirects there. The sites that do have instances
are on and carry no note."""
import time

from . import common as c

NOTE = 'No public instance worked when this version was released; add your own to use it.'
OFF = ['music.youtube.com', 'translate.google.com', 'stackoverflow.com']
TRANSLATE = 'https://translate.google.com/?sl=en&tl=de&text=hello'


def state_of(tab):
    return tab.eval('return (await (globalThis.browser || chrome).runtime.sendMessage({ action: "getSettings" })).result')


def run(drv, mock, ck):
    c.wait_ready(drv)
    opts = c.options(drv)
    state = state_of(opts)
    keys = list(state['sites'])

    ck.section('Shipped switched off, with a note on the card')
    ck.eq(sorted(k for k in keys if not state['sites'][k]['enabled']), sorted(OFF), 'exactly these sites are off')
    for key in keys:
        shown = opts.eval(f'return document.querySelector({c.json.dumps(c.site_toggle(key))}).checked')
        ck.eq(shown, key not in OFF, f'{key}: the switch in Options shows it')
        notes = opts.eval(f'return [...document.querySelectorAll(\'.site-card[data-site="{key}"] .site-note\')].map((e) => e.textContent)')
        ck.eq(notes, [NOTE] if key in OFF else [], f'{key}: the note on its card')
    pop = c.popup(drv)
    ck.eq(sorted(pop.eval('return [...document.querySelectorAll("#sites-list input")].filter((i) => !i.checked).map((i) => i.dataset.site)')), sorted(OFF), 'the popup shows the same three switches off')
    pop.close()

    ck.section('Off means off')
    ck.eq(c.visit(drv, TRANSLATE), TRANSLATE, 'a Google Translate link stays on Google Translate')
    ck.ok(c.visit(drv, 'https://www.youtube.com/watch?v=abc123').startswith(state['sites']['youtube.com']['preferredInstance']), 'the sites that are on still redirect')

    ck.section('Turned on with an instance of their own')
    mine = 'https://lingva.example.org'
    c.add_custom(opts, 'translate.google.com', mine)
    c.set_checked(opts, c.site_toggle('translate.google.com'), True)
    ck.ok(c.save_and_wait(opts), 'Save keeps both')
    end = time.time() + 15
    while time.time() < end and not c.applied(opts, 'translate.google.com', True, mine):
        time.sleep(0.2)
    ck.ok(c.visit(drv, TRANSLATE).startswith(mine + '/en/de/hello'), 'the Google Translate link goes to that instance')
    ck.eq(opts.eval('return document.querySelectorAll(\'.site-card[data-site="translate.google.com"] .site-note\').length'), 1, 'the note stays on the card, it describes the public list')
    opts.close()
