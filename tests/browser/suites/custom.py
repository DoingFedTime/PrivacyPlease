"""Every service has its own "Add Custom Instance" control, and a link of every case goes to the address typed there."""
import time

from . import common as c


def run(drv, mock, ck):
    c.wait_ready(drv)
    opts = c.options(drv)
    c.enable_all(opts)  # three sites ship switched off; a link of every case has to redirect
    opts.goto(opts.url)
    c.wait_for(opts, 'return document.querySelectorAll(".site-card").length >= 12')
    sites = opts.eval('return PP.SITES.map((s) => [s.key, s.optional === true])')

    ck.section('Add an address to every card')
    custom = {}
    for key, optional in sites:
        ck.eq(opts.count(f'.site-card[data-site="{key}"] .add-custom-btn'), 1, f'{key}: the card has the add control')
        custom[key] = 'https://my.' + key.replace('.', '-') + '.example.org'
        c.add_custom(opts, key, custom[key])
    for key, _ in sites:
        ck.ok(c.choose(opts, key, custom[key]), f'{key}: the address is in the instance list')
    c.save(opts)
    end = time.time() + 20
    while time.time() < end and not c.applied(opts, sites[-1][0], True, custom[sites[-1][0]], None):
        time.sleep(0.2)

    ck.section('A link of every case goes to it')
    granted = {key for key, optional in sites if not optional or opts.eval(
        f'return !(await (globalThis.browser || chrome).runtime.sendMessage({{ action: "getSettings" }})).result.sites[{c.json.dumps(key)}].needsPermission')}
    for case in c.load_cases():
        if case['to'] is None or case['site'] not in granted:
            continue
        ck.eq(c.visit(drv, case['from']), case['to'].replace('{I}', custom[case['site']]), case['from'])

    opts.eval('return await (globalThis.browser || chrome).runtime.sendMessage({ action: "reset" })')  # leave the defaults for the next suite
    opts.close()
