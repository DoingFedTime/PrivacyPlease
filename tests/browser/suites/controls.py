"""The controls change what happens to a link: master switch, per-site switch, instance choice, custom instance.

Written against both the 1.0.x pages and the current ones (the selectors in common.py match both). On 1.0.4 for Chrome the
redirects came from a fixed rules.json, so none of these changes reached them.
"""
import time

from . import common as c

YT = 'https://www.youtube.com/watch?v=abc123'


def settle(tab, site, enabled, instance=None, master=None):
    end = time.time() + 15
    while time.time() < end:
        if c.applied(tab, site, enabled, instance, master):
            return True
        time.sleep(0.2)
    return False



def run(drv, mock, ck):
    ck.section('Defaults: a YouTube link goes to the default instance, an unrelated one is left alone')
    opts = c.options(drv)
    names = opts.eval('return [...document.getElementById("instance-youtube.com").options].map((o) => o.value)')
    DEFAULT, other = names[0], names[1]
    settle(opts, 'youtube.com', True, DEFAULT)  # the first start has to finish writing its rules before a link is opened
    mock.clear()
    ck.ok(c.visit(drv, YT).startswith(DEFAULT + '/watch?v=abc123'), 'YouTube is redirected to the default instance')
    # the browser may open a connection ahead of time for a typed address; what matters is that no request reaches YouTube
    ck.eq([r for r in mock.requests(host='www.youtube.com') if r['kind'] != 'connect'], [], 'no request reaches YouTube')
    ck.eq(c.visit(drv, 'https://news.example/links'), 'https://news.example/links', 'an unrelated site is untouched')

    ck.section('Per-site switch')
    c.set_checked(opts, c.site_toggle('youtube.com'), False)
    c.save(opts)
    settle(opts, 'youtube.com', False)
    mock.clear()
    ck.eq(c.visit(drv, YT), YT, 'YouTube switched off: the link stays on YouTube')
    ck.ok(any(r['kind'] != 'connect' for r in mock.requests(host='www.youtube.com')), 'YouTube switched off: the browser really went to YouTube')
    ck.ok(c.visit(drv, 'https://www.reddit.com/r/privacy/').startswith('https://redlib.'), 'other sites keep redirecting while YouTube is off')
    c.set_checked(opts, c.site_toggle('youtube.com'), True)
    c.save(opts)
    settle(opts, 'youtube.com', True)
    ck.ok(c.visit(drv, YT).startswith(DEFAULT), 'YouTube switched back on: redirected again')

    ck.section('Instance choice')
    ck.ok(c.choose(opts, 'youtube.com', other), 'the instance list offers ' + other)
    c.save(opts)
    settle(opts, 'youtube.com', True, other)
    ck.ok(c.visit(drv, YT).startswith(other + '/watch?v=abc123'), 'the chosen instance is where the link goes')

    ck.section('Custom instance')
    mine = 'https://my.invidious.example'
    c.add_custom(opts, 'youtube.com', mine)
    c.save(opts)
    settle(opts, 'youtube.com', True, mine)
    ck.ok(c.visit(drv, YT).startswith(mine + '/watch?v=abc123'), 'a custom instance is where the link goes')
    if opts.count('.remove-custom-btn'):
        c.remove_custom(opts, 'youtube.com', mine)
        c.save(opts)
        settle(opts, 'youtube.com', True, DEFAULT)
        ck.ok(c.visit(drv, YT).startswith(DEFAULT), 'removing the custom instance goes back to the default')

    ck.section('Master switch in the popup')
    pop = c.popup(drv)
    c.set_checked(pop, '#master-toggle', False)
    settle(opts, 'youtube.com', True, None, False)
    ck.eq(c.visit(drv, YT), YT, 'master off: YouTube link untouched')
    ck.eq(c.visit(drv, 'https://www.reddit.com/r/privacy/'), 'https://www.reddit.com/r/privacy/', 'master off: Reddit link untouched')
    c.set_checked(pop, '#master-toggle', True)
    settle(opts, 'youtube.com', True, None, True)
    ck.ok(c.visit(drv, YT).startswith('https://'), 'master on again')
    ck.ok(not c.visit(drv, YT).startswith('https://www.youtube.com'), 'master on: YouTube redirected again')
    pop.close()

    ck.section('Master switch in Options')
    c.set_checked(opts, '#master-toggle', False)
    c.save(opts)
    settle(opts, 'youtube.com', True, None, False)
    ck.eq(c.visit(drv, YT), YT, 'master off in Options: link untouched')
    c.set_checked(opts, '#master-toggle', True)
    c.save(opts)
    settle(opts, 'youtube.com', True, None, True)
    ck.ok(not c.visit(drv, YT).startswith('https://www.youtube.com'), 'master on in Options: redirected again')
    opts.close()
